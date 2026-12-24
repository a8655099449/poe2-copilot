use std::fs;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use poe2_contracts::{
    err_result, ok_result, windows_installer_name, DesktopInstallerState, DesktopUpdate,
    DesktopUpdateRuntimeState, ErrorCode, ToolMetaInput, ToolMetaSource, ToolResult,
    WindowsUpdateBundle, WindowsUpdateInstaller,
};
use reqwest::redirect;
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;
use tokio::sync::Mutex;

use crate::errors::{build_tool_error, CoreError, CoreResult};
use crate::service::update_service::{
    validate_release_repository, validate_release_version, UpdateService,
    DEFAULT_RELEASE_REPOSITORY,
};
use crate::store::extract_tar_gz_buffer;
use crate::util::epoch_millis_now;

const MAX_UPDATE_BINARY_BYTES: u64 = 512 * 1024 * 1024;
const MAX_TAR_BUNDLE_BYTES: u64 = 192 * 1024 * 1024;
const PROGRESS_REPORT_INTERVAL_MS: u64 = 150;
const SKIPPED_UPDATES_DIR: &str = "skipped-updates";
const UPDATES_STAGING_DIR: &str = "updates";
const UPDATE_INSTALL_ERROR_FILE: &str = "update-install-error";
const DEFAULT_DESKTOP_EXE_NAME: &str = "poe2-copilot-desktop.exe";

pub type DesktopInstallerStateCallback = Arc<dyn Fn(DesktopInstallerState) + Send + Sync>;
pub type DesktopQuitCallback = Arc<dyn Fn() + Send + Sync>;
pub type UpdateDownloadProgressCallback = Box<dyn Fn(u64, u64) + Send + Sync>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DownloadedBinaryStats {
    pub bytes_written: u64,
    pub sha256: String,
}

pub type UpdateDownloadFuture<'a> =
    Pin<Box<dyn Future<Output = CoreResult<DownloadedBinaryStats>> + Send + 'a>>;

pub trait UpdateBinaryDownloader: Send + Sync {
    fn download_to_path<'a>(
        &'a self,
        url: &'a str,
        dest_path: &'a Path,
        expected_total: u64,
        cancelled: &'a AtomicBool,
        on_progress: UpdateDownloadProgressCallback,
    ) -> UpdateDownloadFuture<'a>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PreparedUpdatePlan {
    /// 已在后台原位替换 `poe2-copilot-desktop.exe` 与 `web/`，点击「更新并重启」只需等待旧进程退出后拉起新进程。
    InPlaceSwapped {
        version: String,
        target_exe: PathBuf,
        signed: bool,
    },
    /// 回退路径：发行版未提供 `.tar.gz` 增量包或安装目录不可直接改名替换，已下载并校验 `Setup.exe`，退出后静默执行 `/S` 并拉起新客户端。
    StagedNsisInstaller {
        version: String,
        installer_path: PathBuf,
        expected_sha256: String,
        target_exe: PathBuf,
        signed: bool,
    },
}

impl PreparedUpdatePlan {
    pub fn version(&self) -> &str {
        match self {
            Self::InPlaceSwapped { version, .. } | Self::StagedNsisInstaller { version, .. } => {
                version
            }
        }
    }

    pub fn signed(&self) -> bool {
        match self {
            Self::InPlaceSwapped { signed, .. } | Self::StagedNsisInstaller { signed, .. } => {
                *signed
            }
        }
    }
}

pub trait UpdateRelauncher: Send + Sync {
    fn launch_after_exit(
        &self,
        plan: &PreparedUpdatePlan,
        user_data_dir: &Path,
        current_pid: u32,
    ) -> CoreResult<()>;
}

pub fn is_allowed_update_host(host: &str) -> bool {
    matches!(
        host.to_ascii_lowercase().as_str(),
        "poe2-assets.kkjss.top"
            | "github.com"
            | "objects.githubusercontent.com"
            | "release-assets.githubusercontent.com"
    )
}

pub fn is_allowed_update_download_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    let Some(rest) = trimmed.strip_prefix("https://") else {
        return false;
    };
    if rest.contains(['\\', '\0', '\r', '\n', ' ', '@']) {
        return false;
    }
    let host_and_port = match rest.find(['/', '?', '#']) {
        Some(idx) => &rest[..idx],
        None => rest,
    };
    if host_and_port.is_empty() || host_and_port.contains(':') {
        return false;
    }
    is_allowed_update_host(host_and_port)
}

fn hex_lower(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        use std::fmt::Write as _;
        let _ = write!(out, "{b:02x}");
    }
    out
}

pub struct ReqwestBinaryDownloader {
    client: reqwest::Client,
}

impl ReqwestBinaryDownloader {
    pub fn new() -> CoreResult<Self> {
        let policy = redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 8 {
                return attempt.error("更新包下载重定向次数超过安全上限");
            }
            let target = attempt.url();
            if target.scheme() != "https" {
                return attempt.error("更新包下载拒绝非 HTTPS 重定向");
            }
            if target.port().is_some() {
                return attempt.error("更新包下载拒绝非标准端口重定向");
            }
            let host = target.host_str().unwrap_or("");
            if !is_allowed_update_host(host) {
                return attempt.error("更新包下载拒绝重定向到不受信任的域名");
            }
            attempt.follow()
        });
        let client = reqwest::Client::builder()
            .redirect(policy)
            .connect_timeout(Duration::from_secs(15))
            .user_agent("poe2-copilot-updater")
            .build()
            .map_err(|err| CoreError::internal(format!("创建更新下载客户端失败：{err}")))?;
        Ok(Self { client })
    }
}

impl UpdateBinaryDownloader for ReqwestBinaryDownloader {
    fn download_to_path<'a>(
        &'a self,
        url: &'a str,
        dest_path: &'a Path,
        expected_total: u64,
        cancelled: &'a AtomicBool,
        on_progress: UpdateDownloadProgressCallback,
    ) -> UpdateDownloadFuture<'a> {
        Box::pin(async move {
            if !is_allowed_update_download_url(url) {
                return Err(CoreError::invalid_input(
                    "更新包下载地址不在受信任的 HTTPS 域名白名单内",
                ));
            }
            if expected_total > MAX_UPDATE_BINARY_BYTES {
                return Err(CoreError::invalid_input("更新包声明体积超过安全上限"));
            }
            if cancelled.load(Ordering::SeqCst) {
                return Err(CoreError::invalid_input("已取消更新下载"));
            }

            if let Some(parent) = dest_path.parent() {
                tokio::fs::create_dir_all(parent)
                    .await
                    .map_err(|err| CoreError::store_io(format!("创建更新缓存目录失败：{err}")))?;
            }

            let mut resp = self
                .client
                .get(url)
                .header("accept", "application/octet-stream")
                .send()
                .await
                .map_err(|err| CoreError::internal(format!("连接更新源失败：{err}")))?;

            let status = resp.status().as_u16();
            if !(200..300).contains(&status) {
                return Err(CoreError::internal(format!(
                    "更新文件下载失败（HTTP {status}）"
                )));
            }

            let header_total = resp
                .headers()
                .get(reqwest::header::CONTENT_LENGTH)
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(0);
            let total_hint = if expected_total > 0 {
                expected_total
            } else {
                header_total
            };
            let hard_cap = if expected_total > 0 {
                expected_total
            } else {
                MAX_UPDATE_BINARY_BYTES
            };

            let mut file = tokio::fs::File::create(dest_path)
                .await
                .map_err(|err| CoreError::store_io(format!("创建更新临时文件失败：{err}")))?;
            let mut hasher = Sha256::new();
            let mut received = 0u64;
            on_progress(0, total_hint);

            while let Some(chunk) = resp
                .chunk()
                .await
                .map_err(|err| CoreError::internal(format!("读取更新数据流中断：{err}")))?
            {
                if cancelled.load(Ordering::SeqCst) {
                    drop(file);
                    let _ = tokio::fs::remove_file(dest_path).await;
                    return Err(CoreError::invalid_input("已取消更新下载"));
                }
                let next_received = received.saturating_add(chunk.len() as u64);
                if next_received > hard_cap {
                    drop(file);
                    let _ = tokio::fs::remove_file(dest_path).await;
                    return Err(CoreError::internal(
                        "下载体积超出发行清单声明大小，已中止更新",
                    ));
                }
                file.write_all(&chunk)
                    .await
                    .map_err(|err| CoreError::store_io(format!("写入更新临时文件失败：{err}")))?;
                hasher.update(&chunk);
                received = next_received;
                on_progress(received, total_hint);
            }

            file.flush()
                .await
                .map_err(|err| CoreError::store_io(format!("刷新更新临时文件失败：{err}")))?;
            drop(file);

            if cancelled.load(Ordering::SeqCst) {
                let _ = tokio::fs::remove_file(dest_path).await;
                return Err(CoreError::invalid_input("已取消更新下载"));
            }

            let digest = hasher.finalize();
            Ok(DownloadedBinaryStats {
                bytes_written: received,
                sha256: hex_lower(&digest),
            })
        })
    }
}

pub struct DefaultWindowsUpdateRelauncher;

impl UpdateRelauncher for DefaultWindowsUpdateRelauncher {
    fn launch_after_exit(
        &self,
        plan: &PreparedUpdatePlan,
        user_data_dir: &Path,
        current_pid: u32,
    ) -> CoreResult<()> {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;

            const CREATE_NO_WINDOW: u32 = 0x0800_0000;

            let updates_dir = user_data_dir.join(UPDATES_STAGING_DIR);
            fs::create_dir_all(&updates_dir)
                .map_err(|err| CoreError::store_io(format!("创建重启脚本目录失败：{err}")))?;

            let script_path = updates_dir.join(format!("relaunch-{}.ps1", plan.version()));
            let error_file = user_data_dir.join(UPDATE_INSTALL_ERROR_FILE);

            let script_body = "\u{FEFF}$ErrorActionPreference = 'Stop'
$oldPid = [int]$env:POE2_UPDATE_OLD_PID
$targetExe = $env:POE2_UPDATE_TARGET_EXE
$errorFile = $env:POE2_UPDATE_ERROR_FILE
$installerPath = $env:POE2_UPDATE_INSTALLER
$expectedSha = $env:POE2_UPDATE_EXPECTED_SHA256

try {
  if ($oldPid -gt 0) {
    Wait-Process -Id $oldPid -Timeout 30 -ErrorAction SilentlyContinue
  }
} catch {}

for ($i = 0; $i -lt 20; $i++) {
  if (-not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) { break }
  Start-Sleep -Milliseconds 200
}

try {
  $installDir = Split-Path -Parent $targetExe
  if ($installDir -and (Test-Path -LiteralPath $installDir)) {
    Get-ChildItem -LiteralPath $installDir -Force -ErrorAction SilentlyContinue | Where-Object {
      $_.Name -like '*.exe.old*' -or $_.Name -like 'web.old*' -or $_.Name -like '.update-staging-*'
    } | ForEach-Object {
      Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
    }
  }

  if ($installerPath -and $installerPath.Length -gt 0) {
    if (-not (Test-Path -LiteralPath $installerPath)) {
      throw '后台暂存的安装包不存在或已被清理。'
    }
    $actualSha = (Get-FileHash -LiteralPath $installerPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($expectedSha -and ($actualSha -ne $expectedSha.ToLowerInvariant())) {
      Remove-Item -LiteralPath $installerPath -Force -ErrorAction SilentlyContinue
      throw '安装包 SHA-256 复核未通过，已阻止执行。'
    }
    $proc = Start-Process -FilePath $installerPath -ArgumentList @('/S') -PassThru -Wait
    Remove-Item -LiteralPath $installerPath -Force -ErrorAction SilentlyContinue
    if ($proc.ExitCode -ne 0) {
      throw (\"静默安装器退出码异常：\" + $proc.ExitCode)
    }
  }
} catch {
  try {
    [System.IO.File]::WriteAllText($errorFile, $_.Exception.Message, [System.Text.Encoding]::UTF8)
  } catch {}
}

if ($targetExe -and (Test-Path -LiteralPath $targetExe)) {
  $workDir = Split-Path -Parent $targetExe
  Start-Process -FilePath $targetExe -WorkingDirectory $workDir
}
";
            fs::write(&script_path, script_body.as_bytes())
                .map_err(|err| CoreError::store_io(format!("写入更新重启脚本失败：{err}")))?;

            let (target_exe, installer_opt, expected_sha_opt) = match plan {
                PreparedUpdatePlan::InPlaceSwapped { target_exe, .. } => {
                    (target_exe.as_path(), None, None)
                }
                PreparedUpdatePlan::StagedNsisInstaller {
                    installer_path,
                    expected_sha256,
                    target_exe,
                    ..
                } => (
                    target_exe.as_path(),
                    Some(installer_path.as_path()),
                    Some(expected_sha256.as_str()),
                ),
            };

            let mut cmd = std::process::Command::new("powershell.exe");
            cmd.args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
            ])
            .arg(&script_path)
            .env("POE2_UPDATE_OLD_PID", current_pid.to_string())
            .env("POE2_UPDATE_TARGET_EXE", target_exe)
            .env("POE2_UPDATE_ERROR_FILE", &error_file)
            .env(
                "POE2_UPDATE_INSTALLER",
                installer_opt.unwrap_or_else(|| Path::new("")),
            )
            .env("POE2_UPDATE_EXPECTED_SHA256", expected_sha_opt.unwrap_or(""))
            .creation_flags(CREATE_NO_WINDOW);

            cmd.spawn()
                .map_err(|err| CoreError::internal(format!("启动更新重启守护脚本失败：{err}")))?;
            Ok(())
        }

        #[cfg(not(target_os = "windows"))]
        {
            let _ = (plan, user_data_dir, current_pid);
            Err(CoreError::invalid_input(
                "当前运行环境非 Windows 桌面客户端，无法执行原位重启更新",
            ))
        }
    }
}

#[cfg(target_os = "windows")]
fn verify_windows_authenticode(current_exe: Option<&Path>, candidate_bin: &Path) -> CoreResult<bool> {
    use std::os::windows::process::CommandExt;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let ps_script = r#"
$ErrorActionPreference = 'Stop'
$cand = Get-AuthenticodeSignature -LiteralPath $env:POE2_CAND_BIN
$candSubject = if ($cand.SignerCertificate) { $cand.SignerCertificate.Subject } else { '' }
$candHasTs = [bool]($cand.TimeStamperCertificate)
$curStatus = 'NotSigned'
$curSubject = ''
if ($env:POE2_CUR_EXE -and (Test-Path -LiteralPath $env:POE2_CUR_EXE)) {
  $cur = Get-AuthenticodeSignature -LiteralPath $env:POE2_CUR_EXE
  $curStatus = [string]$cur.Status
  if ($cur.SignerCertificate) { $curSubject = $cur.SignerCertificate.Subject }
}
@{
  candStatus = [string]$cand.Status
  candSubject = $candSubject
  candHasTimestamp = $candHasTs
  curStatus = $curStatus
  curSubject = $curSubject
} | ConvertTo-Json -Compress
"#;

    let output = std::process::Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-Command",
            ps_script,
        ])
        .env("POE2_CAND_BIN", candidate_bin)
        .env("POE2_CUR_EXE", current_exe.unwrap_or_else(|| Path::new("")))
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|err| CoreError::internal(format!("执行数字签名校验失败：{err}")))?;

    if !output.status.success() {
        return Err(CoreError::internal("无法读取更新文件的 Authenticode 签名状态"));
    }

    let parsed: serde_json::Value = serde_json::from_slice(&output.stdout)
        .map_err(|_| CoreError::internal("解析数字签名校验结果失败"))?;
    let cand_status = parsed
        .get("candStatus")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    let cand_subject = parsed
        .get("candSubject")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    let cand_has_ts = parsed
        .get("candHasTimestamp")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false);
    let cur_status = parsed
        .get("curStatus")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("NotSigned");
    let cur_subject = parsed
        .get("curSubject")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");

    if cur_status == "Valid" {
        if cand_status != "Valid" {
            return Err(CoreError::internal(
                "当前客户端为已签名版本，拒绝安装未通过 Authenticode 验证的更新包",
            ));
        }
        if !cur_subject.is_empty() && cand_subject != cur_subject {
            return Err(CoreError::internal(
                "更新包数字签名发布者与当前客户端不一致，已拒绝安装",
            ));
        }
        if !cand_has_ts {
            return Err(CoreError::internal(
                "更新包数字签名缺少可信时间戳，已拒绝安装",
            ));
        }
        return Ok(true);
    }

    match cand_status {
        "Valid" => Ok(true),
        "NotSigned" => Ok(false),
        other => Err(CoreError::internal(format!(
            "更新包数字签名状态异常（{other}），已拒绝安装"
        ))),
    }
}

#[cfg(not(target_os = "windows"))]
fn verify_windows_authenticode(
    _current_exe: Option<&Path>,
    _candidate_bin: &Path,
) -> CoreResult<bool> {
    Ok(false)
}

#[cfg(target_os = "windows")]
fn update_hkcu_uninstall_display_version(version: &str) {
    use std::os::windows::process::CommandExt;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const UNINSTALL_KEY: &str =
        r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\PoE2 Copilot";

    let exists = std::process::Command::new("reg.exe")
        .args(["query", UNINSTALL_KEY])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);
    if !exists {
        return;
    }
    let _ = std::process::Command::new("reg.exe")
        .args([
            "add",
            UNINSTALL_KEY,
            "/v",
            "DisplayVersion",
            "/t",
            "REG_SZ",
            "/d",
            version,
            "/f",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
}

#[cfg(not(target_os = "windows"))]
fn update_hkcu_uninstall_display_version(_version: &str) {}

fn cleanup_stale_install_artifacts(install_dir: &Path) {
    let Ok(entries) = fs::read_dir(install_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name_os = entry.file_name();
        let name = name_os.to_string_lossy();
        if name.contains(".exe.old")
            || name.starts_with("web.old")
            || name.starts_with(".update-staging-")
        {
            let path = entry.path();
            if path.is_dir() {
                let _ = fs::remove_dir_all(&path);
            } else {
                let _ = fs::remove_file(&path);
            }
        }
    }
}

fn cleanup_stale_download_temps(updates_dir: &Path) {
    let Ok(entries) = fs::read_dir(updates_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with("download-") || name.ends_with(".part") {
            let path = entry.path();
            if path.is_dir() {
                let _ = fs::remove_dir_all(&path);
            } else {
                let _ = fs::remove_file(&path);
            }
        }
    }
}

fn read_and_clear_startup_install_error(user_data_dir: &Path) -> Option<String> {
    let error_file = user_data_dir.join(UPDATE_INSTALL_ERROR_FILE);
    let raw = fs::read_to_string(&error_file).ok()?;
    let _ = fs::remove_file(&error_file);
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(format!("上次更新未完成：{trimmed}"))
    }
}

fn allocate_old_exe_backup_path(install_dir: &Path, exe_name: &str) -> PathBuf {
    let primary = install_dir.join(format!("{exe_name}.old"));
    if !primary.exists() || fs::remove_file(&primary).is_ok() {
        return primary;
    }
    for idx in 1..=32u32 {
        let candidate = install_dir.join(format!("{exe_name}.old.{idx}"));
        if !candidate.exists() || fs::remove_file(&candidate).is_ok() {
            return candidate;
        }
    }
    install_dir.join(format!("{exe_name}.old.{}", epoch_millis_now()))
}

fn install_tar_gz_bundle_in_place(
    archive_path: &Path,
    install_dir: &Path,
    exe_name: &str,
    current_exe: Option<&Path>,
    version: &str,
) -> CoreResult<(PathBuf, bool)> {
    let meta = fs::metadata(archive_path)
        .map_err(|err| CoreError::store_io(format!("读取更新归档失败：{err}")))?;
    if meta.len() > MAX_TAR_BUNDLE_BYTES {
        return Err(CoreError::invalid_input("更新归档体积超出安全解包上限"));
    }
    let archive_bytes = fs::read(archive_path)
        .map_err(|err| CoreError::store_io(format!("加载更新归档失败：{err}")))?;

    fs::create_dir_all(install_dir)
        .map_err(|err| CoreError::store_io(format!("访问客户端安装目录失败：{err}")))?;

    let staging_dir = install_dir.join(format!(
        ".update-staging-{version}-{}",
        std::process::id()
    ));
    if staging_dir.exists() {
        let _ = fs::remove_dir_all(&staging_dir);
    }

    if let Err(err) = extract_tar_gz_buffer(&archive_bytes, &staging_dir) {
        let _ = fs::remove_dir_all(&staging_dir);
        return Err(err);
    }

    let staged_exe = if staging_dir.join(exe_name).is_file() {
        staging_dir.join(exe_name)
    } else if staging_dir.join(DEFAULT_DESKTOP_EXE_NAME).is_file() {
        staging_dir.join(DEFAULT_DESKTOP_EXE_NAME)
    } else {
        let _ = fs::remove_dir_all(&staging_dir);
        return Err(CoreError::internal(
            "更新归档缺少主程序可执行文件，已取消后台安装",
        ));
    };

    let staged_web = staging_dir.join("web");
    if !staged_web.join("index.html").is_file() {
        let _ = fs::remove_dir_all(&staging_dir);
        return Err(CoreError::internal(
            "更新归档缺少前端资源目录 web/index.html，已取消后台安装",
        ));
    }

    let signed = match verify_windows_authenticode(current_exe, &staged_exe) {
        Ok(s) => s,
        Err(err) => {
            let _ = fs::remove_dir_all(&staging_dir);
            return Err(err);
        }
    };

    // 1. 原子切换 web/ 目录
    let live_web = install_dir.join("web");
    let backup_web = install_dir.join(format!("web.old.{version}"));
    if backup_web.exists() {
        let _ = fs::remove_dir_all(&backup_web);
    }
    let had_live_web = live_web.exists();
    if had_live_web {
        if let Err(err) = fs::rename(&live_web, &backup_web) {
            let _ = fs::remove_dir_all(&staging_dir);
            return Err(CoreError::store_io(format!(
                "切换旧版前端资源目录失败：{err}"
            )));
        }
    }
    if let Err(err) = fs::rename(&staged_web, &live_web) {
        if had_live_web {
            let _ = fs::rename(&backup_web, &live_web);
        }
        let _ = fs::remove_dir_all(&staging_dir);
        return Err(CoreError::store_io(format!(
            "部署新版前端资源目录失败：{err}"
        )));
    }

    // 2. 原子切换可执行文件（Windows 允许对运行中的 .exe 同目录重命名为 .exe.old）
    let live_exe = install_dir.join(exe_name);
    let backup_exe = allocate_old_exe_backup_path(install_dir, exe_name);
    let had_live_exe = live_exe.exists();
    if had_live_exe {
        if let Err(err) = fs::rename(&live_exe, &backup_exe) {
            let _ = fs::remove_dir_all(&live_web);
            if had_live_web {
                let _ = fs::rename(&backup_web, &live_web);
            }
            let _ = fs::remove_dir_all(&staging_dir);
            return Err(CoreError::store_io(format!(
                "重命名运行中主程序失败（安装目录可能受权限保护）：{err}"
            )));
        }
    }
    if let Err(err) = fs::rename(&staged_exe, &live_exe) {
        if had_live_exe {
            let _ = fs::rename(&backup_exe, &live_exe);
        }
        let _ = fs::remove_dir_all(&live_web);
        if had_live_web {
            let _ = fs::rename(&backup_web, &live_web);
        }
        let _ = fs::remove_dir_all(&staging_dir);
        return Err(CoreError::store_io(format!("写入新版主程序失败：{err}")));
    }

    // 3. 尽力清理无需保留的备份与解包目录（被当前进程锁定的 .exe.old 留到重启后自动清理）
    if had_live_web {
        let _ = fs::remove_dir_all(&backup_web);
    }
    if had_live_exe {
        let _ = fs::remove_file(&backup_exe);
    }
    let _ = fs::remove_dir_all(&staging_dir);
    update_hkcu_uninstall_display_version(version);

    Ok((live_exe, signed))
}

pub struct DesktopUpdaterOptions {
    pub user_data_dir: PathBuf,
    pub update_service: Arc<UpdateService>,
    pub repository: String,
    pub target_install_dir: Option<PathBuf>,
    pub current_exe: Option<PathBuf>,
    pub downloader: Option<Arc<dyn UpdateBinaryDownloader>>,
    pub relauncher: Option<Arc<dyn UpdateRelauncher>>,
    pub on_state_change: Option<DesktopInstallerStateCallback>,
    pub on_quit_requested: Option<DesktopQuitCallback>,
    pub now: Option<Arc<dyn Fn() -> u64 + Send + Sync>>,
}

impl DesktopUpdaterOptions {
    pub fn new(user_data_dir: PathBuf, update_service: Arc<UpdateService>) -> Self {
        Self {
            user_data_dir,
            update_service,
            repository: DEFAULT_RELEASE_REPOSITORY.to_owned(),
            target_install_dir: None,
            current_exe: None,
            downloader: None,
            relauncher: None,
            on_state_change: None,
            on_quit_requested: None,
            now: None,
        }
    }
}

struct UpdaterInnerState {
    installer: DesktopInstallerState,
    active_cancel: Option<Arc<AtomicBool>>,
    prepared_plan: Option<PreparedUpdatePlan>,
    task_seq: u64,
}

pub struct DesktopUpdateManager {
    user_data_dir: PathBuf,
    update_service: Arc<UpdateService>,
    repository: String,
    target_install_dir: Option<PathBuf>,
    current_exe: Option<PathBuf>,
    can_self_update: bool,
    downloader: Arc<dyn UpdateBinaryDownloader>,
    relauncher: Arc<dyn UpdateRelauncher>,
    on_state_change: Option<DesktopInstallerStateCallback>,
    on_quit_requested: Option<DesktopQuitCallback>,
    now: Arc<dyn Fn() -> u64 + Send + Sync>,
    inner: StdMutex<UpdaterInnerState>,
    op_lock: Mutex<()>,
}

impl DesktopUpdateManager {
    pub fn new(options: DesktopUpdaterOptions) -> CoreResult<Arc<Self>> {
        let repository = validate_release_repository(&options.repository)?;
        let downloader = match options.downloader {
            Some(d) => d,
            None => Arc::new(ReqwestBinaryDownloader::new()?),
        };
        let relauncher = match options.relauncher {
            Some(r) => r,
            None => Arc::new(DefaultWindowsUpdateRelauncher),
        };
        let now = options.now.unwrap_or_else(|| Arc::new(epoch_millis_now));
        let can_self_update =
            options.target_install_dir.is_some() && options.on_quit_requested.is_some();

        if let Some(ref install_dir) = options.target_install_dir {
            cleanup_stale_install_artifacts(install_dir);
        }
        cleanup_stale_download_temps(&options.user_data_dir.join(UPDATES_STAGING_DIR));

        let initial_installer = match read_and_clear_startup_install_error(&options.user_data_dir) {
            Some(message) => DesktopInstallerState::Error { message },
            None => DesktopInstallerState::Idle,
        };

        Ok(Arc::new(Self {
            user_data_dir: options.user_data_dir,
            update_service: options.update_service,
            repository,
            target_install_dir: options.target_install_dir,
            current_exe: options.current_exe,
            can_self_update,
            downloader,
            relauncher,
            on_state_change: options.on_state_change,
            on_quit_requested: options.on_quit_requested,
            now,
            inner: StdMutex::new(UpdaterInnerState {
                installer: initial_installer,
                active_cancel: None,
                prepared_plan: None,
                task_seq: 0,
            }),
            op_lock: Mutex::new(()),
        }))
    }

    pub fn can_self_update(&self) -> bool {
        self.can_self_update
    }

    pub fn installer_state(&self) -> DesktopInstallerState {
        self.inner
            .lock()
            .map(|g| g.installer.clone())
            .unwrap_or(DesktopInstallerState::Idle)
    }

    pub fn list_skipped_versions(&self) -> Vec<String> {
        let dir = self.user_data_dir.join(SKIPPED_UPDATES_DIR);
        let Ok(entries) = fs::read_dir(&dir) else {
            return Vec::new();
        };
        let mut versions: Vec<String> = entries
            .flatten()
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|name| validate_release_version(name).is_ok())
            .collect();
        versions.sort();
        versions.dedup();
        versions
    }

    pub fn runtime_state(&self) -> ToolResult<DesktopUpdateRuntimeState> {
        let started = (self.now)();
        let data = DesktopUpdateRuntimeState {
            can_self_update: self.can_self_update,
            installer: self.installer_state(),
            skipped_versions: self.list_skipped_versions(),
        };
        let elapsed = (self.now)().saturating_sub(started) as f64;
        ok_result(
            data,
            ToolMetaInput::new(ToolMetaSource::LocalStore, elapsed),
            None,
        )
    }

    pub fn skip_version(&self, raw_version: &str) -> ToolResult<DesktopUpdateRuntimeState> {
        let started = (self.now)();
        let version = match validate_release_version(raw_version.trim()) {
            Ok(v) => v,
            Err(err) => {
                return err_result(
                    build_tool_error(err.code, err.message),
                    ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
                );
            }
        };

        let skipped_dir = self.user_data_dir.join(SKIPPED_UPDATES_DIR);
        if let Err(err) = fs::create_dir_all(&skipped_dir) {
            return err_result(
                build_tool_error(
                    ErrorCode::StoreIoError,
                    format!("创建跳过版本记录目录失败：{err}"),
                ),
                ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
            );
        }
        let marker = skipped_dir.join(&version);
        if let Err(err) = fs::write(&marker, b"") {
            return err_result(
                build_tool_error(
                    ErrorCode::StoreIoError,
                    format!("保存跳过版本记录失败：{err}"),
                ),
                ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
            );
        }

        let elapsed = (self.now)().saturating_sub(started) as f64;
        ok_result(
            DesktopUpdateRuntimeState {
                can_self_update: self.can_self_update,
                installer: self.installer_state(),
                skipped_versions: self.list_skipped_versions(),
            },
            ToolMetaInput::new(ToolMetaSource::LocalStore, elapsed),
            None,
        )
    }

    pub async fn cancel_download(&self) -> ToolResult<DesktopUpdateRuntimeState> {
        let started = (self.now)();
        let mut notify_idle = false;
        {
            let mut guard = self.inner.lock().expect("desktop updater mutex");
            if let Some(cancel) = guard.active_cancel.take() {
                cancel.store(true, Ordering::SeqCst);
            }
            if matches!(
                guard.installer,
                DesktopInstallerState::Downloading { .. }
                    | DesktopInstallerState::Error { .. }
            ) {
                guard.task_seq = guard.task_seq.wrapping_add(1);
                guard.installer = DesktopInstallerState::Idle;
                notify_idle = true;
            }
        }
        if notify_idle {
            self.emit_state(DesktopInstallerState::Idle);
        }
        let elapsed = (self.now)().saturating_sub(started) as f64;
        ok_result(
            DesktopUpdateRuntimeState {
                can_self_update: self.can_self_update,
                installer: self.installer_state(),
                skipped_versions: self.list_skipped_versions(),
            },
            ToolMetaInput::new(ToolMetaSource::LocalStore, elapsed),
            None,
        )
    }

    pub async fn start_download(
        self: &Arc<Self>,
        raw_version: &str,
    ) -> ToolResult<DesktopUpdateRuntimeState> {
        let started = (self.now)();
        let requested_version = match validate_release_version(raw_version.trim()) {
            Ok(v) => v,
            Err(err) => {
                return err_result(
                    build_tool_error(err.code, err.message),
                    ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
                );
            }
        };

        if !self.can_self_update {
            return err_result(
                build_tool_error(
                    ErrorCode::InvalidInput,
                    "当前为独立 Web/CLI 守护进程模式，请使用桌面客户端执行应用内后台更新。",
                ),
                ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
            );
        }

        let _guard = self.op_lock.lock().await;

        {
            let inner = self.inner.lock().expect("desktop updater mutex");
            match &inner.installer {
                DesktopInstallerState::Downloading { .. }
                | DesktopInstallerState::Verifying { .. }
                | DesktopInstallerState::Preparing { .. }
                | DesktopInstallerState::Installing { .. } => {
                    let elapsed = (self.now)().saturating_sub(started) as f64;
                    return ok_result(
                        DesktopUpdateRuntimeState {
                            can_self_update: self.can_self_update,
                            installer: inner.installer.clone(),
                            skipped_versions: self.list_skipped_versions(),
                        },
                        ToolMetaInput::new(ToolMetaSource::LocalStore, elapsed),
                        None,
                    );
                }
                DesktopInstallerState::Ready { version, .. } if version == &requested_version => {
                    let elapsed = (self.now)().saturating_sub(started) as f64;
                    return ok_result(
                        DesktopUpdateRuntimeState {
                            can_self_update: self.can_self_update,
                            installer: inner.installer.clone(),
                            skipped_versions: self.list_skipped_versions(),
                        },
                        ToolMetaInput::new(ToolMetaSource::LocalStore, elapsed),
                        None,
                    );
                }
                _ => {}
            }
        }

        let available = match self.resolve_available_release(&requested_version).await {
            Ok(avail) => avail,
            Err(err) => {
                let err_state = DesktopInstallerState::Error {
                    message: err.message.clone(),
                };
                self.set_state_unconditional(err_state);
                return err_result(
                    build_tool_error(err.code, err.message),
                    ToolMetaInput::new(
                        ToolMetaSource::LocalStore,
                        (self.now)().saturating_sub(started) as f64,
                    ),
                );
            }
        };

        let total_hint = available
            .bundle
            .as_ref()
            .map(|b| b.size)
            .or_else(|| available.installer.as_ref().map(|i| i.size))
            .unwrap_or(0);

        let cancel_flag = Arc::new(AtomicBool::new(false));
        let task_seq = {
            let mut inner = self.inner.lock().expect("desktop updater mutex");
            inner.task_seq = inner.task_seq.wrapping_add(1);
            let seq = inner.task_seq;
            inner.active_cancel = Some(Arc::clone(&cancel_flag));
            inner.prepared_plan = None;
            inner.installer = DesktopInstallerState::Downloading {
                version: requested_version.clone(),
                received: 0,
                total: total_hint,
                bytes_per_second: 0.0,
            };
            seq
        };
        self.emit_state(DesktopInstallerState::Downloading {
            version: requested_version.clone(),
            received: 0,
            total: total_hint,
            bytes_per_second: 0.0,
        });

        let this = Arc::clone(self);
        tokio::spawn(async move {
            this.run_download_and_prepare_pipeline(task_seq, cancel_flag, available)
                .await;
        });

        let elapsed = (self.now)().saturating_sub(started) as f64;
        ok_result(
            DesktopUpdateRuntimeState {
                can_self_update: self.can_self_update,
                installer: self.installer_state(),
                skipped_versions: self.list_skipped_versions(),
            },
            ToolMetaInput::new(ToolMetaSource::LocalStore, elapsed),
            None,
        )
    }

    pub async fn install_and_restart(
        &self,
        raw_version: &str,
    ) -> ToolResult<DesktopUpdateRuntimeState> {
        let started = (self.now)();
        let requested_version = match validate_release_version(raw_version.trim()) {
            Ok(v) => v,
            Err(err) => {
                return err_result(
                    build_tool_error(err.code, err.message),
                    ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
                );
            }
        };

        if !self.can_self_update {
            return err_result(
                build_tool_error(
                    ErrorCode::InvalidInput,
                    "当前运行模式不支持桌面端自动重启更新。",
                ),
                ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
            );
        }

        let _guard = self.op_lock.lock().await;

        let plan = {
            let mut inner = self.inner.lock().expect("desktop updater mutex");
            if let DesktopInstallerState::Installing { .. } = inner.installer {
                let elapsed = (self.now)().saturating_sub(started) as f64;
                return ok_result(
                    DesktopUpdateRuntimeState {
                        can_self_update: self.can_self_update,
                        installer: inner.installer.clone(),
                        skipped_versions: self.list_skipped_versions(),
                    },
                    ToolMetaInput::new(ToolMetaSource::LocalStore, elapsed),
                    None,
                );
            }
            let Some(ref prepared) = inner.prepared_plan else {
                return err_result(
                    build_tool_error(
                        ErrorCode::InvalidInput,
                        "新版本尚未完成后台安装，请先点击下载并等待就绪。",
                    ),
                    ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
                );
            };
            if prepared.version() != requested_version {
                return err_result(
                    build_tool_error(
                        ErrorCode::InvalidInput,
                        format!(
                            "已就绪版本（v{}）与请求重启版本（v{requested_version}）不一致",
                            prepared.version()
                        ),
                    ),
                    ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
                );
            }
            let plan_cloned = prepared.clone();
            inner.installer = DesktopInstallerState::Installing {
                version: requested_version.clone(),
            };
            plan_cloned
        };

        self.emit_state(DesktopInstallerState::Installing {
            version: requested_version.clone(),
        });

        let current_pid = std::process::id();
        if let Err(err) =
            self.relauncher
                .launch_after_exit(&plan, &self.user_data_dir, current_pid)
        {
            let err_state = DesktopInstallerState::Error {
                message: err.message.clone(),
            };
            self.set_state_unconditional(err_state);
            return err_result(
                build_tool_error(err.code, err.message),
                ToolMetaInput::new(
                    ToolMetaSource::LocalStore,
                    (self.now)().saturating_sub(started) as f64,
                ),
            );
        }

        if let Some(ref quit_cb) = self.on_quit_requested {
            let quit = Arc::clone(quit_cb);
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(160)).await;
                quit();
            });
        }

        let elapsed = (self.now)().saturating_sub(started) as f64;
        ok_result(
            DesktopUpdateRuntimeState {
                can_self_update: self.can_self_update,
                installer: self.installer_state(),
                skipped_versions: self.list_skipped_versions(),
            },
            ToolMetaInput::new(ToolMetaSource::LocalStore, elapsed),
            None,
        )
    }

    async fn resolve_available_release(&self, requested_version: &str) -> CoreResult<AvailableRelease> {
        let mut check_res = self.update_service.check(false).await;
        let matches_cached = matches!(
            check_res.data,
            Some(DesktopUpdate::Available {
                ref latest_version,
                ..
            }) if latest_version == requested_version
        );
        if !matches_cached {
            check_res = self.update_service.check(true).await;
        }
        if !check_res.ok {
            let msg = check_res
                .error
                .map(|e| e.message)
                .unwrap_or_else(|| "无法读取最新发行清单，请稍后重试。".to_owned());
            return Err(CoreError::internal(msg));
        }

        match check_res.data {
            Some(DesktopUpdate::Available {
                latest_version,
                download_url,
                installer,
                bundle,
                ..
            }) => {
                if latest_version != requested_version {
                    return Err(CoreError::invalid_input(format!(
                        "目标版本 v{requested_version} 已过期，最新可用版本为 v{latest_version}"
                    )));
                }
                if bundle.is_none() && installer.is_none() {
                    return Err(CoreError::internal(
                        "最新发行清单缺少 SHA-256 校验摘要，出于安全保护已阻止自动下载，请手动下载安装包。",
                    ));
                }
                Ok(AvailableRelease {
                    version: latest_version,
                    download_url,
                    installer,
                    bundle,
                })
            }
            Some(DesktopUpdate::Current { current_version, .. }) => Err(CoreError::invalid_input(
                format!("当前客户端 v{current_version} 已是最新版本"),
            )),
            _ => Err(CoreError::invalid_input("当前暂无可更新的正式发行版")),
        }
    }

    async fn run_download_and_prepare_pipeline(
        self: &Arc<Self>,
        task_seq: u64,
        cancelled: Arc<AtomicBool>,
        available: AvailableRelease,
    ) {
        let outcome = self
            .execute_download_and_prepare(task_seq, &cancelled, &available)
            .await;

        let emit_next: DesktopInstallerState;
        {
            let mut inner = self.inner.lock().expect("desktop updater mutex");
            if inner.task_seq != task_seq {
                return;
            }
            inner.active_cancel = None;
            match outcome {
                Ok(plan) => {
                    let ready = DesktopInstallerState::Ready {
                        version: plan.version().to_owned(),
                        signed: plan.signed(),
                    };
                    inner.prepared_plan = Some(plan);
                    inner.installer = ready.clone();
                    emit_next = ready;
                }
                Err(_) if cancelled.load(Ordering::SeqCst) => {
                    inner.prepared_plan = None;
                    inner.installer = DesktopInstallerState::Idle;
                    emit_next = DesktopInstallerState::Idle;
                }
                Err(err) => {
                    let err_state = DesktopInstallerState::Error {
                        message: err.message,
                    };
                    inner.prepared_plan = None;
                    inner.installer = err_state.clone();
                    emit_next = err_state;
                }
            }
        }
        self.emit_state(emit_next);
    }

    async fn execute_download_and_prepare(
        self: &Arc<Self>,
        task_seq: u64,
        cancelled: &Arc<AtomicBool>,
        available: &AvailableRelease,
    ) -> CoreResult<PreparedUpdatePlan> {
        let Some(ref install_dir) = self.target_install_dir else {
            return Err(CoreError::invalid_input("未配置客户端安装目录"));
        };
        let exe_name = self
            .current_exe
            .as_ref()
            .and_then(|p| p.file_name())
            .and_then(|s| s.to_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(DEFAULT_DESKTOP_EXE_NAME)
            .to_owned();

        // 优先走 Tauri `.tar.gz` 原位后台安装（下载完立即在后台解包替换，无需运行 NSIS 杀进程）
        if let Some(ref bundle) = available.bundle {
            if bundle.url.ends_with(".tar.gz") {
                match self
                    .try_download_and_install_tar_bundle(
                        task_seq,
                        cancelled,
                        &available.version,
                        bundle,
                        install_dir,
                        &exe_name,
                    )
                    .await
                {
                    Ok(plan) => return Ok(plan),
                    Err(err) if cancelled.load(Ordering::SeqCst) => return Err(err),
                    Err(bundle_err) => {
                        // 完整性校验失败（SHA-256 或大小不匹配）必须立即中止并告警，严禁静默吞错；
                        // 仅当因安装目录受权限保护等原因解包失败且发行版同时提供了 Setup.exe 时，才无缝回退至暂存静默安装器。
                        if available.installer.is_none()
                            || bundle_err.message.contains("SHA-256")
                            || bundle_err.message.contains("大小校验失败")
                        {
                            return Err(bundle_err);
                        }
                    }
                }
            }
        }

        // 回退路径：下载并校验官方 NSIS `Setup.exe`，暂存至 `<userData>/updates/`，点击「更新并重启」后静默安装并重启
        if let Some(ref installer) = available.installer {
            return self
                .download_and_stage_nsis_installer(
                    task_seq,
                    cancelled,
                    &available.version,
                    &available.download_url,
                    installer,
                    install_dir,
                    &exe_name,
                )
                .await;
        }

        Err(CoreError::internal(
            "没有找到可用于后台安装的更新包资产，请手动下载安装包。",
        ))
    }

    async fn try_download_and_install_tar_bundle(
        self: &Arc<Self>,
        task_seq: u64,
        cancelled: &Arc<AtomicBool>,
        version: &str,
        bundle: &WindowsUpdateBundle,
        install_dir: &Path,
        exe_name: &str,
    ) -> CoreResult<PreparedUpdatePlan> {
        let updates_dir = self.user_data_dir.join(UPDATES_STAGING_DIR);
        let temp_archive = updates_dir.join(format!(
            "download-bundle-{version}-{task_seq}.tar.gz.part"
        ));

        let urls = self.candidate_download_urls(&bundle.url, version, true);
        let stats = self
            .download_with_fallback(
                task_seq,
                version,
                &urls,
                &temp_archive,
                bundle.size,
                cancelled,
            )
            .await?;

        self.transition_task_state(
            task_seq,
            DesktopInstallerState::Verifying {
                version: version.to_owned(),
            },
        );
        if stats.bytes_written != bundle.size {
            let _ = tokio::fs::remove_file(&temp_archive).await;
            return Err(CoreError::internal(format!(
                "更新包大小校验失败（期望 {} 字节，实际 {} 字节）",
                bundle.size, stats.bytes_written
            )));
        }
        if !stats.sha256.eq_ignore_ascii_case(&bundle.sha256) {
            let _ = tokio::fs::remove_file(&temp_archive).await;
            return Err(CoreError::internal(
                "更新包 SHA-256 完整性校验未通过，已丢弃损坏文件",
            ));
        }

        if cancelled.load(Ordering::SeqCst) {
            let _ = tokio::fs::remove_file(&temp_archive).await;
            return Err(CoreError::invalid_input("已取消更新下载"));
        }

        self.transition_task_state(
            task_seq,
            DesktopInstallerState::Preparing {
                version: version.to_owned(),
            },
        );

        let archive_for_job = temp_archive.clone();
        let install_dir_owned = install_dir.to_path_buf();
        let exe_name_owned = exe_name.to_owned();
        let current_exe_owned = self.current_exe.clone();
        let version_owned = version.to_owned();

        let swap_res = tokio::task::spawn_blocking(move || {
            install_tar_gz_bundle_in_place(
                &archive_for_job,
                &install_dir_owned,
                &exe_name_owned,
                current_exe_owned.as_deref(),
                &version_owned,
            )
        })
        .await
        .map_err(|err| CoreError::internal(format!("后台安装任务异常：{err}")))?;

        let _ = tokio::fs::remove_file(&temp_archive).await;
        let (target_exe, signed) = swap_res?;

        Ok(PreparedUpdatePlan::InPlaceSwapped {
            version: version.to_owned(),
            target_exe,
            signed,
        })
    }

    #[allow(clippy::too_many_arguments)]
    async fn download_and_stage_nsis_installer(
        self: &Arc<Self>,
        task_seq: u64,
        cancelled: &Arc<AtomicBool>,
        version: &str,
        primary_url: &str,
        installer: &WindowsUpdateInstaller,
        install_dir: &Path,
        exe_name: &str,
    ) -> CoreResult<PreparedUpdatePlan> {
        let updates_dir = self.user_data_dir.join(UPDATES_STAGING_DIR);
        let temp_installer = updates_dir.join(format!(
            "download-setup-{version}-{task_seq}.exe.part"
        ));
        let final_installer = updates_dir.join(windows_installer_name(version));

        let urls = self.candidate_download_urls(primary_url, version, false);
        let stats = self
            .download_with_fallback(
                task_seq,
                version,
                &urls,
                &temp_installer,
                installer.size,
                cancelled,
            )
            .await?;

        self.transition_task_state(
            task_seq,
            DesktopInstallerState::Verifying {
                version: version.to_owned(),
            },
        );
        if stats.bytes_written != installer.size {
            let _ = tokio::fs::remove_file(&temp_installer).await;
            return Err(CoreError::internal(format!(
                "安装包大小校验失败（期望 {} 字节，实际 {} 字节）",
                installer.size, stats.bytes_written
            )));
        }
        if !stats.sha256.eq_ignore_ascii_case(&installer.sha256) {
            let _ = tokio::fs::remove_file(&temp_installer).await;
            return Err(CoreError::internal(
                "安装包 SHA-256 完整性校验未通过，已丢弃损坏文件",
            ));
        }

        if cancelled.load(Ordering::SeqCst) {
            let _ = tokio::fs::remove_file(&temp_installer).await;
            return Err(CoreError::invalid_input("已取消更新下载"));
        }

        self.transition_task_state(
            task_seq,
            DesktopInstallerState::Preparing {
                version: version.to_owned(),
            },
        );

        let temp_for_sig = temp_installer.clone();
        let current_exe_owned = self.current_exe.clone();
        let sig_res = tokio::task::spawn_blocking(move || {
            verify_windows_authenticode(current_exe_owned.as_deref(), &temp_for_sig)
        })
        .await
        .map_err(|err| CoreError::internal(format!("安装包签名检查异常：{err}")))?;

        let signed = match sig_res {
            Ok(s) => s,
            Err(err) => {
                let _ = tokio::fs::remove_file(&temp_installer).await;
                return Err(err);
            }
        };

        if final_installer.exists() {
            let _ = tokio::fs::remove_file(&final_installer).await;
        }
        tokio::fs::rename(&temp_installer, &final_installer)
            .await
            .map_err(|err| CoreError::store_io(format!("保存已校验安装包失败：{err}")))?;

        let target_exe = self
            .current_exe
            .clone()
            .unwrap_or_else(|| install_dir.join(exe_name));

        Ok(PreparedUpdatePlan::StagedNsisInstaller {
            version: version.to_owned(),
            installer_path: final_installer,
            expected_sha256: installer.sha256.clone(),
            target_exe,
            signed,
        })
    }

    fn candidate_download_urls(
        &self,
        primary_url: &str,
        version: &str,
        is_tar_bundle: bool,
    ) -> Vec<String> {
        let mut urls = vec![primary_url.to_owned()];
        let encoded_tag = format!("v{}", urlencoding::encode(version));
        let asset_name = if is_tar_bundle {
            poe2_contracts::windows_tauri_update_bundle_name(version)
        } else {
            windows_installer_name(version)
        };
        let github_fallback = format!(
            "https://github.com/{}/releases/download/{encoded_tag}/{asset_name}",
            self.repository
        );
        if github_fallback != primary_url {
            urls.push(github_fallback);
        }
        urls
    }

    async fn download_with_fallback(
        self: &Arc<Self>,
        task_seq: u64,
        version: &str,
        urls: &[String],
        dest_path: &Path,
        expected_total: u64,
        cancelled: &Arc<AtomicBool>,
    ) -> CoreResult<DownloadedBinaryStats> {
        let mut last_err: Option<CoreError> = None;
        for url in urls {
            if cancelled.load(Ordering::SeqCst) {
                return Err(CoreError::invalid_input("已取消更新下载"));
            }
            let started_ms = (self.now)();
            let last_emit_ms = StdMutex::new(0u64);
            let this_for_cb = Arc::clone(self);
            let version_for_cb = version.to_owned();

            let progress_cb: UpdateDownloadProgressCallback =
                Box::new(move |received, total_hint| {
                    let now_ms = (this_for_cb.now)();
                    let should_emit = {
                        let mut guard = last_emit_ms.lock().expect("progress clock");
                        let is_complete = total_hint > 0 && received >= total_hint;
                        if is_complete
                            || received == 0
                            || now_ms.saturating_sub(*guard) >= PROGRESS_REPORT_INTERVAL_MS
                        {
                            *guard = now_ms;
                            true
                        } else {
                            false
                        }
                    };
                    if should_emit {
                        let elapsed_sec =
                            (now_ms.saturating_sub(started_ms) as f64 / 1000.0).max(0.05);
                        let bps = if received == 0 {
                            0.0
                        } else {
                            (received as f64 / elapsed_sec).round()
                        };
                        this_for_cb.transition_task_state(
                            task_seq,
                            DesktopInstallerState::Downloading {
                                version: version_for_cb.clone(),
                                received,
                                total: total_hint,
                                bytes_per_second: bps,
                            },
                        );
                    }
                });

            match self
                .downloader
                .download_to_path(url, dest_path, expected_total, cancelled, progress_cb)
                .await
            {
                Ok(stats) => return Ok(stats),
                Err(err) => {
                    let _ = tokio::fs::remove_file(dest_path).await;
                    if cancelled.load(Ordering::SeqCst) {
                        return Err(err);
                    }
                    last_err = Some(err);
                }
            }
        }
        Err(last_err.unwrap_or_else(|| CoreError::internal("下载更新包失败，请稍后重试。")))
    }

    fn transition_task_state(&self, task_seq: u64, next: DesktopInstallerState) {
        let should_emit = {
            let mut inner = self.inner.lock().expect("desktop updater mutex");
            if inner.task_seq != task_seq {
                false
            } else {
                inner.installer = next.clone();
                true
            }
        };
        if should_emit {
            self.emit_state(next);
        }
    }

    fn set_state_unconditional(&self, next: DesktopInstallerState) {
        {
            let mut inner = self.inner.lock().expect("desktop updater mutex");
            inner.installer = next.clone();
        }
        self.emit_state(next);
    }

    fn emit_state(&self, state: DesktopInstallerState) {
        if let Some(ref cb) = self.on_state_change {
            cb(state);
        }
    }
}

struct AvailableRelease {
    version: String,
    download_url: String,
    installer: Option<WindowsUpdateInstaller>,
    bundle: Option<WindowsUpdateBundle>,
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::atomic::AtomicU64;

    use serde_json::json;

    use super::*;
    use crate::service::update_service::{
        UpdateFetchFuture, UpdateFetcher, UpdateHttpResponse, UpdateServiceOptions,
    };
    use crate::store::{create_tar_gz_buffer, sha256_hex, TarFileEntry};

    struct TempDirGuard {
        path: PathBuf,
    }

    impl TempDirGuard {
        fn new(label: &str) -> Self {
            static SEQ: AtomicU64 = AtomicU64::new(1);
            let id = SEQ.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "poe2-desktop-updater-test-{label}-{}-{id}",
                std::process::id()
            ));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).expect("create temp test dir");
            Self { path }
        }
    }

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    struct StaticReleaseFetcher {
        payload: StdMutex<String>,
    }

    impl StaticReleaseFetcher {
        fn new(payload: String) -> Self {
            Self {
                payload: StdMutex::new(payload),
            }
        }

        fn set_payload(&self, payload: String) {
            *self.payload.lock().expect("lock payload") = payload;
        }
    }

    impl UpdateFetcher for StaticReleaseFetcher {
        fn fetch_latest<'a>(&'a self, _url: &'a str) -> UpdateFetchFuture<'a> {
            let body = self.payload.lock().expect("lock payload").clone();
            Box::pin(async move { Ok(UpdateHttpResponse { status: 200, body }) })
        }
    }

    struct MockBinaryDownloader {
        blobs: StdMutex<HashMap<String, Vec<u8>>>,
        delay_ms: u64,
    }

    impl MockBinaryDownloader {
        fn new(entries: Vec<(String, Vec<u8>)>, delay_ms: u64) -> Self {
            Self {
                blobs: StdMutex::new(entries.into_iter().collect()),
                delay_ms,
            }
        }

        fn insert(&self, url: String, data: Vec<u8>) {
            self.blobs.lock().expect("lock blobs").insert(url, data);
        }
    }

    impl UpdateBinaryDownloader for MockBinaryDownloader {
        fn download_to_path<'a>(
            &'a self,
            url: &'a str,
            dest_path: &'a Path,
            expected_total: u64,
            cancelled: &'a AtomicBool,
            on_progress: UpdateDownloadProgressCallback,
        ) -> UpdateDownloadFuture<'a> {
            Box::pin(async move {
                let maybe_data = self.blobs.lock().expect("lock blobs").get(url).cloned();
                let Some(data) = maybe_data else {
                    return Err(CoreError::internal(format!("mock 404 for {url}")));
                };
                if let Some(parent) = dest_path.parent() {
                    tokio::fs::create_dir_all(parent).await.unwrap();
                }
                let mid = data.len() / 2;
                on_progress(0, expected_total);
                on_progress(mid as u64, expected_total);
                if self.delay_ms > 0 {
                    tokio::time::sleep(Duration::from_millis(self.delay_ms)).await;
                }
                if cancelled.load(Ordering::SeqCst) {
                    return Err(CoreError::invalid_input("已取消更新下载"));
                }
                tokio::fs::write(dest_path, &data).await.unwrap();
                on_progress(data.len() as u64, expected_total);
                Ok(DownloadedBinaryStats {
                    bytes_written: data.len() as u64,
                    sha256: sha256_hex(&data),
                })
            })
        }
    }

    struct RecordingRelauncher {
        plans: StdMutex<Vec<PreparedUpdatePlan>>,
    }

    impl RecordingRelauncher {
        fn new() -> Self {
            Self {
                plans: StdMutex::new(Vec::new()),
            }
        }
    }

    impl UpdateRelauncher for RecordingRelauncher {
        fn launch_after_exit(
            &self,
            plan: &PreparedUpdatePlan,
            _user_data_dir: &Path,
            _current_pid: u32,
        ) -> CoreResult<()> {
            self.plans.lock().expect("lock plans").push(plan.clone());
            Ok(())
        }
    }

    fn make_release_json(
        version: &str,
        setup_bytes: &[u8],
        bundle_bytes: Option<&[u8]>,
        tampered_bundle_sha: Option<&str>,
    ) -> String {
        let setup_sha = sha256_hex(setup_bytes);
        let setup_name = windows_installer_name(version);
        let mut assets = vec![json!({
            "name": setup_name,
            "state": "uploaded",
            "size": setup_bytes.len(),
            "digest": format!("sha256:{setup_sha}"),
        })];
        if let Some(bundle) = bundle_bytes {
            let b_sha = tampered_bundle_sha
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| sha256_hex(bundle));
            let b_name = poe2_contracts::windows_tauri_update_bundle_name(version);
            assets.push(json!({
                "name": b_name,
                "state": "uploaded",
                "size": bundle.len(),
                "digest": format!("sha256:{b_sha}"),
                "browser_download_url": format!("https://poe2-assets.kkjss.top/{b_name}"),
            }));
        }
        json!({
            "tag_name": format!("v{version}"),
            "draft": false,
            "prerelease": false,
            "body": format!("## PoE2 Copilot v{version}\n- 测试后台自动安装"),
            "download_url": format!("https://poe2-assets.kkjss.top/{setup_name}"),
            "release_url": format!("https://github.com/a8655099449/poe2-copilot/releases/tag/v{version}"),
            "assets": assets,
        })
        .to_string()
    }

    async fn wait_until_terminal(manager: &DesktopUpdateManager) -> DesktopInstallerState {
        for _ in 0..80 {
            let state = manager.installer_state();
            if matches!(
                state,
                DesktopInstallerState::Ready { .. }
                    | DesktopInstallerState::Error { .. }
                    | DesktopInstallerState::Idle
            ) {
                return state;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        manager.installer_state()
    }

    #[tokio::test]
    async fn in_place_tar_gz_background_install_consecutive_swap_and_restart_work() {
        let tmp = TempDirGuard::new("in-place");
        let user_data = tmp.path.join("user_data");
        let install_dir = tmp.path.join("install");
        fs::create_dir_all(install_dir.join("web")).unwrap();
        let live_exe = install_dir.join("poe2-copilot-desktop.exe");
        fs::write(&live_exe, b"exe-v0.1.20").unwrap();
        fs::write(install_dir.join("web/index.html"), "<html>v0.1.20</html>").unwrap();
        // 写入旧残留与上次错误，验证启动时自动清理与读取
        fs::write(install_dir.join("poe2-copilot-desktop.exe.old"), b"stale").unwrap();
        fs::create_dir_all(&user_data).unwrap();
        fs::write(user_data.join(UPDATE_INSTALL_ERROR_FILE), "权限不足").unwrap();

        let bundle_v21 = create_tar_gz_buffer(&[
            TarFileEntry::new("poe2-copilot-desktop.exe", b"exe-v0.1.21".to_vec()),
            TarFileEntry::new("web/index.html", b"<html>v0.1.21</html>".to_vec()),
            TarFileEntry::new("web/assets/app.js", b"console.log('0.1.21')".to_vec()),
        ])
        .unwrap();
        let setup_v21 = b"fake-nsis-setup-21".to_vec();

        let fetcher = Arc::new(StaticReleaseFetcher::new(make_release_json(
            "0.1.21",
            &setup_v21,
            Some(&bundle_v21),
            None,
        )));
        let mut upd_opts = UpdateServiceOptions::new("0.1.20", DEFAULT_RELEASE_REPOSITORY);
        upd_opts.fetcher = Some(fetcher.clone());
        let update_service = Arc::new(UpdateService::new(upd_opts).unwrap());

        let bundle_url_21 = "https://poe2-assets.kkjss.top/PoE2-Copilot-Update-0.1.21-x64.tar.gz".to_owned();
        let downloader = Arc::new(MockBinaryDownloader::new(
            vec![(bundle_url_21, bundle_v21.clone())],
            0,
        ));
        let relauncher = Arc::new(RecordingRelauncher::new());
        let quit_called = Arc::new(AtomicBool::new(false));
        let quit_flag = Arc::clone(&quit_called);
        let transitions = Arc::new(StdMutex::new(Vec::new()));
        let transitions_cb = Arc::clone(&transitions);

        let mut mgr_opts = DesktopUpdaterOptions::new(user_data.clone(), update_service);
        mgr_opts.target_install_dir = Some(install_dir.clone());
        mgr_opts.current_exe = Some(live_exe.clone());
        mgr_opts.downloader = Some(downloader.clone());
        mgr_opts.relauncher = Some(relauncher.clone());
        mgr_opts.on_state_change = Some(Arc::new(move |st| {
            transitions_cb.lock().expect("lock transitions").push(st);
        }));
        mgr_opts.on_quit_requested = Some(Arc::new(move || {
            quit_flag.store(true, Ordering::SeqCst);
        }));

        let manager = DesktopUpdateManager::new(mgr_opts).unwrap();
        assert!(!install_dir.join("poe2-copilot-desktop.exe.old").exists());
        assert_eq!(
            manager.installer_state(),
            DesktopInstallerState::Error {
                message: "上次更新未完成：权限不足".to_owned()
            }
        );

        // Skip v0.1.19 persists
        let skip_res = manager.skip_version("0.1.19");
        assert!(skip_res.ok);
        assert_eq!(skip_res.data.unwrap().skipped_versions, vec!["0.1.19"]);

        // Start background download & install for v0.1.21
        let start_res = manager.start_download("0.1.21").await;
        assert!(start_res.ok);
        let final_state = wait_until_terminal(&manager).await;
        assert_eq!(
            final_state,
            DesktopInstallerState::Ready {
                version: "0.1.21".to_owned(),
                signed: false,
            }
        );

        // Verify files in install_dir were ALREADY replaced in background!
        assert_eq!(fs::read(&live_exe).unwrap(), b"exe-v0.1.21");
        assert_eq!(
            fs::read_to_string(install_dir.join("web/index.html")).unwrap(),
            "<html>v0.1.21</html>"
        );
        assert_eq!(
            fs::read_to_string(install_dir.join("web/assets/app.js")).unwrap(),
            "console.log('0.1.21')"
        );

        // Consecutive update in same session (v0.1.22 published before user restarted)
        let bundle_v22 = create_tar_gz_buffer(&[
            TarFileEntry::new("poe2-copilot-desktop.exe", b"exe-v0.1.22".to_vec()),
            TarFileEntry::new("web/index.html", b"<html>v0.1.22</html>".to_vec()),
        ])
        .unwrap();
        fetcher.set_payload(make_release_json(
            "0.1.22",
            b"setup-22",
            Some(&bundle_v22),
            None,
        ));
        downloader.insert(
            "https://poe2-assets.kkjss.top/PoE2-Copilot-Update-0.1.22-x64.tar.gz".to_owned(),
            bundle_v22,
        );
        assert!(manager.start_download("0.1.22").await.ok);
        let ready_22 = wait_until_terminal(&manager).await;
        assert_eq!(
            ready_22,
            DesktopInstallerState::Ready {
                version: "0.1.22".to_owned(),
                signed: false,
            }
        );
        assert_eq!(fs::read(&live_exe).unwrap(), b"exe-v0.1.22");

        // Install & Restart launches prepared plan and triggers quit callback
        let inst_res = manager.install_and_restart("0.1.22").await;
        assert!(inst_res.ok);
        assert_eq!(
            inst_res.data.unwrap().installer,
            DesktopInstallerState::Installing {
                version: "0.1.22".to_owned()
            }
        );
        let recorded = relauncher.plans.lock().expect("plans").clone();
        assert_eq!(recorded.len(), 1);
        assert_eq!(recorded[0].version(), "0.1.22");
        tokio::time::sleep(Duration::from_millis(220)).await;
        assert!(quit_called.load(Ordering::SeqCst));
    }

    #[tokio::test]
    async fn tampered_sha256_is_rejected_and_leaves_install_dir_untouched() {
        let tmp = TempDirGuard::new("sha-mismatch");
        let user_data = tmp.path.join("user_data");
        let install_dir = tmp.path.join("install");
        fs::create_dir_all(install_dir.join("web")).unwrap();
        let live_exe = install_dir.join("poe2-copilot-desktop.exe");
        fs::write(&live_exe, b"original-exe").unwrap();
        fs::write(install_dir.join("web/index.html"), "original-web").unwrap();

        let bundle = create_tar_gz_buffer(&[
            TarFileEntry::new("poe2-copilot-desktop.exe", b"tampered-exe".to_vec()),
            TarFileEntry::new("web/index.html", b"tampered-web".to_vec()),
        ])
        .unwrap();
        let bad_sha = "f".repeat(64);
        let fetcher = Arc::new(StaticReleaseFetcher::new(make_release_json(
            "0.1.21",
            b"setup",
            Some(&bundle),
            Some(&bad_sha),
        )));
        let mut upd_opts = UpdateServiceOptions::new("0.1.20", DEFAULT_RELEASE_REPOSITORY);
        upd_opts.fetcher = Some(fetcher);
        let update_service = Arc::new(UpdateService::new(upd_opts).unwrap());

        let downloader = Arc::new(MockBinaryDownloader::new(
            vec![(
                "https://poe2-assets.kkjss.top/PoE2-Copilot-Update-0.1.21-x64.tar.gz".to_owned(),
                bundle,
            )],
            0,
        ));
        let mut mgr_opts = DesktopUpdaterOptions::new(user_data, update_service);
        mgr_opts.target_install_dir = Some(install_dir.clone());
        mgr_opts.current_exe = Some(live_exe.clone());
        mgr_opts.downloader = Some(downloader);
        mgr_opts.relauncher = Some(Arc::new(RecordingRelauncher::new()));
        mgr_opts.on_quit_requested = Some(Arc::new(|| {}));

        let manager = DesktopUpdateManager::new(mgr_opts).unwrap();
        assert!(manager.start_download("0.1.21").await.ok);
        let terminal = wait_until_terminal(&manager).await;
        match terminal {
            DesktopInstallerState::Error { message } => {
                assert!(message.contains("SHA-256"));
            }
            other => panic!("expected Error state, got {other:?}"),
        }
        assert_eq!(fs::read(&live_exe).unwrap(), b"original-exe");
        assert_eq!(
            fs::read_to_string(install_dir.join("web/index.html")).unwrap(),
            "original-web"
        );
    }

    #[tokio::test]
    async fn cancel_download_resets_state_to_idle() {
        let tmp = TempDirGuard::new("cancel");
        let user_data = tmp.path.join("user_data");
        let install_dir = tmp.path.join("install");
        fs::create_dir_all(&install_dir).unwrap();

        let setup_bytes = b"slow-installer-binary".to_vec();
        let fetcher = Arc::new(StaticReleaseFetcher::new(make_release_json(
            "0.1.21",
            &setup_bytes,
            None,
            None,
        )));
        let mut upd_opts = UpdateServiceOptions::new("0.1.20", DEFAULT_RELEASE_REPOSITORY);
        upd_opts.fetcher = Some(fetcher);
        let update_service = Arc::new(UpdateService::new(upd_opts).unwrap());

        let downloader = Arc::new(MockBinaryDownloader::new(
            vec![(
                "https://poe2-assets.kkjss.top/PoE2-Copilot-Setup-0.1.21-x64.exe".to_owned(),
                setup_bytes,
            )],
            250,
        ));
        let mut mgr_opts = DesktopUpdaterOptions::new(user_data, update_service);
        mgr_opts.target_install_dir = Some(install_dir);
        mgr_opts.downloader = Some(downloader);
        mgr_opts.relauncher = Some(Arc::new(RecordingRelauncher::new()));
        mgr_opts.on_quit_requested = Some(Arc::new(|| {}));

        let manager = DesktopUpdateManager::new(mgr_opts).unwrap();
        assert!(manager.start_download("0.1.21").await.ok);
        tokio::time::sleep(Duration::from_millis(40)).await;
        let cancel_res = manager.cancel_download().await;
        assert!(cancel_res.ok);
        assert_eq!(cancel_res.data.unwrap().installer, DesktopInstallerState::Idle);
    }
}
