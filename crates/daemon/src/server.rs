use std::io::ErrorKind;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use poe2_contracts::{McpCommand, RuntimeInfo, MCP_HTTP_PATH};
use poe2_core::util::{epoch_millis_now, iso_timestamp_from_epoch_ms};
use poe2_core::{
    clear_daemon_location, create_poe2_core_service, write_daemon_location, AgentActivityService,
    BundledPacksProbe, ClipboardProvider, CoreServiceOptions, DesktopQuitCallback,
    DesktopUpdateManager, DesktopUpdaterOptions, Poe2CoreService, UpdateService,
    UpdateServiceOptions, DEFAULT_RELEASE_REPOSITORY,
};
use poe2_mcp::{generate_uuid_v4, DaemonHostBridge, EmbeddedDaemonBackend, McpHttpHub};
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use tokio::task::JoinHandle;

use crate::events::{DaemonEvent, EventHub};
use crate::mcp_sessions::McpSessions;
use crate::routes::{build_daemon_router, DaemonState, RuntimeEndpointSlot};
use crate::static_files::resolve_web_dist_dir;
use crate::watcher::ClipboardWatcher;

pub const DEFAULT_DAEMON_PORT: u16 = 18_888;
pub const LOOPBACK_HOST: &str = "127.0.0.1";

#[derive(Debug, Clone)]
pub struct DesktopUpdateConfig {
    pub version: String,
    pub repository: String,
}

#[derive(Clone)]
pub struct DesktopSelfUpdateConfig {
    pub current_exe: PathBuf,
    pub install_dir: PathBuf,
    pub user_data_dir: Option<PathBuf>,
    pub on_quit: DesktopQuitCallback,
}

pub type OpenExternalFn = Arc<dyn Fn(String) -> Result<(), String> + Send + Sync>;

#[derive(Default)]
pub struct DaemonOptions {
    pub service: Option<Arc<Poe2CoreService>>,
    pub core_options: Option<CoreServiceOptions>,
    pub clipboard: Option<Arc<dyn ClipboardProvider>>,
    pub port: Option<u16>,
    pub host: Option<String>,
    pub allow_proxied_origin: bool,
    pub fallback_to_random_port: bool,
    /// `Some(None)` 显式禁用静态托管；`Some(Some(dir))` 指定目录；`None` 自动探测 `apps/web/dist`。
    pub web_dist_dir: Option<Option<PathBuf>>,
    pub heartbeat_ms: Option<u64>,
    pub mcp_command: Option<McpCommand>,
    pub desktop_update: Option<DesktopUpdateConfig>,
    pub desktop_self_update: Option<DesktopSelfUpdateConfig>,
    pub update_service: Option<Arc<UpdateService>>,
    pub desktop_updater: Option<Arc<DesktopUpdateManager>>,
    /// 默认启用内嵌 Streamable HTTP `/mcp`。
    pub enable_mcp_http: Option<bool>,
    /// 是否将运行位置写入 `<dataDir>/daemon.json`（默认在 loopback 监听时开启）。
    pub publish_daemon_location: Option<bool>,
    /// 可选：桌面端原生外链打开回调（绕开 WebView2 `<a target="_blank">` / 下载拦截）。
    pub open_external: Option<OpenExternalFn>,
}

pub struct DaemonHandle {
    pub port: u16,
    pub url: String,
    pub mcp_http_url: Option<String>,
    pub hub: EventHub,
    pub watcher: ClipboardWatcher,
    state: Arc<DaemonState>,
    owns_service: bool,
    published_location: Option<(PathBuf, u32)>,
    mcp_hub: Option<Arc<McpHttpHub>>,
    session_timer: JoinHandle<()>,
    heartbeat_timer: Option<JoinHandle<()>>,
    shutdown_tx: Option<oneshot::Sender<()>>,
    server_task: Option<JoinHandle<()>>,
}

impl DaemonHandle {
    pub async fn close(&mut self) {
        self.watcher.stop();
        self.session_timer.abort();
        if let Some(ref hb) = self.heartbeat_timer {
            hb.abort();
        }
        if let Some((ref data_dir, pid)) = self.published_location.take() {
            clear_daemon_location(data_dir, Some(pid)).await;
        }
        if let Some(ref mcp_hub) = self.mcp_hub {
            mcp_hub.close().await;
        }
        self.hub.close_all();
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        if let Some(mut task) = self.server_task.take() {
            if tokio::time::timeout(Duration::from_millis(200), &mut task)
                .await
                .is_err()
            {
                task.abort();
                let _ = task.await;
            }
        }
        if self.owns_service {
            self.state.service.dispose().await;
        }
    }
}

fn default_mcp_command() -> McpCommand {
    let exe = std::env::current_exe()
        .ok()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|| "poe2".to_owned());
    McpCommand {
        command: exe,
        args: vec!["mcp".to_owned()],
    }
}

pub async fn start_daemon(options: DaemonOptions) -> Result<DaemonHandle, String> {
    let web_dist_ref = options
        .web_dist_dir
        .as_ref()
        .map(|inner| inner.as_deref());
    let web_dist_dir = resolve_web_dist_dir(web_dist_ref);

    let now: Arc<dyn Fn() -> u64 + Send + Sync> = options
        .core_options
        .as_ref()
        .and_then(|c| c.now.clone())
        .unwrap_or_else(|| Arc::new(epoch_millis_now));

    let owns_service = options.service.is_none();
    let service = match options.service {
        Some(svc) => svc,
        None => {
            let mut core_opts = options.core_options.unwrap_or_default();
            if let Some(clip) = options.clipboard {
                core_opts.clipboard = Some(clip);
            }
            if core_opts.probe_bundled_packs.is_none() {
                let web_for_probe = web_dist_dir.clone();
                core_opts.probe_bundled_packs = Some(Arc::new(move || {
                    let Some(ref dist) = web_for_probe else {
                        return BundledPacksProbe::default();
                    };
                    BundledPacksProbe {
                        has_bundled_dict: dist.join("locales/mods-cn.json").is_file(),
                        has_bundled_pob2: false,
                        has_bundled_tree: dist.join("tree/wegame_tree.json").is_file(),
                        has_bundled_icons: dist.join("icons").is_dir(),
                    }
                }));
            }
            Arc::new(
                create_poe2_core_service(core_opts)
                    .map_err(|e| format!("初始化 Poe2CoreService 失败：{e}"))?,
            )
        }
    };

    let hub = EventHub::new(Arc::clone(&now));
    let hub_for_assets = hub.clone();
    let now_for_assets = Arc::clone(&now);
    service.on_asset_progress(Arc::new(move |pack| {
        let ev = DaemonEvent::asset_pack_progress(&pack, (now_for_assets)());
        hub_for_assets.broadcast(&ev);
    }));

    let started_at_ms = (now)();

    let hub_for_activity = hub.clone();
    let now_for_activity = Arc::clone(&now);
    let activity = Arc::new(AgentActivityService::with_deps(
        Arc::new(move |update| {
            let ev = DaemonEvent::agent_activity_reported(&update, (now_for_activity)());
            hub_for_activity.broadcast(&ev);
        }),
        Arc::clone(&now),
        Arc::new(generate_uuid_v4),
    ));

    let hub_for_sessions = hub.clone();
    let now_for_sessions = Arc::clone(&now);
    let sessions = Arc::new(McpSessions::new(
        Arc::new(move |clients| {
            let ev = DaemonEvent::mcp_clients_changed(&clients, (now_for_sessions)());
            hub_for_sessions.broadcast(&ev);
        }),
        Arc::clone(&now),
    ));

    let hub_for_watcher = hub.clone();
    let now_for_watcher = Arc::clone(&now);
    let watcher = ClipboardWatcher::new(
        Arc::clone(service.clipboard()),
        Arc::clone(&service),
        Arc::new(move |output| {
            let ev = DaemonEvent::clipboard_parsed(
                &output.item,
                output.raw_length,
                "watch",
                (now_for_watcher)(),
            );
            hub_for_watcher.broadcast(&ev);
        }),
    );

    let (desktop_version, release_repo, update_service) =
        match (options.desktop_update, options.update_service) {
            (Some(cfg), Some(custom_svc)) => {
                (Some(cfg.version), cfg.repository, Some(custom_svc))
            }
            (Some(cfg), None) => {
                let mut upd_opts =
                    UpdateServiceOptions::new(cfg.version.clone(), cfg.repository.clone());
                upd_opts.now = Some(Arc::clone(&now));
                let svc = UpdateService::new(upd_opts)
                    .map_err(|e| format!("初始化桌面更新服务失败：{e}"))?;
                (Some(cfg.version), cfg.repository, Some(Arc::new(svc)))
            }
            (None, Some(custom_svc)) => (
                None,
                DEFAULT_RELEASE_REPOSITORY.to_owned(),
                Some(custom_svc),
            ),
            (None, None) => (None, DEFAULT_RELEASE_REPOSITORY.to_owned(), None),
        };

    let desktop_updater = match (options.desktop_updater, update_service.as_ref()) {
        (Some(custom_mgr), _) => Some(custom_mgr),
        (None, Some(upd_svc)) => {
            let default_user_data = {
                let raw_data_dir = service.data_dir();
                if raw_data_dir.file_name().and_then(|s| s.to_str()) == Some("builds") {
                    raw_data_dir
                        .parent()
                        .unwrap_or(raw_data_dir)
                        .to_path_buf()
                } else {
                    raw_data_dir.to_path_buf()
                }
            };
            let hub_for_update = hub.clone();
            let now_for_update = Arc::clone(&now);
            let mut mgr_opts = DesktopUpdaterOptions::new(default_user_data, Arc::clone(upd_svc));
            mgr_opts.repository = release_repo;
            mgr_opts.now = Some(Arc::clone(&now));
            mgr_opts.on_state_change = Some(Arc::new(move |st| {
                let ev = DaemonEvent::desktop_update_state(&st, (now_for_update)());
                hub_for_update.broadcast(&ev);
            }));
            if let Some(self_cfg) = options.desktop_self_update {
                if let Some(explicit_user_data) = self_cfg.user_data_dir {
                    mgr_opts.user_data_dir = explicit_user_data;
                }
                mgr_opts.current_exe = Some(self_cfg.current_exe);
                mgr_opts.target_install_dir = Some(self_cfg.install_dir);
                mgr_opts.on_quit_requested = Some(self_cfg.on_quit);
            }
            let mgr = DesktopUpdateManager::new(mgr_opts)
                .map_err(|e| format!("初始化桌面后台安装器失败：{e}"))?;
            Some(mgr)
        }
        (None, None) => None,
    };

    let enable_mcp_http = options.enable_mcp_http.unwrap_or(true);
    let listen_host = options
        .host
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(LOOPBACK_HOST)
        .to_owned();
    let requested_port = options.port.unwrap_or(DEFAULT_DAEMON_PORT);

    let listener = match TcpListener::bind((listen_host.as_str(), requested_port)).await {
        Ok(l) => l,
        Err(err) if options.fallback_to_random_port && err.kind() == ErrorKind::AddrInUse => {
            TcpListener::bind((listen_host.as_str(), 0u16))
                .await
                .map_err(|e| format!("随机回退端口绑定失败：{e}"))?
        }
        Err(err) => {
            if owns_service {
                service.dispose().await;
            }
            return Err(format!("绑定 {listen_host}:{requested_port} 失败：{err}"));
        }
    };

    let bound_addr = listener
        .local_addr()
        .map_err(|e| format!("读取本地监听地址失败：{e}"))?;
    let port = bound_addr.port();
    let url_host = if listen_host == "0.0.0.0" {
        LOOPBACK_HOST
    } else {
        listen_host.as_str()
    };
    let url = format!("http://{url_host}:{port}");
    let mcp_http_url = enable_mcp_http.then(|| format!("{url}{MCP_HTTP_PATH}"));
    let mcp_command = options.mcp_command.unwrap_or_else(default_mcp_command);
    let assets_root_dir = service.assets_root().to_path_buf();

    let state = Arc::new(DaemonState {
        service: Arc::clone(&service),
        hub: hub.clone(),
        sessions: Arc::clone(&sessions),
        activity,
        watcher: watcher.clone(),
        update_service,
        desktop_updater,
        desktop_version,
        open_external: options.open_external,
        mcp_command: mcp_command.clone(),
        mcp_http: enable_mcp_http.then(|| RwLock::new(None)),
        allow_proxied_origin: options.allow_proxied_origin,
        web_dist_dir,
        assets_root_dir,
        started_at_ms,
        now: Arc::clone(&now),
        endpoint: RwLock::new(RuntimeEndpointSlot {
            url: url.clone(),
            port,
            mcp_http_url: mcp_http_url.clone(),
        }),
    });

    let mcp_hub = if enable_mcp_http {
        let host_bridge: Arc<dyn DaemonHostBridge> = Arc::clone(&state) as Arc<dyn DaemonHostBridge>;
        let embedded = Arc::new(EmbeddedDaemonBackend::new(
            Arc::clone(&service),
            host_bridge,
        ));
        let hub_inst = McpHttpHub::with_shared_backend(embedded);
        if let Some(ref slot) = state.mcp_http {
            if let Ok(mut guard) = slot.write() {
                *guard = Some(Arc::clone(&hub_inst));
            }
        }
        Some(hub_inst)
    } else {
        None
    };

    let router = build_daemon_router(Arc::clone(&state));
    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
    let server_task = tokio::spawn(async move {
        let _ = axum::serve(listener, router)
            .with_graceful_shutdown(async move {
                let _ = shutdown_rx.await;
            })
            .await;
    });

    let sessions_for_timer = Arc::clone(&sessions);
    let session_timer = tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(1));
        ticker.tick().await;
        loop {
            ticker.tick().await;
            sessions_for_timer.expire();
        }
    });

    let heartbeat_ms = options.heartbeat_ms.unwrap_or(30_000);
    let heartbeat_timer = if heartbeat_ms > 0 {
        let state_for_hb = Arc::clone(&state);
        Some(tokio::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_millis(heartbeat_ms));
            ticker.tick().await;
            loop {
                ticker.tick().await;
                let ev =
                    DaemonEvent::daemon_heartbeat(state_for_hb.uptime_ms(), state_for_hb.now_ms());
                state_for_hb.hub.broadcast(&ev);
            }
        }))
    } else {
        None
    };

    let should_publish = options
        .publish_daemon_location
        .unwrap_or(url_host == LOOPBACK_HOST);
    let published_location = if should_publish {
        let pid = std::process::id();
        let data_dir = service.data_dir().to_path_buf();
        let runtime_info = RuntimeInfo {
            url: url.clone(),
            port,
            pid,
            data_dir: data_dir.to_string_lossy().into_owned(),
            mcp_command: Some(mcp_command),
            mcp_http_url: mcp_http_url.clone(),
            updated_at: iso_timestamp_from_epoch_ms((now)()),
        };
        let _ = write_daemon_location(&data_dir, &runtime_info).await;
        Some((data_dir, pid))
    } else {
        None
    };

    if owns_service {
        let svc_warmup = Arc::clone(&service);
        tokio::spawn(async move {
            let _ = svc_warmup.system_status().await;
        });
    }

    Ok(DaemonHandle {
        port,
        url,
        mcp_http_url,
        hub,
        watcher,
        state,
        owns_service,
        published_location,
        mcp_hub,
        session_timer,
        heartbeat_timer,
        shutdown_tx: Some(shutdown_tx),
        server_task: Some(server_task),
    })
}
