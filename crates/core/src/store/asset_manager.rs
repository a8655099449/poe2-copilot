use std::collections::BTreeMap;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex};

use poe2_contracts::{
    asset_pack_catalog, AssetManifest, AssetPackId, AssetPackManifestEntry, AssetPackSource,
    AssetPackState, AssetPackStatus, AssetStatusOutput,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::Mutex;

use crate::errors::{CoreError, CoreResult};
use crate::store::tar_archive::extract_tar_gz_buffer;
use crate::util::{epoch_millis_now, iso_timestamp_from_epoch_ms};

const DEFAULT_RELEASE_REPO: &str = "a8655099449/poe2-copilot";
const DEFAULT_ASSET_BASE_URL: &str = "https://poe2-assets.kkjss.top";

#[derive(Debug, Clone, Default)]
pub struct BundledPacksProbe {
    pub has_bundled_dict: bool,
    pub has_bundled_pob2: bool,
    pub has_bundled_tree: bool,
    pub has_bundled_icons: bool,
}

#[derive(Debug, Clone)]
pub struct AssetFetchResponse {
    pub status: u16,
    pub content_length: Option<u64>,
    pub body: Vec<u8>,
}

pub type AssetFetchFuture<'a> =
    Pin<Box<dyn Future<Output = Result<AssetFetchResponse, String>> + Send + 'a>>;

pub trait AssetFetcher: Send + Sync {
    fn fetch<'a>(
        &'a self,
        url: &'a str,
        headers: &'a BTreeMap<String, String>,
    ) -> AssetFetchFuture<'a>;
}

pub struct ReqwestAssetFetcher {
    client: reqwest::Client,
}

impl ReqwestAssetFetcher {
    pub fn new() -> CoreResult<Self> {
        let client = reqwest::Client::builder()
            .user_agent("poe2-copilot-assets/0.1.16")
            .build()
            .map_err(|err| CoreError::internal(format!("初始化 HTTP 客户端失败：{err}")))?;
        Ok(Self { client })
    }
}

impl AssetFetcher for ReqwestAssetFetcher {
    fn fetch<'a>(
        &'a self,
        url: &'a str,
        headers: &'a BTreeMap<String, String>,
    ) -> AssetFetchFuture<'a> {
        Box::pin(async move {
            let mut req = self.client.get(url);
            for (k, v) in headers {
                req = req.header(k.as_str(), v.as_str());
            }
            let resp = req.send().await.map_err(|err| err.to_string())?;
            let status = resp.status().as_u16();
            let content_length = resp
                .headers()
                .get(reqwest::header::CONTENT_LENGTH)
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.parse::<u64>().ok());
            let bytes = resp.bytes().await.map_err(|err| err.to_string())?;
            Ok(AssetFetchResponse {
                status,
                content_length,
                body: bytes.to_vec(),
            })
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InstalledPackRecord {
    pack_id: AssetPackId,
    version: String,
    source: AssetPackSource,
    sha256: String,
    size_bytes: u64,
    installed_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InstalledStateFile {
    schema_version: String,
    #[serde(default)]
    packs: BTreeMap<AssetPackId, InstalledPackRecord>,
}

#[derive(Debug, Clone)]
struct ActiveDownloadState {
    state: AssetPackState,
    version: Option<String>,
    received_bytes: u64,
    total_bytes: u64,
    progress_pct: f64,
    bytes_per_second: f64,
    error: Option<String>,
    cancelled: Arc<AtomicBool>,
}

#[derive(Debug, Clone, Default)]
pub struct ImportArchiveOptions {
    pub expected_sha256: Option<String>,
    pub version: Option<String>,
}

pub type ProgressCallback = Arc<dyn Fn(AssetPackStatus) + Send + Sync>;

pub struct AssetManagerOptions {
    pub data_dir: PathBuf,
    pub manifest_url: Option<Option<String>>,
    pub mirror_base_url: Option<String>,
    pub fetcher: Option<Arc<dyn AssetFetcher>>,
    pub now_ms: Option<Arc<dyn Fn() -> u64 + Send + Sync>>,
    pub probe_bundled: Option<Arc<dyn Fn() -> BundledPacksProbe + Send + Sync>>,
    pub on_progress: Option<ProgressCallback>,
}

impl AssetManagerOptions {
    pub fn new(data_dir: impl AsRef<Path>) -> Self {
        Self {
            data_dir: data_dir.as_ref().to_path_buf(),
            manifest_url: None,
            mirror_base_url: None,
            fetcher: None,
            now_ms: None,
            probe_bundled: None,
            on_progress: None,
        }
    }
}

fn default_manifest_url() -> String {
    if let Ok(override_url) = std::env::var("POE2_ASSET_MANIFEST_URL") {
        let trimmed = override_url.trim();
        if !trimmed.is_empty() {
            return trimmed.to_owned();
        }
    }
    format!("{DEFAULT_ASSET_BASE_URL}/asset-manifest.json")
}

fn fallback_manifest_url() -> String {
    format!("https://github.com/{DEFAULT_RELEASE_REPO}/releases/latest/download/asset-manifest.json")
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for byte in digest {
        use std::fmt::Write;
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

fn candidate_urls(entry: &AssetPackManifestEntry, mirror_base: Option<&str>) -> Vec<String> {
    let mut urls = Vec::new();
    if let Some(base) = mirror_base {
        if let Some(file_name) = entry.url.rsplit('/').next() {
            if !file_name.is_empty() {
                urls.push(format!("{}/{file_name}", base.trim_end_matches('/')));
            }
        }
    }
    urls.push(entry.url.clone());
    if let Some(mirrors) = &entry.mirror_urls {
        for mirror in mirrors {
            if !urls.contains(mirror) {
                urls.push(mirror.clone());
            }
        }
    }
    urls
}

pub struct AssetManager {
    assets_root: PathBuf,
    staging_dir: PathBuf,
    state_file_path: PathBuf,
    default_manifest: Option<String>,
    mirror_base_url: Option<String>,
    fetcher: Arc<dyn AssetFetcher>,
    now_ms: Arc<dyn Fn() -> u64 + Send + Sync>,
    probe_bundled: Arc<dyn Fn() -> BundledPacksProbe + Send + Sync>,
    progress_listeners: StdMutex<Vec<ProgressCallback>>,
    runtime_states: StdMutex<BTreeMap<AssetPackId, ActiveDownloadState>>,
    cached_manifest: StdMutex<Option<AssetManifest>>,
    pack_locks: [Mutex<()>; 4],
}

impl AssetManager {
    pub fn new(options: AssetManagerOptions) -> CoreResult<Self> {
        let assets_root = options.data_dir.join("assets");
        let staging_dir = assets_root.join(".staging");
        let state_file_path = assets_root.join("installed-packs.json");
        let default_manifest = match options.manifest_url {
            Some(explicit) => explicit,
            None => Some(default_manifest_url()),
        };
        let mirror_base_url = options.mirror_base_url.or_else(|| {
            std::env::var("POE2_ASSET_MIRROR_BASE")
                .ok()
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty())
        });
        let fetcher: Arc<dyn AssetFetcher> = match options.fetcher {
            Some(f) => f,
            None => Arc::new(ReqwestAssetFetcher::new()?),
        };
        let now_ms = options
            .now_ms
            .unwrap_or_else(|| Arc::new(epoch_millis_now));
        let probe_bundled = options
            .probe_bundled
            .unwrap_or_else(|| Arc::new(BundledPacksProbe::default));
        let mut listeners = Vec::new();
        if let Some(cb) = options.on_progress {
            listeners.push(cb);
        }

        Ok(Self {
            assets_root,
            staging_dir,
            state_file_path,
            default_manifest,
            mirror_base_url,
            fetcher,
            now_ms,
            probe_bundled,
            progress_listeners: StdMutex::new(listeners),
            runtime_states: StdMutex::new(BTreeMap::new()),
            cached_manifest: StdMutex::new(None),
            pack_locks: [
                Mutex::new(()),
                Mutex::new(()),
                Mutex::new(()),
                Mutex::new(()),
            ],
        })
    }

    pub fn assets_root(&self) -> &Path {
        &self.assets_root
    }

    pub fn add_progress_listener(&self, listener: ProgressCallback) {
        if let Ok(mut list) = self.progress_listeners.lock() {
            list.push(listener);
        }
    }

    fn emit_progress(&self, status: AssetPackStatus) {
        let listeners = self
            .progress_listeners
            .lock()
            .map(|l| l.clone())
            .unwrap_or_default();
        for cb in listeners {
            cb(status.clone());
        }
    }

    fn pack_lock(&self, pack_id: AssetPackId) -> &Mutex<()> {
        match pack_id {
            AssetPackId::PackDict => &self.pack_locks[0],
            AssetPackId::PackPob2 => &self.pack_locks[1],
            AssetPackId::PackTree => &self.pack_locks[2],
            AssetPackId::PackIcons => &self.pack_locks[3],
        }
    }

    async fn read_installed_records(&self) -> BTreeMap<AssetPackId, InstalledPackRecord> {
        let Ok(raw) = tokio::fs::read_to_string(&self.state_file_path).await else {
            return BTreeMap::new();
        };
        serde_json::from_str::<InstalledStateFile>(&raw)
            .map(|f| f.packs)
            .unwrap_or_default()
    }

    async fn write_installed_record(&self, record: InstalledPackRecord) -> CoreResult<()> {
        tokio::fs::create_dir_all(&self.assets_root)
            .await
            .map_err(|err| CoreError::store_io(format!("创建 assets 目录失败：{err}")))?;
        let mut packs = self.read_installed_records().await;
        packs.insert(record.pack_id, record);
        let payload = InstalledStateFile {
            schema_version: "1.0".to_owned(),
            packs,
        };
        let mut json = serde_json::to_string_pretty(&payload)
            .map_err(|err| CoreError::store_io(format!("序列化 installed-packs.json 失败：{err}")))?;
        json.push('\n');
        let temp = self
            .state_file_path
            .with_extension(format!("json.{}.tmp", (self.now_ms)()));
        tokio::fs::write(&temp, json.as_bytes())
            .await
            .map_err(|err| CoreError::store_io(format!("写入 installed-packs 临时文件失败：{err}")))?;
        tokio::fs::rename(&temp, &self.state_file_path)
            .await
            .map_err(|err| CoreError::store_io(format!("切换 installed-packs.json 失败：{err}")))
    }

    fn is_bundled_available(pack_id: AssetPackId, probe: &BundledPacksProbe) -> bool {
        match pack_id {
            AssetPackId::PackDict => probe.has_bundled_dict,
            AssetPackId::PackPob2 => probe.has_bundled_pob2,
            AssetPackId::PackTree => probe.has_bundled_tree,
            AssetPackId::PackIcons => probe.has_bundled_icons,
        }
    }

    fn build_pack_status(
        &self,
        pack_id: AssetPackId,
        installed: Option<&InstalledPackRecord>,
        manifest_entry: Option<&AssetPackManifestEntry>,
        probe: &BundledPacksProbe,
    ) -> AssetPackStatus {
        let catalog = asset_pack_catalog(pack_id);
        let extract_path = self.assets_root.join(catalog.extract_dir);
        let has_extracted_dir = installed.is_some() && extract_path.exists();
        let bundled = Self::is_bundled_available(pack_id, probe);
        let active = self
            .runtime_states
            .lock()
            .ok()
            .and_then(|map| map.get(&pack_id).cloned());

        let estimated_size_bytes = manifest_entry
            .map(|m| m.size)
            .unwrap_or(catalog.estimated_size_bytes);
        let latest_version = manifest_entry
            .map(|m| m.version.clone())
            .or_else(|| installed.map(|i| i.version.clone()));

        let fallback_source = if has_extracted_dir {
            installed.map_or(AssetPackSource::None, |i| i.source)
        } else if bundled {
            AssetPackSource::Bundled
        } else {
            AssetPackSource::None
        };

        if let Some(act) = &active {
            if matches!(act.state, AssetPackState::Downloading | AssetPackState::Verifying) {
                return AssetPackStatus {
                    pack_id,
                    title: catalog.title.to_owned(),
                    description: catalog.description.to_owned(),
                    state: act.state,
                    source: fallback_source,
                    version: act.version.clone().or(latest_version),
                    installed_version: if has_extracted_dir {
                        installed.map(|i| i.version.clone())
                    } else {
                        None
                    },
                    extract_dir: catalog.extract_dir.to_owned(),
                    estimated_size_bytes,
                    received_bytes: act.received_bytes,
                    total_bytes: if act.total_bytes > 0 {
                        act.total_bytes
                    } else {
                        estimated_size_bytes
                    },
                    progress_pct: act.progress_pct,
                    bytes_per_second: act.bytes_per_second,
                    sha256: manifest_entry
                        .map(|m| m.sha256.clone())
                        .or_else(|| has_extracted_dir.then(|| installed.map(|i| i.sha256.clone())).flatten()),
                    installed_at: if has_extracted_dir {
                        installed.map(|i| i.installed_at.clone())
                    } else {
                        None
                    },
                    error: None,
                };
            }
            if act.state == AssetPackState::Error {
                return AssetPackStatus {
                    pack_id,
                    title: catalog.title.to_owned(),
                    description: catalog.description.to_owned(),
                    state: AssetPackState::Error,
                    source: fallback_source,
                    version: act.version.clone().or(latest_version),
                    installed_version: if has_extracted_dir {
                        installed.map(|i| i.version.clone())
                    } else {
                        None
                    },
                    extract_dir: catalog.extract_dir.to_owned(),
                    estimated_size_bytes,
                    received_bytes: act.received_bytes,
                    total_bytes: if act.total_bytes > 0 {
                        act.total_bytes
                    } else {
                        estimated_size_bytes
                    },
                    progress_pct: act.progress_pct,
                    bytes_per_second: 0.0,
                    sha256: manifest_entry
                        .map(|m| m.sha256.clone())
                        .or_else(|| has_extracted_dir.then(|| installed.map(|i| i.sha256.clone())).flatten()),
                    installed_at: if has_extracted_dir {
                        installed.map(|i| i.installed_at.clone())
                    } else {
                        None
                    },
                    error: act.error.clone(),
                };
            }
        }

        if let (true, Some(inst)) = (has_extracted_dir, installed) {
            return AssetPackStatus {
                pack_id,
                title: catalog.title.to_owned(),
                description: catalog.description.to_owned(),
                state: AssetPackState::Installed,
                source: inst.source,
                version: latest_version,
                installed_version: Some(inst.version.clone()),
                extract_dir: catalog.extract_dir.to_owned(),
                estimated_size_bytes,
                received_bytes: inst.size_bytes,
                total_bytes: inst.size_bytes,
                progress_pct: 100.0,
                bytes_per_second: 0.0,
                sha256: Some(inst.sha256.clone()),
                installed_at: Some(inst.installed_at.clone()),
                error: None,
            };
        }

        AssetPackStatus {
            pack_id,
            title: catalog.title.to_owned(),
            description: catalog.description.to_owned(),
            state: if bundled {
                AssetPackState::Installed
            } else {
                AssetPackState::NotInstalled
            },
            source: if bundled {
                AssetPackSource::Bundled
            } else {
                AssetPackSource::None
            },
            version: latest_version,
            installed_version: bundled.then(|| "bundled".to_owned()),
            extract_dir: catalog.extract_dir.to_owned(),
            estimated_size_bytes,
            received_bytes: 0,
            total_bytes: estimated_size_bytes,
            progress_pct: if bundled { 100.0 } else { 0.0 },
            bytes_per_second: 0.0,
            sha256: manifest_entry.map(|m| m.sha256.clone()),
            installed_at: None,
            error: None,
        }
    }

    pub async fn get_status(&self) -> AssetStatusOutput {
        let installed = self.read_installed_records().await;
        let probe = (self.probe_bundled)();
        let manifest_map: BTreeMap<AssetPackId, AssetPackManifestEntry> = self
            .cached_manifest
            .lock()
            .ok()
            .and_then(|c| c.clone())
            .map(|m| m.packs.into_iter().map(|e| (e.pack_id, e)).collect())
            .unwrap_or_default();

        let packs = AssetPackId::ALL
            .into_iter()
            .map(|pack_id| {
                self.build_pack_status(
                    pack_id,
                    installed.get(&pack_id),
                    manifest_map.get(&pack_id),
                    &probe,
                )
            })
            .collect();

        AssetStatusOutput {
            assets_root: self.assets_root.to_string_lossy().into_owned(),
            manifest_url: self.default_manifest.clone(),
            packs,
        }
    }

    pub async fn get_pack_status(&self, pack_id: AssetPackId) -> AssetPackStatus {
        let status = self.get_status().await;
        status
            .packs
            .into_iter()
            .find(|p| p.pack_id == pack_id)
            .expect("pack_id is always in AssetPackId::ALL")
    }

    pub async fn load_manifest(
        &self,
        manifest_url_override: Option<&str>,
    ) -> CoreResult<AssetManifest> {
        let target_url = manifest_url_override
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .or_else(|| self.default_manifest.clone())
            .ok_or_else(|| {
                CoreError::store_io(
                    "未配置资源包清单地址（asset-manifest.json），也可直接使用「导入离线资源包」手动安装。",
                )
            })?;

        let mut candidate_manifests = vec![target_url.clone()];
        let is_default_primary = manifest_url_override
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .is_none()
            && target_url == format!("{DEFAULT_ASSET_BASE_URL}/asset-manifest.json");
        if is_default_primary {
            let fallback = fallback_manifest_url();
            if fallback != target_url {
                candidate_manifests.push(fallback);
            }
        }

        let mut headers = BTreeMap::new();
        headers.insert("accept".to_owned(), "application/json".to_owned());
        let mut last_err: Option<CoreError> = None;
        let mut resp_opt = None;
        for url in &candidate_manifests {
            match self.fetcher.fetch(url, &headers).await {
                Ok(resp) if (200..300).contains(&resp.status) => {
                    resp_opt = Some(resp);
                    break;
                }
                Ok(resp) => {
                    last_err = Some(CoreError::store_io(format!(
                        "资源包清单返回 HTTP {}。如尚未在资源服务器或 GitHub Release 发布对应资源包，可使用「导入离线包」安装。",
                        resp.status
                    )));
                }
                Err(err) => {
                    last_err = Some(CoreError::store_io(format!(
                        "拉取资源包清单失败（{err}）。如网络受限，可下载 .tar.gz 后点击「导入离线包」。"
                    )));
                }
            }
        }
        let resp = match resp_opt {
            Some(r) => r,
            None => {
                return Err(last_err.unwrap_or_else(|| {
                    CoreError::store_io("拉取资源包清单失败，请稍后重试或使用「导入离线包」。")
                }));
            }
        };

        let manifest: AssetManifest = serde_json::from_slice(&resp.body)
            .map_err(|err| CoreError::invalid_input(format!("资源包清单校验失败：{err}")))?;
        if manifest.schema_version != "1.0" {
            return Err(CoreError::invalid_input(
                "资源包清单校验失败：schemaVersion 必须为 1.0",
            ));
        }
        for entry in &manifest.packs {
            if entry.sha256.len() != 64 || !entry.sha256.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err(CoreError::invalid_input(format!(
                    "资源包 {} 的 sha256 格式不合法",
                    entry.pack_id.as_str()
                )));
            }
        }
        if let Ok(mut cached) = self.cached_manifest.lock() {
            *cached = Some(manifest.clone());
        }
        Ok(manifest)
    }

    pub async fn install_pack(
        &self,
        pack_id: AssetPackId,
        manifest_url_override: Option<&str>,
    ) -> CoreResult<AssetPackStatus> {
        let _guard = self.pack_lock(pack_id).lock().await;
        let cancelled = Arc::new(AtomicBool::new(false));
        let catalog = asset_pack_catalog(pack_id);
        {
            if let Ok(mut states) = self.runtime_states.lock() {
                states.insert(
                    pack_id,
                    ActiveDownloadState {
                        state: AssetPackState::Downloading,
                        version: None,
                        received_bytes: 0,
                        total_bytes: catalog.estimated_size_bytes,
                        progress_pct: 0.0,
                        bytes_per_second: 0.0,
                        error: None,
                        cancelled: Arc::clone(&cancelled),
                    },
                );
            }
        }

        let result = self
            .run_install_pack(pack_id, manifest_url_override, &cancelled)
            .await;

        match result {
            Ok(status) => Ok(status),
            Err(err) => {
                if let Ok(mut states) = self.runtime_states.lock() {
                    if let Some(act) = states.get_mut(&pack_id) {
                        act.state = AssetPackState::Error;
                        act.bytes_per_second = 0.0;
                        act.error = Some(err.message.clone());
                    }
                }
                let failed = self.get_pack_status(pack_id).await;
                self.emit_progress(failed);
                Err(err)
            }
        }
    }

    async fn run_install_pack(
        &self,
        pack_id: AssetPackId,
        manifest_url_override: Option<&str>,
        cancelled: &Arc<AtomicBool>,
    ) -> CoreResult<AssetPackStatus> {
        self.emit_progress(self.get_pack_status(pack_id).await);
        let manifest = self.load_manifest(manifest_url_override).await?;
        let entry = manifest
            .packs
            .iter()
            .find(|item| item.pack_id == pack_id)
            .cloned()
            .ok_or_else(|| {
                CoreError::invalid_input(format!("清单中未收录资源包 {}", pack_id.as_str()))
            })?;

        if let Ok(mut states) = self.runtime_states.lock() {
            if let Some(act) = states.get_mut(&pack_id) {
                act.version = Some(entry.version.clone());
                act.total_bytes = entry.size;
            }
        }

        tokio::fs::create_dir_all(&self.staging_dir)
            .await
            .map_err(|err| CoreError::store_io(format!("创建 staging 目录失败：{err}")))?;
        let part_file = self.staging_dir.join(format!(
            "{}-{}.tar.gz.part",
            pack_id.as_str(),
            entry.version
        ));

        let mut existing_offset: u64 = 0;
        if let Ok(meta) = tokio::fs::metadata(&part_file).await {
            if meta.is_file() && meta.len() > 0 && meta.len() < entry.size {
                existing_offset = meta.len();
            } else if meta.is_file() && meta.len() >= entry.size {
                if let Ok(full_candidate) = tokio::fs::read(&part_file).await {
                    if sha256_hex(&full_candidate) == entry.sha256.to_ascii_lowercase() {
                        return self
                            .verify_and_commit_archive(
                                pack_id,
                                &full_candidate,
                                Some(&entry.sha256),
                                &entry.version,
                                AssetPackSource::Downloaded,
                                Some(&part_file),
                            )
                            .await;
                    }
                }
                let _ = tokio::fs::remove_file(&part_file).await;
            }
        }

        let urls = candidate_urls(&entry, self.mirror_base_url.as_deref());
        let mut downloaded = false;
        let mut last_error_message = "所有下载源均不可达".to_owned();

        for url in urls {
            if cancelled.load(Ordering::SeqCst) {
                return Err(CoreError::store_io(
                    "下载已取消（已保留断点分片，下次可继续下载）",
                ));
            }
            match self
                .download_with_resume(pack_id, &url, &part_file, existing_offset, entry.size)
                .await
            {
                Ok(()) => {
                    downloaded = true;
                    break;
                }
                Err(err_msg) => {
                    if cancelled.load(Ordering::SeqCst) {
                        return Err(CoreError::store_io(
                            "下载已取消（已保留断点分片，下次可继续下载）",
                        ));
                    }
                    last_error_message = err_msg;
                    existing_offset = tokio::fs::metadata(&part_file)
                        .await
                        .ok()
                        .filter(|m| m.is_file() && m.len() < entry.size)
                        .map_or(0, |m| m.len());
                }
            }
        }

        if !downloaded {
            return Err(CoreError::store_io(format!(
                "下载 {} 失败：{last_error_message}",
                pack_id.as_str()
            )));
        }

        let archive_bytes = tokio::fs::read(&part_file)
            .await
            .map_err(|err| CoreError::store_io(format!("读取下载分片失败：{err}")))?;
        self.verify_and_commit_archive(
            pack_id,
            &archive_bytes,
            Some(&entry.sha256),
            &entry.version,
            AssetPackSource::Downloaded,
            Some(&part_file),
        )
        .await
    }

    async fn download_with_resume(
        &self,
        pack_id: AssetPackId,
        url: &str,
        part_file: &Path,
        resume_offset: u64,
        expected_total: u64,
    ) -> Result<(), String> {
        let mut headers = BTreeMap::new();
        if resume_offset > 0 {
            headers.insert("range".to_owned(), format!("bytes={resume_offset}-"));
        }
        let started_at = (self.now_ms)();
        let resp = self.fetcher.fetch(url, &headers).await?;
        if !(200..300).contains(&resp.status) && resp.status != 206 {
            return Err(format!("HTTP {}", resp.status));
        }
        let is_partial = resp.status == 206 && resume_offset > 0;
        let start_bytes = if is_partial { resume_offset } else { 0 };
        let total_bytes = if expected_total > 0 {
            expected_total
        } else if let Some(cl) = resp.content_length {
            start_bytes + cl
        } else {
            start_bytes + resp.body.len() as u64
        };

        let merged = if is_partial {
            let mut prev = tokio::fs::read(part_file)
                .await
                .map_err(|err| err.to_string())?;
            prev.extend_from_slice(&resp.body);
            prev
        } else {
            resp.body
        };

        tokio::fs::write(part_file, &merged)
            .await
            .map_err(|err| err.to_string())?;

        let elapsed_sec = (((self.now_ms)().saturating_sub(started_at)) as f64 / 1000.0).max(0.05);
        let received = merged.len() as u64;
        let speed = ((received.saturating_sub(start_bytes)) as f64 / elapsed_sec).round();
        let pct = if total_bytes > 0 {
            ((received as f64 / total_bytes as f64) * 100.0)
                .round()
                .min(99.0)
        } else {
            99.0
        };

        if let Ok(mut states) = self.runtime_states.lock() {
            if let Some(act) = states.get_mut(&pack_id) {
                act.total_bytes = total_bytes;
                act.received_bytes = received;
                act.bytes_per_second = speed;
                act.progress_pct = pct;
            }
        }
        self.emit_progress(self.get_pack_status(pack_id).await);
        Ok(())
    }

    pub async fn cancel_pack(&self, pack_id: AssetPackId) -> AssetPackStatus {
        if let Ok(mut states) = self.runtime_states.lock() {
            if let Some(act) = states.remove(&pack_id) {
                act.cancelled.store(true, Ordering::SeqCst);
            }
        }
        let status = self.get_pack_status(pack_id).await;
        self.emit_progress(status.clone());
        status
    }

    pub async fn import_pack_archive(
        &self,
        pack_id: AssetPackId,
        archive_bytes: &[u8],
        options: ImportArchiveOptions,
    ) -> CoreResult<AssetPackStatus> {
        if archive_bytes.is_empty() {
            return Err(CoreError::invalid_input("离线资源包内容为空"));
        }
        let _guard = self.pack_lock(pack_id).lock().await;
        let manifest_version = self
            .cached_manifest
            .lock()
            .ok()
            .and_then(|c| c.as_ref().and_then(|m| {
                m.packs
                    .iter()
                    .find(|p| p.pack_id == pack_id)
                    .map(|p| p.version.clone())
            }));
        let version = options
            .version
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .or(manifest_version)
            .unwrap_or_else(|| "offline-local".to_owned());

        let expected_sha = options.expected_sha256.map(|s| s.to_ascii_lowercase());
        if let Ok(mut states) = self.runtime_states.lock() {
            states.insert(
                pack_id,
                ActiveDownloadState {
                    state: AssetPackState::Verifying,
                    version: Some(version.clone()),
                    received_bytes: archive_bytes.len() as u64,
                    total_bytes: archive_bytes.len() as u64,
                    progress_pct: 99.0,
                    bytes_per_second: 0.0,
                    error: None,
                    cancelled: Arc::new(AtomicBool::new(false)),
                },
            );
        }
        self.emit_progress(self.get_pack_status(pack_id).await);

        let result = self
            .verify_and_commit_archive(
                pack_id,
                archive_bytes,
                expected_sha.as_deref(),
                &version,
                AssetPackSource::Imported,
                None,
            )
            .await;

        match result {
            Ok(status) => Ok(status),
            Err(err) => {
                if let Ok(mut states) = self.runtime_states.lock() {
                    if let Some(act) = states.get_mut(&pack_id) {
                        act.state = AssetPackState::Error;
                        act.error = Some(err.message.clone());
                    }
                }
                let failed = self.get_pack_status(pack_id).await;
                self.emit_progress(failed);
                Err(err)
            }
        }
    }

    async fn verify_and_commit_archive(
        &self,
        pack_id: AssetPackId,
        archive_bytes: &[u8],
        expected_sha256: Option<&str>,
        version: &str,
        source: AssetPackSource,
        part_file_to_clean: Option<&Path>,
    ) -> CoreResult<AssetPackStatus> {
        if let Ok(mut states) = self.runtime_states.lock() {
            if let Some(act) = states.get_mut(&pack_id) {
                act.state = AssetPackState::Verifying;
                act.progress_pct = 99.0;
                act.bytes_per_second = 0.0;
            }
        }
        self.emit_progress(self.get_pack_status(pack_id).await);

        let actual_sha = sha256_hex(archive_bytes);
        if let Some(expected) = expected_sha256 {
            let expected_lower = expected.to_ascii_lowercase();
            if actual_sha != expected_lower {
                if let Some(part) = part_file_to_clean {
                    let _ = tokio::fs::remove_file(part).await;
                }
                let exp_short: String = expected_lower.chars().take(12).collect();
                let act_short: String = actual_sha.chars().take(12).collect();
                return Err(CoreError::invalid_input(format!(
                    "资源包 SHA-256 校验失败（期望 {exp_short}…，实际 {act_short}…），已拒绝解包"
                )));
            }
        }

        let catalog = asset_pack_catalog(pack_id);
        tokio::fs::create_dir_all(&self.staging_dir)
            .await
            .map_err(|err| CoreError::store_io(format!("创建 staging 目录失败：{err}")))?;
        let stamp = (self.now_ms)();
        let unpack_dir = self
            .staging_dir
            .join(format!("unpack-{}-{stamp}", pack_id.as_str()));
        let final_dir = self.assets_root.join(catalog.extract_dir);
        let backup_dir = self
            .staging_dir
            .join(format!("backup-{}-{stamp}", pack_id.as_str()));

        let unpack_res = extract_tar_gz_buffer(archive_bytes, &unpack_dir);
        let stats = match unpack_res {
            Ok(stats) => stats,
            Err(err) => {
                let _ = tokio::fs::remove_dir_all(&unpack_dir).await;
                return Err(err);
            }
        };
        if stats.file_count == 0 {
            let _ = tokio::fs::remove_dir_all(&unpack_dir).await;
            return Err(CoreError::invalid_input("资源包内没有任何有效文件"));
        }

        if final_dir.exists() {
            tokio::fs::rename(&final_dir, &backup_dir)
                .await
                .map_err(|err| {
                    CoreError::store_io(format!("备份旧版资源目录失败：{err}"))
                })?;
        }
        if let Err(swap_err) = tokio::fs::rename(&unpack_dir, &final_dir).await {
            if backup_dir.exists() && !final_dir.exists() {
                let _ = tokio::fs::rename(&backup_dir, &final_dir).await;
            }
            let _ = tokio::fs::remove_dir_all(&unpack_dir).await;
            return Err(CoreError::store_io(format!(
                "原子切换资源包目录失败：{swap_err}"
            )));
        }

        let _ = tokio::fs::remove_dir_all(&backup_dir).await;
        let _ = tokio::fs::remove_dir_all(&unpack_dir).await;
        if let Some(part) = part_file_to_clean {
            let _ = tokio::fs::remove_file(part).await;
        }

        self.write_installed_record(InstalledPackRecord {
            pack_id,
            version: version.to_owned(),
            source,
            sha256: actual_sha,
            size_bytes: archive_bytes.len() as u64,
            installed_at: iso_timestamp_from_epoch_ms((self.now_ms)()),
        })
        .await?;

        if let Ok(mut states) = self.runtime_states.lock() {
            states.remove(&pack_id);
        }
        let completed = self.get_pack_status(pack_id).await;
        self.emit_progress(completed.clone());
        Ok(completed)
    }
}
