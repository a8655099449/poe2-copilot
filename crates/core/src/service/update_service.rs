use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use poe2_contracts::{
    err_result, ok_result, windows_installer_name, windows_tauri_update_bundle_name,
    windows_update_bundle_name, DesktopUpdate, ErrorCode, ToolMetaInput, ToolMetaSource,
    ToolResult, WindowsUpdateBundle, WindowsUpdateInstaller, DESKTOP_UPDATE_POLL_INTERVAL_MS,
};
use regex::Regex;
use reqwest::redirect;
use serde::Deserialize;
use tokio::sync::Mutex;

use crate::errors::{build_tool_error, CoreError, CoreResult};
use crate::util::epoch_millis_now;

pub const DEFAULT_RELEASE_REPOSITORY: &str = "a8655099449/poe2-copilot";
pub const DEFAULT_UPDATE_MANIFEST_URL: &str = "https://poe2-assets.kkjss.top/latest.json";

pub type UpdateFetchFuture<'a> =
    Pin<Box<dyn Future<Output = Result<UpdateHttpResponse, String>> + Send + 'a>>;

#[derive(Debug, Clone)]
pub struct UpdateHttpResponse {
    pub status: u16,
    pub body: String,
}

pub trait UpdateFetcher: Send + Sync {
    fn fetch_latest<'a>(&'a self, url: &'a str) -> UpdateFetchFuture<'a>;
}

pub struct ReqwestUpdateFetcher {
    client: reqwest::Client,
}

impl ReqwestUpdateFetcher {
    pub fn new() -> CoreResult<Self> {
        let client = reqwest::Client::builder()
            .redirect(redirect::Policy::none())
            .timeout(Duration::from_millis(5_000))
            .build()
            .map_err(|err| CoreError::internal(format!("创建更新检测 HTTP 客户端失败：{err}")))?;
        Ok(Self { client })
    }
}

impl UpdateFetcher for ReqwestUpdateFetcher {
    fn fetch_latest<'a>(&'a self, url: &'a str) -> UpdateFetchFuture<'a> {
        Box::pin(async move {
            let response = self
                .client
                .get(url)
                .header("accept", "application/vnd.github+json")
                .header("user-agent", "poe2-copilot")
                .send()
                .await
                .map_err(|err| err.to_string())?;
            let status = response.status().as_u16();
            let body = if status == 200 {
                response.text().await.map_err(|err| err.to_string())?
            } else {
                String::new()
            };
            Ok(UpdateHttpResponse { status, body })
        })
    }
}

fn version_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^\d+\.\d+\.\d+$").expect("valid version regex"))
}

fn repository_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$").expect("valid repository regex")
    })
}

fn sha256_digest_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^sha256:([a-f0-9]{64})$").expect("valid digest regex"))
}

pub fn validate_release_version(version: &str) -> CoreResult<String> {
    if version_re().is_match(version) {
        Ok(version.to_owned())
    } else {
        Err(CoreError::invalid_input(format!(
            "无效的版本号格式：{version}"
        )))
    }
}

pub fn validate_release_repository(repository: &str) -> CoreResult<String> {
    if repository_re().is_match(repository) {
        Ok(repository.to_owned())
    } else {
        Err(CoreError::invalid_input(format!(
            "无效的 GitHub 发行仓库：{repository}"
        )))
    }
}

fn is_newer(latest: &str, current: &str) -> bool {
    let installed: Vec<u128> = current
        .split('.')
        .map(|s| s.parse::<u128>().unwrap_or(0))
        .collect();
    for (index, segment_raw) in latest.split('.').enumerate() {
        let segment = segment_raw.parse::<u128>().unwrap_or(0);
        let base = installed.get(index).copied().unwrap_or(0);
        if segment != base {
            return segment > base;
        }
    }
    false
}

#[derive(Debug, Deserialize)]
struct GithubReleaseAsset {
    name: String,
    state: String,
    #[serde(default)]
    size: Option<serde_json::Value>,
    #[serde(default)]
    digest: Option<String>,
    #[serde(default)]
    browser_download_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubReleasePayload {
    tag_name: String,
    body: Option<String>,
    draft: bool,
    prerelease: bool,
    #[serde(default)]
    download_url: Option<String>,
    #[serde(default)]
    release_url: Option<String>,
    assets: Vec<GithubReleaseAsset>,
}

fn parse_verified_asset(asset: &GithubReleaseAsset) -> Option<WindowsUpdateInstaller> {
    let size = asset.size.as_ref()?.as_u64().filter(|&s| s > 0)?;
    let digest = asset.digest.as_deref()?;
    let sha256 = sha256_digest_re()
        .captures(digest)?
        .get(1)?
        .as_str()
        .to_owned();
    Some(WindowsUpdateInstaller { size, sha256 })
}

fn resolve_bundle_download_url(
    bundle_name: &str,
    asset_download_url: Option<&str>,
    installer_download_url: Option<&str>,
    installer_name: &str,
    repository: &str,
    encoded_tag: &str,
) -> String {
    if let Some(url) = asset_download_url.filter(|s| s.starts_with("https://")) {
        return url.to_owned();
    }
    if let Some(inst_url) = installer_download_url.filter(|s| s.starts_with("https://")) {
        let suffix = format!("/{installer_name}");
        if let Some(prefix) = inst_url.strip_suffix(&suffix) {
            if prefix.starts_with("https://") {
                return format!("{prefix}/{bundle_name}");
            }
        }
    }
    format!("https://github.com/{repository}/releases/download/{encoded_tag}/{bundle_name}")
}

pub struct UpdateServiceOptions {
    pub version: String,
    pub repository: String,
    pub fetcher: Option<Arc<dyn UpdateFetcher>>,
    pub now: Option<Arc<dyn Fn() -> u64 + Send + Sync>>,
}

impl UpdateServiceOptions {
    pub fn new(version: impl Into<String>, repository: impl Into<String>) -> Self {
        Self {
            version: version.into(),
            repository: repository.into(),
            fetcher: None,
            now: None,
        }
    }
}

struct CachedUpdate {
    data: DesktopUpdate,
    checked_at: u64,
    truncated: bool,
}

pub struct UpdateService {
    current_version: String,
    repository: String,
    fetcher: Arc<dyn UpdateFetcher>,
    now: Arc<dyn Fn() -> u64 + Send + Sync>,
    cache: Mutex<Option<CachedUpdate>>,
}

impl UpdateService {
    pub fn new(options: UpdateServiceOptions) -> CoreResult<Self> {
        let current_version = validate_release_version(&options.version)?;
        let repository = validate_release_repository(&options.repository)?;
        let fetcher = match options.fetcher {
            Some(f) => f,
            None => Arc::new(ReqwestUpdateFetcher::new()?),
        };
        let now = options.now.unwrap_or_else(|| Arc::new(epoch_millis_now));
        Ok(Self {
            current_version,
            repository,
            fetcher,
            now,
            cache: Mutex::new(None),
        })
    }

    pub async fn check(&self, refresh: bool) -> ToolResult<DesktopUpdate> {
        let mut cache_guard = self.cache.lock().await;
        let started = (self.now)();
        if !refresh {
            if let Some(ref cached) = *cache_guard {
                if started.saturating_sub(cached.checked_at) < DESKTOP_UPDATE_POLL_INTERVAL_MS {
                    let mut meta = ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0);
                    meta.truncated = Some(cached.truncated);
                    return ok_result(cached.data.clone(), meta, None);
                }
            }
        }

        let github_url = format!(
            "https://api.github.com/repos/{}/releases/latest",
            self.repository
        );
        let primary_url = std::env::var("POE2_UPDATE_MANIFEST_URL")
            .ok()
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                if self.repository == DEFAULT_RELEASE_REPOSITORY {
                    DEFAULT_UPDATE_MANIFEST_URL.to_owned()
                } else {
                    github_url.clone()
                }
            });
        let mut candidates = vec![primary_url.clone()];
        if primary_url != github_url {
            candidates.push(github_url);
        }

        let mut last_result: Option<Result<(DesktopUpdate, bool), ()>> = None;
        for url in &candidates {
            match self.fetch_and_parse(url).await {
                Ok((DesktopUpdate::Unpublished { .. }, _))
                    if candidates.len() > 1 && url == &primary_url =>
                {
                    last_result = Some(Ok((
                        DesktopUpdate::Unpublished {
                            current_version: self.current_version.clone(),
                        },
                        false,
                    )));
                }
                Ok(ok) => {
                    last_result = Some(Ok(ok));
                    break;
                }
                Err(()) => {
                    last_result = Some(Err(()));
                }
            }
        }
        match last_result.unwrap_or(Err(())) {
            Ok((data, truncated)) => {
                let checked_at = (self.now)();
                *cache_guard = Some(CachedUpdate {
                    data: data.clone(),
                    checked_at,
                    truncated,
                });
                let mut meta = ToolMetaInput::new(
                    ToolMetaSource::LocalStore,
                    checked_at.saturating_sub(started) as f64,
                );
                meta.truncated = Some(truncated);
                ok_result(data, meta, None)
            }
            Err(()) => err_result(
                build_tool_error(
                    ErrorCode::InternalError,
                    "暂时无法读取 GitHub 公开发行版本，请稍后重试。",
                ),
                ToolMetaInput::new(
                    ToolMetaSource::LocalStore,
                    (self.now)().saturating_sub(started) as f64,
                ),
            ),
        }
    }

    async fn fetch_and_parse(&self, url: &str) -> Result<(DesktopUpdate, bool), ()> {
        let response = self.fetcher.fetch_latest(url).await.map_err(|_| ())?;
        if response.status == 404 {
            return Ok((
                DesktopUpdate::Unpublished {
                    current_version: self.current_version.clone(),
                },
                false,
            ));
        }
        if !(200..300).contains(&response.status) {
            return Err(());
        }

        let release: GithubReleasePayload =
            serde_json::from_str(&response.body).map_err(|_| ())?;
        if release.draft || release.prerelease {
            return Err(());
        }

        let latest_raw = release
            .tag_name
            .strip_prefix('v')
            .unwrap_or(&release.tag_name);
        let latest_version = validate_release_version(latest_raw).map_err(|_| ())?;

        if !is_newer(&latest_version, &self.current_version) {
            return Ok((
                DesktopUpdate::Current {
                    current_version: self.current_version.clone(),
                    latest_version,
                },
                false,
            ));
        }

        let installer_name = windows_installer_name(&latest_version);
        let installer_asset = release
            .assets
            .iter()
            .find(|item| item.name == installer_name && item.state == "uploaded")
            .ok_or(())?;
        let installer = parse_verified_asset(installer_asset);

        let tauri_bundle_name = windows_tauri_update_bundle_name(&latest_version);
        let legacy_bundle_name = windows_update_bundle_name(&latest_version);
        let releases = format!("https://github.com/{}/releases", self.repository);
        let tag = urlencoding::encode(&release.tag_name);
        let bundle = release
            .assets
            .iter()
            .find(|item| item.name == tauri_bundle_name && item.state == "uploaded")
            .or_else(|| {
                release
                    .assets
                    .iter()
                    .find(|item| item.name == legacy_bundle_name && item.state == "uploaded")
            })
            .and_then(|asset| {
                let verified = parse_verified_asset(asset)?;
                let url = resolve_bundle_download_url(
                    &asset.name,
                    asset.browser_download_url.as_deref(),
                    release.download_url.as_deref(),
                    &installer_name,
                    &self.repository,
                    &tag,
                );
                Some(WindowsUpdateBundle {
                    size: verified.size,
                    sha256: verified.sha256,
                    url,
                })
            });
        let body = release.body.unwrap_or_default();
        let body_chars = body.chars().count();
        let truncated = body_chars > 4000;
        let notes: String = if truncated {
            body.chars().take(4000).collect()
        } else {
            body
        };

        let release_url = release
            .release_url
            .filter(|s| s.starts_with("https://"))
            .unwrap_or_else(|| format!("{releases}/tag/{tag}"));
        let download_url = release
            .download_url
            .filter(|s| s.starts_with("https://"))
            .unwrap_or_else(|| format!("{releases}/download/{tag}/{installer_name}"));

        Ok((
            DesktopUpdate::Available {
                current_version: self.current_version.clone(),
                latest_version,
                release_url,
                download_url,
                notes,
                installer,
                bundle,
            },
            truncated,
        ))
    }
}
