#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use poe2_contracts::{McpCommand, ToolResult};
use poe2_core::CoreServiceOptions;
use poe2_daemon::{
    start_daemon, ClipboardWatcher, DaemonHandle, DaemonOptions, DesktopSelfUpdateConfig,
    DesktopUpdateConfig,
};
use poe2_mcp::{start_stdio_server, StdioServerOptions, TOOL_NAMES};
use serde_json::{json, Value};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::NewWindowResponse;
use tauri::window::Color;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_opener::OpenerExt;
use tokio::sync::Mutex as AsyncMutex;

const DEFAULT_DESKTOP_PORT: u16 = 18_889;
const RELEASE_REPOSITORY: &str = "a8655099449/poe2-copilot";
const APP_DISPLAY_NAME: &str = "PoE2 Copilot";
const WATCH_INTERVAL_MS: u64 = 1_500;

struct DesktopState {
    daemon: Arc<AsyncMutex<Option<DaemonHandle>>>,
    watcher: ClipboardWatcher,
    quitting: Arc<AtomicBool>,
}

fn is_allowed_external_url(url: &Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    let host = url.host_str().unwrap_or("");
    if matches!(
        host,
        "poe.game.qq.com" | "www.pathofexile.com" | "pathofexile.tw" | "poe2-assets.kkjss.top"
    ) {
        return true;
    }
    let release_prefix = format!("/{RELEASE_REPOSITORY}/releases/");
    host == "github.com" && url.path().starts_with(&release_prefix)
}

fn resolve_legacy_user_data_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("APPDATA").map(|appdata| PathBuf::from(appdata).join(APP_DISPLAY_NAME))
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")))
            .map(|base| base.join(APP_DISPLAY_NAME))
    }
}

fn resolve_builds_data_dir(fallback_app_data: Option<PathBuf>) -> (PathBuf, PathBuf) {
    if let Ok(explicit) = std::env::var("POE2_DATA_DIR") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            let builds_dir = PathBuf::from(trimmed);
            let pob_dir = std::env::var("POE2_POB_USER_DIR")
                .ok()
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty())
                .map(PathBuf::from)
                .unwrap_or_else(|| {
                    builds_dir
                        .parent()
                        .unwrap_or(Path::new("."))
                        .join("pob")
                });
            return (builds_dir, pob_dir);
        }
    }

    let user_data = resolve_legacy_user_data_dir()
        .or(fallback_app_data)
        .unwrap_or_else(|| PathBuf::from("data"));
    let builds_dir = user_data.join("builds");
    let pob_dir = user_data.join("pob");
    (builds_dir, pob_dir)
}

fn resolve_packaged_web_dist(resource_dir: Option<&Path>) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(res) = resource_dir {
        candidates.push(res.join("web"));
        candidates.push(res.join("resources/web"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            candidates.push(exe_dir.join("web"));
            candidates.push(exe_dir.join("resources/web"));
            candidates.push(exe_dir.join("web_dist"));
            candidates.push(exe_dir.join("apps/web/dist"));
        }
    }
    for dir in candidates {
        if dir.join("index.html").is_file() {
            return dir.canonicalize().ok().or(Some(dir));
        }
    }
    None
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let visible = window.is_visible().unwrap_or(false);
        let minimized = window.is_minimized().unwrap_or(false);
        if visible && !minimized {
            let _ = window.hide();
        } else {
            let _ = window.set_always_on_top(true);
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }
}

fn build_smoke_temp_dir() -> PathBuf {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    std::env::temp_dir().join(format!("poe2-tauri-smoke-{}-{stamp}", std::process::id()))
}

async fn run_smoke_report(report_path: &str) -> bool {
    let temp_dir = build_smoke_temp_dir();
    let data_dir = temp_dir.join("builds");
    let pob_dir = temp_dir.join("pob");
    let _ = std::fs::create_dir_all(&data_dir);
    let _ = std::fs::create_dir_all(&pob_dir);
    std::env::set_var("POE2_DATA_DIR", &data_dir);
    std::env::set_var("POE2_POB_USER_DIR", &pob_dir);

    let web_dist = resolve_packaged_web_dist(None);
    let daemon_res = start_daemon(DaemonOptions {
        port: Some(0),
        fallback_to_random_port: true,
        web_dist_dir: Some(web_dist.clone()),
        core_options: Some(CoreServiceOptions {
            data_dir: Some(data_dir),
            pob_engine: Some(None),
            ..CoreServiceOptions::default()
        }),
        desktop_update: Some(DesktopUpdateConfig {
            version: env!("CARGO_PKG_VERSION").to_owned(),
            repository: RELEASE_REPOSITORY.to_owned(),
        }),
        heartbeat_ms: Some(0),
        publish_daemon_location: Some(false),
        ..DaemonOptions::default()
    })
    .await;

    let mut handle = match daemon_res {
        Ok(h) => h,
        Err(err) => {
            let payload = json!({ "ok": false, "error": format!("daemon 启动失败：{err}") });
            let _ = std::fs::write(report_path, payload.to_string());
            let _ = std::fs::remove_dir_all(&temp_dir);
            return false;
        }
    };

    let result = async {
        let client = reqwest::Client::new();
        let web_resp = client.get(&handle.url).send().await?;
        let web_status = web_resp.status().as_u16();
        let web_body = web_resp.text().await?;
        let web_ok = web_status == 200 && web_body.contains("PoE2");

        let mcp_url = handle
            .mcp_http_url
            .clone()
            .unwrap_or_else(|| format!("{}/mcp", handle.url));
        let init_resp = client
            .post(&mcp_url)
            .json(&json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-03-26",
                    "clientInfo": { "name": "tauri-smoke", "version": env!("CARGO_PKG_VERSION") }
                }
            }))
            .send()
            .await?;
        let init_status = init_resp.status().as_u16();
        let session_id = init_resp
            .headers()
            .get("mcp-session-id")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_owned();

        let _ = client
            .post(&mcp_url)
            .header("mcp-session-id", &session_id)
            .json(&json!({
                "jsonrpc": "2.0",
                "method": "notifications/initialized"
            }))
            .send()
            .await?;

        let list_val: Value = client
            .post(&mcp_url)
            .header("mcp-session-id", &session_id)
            .json(&json!({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/list"
            }))
            .send()
            .await?
            .json()
            .await?;
        let tool_count = list_val
            .pointer("/result/tools")
            .and_then(Value::as_array)
            .map(Vec::len)
            .unwrap_or(0);

        let status_res: ToolResult<Value> = client
            .get(format!("{}/api/v1/system/status", handle.url))
            .send()
            .await?
            .json()
            .await?;

        let ok = web_ok && init_status == 200 && tool_count == TOOL_NAMES.len() && status_res.ok;
        Ok::<Value, reqwest::Error>(json!({
            "ok": ok,
            "version": env!("CARGO_PKG_VERSION"),
            "webDistFound": web_dist.is_some(),
            "webStatus": web_status,
            "mcpInitStatus": init_status,
            "mcpTools": tool_count,
            "systemStatusOk": status_res.ok
        }))
    }
    .await;

    handle.close().await;
    let _ = std::fs::remove_dir_all(&temp_dir);

    match result {
        Ok(report) => {
            let ok = report.get("ok").and_then(Value::as_bool).unwrap_or(false);
            let _ = std::fs::write(
                report_path,
                serde_json::to_string_pretty(&report).unwrap_or_else(|_| report.to_string()),
            );
            ok
        }
        Err(err) => {
            let payload = json!({ "ok": false, "error": err.to_string() });
            let _ = std::fs::write(report_path, payload.to_string());
            false
        }
    }
}

fn boot_stdio_mcp() -> i32 {
    let (builds_dir, pob_dir) = resolve_builds_data_dir(None);
    let _ = std::fs::create_dir_all(&builds_dir);
    let _ = std::fs::create_dir_all(&pob_dir);
    std::env::set_var("POE2_DATA_DIR", &builds_dir);
    std::env::set_var("POE2_POB_USER_DIR", &pob_dir);

    let rt = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(rt) => rt,
        Err(err) => {
            eprintln!("PoE2 Copilot MCP 运行时初始化失败：{err}");
            return 1;
        }
    };
    match rt.block_on(start_stdio_server(StdioServerOptions {
        service: None,
        data_dir: Some(builds_dir),
    })) {
        Ok(()) => 0,
        Err(err) => {
            eprintln!("PoE2 Copilot MCP 启动失败：{err}");
            1
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();

    if args.iter().any(|a| a == "--mcp") {
        std::process::exit(boot_stdio_mcp());
    }

    if let Some(smoke_path) = args
        .iter()
        .find_map(|a| a.strip_prefix("--smoke-report="))
    {
        let ok = match tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
        {
            Ok(rt) => rt.block_on(run_smoke_report(smoke_path)),
            Err(err) => {
                let _ = std::fs::write(
                    smoke_path,
                    json!({ "ok": false, "error": err.to_string() }).to_string(),
                );
                false
            }
        };
        std::process::exit(if ok { 0 } else { 1 });
    }

    let toggle_shortcut = Shortcut::new(Some(Modifiers::ALT), Code::KeyD);

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state == ShortcutState::Pressed && shortcut == &toggle_shortcut {
                        toggle_main_window(app);
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let app_data_fallback = app.path().app_data_dir().ok();
            let (builds_dir, pob_dir) = resolve_builds_data_dir(app_data_fallback);
            std::fs::create_dir_all(&builds_dir)?;
            std::fs::create_dir_all(&pob_dir)?;
            std::env::set_var("POE2_DATA_DIR", &builds_dir);
            std::env::set_var("POE2_POB_USER_DIR", &pob_dir);

            let resource_dir = app.path().resource_dir().ok();
            let web_dist = resolve_packaged_web_dist(resource_dir.as_deref());
            let current_exe_path = std::env::current_exe().ok();
            let current_exe = current_exe_path
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_else(|| "poe2-copilot-desktop".to_owned());

            let daemon_slot: Arc<AsyncMutex<Option<DaemonHandle>>> =
                Arc::new(AsyncMutex::new(None));
            let quitting_flag = Arc::new(AtomicBool::new(false));

            let desktop_self_update = current_exe_path.as_ref().and_then(|exe_path| {
                let install_dir = exe_path.parent()?.to_path_buf();
                let user_data_dir = if builds_dir.file_name().and_then(|s| s.to_str())
                    == Some("builds")
                {
                    builds_dir
                        .parent()
                        .unwrap_or(&builds_dir)
                        .to_path_buf()
                } else {
                    builds_dir.clone()
                };
                let quitting_for_quit = Arc::clone(&quitting_flag);
                let daemon_for_quit = Arc::clone(&daemon_slot);
                let handle_for_quit = app.handle().clone();
                let on_quit: Arc<dyn Fn() + Send + Sync> = Arc::new(move || {
                    quitting_for_quit.store(true, Ordering::SeqCst);
                    let slot = Arc::clone(&daemon_for_quit);
                    let app_handle = handle_for_quit.clone();
                    tauri::async_runtime::spawn(async move {
                        if let Some(mut handle) = slot.lock().await.take() {
                            handle.close().await;
                        }
                        app_handle.exit(0);
                    });
                });
                Some(DesktopSelfUpdateConfig {
                    current_exe: exe_path.clone(),
                    install_dir,
                    user_data_dir: Some(user_data_dir),
                    on_quit,
                })
            });

            let handle_for_open = app.handle().clone();
            let open_external = Arc::new(move |url: String| -> Result<(), String> {
                let parsed = Url::parse(&url).map_err(|e| e.to_string())?;
                if !is_allowed_external_url(&parsed) {
                    return Err("目标链接不在白名单内".to_owned());
                }
                handle_for_open
                    .opener()
                    .open_url(parsed.as_str(), None::<&str>)
                    .map_err(|e| e.to_string())
            });

            let daemon = tauri::async_runtime::block_on(start_daemon(DaemonOptions {
                port: Some(DEFAULT_DESKTOP_PORT),
                fallback_to_random_port: true,
                web_dist_dir: Some(web_dist),
                core_options: Some(CoreServiceOptions {
                    data_dir: Some(builds_dir),
                    ..CoreServiceOptions::default()
                }),
                mcp_command: Some(McpCommand {
                    command: current_exe,
                    args: vec!["--mcp".to_owned()],
                }),
                desktop_update: Some(DesktopUpdateConfig {
                    version: env!("CARGO_PKG_VERSION").to_owned(),
                    repository: RELEASE_REPOSITORY.to_owned(),
                }),
                desktop_self_update,
                enable_mcp_http: Some(true),
                publish_daemon_location: Some(true),
                open_external: Some(open_external),
                ..DaemonOptions::default()
            }))
            .map_err(|err| std::io::Error::other(format!("本地服务启动失败：{err}")))?;

            let daemon_url = daemon.url.clone();
            let watcher = daemon.watcher.clone();
            let parsed_url = Url::parse(&daemon_url)?;
            let expected_origin = parsed_url.origin().ascii_serialization();

            tauri::async_runtime::block_on(async {
                *daemon_slot.lock().await = Some(daemon);
            });

            app.manage(DesktopState {
                daemon: daemon_slot,
                watcher: watcher.clone(),
                quitting: quitting_flag,
            });

            let handle_for_nav = app.handle().clone();
            let handle_for_popup = app.handle().clone();
            let origin_for_nav = expected_origin.clone();

            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(parsed_url))
                .title(APP_DISPLAY_NAME)
                .inner_size(1360.0, 900.0)
                .min_inner_size(760.0, 500.0)
                .background_color(Color(11, 13, 18, 255))
                .on_navigation(move |target| {
                    if target.origin().ascii_serialization() == origin_for_nav {
                        return true;
                    }
                    if is_allowed_external_url(target) {
                        let _ = handle_for_nav
                            .opener()
                            .open_url(target.as_str(), None::<&str>);
                    }
                    false
                })
                .on_new_window(move |target, _features| {
                    if is_allowed_external_url(&target) {
                        if let Err(err) = handle_for_popup
                            .opener()
                            .open_url(target.as_str(), None::<&str>)
                        {
                            eprintln!("打开外部链接失败：{err}");
                        }
                    }
                    NewWindowResponse::Deny
                })
                .build()?;

            let app_for_close = app.handle().clone();
            window.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let state = app_for_close.state::<DesktopState>();
                    if !state.quitting.load(Ordering::SeqCst) {
                        api.prevent_close();
                        if let Some(win) = app_for_close.get_webview_window("main") {
                            let _ = win.hide();
                        }
                    }
                }
            });

            let show_item = MenuItem::with_id(app, "show", "显示副屏", true, None::<&str>)?;
            let watch_item = CheckMenuItem::with_id(
                app,
                "watch",
                "剪贴板只读监听",
                true,
                false,
                None::<&str>,
            )?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &watch_item, &sep, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .menu(&menu)
                .tooltip(APP_DISPLAY_NAME)
                .show_menu_on_left_click(false)
                .on_menu_event({
                    let watch_item = watch_item.clone();
                    let watcher = watcher.clone();
                    move |app, event| match event.id.as_ref() {
                        "show" => show_main_window(app),
                        "watch" => {
                            let next = !watcher.is_watching();
                            let w = watcher.clone();
                            tauri::async_runtime::spawn(async move {
                                if next {
                                    w.start(WATCH_INTERVAL_MS);
                                } else {
                                    w.stop();
                                }
                            });
                            let _ = watch_item.set_checked(next);
                        }
                        "quit" => {
                            let state = app.state::<DesktopState>();
                            state.quitting.store(true, Ordering::SeqCst);
                            let daemon_slot = Arc::clone(&state.daemon);
                            tauri::async_runtime::block_on(async move {
                                if let Some(mut handle) = daemon_slot.lock().await.take() {
                                    handle.close().await;
                                }
                            });
                            app.exit(0);
                        }
                        _ => {}
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;

            // Global shortcut collision should not crash the app.
            if let Err(err) = app.global_shortcut().register(toggle_shortcut) {
                eprintln!("Alt+D 全局快捷键注册失败（可能被其他程序占用）：{err}");
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("构建 Tauri 应用失败");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            let state = app_handle.state::<DesktopState>();
            state.quitting.store(true, Ordering::SeqCst);
            let daemon_slot = Arc::clone(&state.daemon);
            tauri::async_runtime::block_on(async move {
                if let Some(mut handle) = daemon_slot.lock().await.take() {
                    handle.close().await;
                }
            });
        }
    });
}
