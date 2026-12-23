use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};

use axum::body::{to_bytes, Body};
use axum::extract::ws::rejection::WebSocketUpgradeRejection;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, Uri};
use axum::response::Response;
use axum::routing::{any, delete, get, patch, post};
use axum::Router;
use poe2_contracts::{
    err_result, ok_result, AgentActivityHttpInput, AgentActivityReceipt, AssetCancelInput,
    AssetInstallInput, BuildDeleteOutput, BuildInspectInput, BuildInspectSection,
    BuildSelectOutput, BuildSummary, ErrorCode, McpClientSession, McpCommand, McpSessionInput,
    McpSessionOutput, ParsedItem, ToolError, ToolMetaInput, ToolMetaSource, ToolResult, UiAction,
    UiActionOutput, AGENT_ACTIVITY_PATH, MCP_HTTP_PATH,
};
use poe2_core::{
    AgentActivityService, DesktopUpdateManager, ImportArchiveOptions, Poe2CoreService,
    UpdateService,
};
use poe2_mcp::validation::{
    invalid_input_result, parse_agent_activity_http_input, parse_asset_pack_id,
    parse_build_delete_input, parse_build_export_input, parse_build_import_input,
    parse_build_inspect_input, parse_build_save_input, parse_build_select_input,
    parse_clipboard_parse_text_input, parse_clipboard_read_latest_input,
    parse_clipboard_watch_input, parse_item_share_input, parse_mcp_session_input,
    parse_ninja_analyze_meta_input, parse_ninja_import_har_input, parse_plan_apply_to_build_input,
    parse_plan_create_input, parse_plan_delete_input, parse_plan_export_html_input,
    parse_plan_get_input, parse_plan_list_input, parse_plan_update_item_state_input,
    parse_sim_calc_stats_input, parse_sim_diagnose_defense_input, parse_sim_diff_item_input,
    parse_sim_diff_tree_input, parse_sim_stat_weights_input, parse_trade_auth_update_input,
    parse_trade_build_weighted_query_input, parse_trade_item_link_input,
    parse_trade_lookup_stats_input, parse_trade_search_and_rank_input,
    parse_trade_search_items_input, parse_ui_action,
};
use poe2_mcp::{DaemonHostBridge, McpHttpHub};
use serde_json::{json, Value};

use crate::events::{DaemonEvent, EventHub};
use crate::http_util::{
    json_response, read_json_body, verify_headers_origin, MAX_AGENT_ACTIVITY_BODY_BYTES,
    MAX_DEFAULT_JSON_BODY_BYTES, MAX_NINJA_HAR_BODY_BYTES, MAX_OFFLINE_ARCHIVE_BYTES,
};
use crate::mcp_sessions::McpSessions;
use crate::static_files::serve_web_asset;
use crate::watcher::ClipboardWatcher;

pub struct RuntimeEndpointSlot {
    pub url: String,
    pub port: u16,
    pub mcp_http_url: Option<String>,
}

use crate::server::OpenExternalFn;

pub struct DaemonState {
    pub service: Arc<Poe2CoreService>,
    pub hub: EventHub,
    pub sessions: Arc<McpSessions>,
    pub activity: Arc<AgentActivityService>,
    pub watcher: ClipboardWatcher,
    pub update_service: Option<Arc<UpdateService>>,
    pub desktop_updater: Option<Arc<DesktopUpdateManager>>,
    pub desktop_version: Option<String>,
    pub open_external: Option<OpenExternalFn>,
    pub mcp_command: McpCommand,
    pub mcp_http: Option<RWMcpHttpSlot>,
    pub allow_proxied_origin: bool,
    pub web_dist_dir: Option<PathBuf>,
    pub assets_root_dir: PathBuf,
    pub started_at_ms: u64,
    pub now: Arc<dyn Fn() -> u64 + Send + Sync>,
    pub endpoint: RwLock<RuntimeEndpointSlot>,
}

pub type RWMcpHttpSlot = RwLock<Option<Arc<McpHttpHub>>>;

impl DaemonState {
    pub fn now_ms(&self) -> u64 {
        (self.now)()
    }

    pub fn uptime_ms(&self) -> u64 {
        self.now_ms().saturating_sub(self.started_at_ms)
    }
}

impl DaemonHostBridge for DaemonState {
    fn daemon_url(&self) -> String {
        self.endpoint
            .read()
            .map(|g| g.url.clone())
            .unwrap_or_else(|_| "http://127.0.0.1:18888".to_owned())
    }

    fn list_mcp_clients(&self) -> Vec<McpClientSession> {
        self.sessions.list()
    }

    fn mcp_http_url(&self) -> Option<String> {
        self.endpoint
            .read()
            .ok()
            .and_then(|g| g.mcp_http_url.clone())
    }

    fn desktop_version(&self) -> Option<String> {
        self.desktop_version.clone()
    }

    fn renew_mcp_session(&self, input: McpSessionInput) -> McpSessionOutput {
        self.sessions.renew(input)
    }

    fn remove_mcp_session(&self, id: &str) -> McpSessionOutput {
        self.sessions.remove(id)
    }

    fn report_activity(&self, input: AgentActivityHttpInput) -> ToolResult<AgentActivityReceipt> {
        self.activity.report(&input)
    }

    fn broadcast_ui_action(&self, action: UiAction) -> u64 {
        let ev = DaemonEvent::ui_action(&action, self.now_ms());
        self.hub.broadcast(&ev)
    }

    fn on_build_imported(&self, build: BuildSummary) {
        let ev = DaemonEvent::build_imported(&build, self.now_ms());
        self.hub.broadcast(&ev);
    }

    fn on_build_selected(&self, selected: BuildSelectOutput) {
        let ev = DaemonEvent::build_selection_changed(&selected, self.now_ms());
        self.hub.broadcast(&ev);
    }

    fn on_build_deleted(&self, deleted: BuildDeleteOutput) {
        let ev = DaemonEvent::build_deleted(&deleted, self.now_ms());
        self.hub.broadcast(&ev);
    }

    fn on_clipboard_parsed(&self, item: ParsedItem, raw_length: u64, origin: &'static str) {
        let ev = DaemonEvent::clipboard_parsed(&item, raw_length, origin, self.now_ms());
        self.hub.broadcast(&ev);
    }
}

pub fn build_daemon_router(state: Arc<DaemonState>) -> Router {
    let mut router = Router::new()
        // 1. system
        .route("/api/v1/system/status", get(handle_system_status))
        .route("/api/v1/system/doctor", get(handle_system_doctor))
        .route("/api/v1/system/mcp-config", get(handle_system_mcp_config))
        // 2. builds (+ ninja)
        .route("/api/v1/ninja/import-har", post(handle_ninja_import_har))
        .route("/api/v1/ninja/analyze-meta", post(handle_ninja_analyze_meta))
        .route("/api/v1/builds", get(handle_build_list))
        .route("/api/v1/builds/delete", post(handle_build_delete))
        .route("/api/v1/builds/select", post(handle_build_select))
        .route("/api/v1/builds/export", post(handle_build_export))
        .route("/api/v1/builds/import", post(handle_build_import))
        .route("/api/v1/builds/{buildId}/save", post(handle_build_save))
        .route("/api/v1/builds/{buildId}/inspect", get(handle_build_inspect))
        // 3. clipboard
        .route("/api/v1/clipboard/parse", post(handle_clipboard_parse))
        .route("/api/v1/clipboard/read", post(handle_clipboard_read))
        .route(
            "/api/v1/clipboard/watch",
            get(handle_clipboard_watch_get).post(handle_clipboard_watch_post),
        )
        // 4. items
        .route("/api/v1/items/share", post(handle_item_share))
        // 5. sim
        .route("/api/v1/sim/calc-stats", post(handle_sim_calc_stats))
        .route(
            "/api/v1/sim/diagnose-defense",
            post(handle_sim_diagnose_defense),
        )
        .route("/api/v1/sim/stat-weights", post(handle_sim_stat_weights))
        .route("/api/v1/sim/diff-item", post(handle_sim_diff_item))
        .route("/api/v1/sim/diff-tree", post(handle_sim_diff_tree))
        // 6. trade
        .route("/api/v1/trade/item-link", post(handle_trade_item_link))
        .route(
            "/api/v1/trade/build-weighted-query",
            post(handle_trade_build_weighted_query),
        )
        .route(
            "/api/v1/trade/search-and-rank",
            post(handle_trade_search_and_rank),
        )
        .route(
            "/api/v1/trade/lookup-stats",
            post(handle_trade_lookup_stats),
        )
        .route("/api/v1/trade/search", post(handle_trade_search_items))
        .route(
            "/api/v1/trade/auth",
            get(handle_trade_auth_get)
                .post(handle_trade_auth_post)
                .delete(handle_trade_auth_delete),
        )
        // 6b. upgrade plans + offline HTML exports
        .route(
            "/api/v1/plans",
            get(handle_plan_list).post(handle_plan_create),
        )
        .route("/api/v1/plans/export-html", post(handle_plan_export_html))
        .route(
            "/api/v1/plans/exports/{fileName}",
            get(handle_plan_serve_export),
        )
        .route(
            "/api/v1/plans/{planId}",
            get(handle_plan_get).delete(handle_plan_delete),
        )
        .route(
            "/api/v1/plans/{planId}/items/{slot}",
            patch(handle_plan_update_item_state),
        )
        .route("/api/v1/plans/{planId}/apply", post(handle_plan_apply))
        .route(
            "/api/v1/plans/{planId}/export-html",
            post(handle_plan_export_html_by_id),
        )
        // 7. assets
        .route("/api/v1/assets/status", get(handle_assets_status))
        .route(
            "/api/v1/assets/install/{packId}",
            post(handle_assets_install),
        )
        .route("/api/v1/assets/cancel/{packId}", post(handle_assets_cancel))
        .route("/api/v1/assets/import/{packId}", post(handle_assets_import))
        // 8. agent-activity
        .route(AGENT_ACTIVITY_PATH, post(handle_agent_activity))
        // 9. mcp sessions + ui action + Streamable HTTP /mcp
        .route("/api/v1/mcp/sessions", post(handle_mcp_session_renew))
        .route(
            "/api/v1/mcp/sessions/{id}",
            delete(handle_mcp_session_delete),
        )
        .route("/api/v1/ui/action", post(handle_ui_action))
        // WebSocket /ws
        .route("/ws", get(handle_ws_upgrade));

    if state.update_service.is_some() {
        router = router.route("/api/v1/system/update", get(handle_system_update));
    }

    if state.desktop_updater.is_some() {
        router = router
            .route(
                "/api/v1/system/update/state",
                get(handle_system_update_state),
            )
            .route(
                "/api/v1/system/update/skip",
                post(handle_system_update_skip),
            )
            .route(
                "/api/v1/system/update/download",
                post(handle_system_update_download),
            )
            .route(
                "/api/v1/system/update/cancel",
                post(handle_system_update_cancel),
            )
            .route(
                "/api/v1/system/update/install",
                post(handle_system_update_install),
            );
    }

    if state.open_external.is_some() {
        router = router.route(
            "/api/v1/system/open-external",
            post(handle_system_open_external),
        );
    }

    if state.mcp_http.is_some() {
        router = router.route(MCP_HTTP_PATH, any(handle_mcp_http));
    }

    router.fallback(handle_fallback).with_state(state)
}

// ---------------------------------------------------------------------------
// 1. system routes
// ---------------------------------------------------------------------------

async fn handle_system_status(State(state): State<Arc<DaemonState>>) -> Response {
    let mut result = state.service.system_status().await;
    if result.ok {
        if let Some(ref mut data) = result.data {
            data.mcp_clients = Some(state.sessions.list());
            data.mcp_http_url = state.mcp_http_url();
            data.desktop_version = state.desktop_version.clone();
            data.watcher_count = u64::from(state.watcher.is_watching());
        }
    }
    json_response(&result, StatusCode::OK)
}

async fn handle_system_doctor(State(state): State<Arc<DaemonState>>) -> Response {
    let result = state.service.system_doctor().await;
    json_response(&result, StatusCode::OK)
}

async fn handle_system_update(
    State(state): State<Arc<DaemonState>>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let Some(ref updater) = state.update_service else {
        return json_response(
            &invalid_input_result::<Value>("当前运行模式未启用桌面更新检查"),
            StatusCode::NOT_FOUND,
        );
    };
    let refresh = query.get("refresh").map(String::as_str) == Some("1");
    let result = updater.check(refresh).await;
    json_response(&result, StatusCode::OK)
}

async fn handle_system_update_state(State(state): State<Arc<DaemonState>>) -> Response {
    let Some(ref mgr) = state.desktop_updater else {
        return json_response(
            &invalid_input_result::<Value>("当前运行模式未启用桌面更新状态管理"),
            StatusCode::NOT_FOUND,
        );
    };
    let result = mgr.runtime_state();
    json_response(&result, StatusCode::OK)
}

async fn read_version_payload(body: Body) -> Result<String, Response> {
    let val = read_json_body(body, 4096, "请求体超过大小限制").await?;
    let Some(version) = val
        .get("version")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return Err(json_response(
            &invalid_input_result::<Value>("入参校验失败：version: 缺少有效的版本号字符串"),
            StatusCode::BAD_REQUEST,
        ));
    };
    Ok(version.to_owned())
}

async fn handle_system_update_skip(
    State(state): State<Arc<DaemonState>>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if !verify_headers_origin(&headers, state.allow_proxied_origin) {
        return json_response(
            &invalid_input_result::<Value>("跳过版本操作仅接受本机授权来源"),
            StatusCode::FORBIDDEN,
        );
    }
    let Some(ref mgr) = state.desktop_updater else {
        return json_response(
            &invalid_input_result::<Value>("当前运行模式未启用桌面更新状态管理"),
            StatusCode::NOT_FOUND,
        );
    };
    let version = match read_version_payload(body).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let res = mgr.skip_version(&version);
    let status = if res.ok {
        StatusCode::OK
    } else {
        StatusCode::BAD_REQUEST
    };
    json_response(&res, status)
}

async fn handle_system_update_download(
    State(state): State<Arc<DaemonState>>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if !verify_headers_origin(&headers, state.allow_proxied_origin) {
        return json_response(
            &invalid_input_result::<Value>("桌面更新下载仅接受本机授权来源"),
            StatusCode::FORBIDDEN,
        );
    }
    let Some(ref mgr) = state.desktop_updater else {
        return json_response(
            &invalid_input_result::<Value>("当前运行模式未启用桌面后台更新"),
            StatusCode::NOT_FOUND,
        );
    };
    let version = match read_version_payload(body).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let res = mgr.start_download(&version).await;
    let status = if res.ok {
        StatusCode::OK
    } else {
        StatusCode::BAD_REQUEST
    };
    json_response(&res, status)
}

async fn handle_system_update_cancel(
    State(state): State<Arc<DaemonState>>,
    headers: HeaderMap,
) -> Response {
    if !verify_headers_origin(&headers, state.allow_proxied_origin) {
        return json_response(
            &invalid_input_result::<Value>("取消更新下载仅接受本机授权来源"),
            StatusCode::FORBIDDEN,
        );
    }
    let Some(ref mgr) = state.desktop_updater else {
        return json_response(
            &invalid_input_result::<Value>("当前运行模式未启用桌面后台更新"),
            StatusCode::NOT_FOUND,
        );
    };
    let res = mgr.cancel_download().await;
    json_response(&res, StatusCode::OK)
}

async fn handle_system_update_install(
    State(state): State<Arc<DaemonState>>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if !verify_headers_origin(&headers, state.allow_proxied_origin) {
        return json_response(
            &invalid_input_result::<Value>("更新并重启操作仅接受本机授权来源"),
            StatusCode::FORBIDDEN,
        );
    }
    let Some(ref mgr) = state.desktop_updater else {
        return json_response(
            &invalid_input_result::<Value>("当前运行模式未启用桌面后台更新"),
            StatusCode::NOT_FOUND,
        );
    };
    let version = match read_version_payload(body).await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let res = mgr.install_and_restart(&version).await;
    let status = if res.ok {
        StatusCode::OK
    } else {
        StatusCode::BAD_REQUEST
    };
    json_response(&res, status)
}

fn is_allowed_external_href(raw: &str) -> bool {
    let trimmed = raw.trim();
    let Some(rest) = trimmed.strip_prefix("https://") else {
        return false;
    };
    if rest.contains(['\\', '\0', '\r', '\n', ' ']) {
        return false;
    }
    let (host_and_port, path) = match rest.find(['/', '?', '#']) {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, "/"),
    };
    let host = host_and_port
        .split('@')
        .next_back()
        .unwrap_or("")
        .to_ascii_lowercase();
    if matches!(
        host.as_str(),
        "poe.game.qq.com" | "www.pathofexile.com" | "pathofexile.tw" | "poe2-assets.kkjss.top"
    ) {
        return true;
    }
    host == "github.com" && path.starts_with("/a8655099449/poe2-copilot/releases/")
}

async fn handle_system_open_external(
    State(state): State<Arc<DaemonState>>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if !verify_headers_origin(&headers, state.allow_proxied_origin) {
        return json_response(
            &invalid_input_result::<Value>("打开外部链接仅接受本机来源"),
            StatusCode::FORBIDDEN,
        );
    }
    let Some(ref opener) = state.open_external else {
        return json_response(
            &invalid_input_result::<Value>("当前运行模式未接入原生外链打开能力"),
            StatusCode::NOT_FOUND,
        );
    };
    let val = match read_json_body(body, 4096, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let Some(url) = val.get("url").and_then(Value::as_str).map(str::trim) else {
        return json_response(
            &invalid_input_result::<Value>("缺少 url 字段"),
            StatusCode::BAD_REQUEST,
        );
    };
    if !is_allowed_external_href(url) {
        return json_response(
            &invalid_input_result::<Value>("目标链接不在允许打开的白名单域名内"),
            StatusCode::BAD_REQUEST,
        );
    }
    let url_owned = url.to_owned();
    let opener = Arc::clone(opener);
    match tokio::task::spawn_blocking(move || opener(url_owned)).await {
        Ok(Ok(())) => json_response(
            &ok_result(
                json!({ "opened": true }),
                ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
                None,
            ),
            StatusCode::OK,
        ),
        Ok(Err(err)) => json_response(
            &err_result::<Value>(
                ToolError {
                    code: ErrorCode::InternalError,
                    message: format!("无法打开默认浏览器：{err}"),
                    retryable: false,
                    retry_after_ms: None,
                    suggested_next_action: None,
                },
                ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
            ),
            StatusCode::INTERNAL_SERVER_ERROR,
        ),
        Err(err) => json_response(
            &err_result::<Value>(
                ToolError {
                    code: ErrorCode::InternalError,
                    message: format!("外链打开任务异常：{err}"),
                    retryable: false,
                    retry_after_ms: None,
                    suggested_next_action: None,
                },
                ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
            ),
            StatusCode::INTERNAL_SERVER_ERROR,
        ),
    }
}

async fn handle_system_mcp_config(State(state): State<Arc<DaemonState>>) -> Response {
    let payload = json!({
        "mcpServers": {
            "poe2-copilot": state.mcp_command,
        }
    });
    let res = ok_result(
        payload,
        ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
        Some(vec![
            "把该 JSON 粘贴到 AGY / Codex 等 Agent 的 MCP 配置中即可接入本机能力；配置指向本机 MCP 入口。"
                .to_owned(),
        ]),
    );
    json_response(&res, StatusCode::OK)
}

// ---------------------------------------------------------------------------
// 2. builds (+ ninja) routes
// ---------------------------------------------------------------------------

async fn handle_ninja_import_har(
    State(state): State<Arc<DaemonState>>,
    body: Body,
) -> Response {
    let val = match read_json_body(body, MAX_NINJA_HAR_BODY_BYTES, "HAR 请求体超出大小上限").await
    {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_ninja_import_har_input(Some(val), true) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.ninja_import_har(&input).await;
    json_response(&res, StatusCode::OK)
}

async fn handle_ninja_analyze_meta(
    State(state): State<Arc<DaemonState>>,
    body: Body,
) -> Response {
    let val = match read_json_body(body, MAX_NINJA_HAR_BODY_BYTES, "HAR 请求体超出大小上限").await
    {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_ninja_analyze_meta_input(Some(val), true) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.ninja_analyze_meta(&input).await;
    json_response(&res, StatusCode::OK)
}

async fn handle_build_list(State(state): State<Arc<DaemonState>>) -> Response {
    let res = state.service.build_list().await;
    json_response(&res, StatusCode::OK)
}

async fn handle_build_delete(State(state): State<Arc<DaemonState>>, body: Body) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_build_delete_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.build_delete(&input).await;
    if res.ok {
        if let Some(ref data) = res.data {
            state.on_build_deleted(data.clone());
        }
    }
    json_response(&res, StatusCode::OK)
}

async fn handle_build_select(State(state): State<Arc<DaemonState>>, body: Body) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_build_select_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.build_select(&input).await;
    if res.ok {
        if let Some(ref data) = res.data {
            state.on_build_selected(data.clone());
        }
    }
    json_response(&res, StatusCode::OK)
}

async fn handle_build_export(State(state): State<Arc<DaemonState>>, body: Body) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_build_export_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.build_export(&input).await;
    json_response(&res, StatusCode::OK)
}

async fn handle_build_import(State(state): State<Arc<DaemonState>>, body: Body) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_build_import_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.build_import(&input).await;
    if res.ok {
        if let Some(ref data) = res.data {
            state.on_build_imported(data.build.clone());
        }
    }
    json_response(&res, StatusCode::OK)
}

async fn handle_build_save(
    State(state): State<Arc<DaemonState>>,
    AxumPath(build_id): AxumPath<String>,
    body: Body,
) -> Response {
    let mut val =
        match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
            Ok(v) => v,
            Err(resp) => return resp,
        };
    let Some(obj) = val.as_object_mut() else {
        return json_response(
            &invalid_input_result::<Value>("入参校验失败：(root): Expected object"),
            StatusCode::BAD_REQUEST,
        );
    };
    if let Some(existing_bid) = obj.get("buildId") {
        if existing_bid.as_str() != Some(build_id.as_str()) {
            return json_response(
                &invalid_input_result::<Value>("请求体 buildId 与路径不一致"),
                StatusCode::BAD_REQUEST,
            );
        }
    }
    obj.insert("buildId".to_owned(), Value::String(build_id));

    let input = match parse_build_save_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.build_save(&input).await;
    if res.ok {
        if let Some(ref data) = res.data {
            state.on_build_imported(data.build.clone());
        }
    }
    json_response(&res, StatusCode::OK)
}

async fn handle_build_inspect(
    State(state): State<Arc<DaemonState>>,
    AxumPath(build_id): AxumPath<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let mut map = serde_json::Map::new();
    map.insert("buildId".to_owned(), Value::String(build_id));
    if let Some(section) = query.get("section") {
        map.insert("section".to_owned(), Value::String(section.clone()));
    }
    if let Some(slot) = query.get("slot") {
        map.insert("slot".to_owned(), Value::String(slot.clone()));
    }
    let input = match parse_build_inspect_input(Some(Value::Object(map))) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.build_inspect(&input).await;
    json_response(&res, StatusCode::OK)
}

// ---------------------------------------------------------------------------
// 3. clipboard routes
// ---------------------------------------------------------------------------

async fn handle_clipboard_parse(State(state): State<Arc<DaemonState>>, body: Body) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_clipboard_parse_text_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.clipboard_parse_text(&input).await;
    if res.ok {
        if let Some(ref data) = res.data {
            state.on_clipboard_parsed(data.item.clone(), data.raw_length, "manual");
        }
    }
    json_response(&res, StatusCode::OK)
}

async fn handle_clipboard_read(State(state): State<Arc<DaemonState>>, body: Body) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_clipboard_read_latest_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.clipboard_read_latest(&input).await;
    if res.ok {
        if let Some(ref data) = res.data {
            if let Some(ref item) = data.item {
                state.on_clipboard_parsed(item.clone(), data.raw_length, "read");
            }
        }
    }
    json_response(&res, StatusCode::OK)
}

async fn handle_clipboard_watch_post(
    State(state): State<Arc<DaemonState>>,
    body: Body,
) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_clipboard_watch_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    if input.enabled {
        state.watcher.start(input.interval_ms);
    } else {
        state.watcher.stop();
    }
    let status = state.watcher.status();
    let hint = if status.watching {
        format!(
            "已开启剪贴板只读监听（每 {} ms 轮询，仅在文本变化且可解析时通过 WebSocket 推送）。",
            status.interval_ms.unwrap_or(input.interval_ms)
        )
    } else {
        "剪贴板监听已关闭。".to_owned()
    };
    let res = ok_result(
        status,
        ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
        Some(vec![hint]),
    );
    json_response(&res, StatusCode::OK)
}

async fn handle_clipboard_watch_get(State(state): State<Arc<DaemonState>>) -> Response {
    let res = ok_result(
        state.watcher.status(),
        ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
        None,
    );
    json_response(&res, StatusCode::OK)
}

// ---------------------------------------------------------------------------
// 4. items routes
// ---------------------------------------------------------------------------

async fn handle_item_share(State(state): State<Arc<DaemonState>>, body: Body) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_item_share_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.item_share(&input).await;
    json_response(&res, StatusCode::OK)
}

// ---------------------------------------------------------------------------
// 5. sim routes
// ---------------------------------------------------------------------------

async fn handle_sim_calc_stats(State(state): State<Arc<DaemonState>>, body: Body) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_sim_calc_stats_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.sim_calc_stats(&input).await;
    json_response(&res, StatusCode::OK)
}

async fn handle_sim_diagnose_defense(
    State(state): State<Arc<DaemonState>>,
    body: Body,
) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_sim_diagnose_defense_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.sim_diagnose_defense(&input).await;
    json_response(&res, StatusCode::OK)
}

async fn handle_sim_stat_weights(State(state): State<Arc<DaemonState>>, body: Body) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_sim_stat_weights_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.sim_stat_weights(&input).await;
    json_response(&res, StatusCode::OK)
}

async fn handle_sim_diff_item(State(state): State<Arc<DaemonState>>, body: Body) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_sim_diff_item_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.sim_diff_item(&input).await;
    json_response(&res, StatusCode::OK)
}

async fn handle_sim_diff_tree(State(state): State<Arc<DaemonState>>, body: Body) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_sim_diff_tree_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.sim_diff_tree(&input).await;
    json_response(&res, StatusCode::OK)
}

// ---------------------------------------------------------------------------
// 6. trade routes
// ---------------------------------------------------------------------------

async fn handle_trade_item_link(State(state): State<Arc<DaemonState>>, body: Body) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_trade_item_link_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.trade_item_link(&input).await;
    json_response(&res, StatusCode::OK)
}

async fn handle_trade_build_weighted_query(
    State(state): State<Arc<DaemonState>>,
    body: Body,
) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_trade_build_weighted_query_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.trade_build_weighted_query(&input).await;
    json_response(&res, StatusCode::OK)
}

async fn handle_trade_search_and_rank(
    State(state): State<Arc<DaemonState>>,
    body: Body,
) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_trade_search_and_rank_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.trade_search_and_rank(&input).await;
    json_response(&res, StatusCode::OK)
}

async fn handle_trade_auth_get(State(state): State<Arc<DaemonState>>) -> Response {
    let res = state.service.trade_auth_status().await;
    json_response(&res, StatusCode::OK)
}

async fn handle_trade_auth_post(
    State(state): State<Arc<DaemonState>>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if !verify_headers_origin(&headers, state.allow_proxied_origin) {
        return json_response(
            &invalid_input_result::<Value>("市集授权配置仅接受本机来源"),
            StatusCode::FORBIDDEN,
        );
    }
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_trade_auth_update_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.trade_auth_set(&input).await;
    json_response(&res, StatusCode::OK)
}

async fn handle_trade_auth_delete(
    State(state): State<Arc<DaemonState>>,
    headers: HeaderMap,
) -> Response {
    if !verify_headers_origin(&headers, state.allow_proxied_origin) {
        return json_response(
            &invalid_input_result::<Value>("市集授权清理仅接受本机来源"),
            StatusCode::FORBIDDEN,
        );
    }
    let res = state.service.trade_auth_clear().await;
    json_response(&res, StatusCode::OK)
}

async fn handle_trade_lookup_stats(
    State(state): State<Arc<DaemonState>>,
    body: Body,
) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_trade_lookup_stats_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.trade_lookup_stats(&input).await;
    json_response(&res, StatusCode::OK)
}

async fn handle_trade_search_items(
    State(state): State<Arc<DaemonState>>,
    body: Body,
) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_trade_search_items_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.trade_search_items(&input).await;
    json_response(&res, StatusCode::OK)
}

// ---------------------------------------------------------------------------
// 6b. upgrade plans + offline HTML export routes
// ---------------------------------------------------------------------------

async fn handle_plan_list(
    State(state): State<Arc<DaemonState>>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let mut map = serde_json::Map::new();
    if let Some(bid) = query.get("buildId").filter(|s| !s.trim().is_empty()) {
        map.insert("buildId".to_owned(), Value::String(bid.clone()));
    }
    let input = match parse_plan_list_input(Some(Value::Object(map))) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.plan_list(&input).await;
    json_response(&res, StatusCode::OK)
}

async fn handle_plan_create(
    State(state): State<Arc<DaemonState>>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if !verify_headers_origin(&headers, state.allow_proxied_origin) {
        return json_response(
            &invalid_input_result::<Value>("换装方案写入仅接受本机授权来源"),
            StatusCode::FORBIDDEN,
        );
    }
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_plan_create_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.plan_create(&input).await;
    json_response(&res, StatusCode::OK)
}

async fn handle_plan_get(
    State(state): State<Arc<DaemonState>>,
    AxumPath(plan_id): AxumPath<String>,
) -> Response {
    let input = match parse_plan_get_input(Some(json!({ "planId": plan_id }))) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.plan_get(&input).await;
    json_response(&res, StatusCode::OK)
}

async fn handle_plan_delete(
    State(state): State<Arc<DaemonState>>,
    headers: HeaderMap,
    AxumPath(plan_id): AxumPath<String>,
) -> Response {
    if !verify_headers_origin(&headers, state.allow_proxied_origin) {
        return json_response(
            &invalid_input_result::<Value>("换装方案删除仅接受本机授权来源"),
            StatusCode::FORBIDDEN,
        );
    }
    let input = match parse_plan_delete_input(Some(json!({ "planId": plan_id }))) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.plan_delete(&input).await;
    json_response(&res, StatusCode::OK)
}

async fn handle_plan_update_item_state(
    State(state): State<Arc<DaemonState>>,
    headers: HeaderMap,
    AxumPath((plan_id, slot)): AxumPath<(String, String)>,
    body: Body,
) -> Response {
    if !verify_headers_origin(&headers, state.allow_proxied_origin) {
        return json_response(
            &invalid_input_result::<Value>("购物状态更新仅接受本机授权来源"),
            StatusCode::FORBIDDEN,
        );
    }
    let mut val =
        match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
            Ok(v) => v,
            Err(resp) => return resp,
        };
    let Some(obj) = val.as_object_mut() else {
        return json_response(
            &invalid_input_result::<Value>("入参校验失败：(root): Expected object"),
            StatusCode::BAD_REQUEST,
        );
    };
    obj.insert("planId".to_owned(), Value::String(plan_id));
    obj.insert("slot".to_owned(), Value::String(slot));
    let input = match parse_plan_update_item_state_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.plan_update_item_state(&input).await;
    json_response(&res, StatusCode::OK)
}

async fn handle_plan_apply(
    State(state): State<Arc<DaemonState>>,
    headers: HeaderMap,
    AxumPath(plan_id): AxumPath<String>,
    body: Body,
) -> Response {
    if !verify_headers_origin(&headers, state.allow_proxied_origin) {
        return json_response(
            &invalid_input_result::<Value>("应用换装方案仅接受本机授权来源"),
            StatusCode::FORBIDDEN,
        );
    }
    let mut val =
        match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
            Ok(v) => v,
            Err(resp) => return resp,
        };
    let Some(obj) = val.as_object_mut() else {
        return json_response(
            &invalid_input_result::<Value>("入参校验失败：(root): Expected object"),
            StatusCode::BAD_REQUEST,
        );
    };
    obj.insert("planId".to_owned(), Value::String(plan_id));
    let input = match parse_plan_apply_to_build_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.service.plan_apply_to_build(&input).await;
    if res.ok {
        if let Some(ref data) = res.data {
            if let Some(list_data) = state.service.build_list().await.data {
                if let Some(summary) = list_data
                    .builds
                    .into_iter()
                    .find(|b| b.build_id == data.build_id)
                {
                    state.on_build_imported(summary);
                }
            }
        }
    }
    json_response(&res, StatusCode::OK)
}

fn attach_export_preview_url(res: &mut ToolResult<poe2_contracts::PlanExportHtmlOutput>) {
    if res.ok {
        if let Some(ref mut data) = res.data {
            if data.preview_url.is_none() {
                data.preview_url = Some(format!(
                    "/api/v1/plans/exports/{}",
                    urlencoding::encode(&data.file_name)
                ));
            }
        }
    }
}

async fn handle_plan_export_html(
    State(state): State<Arc<DaemonState>>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if !verify_headers_origin(&headers, state.allow_proxied_origin) {
        return json_response(
            &invalid_input_result::<Value>("HTML 导出仅接受本机授权来源"),
            StatusCode::FORBIDDEN,
        );
    }
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_plan_export_html_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let mut res = state.service.plan_export_html(&input).await;
    attach_export_preview_url(&mut res);
    json_response(&res, StatusCode::OK)
}

async fn handle_plan_export_html_by_id(
    State(state): State<Arc<DaemonState>>,
    headers: HeaderMap,
    AxumPath(plan_id): AxumPath<String>,
    body: Body,
) -> Response {
    if !verify_headers_origin(&headers, state.allow_proxied_origin) {
        return json_response(
            &invalid_input_result::<Value>("HTML 导出仅接受本机授权来源"),
            StatusCode::FORBIDDEN,
        );
    }
    let mut val =
        match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
            Ok(v) => v,
            Err(resp) => return resp,
        };
    let Some(obj) = val.as_object_mut() else {
        return json_response(
            &invalid_input_result::<Value>("入参校验失败：(root): Expected object"),
            StatusCode::BAD_REQUEST,
        );
    };
    obj.insert("planId".to_owned(), Value::String(plan_id));
    let input = match parse_plan_export_html_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let mut res = state.service.plan_export_html(&input).await;
    attach_export_preview_url(&mut res);
    json_response(&res, StatusCode::OK)
}

fn is_safe_export_html_filename(name: &str) -> bool {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.len() > 240 || !trimmed.ends_with(".html") {
        return false;
    }
    if trimmed.contains("..")
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.chars().any(|c| c.is_control())
    {
        return false;
    }
    true
}

async fn handle_plan_serve_export(
    State(state): State<Arc<DaemonState>>,
    AxumPath(file_name): AxumPath<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    if !is_safe_export_html_filename(&file_name) {
        return json_response(
            &invalid_input_result::<Value>("非法的导出 HTML 文件名"),
            StatusCode::BAD_REQUEST,
        );
    }
    let mut resolved_file: Option<PathBuf> = None;
    for allowed_dir in state.service.allowed_export_dirs() {
        let Ok(canon_dir) = allowed_dir.canonicalize() else {
            continue;
        };
        let candidate = canon_dir.join(&file_name);
        let Ok(canon_file) = candidate.canonicalize() else {
            continue;
        };
        if canon_file.starts_with(&canon_dir) && canon_file.is_file() {
            resolved_file = Some(canon_file);
            break;
        }
    }
    let Some(target) = resolved_file else {
        return json_response(
            &invalid_input_result::<Value>("未找到对应的导出 HTML 文件"),
            StatusCode::NOT_FOUND,
        );
    };
    let Ok(bytes) = tokio::fs::read(&target).await else {
        return json_response(
            &invalid_input_result::<Value>("读取导出 HTML 文件失败"),
            StatusCode::INTERNAL_SERVER_ERROR,
        );
    };

    let mut resp = Response::new(Body::from(bytes));
    *resp.status_mut() = StatusCode::OK;
    resp.headers_mut().insert(
        "content-type",
        HeaderValue::from_static("text/html; charset=utf-8"),
    );
    resp.headers_mut()
        .insert("cache-control", HeaderValue::from_static("no-store"));
    resp.headers_mut().insert(
        "content-security-policy",
        HeaderValue::from_static(
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src https: data:;",
        ),
    );
    if query.get("download").map(String::as_str) == Some("1") {
        let encoded = urlencoding::encode(&file_name);
        if let Ok(hv) = HeaderValue::from_str(&format!(
            "attachment; filename=\"poe2-plan.html\"; filename*=UTF-8''{encoded}"
        )) {
            resp.headers_mut().insert("content-disposition", hv);
        }
    }
    resp
}

// ---------------------------------------------------------------------------
// 7. assets routes
// ---------------------------------------------------------------------------

async fn handle_assets_status(State(state): State<Arc<DaemonState>>) -> Response {
    let res = state.service.asset_status().await;
    json_response(&res, StatusCode::OK)
}

async fn handle_assets_install(
    State(state): State<Arc<DaemonState>>,
    headers: HeaderMap,
    AxumPath(pack_id_raw): AxumPath<String>,
    body: Body,
) -> Response {
    if !verify_headers_origin(&headers, state.allow_proxied_origin) {
        return json_response(
            &invalid_input_result::<Value>("资源包下载仅接受本机授权来源"),
            StatusCode::FORBIDDEN,
        );
    }
    let pack_id = match parse_asset_pack_id(&pack_id_raw) {
        Ok(id) => id,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let Some(obj) = val.as_object() else {
        return json_response(
            &invalid_input_result::<Value>("入参校验失败：(root): Expected object"),
            StatusCode::BAD_REQUEST,
        );
    };
    let manifest_url = match obj.get("manifestUrl") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if !s.trim().is_empty() => Some(s.trim().to_owned()),
        Some(_) => {
            return json_response(
                &invalid_input_result::<Value>("入参校验失败：manifestUrl 须为非空字符串"),
                StatusCode::BAD_REQUEST,
            )
        }
    };
    let res = state
        .service
        .asset_install(&AssetInstallInput {
            pack_id,
            manifest_url,
        })
        .await;
    json_response(&res, StatusCode::OK)
}

async fn handle_assets_cancel(
    State(state): State<Arc<DaemonState>>,
    headers: HeaderMap,
    AxumPath(pack_id_raw): AxumPath<String>,
) -> Response {
    if !verify_headers_origin(&headers, state.allow_proxied_origin) {
        return json_response(
            &invalid_input_result::<Value>("资源包取消仅接受本机授权来源"),
            StatusCode::FORBIDDEN,
        );
    }
    let pack_id = match parse_asset_pack_id(&pack_id_raw) {
        Ok(id) => id,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state
        .service
        .asset_cancel(&AssetCancelInput { pack_id })
        .await;
    json_response(&res, StatusCode::OK)
}

fn is_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

async fn handle_assets_import(
    State(state): State<Arc<DaemonState>>,
    headers: HeaderMap,
    AxumPath(pack_id_raw): AxumPath<String>,
    Query(query): Query<HashMap<String, String>>,
    body: Body,
) -> Response {
    if !verify_headers_origin(&headers, state.allow_proxied_origin) {
        return json_response(
            &invalid_input_result::<Value>("离线资源包导入仅接受本机授权来源"),
            StatusCode::FORBIDDEN,
        );
    }
    let pack_id = match parse_asset_pack_id(&pack_id_raw) {
        Ok(id) => id,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };

    let expected_sha256 = match query.get("sha256").map(|s| s.trim()).filter(|s| !s.is_empty()) {
        None => None,
        Some(raw_sha) => {
            if !is_sha256_hex(raw_sha) {
                return json_response(
                    &invalid_input_result::<Value>(
                        "入参校验失败：sha256: 须为 64 位十六进制 SHA-256 摘要",
                    ),
                    StatusCode::BAD_REQUEST,
                );
            }
            Some(raw_sha.to_ascii_lowercase())
        }
    };
    let version = match query.get("version").map(|s| s.trim()).filter(|s| !s.is_empty()) {
        None => None,
        Some(v) => {
            if v.chars().count() > 64 {
                return json_response(
                    &invalid_input_result::<Value>("入参校验失败：version: 长度不能超过 64"),
                    StatusCode::BAD_REQUEST,
                );
            }
            Some(v.to_owned())
        }
    };

    if let Some(cl) = headers
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<usize>().ok())
    {
        if cl > MAX_OFFLINE_ARCHIVE_BYTES {
            return json_response(
                &invalid_input_result::<Value>("离线资源包体积超过 64MB 安全上限"),
                StatusCode::PAYLOAD_TOO_LARGE,
            );
        }
    }

    let Ok(raw_bytes) = to_bytes(body, MAX_OFFLINE_ARCHIVE_BYTES).await else {
        return json_response(
            &invalid_input_result::<Value>("离线资源包体积超过 64MB 安全上限"),
            StatusCode::PAYLOAD_TOO_LARGE,
        );
    };
    if raw_bytes.is_empty() {
        return json_response(
            &invalid_input_result::<Value>("离线资源包请求体为空"),
            StatusCode::BAD_REQUEST,
        );
    }

    let res = state
        .service
        .asset_import(
            pack_id,
            &raw_bytes,
            ImportArchiveOptions {
                expected_sha256,
                version,
            },
        )
        .await;
    json_response(&res, StatusCode::OK)
}

// ---------------------------------------------------------------------------
// 8. agent-activity route
// ---------------------------------------------------------------------------

async fn handle_agent_activity(
    State(state): State<Arc<DaemonState>>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if !verify_headers_origin(&headers, state.allow_proxied_origin) {
        return json_response(
            &invalid_input_result::<Value>("AI 活动仅接受本机来源"),
            StatusCode::FORBIDDEN,
        );
    }
    let content_type = headers
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(';').next())
        .map(|s| s.trim().to_ascii_lowercase());
    if content_type.as_deref() != Some("application/json") {
        return json_response(
            &invalid_input_result::<Value>("AI 活动请求须使用 application/json"),
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
        );
    }
    let val = match read_json_body(
        body,
        MAX_AGENT_ACTIVITY_BODY_BYTES,
        "AI 活动请求超过大小限制",
    )
    .await
    {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_agent_activity_http_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let res = state.activity.report(&input);
    let status = if res.ok {
        StatusCode::OK
    } else {
        StatusCode::BAD_REQUEST
    };
    json_response(&res, status)
}

// ---------------------------------------------------------------------------
// 9. mcp routes + Streamable HTTP /mcp + WebSocket /ws
// ---------------------------------------------------------------------------

async fn handle_mcp_session_renew(
    State(state): State<Arc<DaemonState>>,
    body: Body,
) -> Response {
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let input = match parse_mcp_session_input(Some(val)) {
        Ok(i) => i,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };
    let out = state.sessions.renew(input);
    let res = ok_result(out, ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0), None);
    json_response(&res, StatusCode::OK)
}

async fn handle_mcp_session_delete(
    State(state): State<Arc<DaemonState>>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let out = state.sessions.remove(&id);
    let res = ok_result(out, ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0), None);
    json_response(&res, StatusCode::OK)
}

async fn handle_ui_action(State(state): State<Arc<DaemonState>>, body: Body) -> Response {
    let started = state.now_ms();
    let val = match read_json_body(body, MAX_DEFAULT_JSON_BODY_BYTES, "请求体超过大小限制").await {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let action = match parse_ui_action(Some(val)) {
        Ok(a) => a,
        Err(msg) => {
            return json_response(&invalid_input_result::<Value>(msg), StatusCode::BAD_REQUEST)
        }
    };

    let build_id_to_check = match &action {
        UiAction::FocusView { build_id, .. } => build_id.clone(),
        UiAction::PreviewTree { build_id, .. } => Some(build_id.clone()),
        UiAction::PreviewItem { build_id, .. } => Some(build_id.clone()),
        UiAction::PreviewPlan { build_id, .. } => Some(build_id.clone()),
        UiAction::Notify { .. } => None,
    };
    if let Some(bid) = build_id_to_check {
        let check = state
            .service
            .build_inspect(&BuildInspectInput {
                build_id: bid,
                section: BuildInspectSection::Summary,
                slot: None,
            })
            .await;
        if !check.ok {
            let failed: ToolResult<Value> = ToolResult {
                ok: false,
                data: None,
                error: check.error,
                meta: check.meta,
                hints: None,
            };
            return json_response(&failed, StatusCode::OK);
        }
    }
    if let UiAction::PreviewPlan { plan_id, .. } = &action {
        let plan_check = state
            .service
            .plan_get(&poe2_contracts::PlanGetInput {
                plan_id: plan_id.clone(),
            })
            .await;
        if !plan_check.ok {
            let failed: ToolResult<Value> = ToolResult {
                ok: false,
                data: None,
                error: plan_check.error,
                meta: plan_check.meta,
                hints: None,
            };
            return json_response(&failed, StatusCode::OK);
        }
    }

    let delivered_clients = state.broadcast_ui_action(action.clone());
    let hints = if delivered_clients == 0 {
        Some(vec!["当前未检测到打开的客户端界面".to_owned()])
    } else {
        None
    };
    let elapsed = state.now_ms().saturating_sub(started) as f64;
    let res = ok_result(
        UiActionOutput {
            delivered_clients,
            action,
        },
        ToolMetaInput::new(ToolMetaSource::LocalStore, elapsed),
        hints,
    );
    json_response(&res, StatusCode::OK)
}

async fn handle_mcp_http(
    State(state): State<Arc<DaemonState>>,
    method: Method,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let hub_opt = state
        .mcp_http
        .as_ref()
        .and_then(|slot| slot.read().ok().and_then(|g| g.clone()));
    let Some(hub) = hub_opt else {
        return json_response(
            &invalid_input_result::<Value>("Streamable HTTP MCP 未启用"),
            StatusCode::NOT_FOUND,
        );
    };
    let local_port = state.endpoint.read().map(|g| g.port).unwrap_or(18_888);
    hub.handle_request(
        method,
        headers,
        body,
        local_port,
        state.allow_proxied_origin,
    )
    .await
}

async fn handle_ws_upgrade(
    ws_res: Result<WebSocketUpgrade, WebSocketUpgradeRejection>,
    State(state): State<Arc<DaemonState>>,
    headers: HeaderMap,
) -> Response {
    let Ok(ws) = ws_res else {
        return json_response(
            &invalid_input_result::<Value>("/ws 仅接受 WebSocket 升级请求"),
            StatusCode::UPGRADE_REQUIRED,
        );
    };
    if !verify_headers_origin(&headers, state.allow_proxied_origin) {
        return json_response(
            &invalid_input_result::<Value>("WebSocket 仅接受本机授权来源"),
            StatusCode::FORBIDDEN,
        );
    }
    let sub = state.hub.subscribe();
    ws.on_upgrade(move |socket| run_ws_connection(socket, state, sub))
}

async fn run_ws_connection(
    mut socket: WebSocket,
    state: Arc<DaemonState>,
    mut sub: crate::events::EventSubscription,
) {
    let now_ms = state.now_ms();
    let initial_events = [
        DaemonEvent::daemon_heartbeat(state.uptime_ms(), now_ms),
        DaemonEvent::mcp_clients_changed(&state.sessions.list(), now_ms),
        DaemonEvent::agent_activity_snapshot(&state.activity.snapshot(), now_ms),
    ];
    for ev in &initial_events {
        let Ok(payload) = serde_json::to_string(ev) else {
            continue;
        };
        if socket.send(Message::Text(payload.into())).await.is_err() {
            return;
        }
    }

    loop {
        tokio::select! {
            changed = sub.shutdown_rx.changed() => {
                if changed.is_err() || *sub.shutdown_rx.borrow() {
                    let _ = socket.send(Message::Close(None)).await;
                    break;
                }
            }
            broadcast_msg = sub.rx.recv() => {
                match broadcast_msg {
                    Ok(text) => {
                        if socket.send(Message::Text(text.into())).await.is_err() {
                            break;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(Message::Ping(payload))) => {
                        if socket.send(Message::Pong(payload)).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                    _ => {}
                }
            }
        }
    }
}

async fn handle_fallback(
    State(state): State<Arc<DaemonState>>,
    method: Method,
    uri: Uri,
) -> Response {
    let path = uri.path();
    if path == "/api" || path.starts_with("/api/") {
        return json_response(
            &invalid_input_result::<Value>(format!("未知接口 {method} {path}")),
            StatusCode::NOT_FOUND,
        );
    }
    serve_web_asset(
        state.web_dist_dir.as_deref(),
        path,
        Some(&state.assets_root_dir),
    )
    .await
}
