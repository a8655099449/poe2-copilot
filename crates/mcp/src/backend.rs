use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use poe2_contracts::{
    err_result, ok_result, AgentActivityHttpInput, AgentActivityKind, AgentActivityReceipt,
    BuildDeleteOutput, BuildInspectInput, BuildInspectSection, BuildSelectOutput, BuildSummary,
    ErrorCode, McpClientSession, McpSessionInput, McpSessionOutput, ParsedItem,
    SystemStatusOutput, ToolError, ToolMetaInput, ToolMetaSource, ToolResult, UiAction,
    UiActionOutput, AGENT_ACTIVITY_PATH, MCP_GUIDE_PATH,
};
use poe2_core::{default_data_dir, read_daemon_location, Poe2CoreService};
use serde::Serialize;
use serde_json::{json, Value};

use crate::validation::{
    invalid_input_result, parse_agent_activity_report_input, parse_build_delete_input,
    parse_build_export_input, parse_build_import_input, parse_build_inspect_input,
    parse_build_list_input, parse_build_save_input, parse_build_select_input,
    parse_clipboard_parse_text_input, parse_clipboard_read_latest_input, parse_item_share_input,
    parse_ninja_analyze_meta_input, parse_ninja_import_har_input, parse_plan_create_input,
    parse_plan_export_html_input, parse_plan_get_input, parse_plan_list_input,
    parse_sim_calc_stats_input, parse_sim_diagnose_defense_input, parse_sim_diff_item_input,
    parse_sim_diff_tree_input, parse_sim_stat_weights_input, parse_system_doctor_input,
    parse_system_status_input, parse_trade_build_weighted_query_input, parse_trade_item_link_input,
    parse_trade_lookup_stats_input, parse_trade_search_and_rank_input,
    parse_trade_search_items_input, parse_ui_focus_view_input, parse_ui_preview_item_input,
    parse_ui_preview_plan_input, parse_ui_preview_tree_input,
};

pub const DEFAULT_DAEMON_URL: &str = "http://127.0.0.1:18888";

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

pub fn daemon_unavailable(message: &str, duration_ms: f64) -> ToolResult<Value> {
    err_result(
        ToolError {
            code: ErrorCode::UnsupportedOperation,
            message: message.to_owned(),
            retryable: true,
            retry_after_ms: None,
            suggested_next_action: Some(
                "请启动 PoE2 Copilot 客户端后重新连接 MCP。".to_owned(),
            ),
        },
        ToolMetaInput::new(ToolMetaSource::LocalStore, duration_ms),
    )
}

fn to_value_result<T: Serialize>(result: ToolResult<T>) -> ToolResult<Value> {
    let data = result
        .data
        .and_then(|d| serde_json::to_value(d).ok());
    ToolResult {
        ok: result.ok,
        data,
        error: result.error,
        meta: result.meta,
        hints: result.hints,
    }
}

pub async fn execute_core_tool(
    service: &Poe2CoreService,
    name: &str,
    args: Option<Value>,
) -> Option<ToolResult<Value>> {
    let res = match name {
        "system_status" => match parse_system_status_input(args) {
            Ok(_) => to_value_result(service.system_status().await),
            Err(msg) => invalid_input_result(msg),
        },
        "system_doctor" => match parse_system_doctor_input(args) {
            Ok(_) => to_value_result(service.system_doctor().await),
            Err(msg) => invalid_input_result(msg),
        },
        "ninja_import_har" => match parse_ninja_import_har_input(args, false) {
            Ok(input) => to_value_result(service.ninja_import_har(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "ninja_analyze_meta" => match parse_ninja_analyze_meta_input(args, false) {
            Ok(input) => to_value_result(service.ninja_analyze_meta(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "build_import" => match parse_build_import_input(args) {
            Ok(input) => to_value_result(service.build_import(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "build_save" => match parse_build_save_input(args) {
            Ok(input) => to_value_result(service.build_save(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "build_export" => match parse_build_export_input(args) {
            Ok(input) => to_value_result(service.build_export(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "build_select" => match parse_build_select_input(args) {
            Ok(input) => to_value_result(service.build_select(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "build_delete" => match parse_build_delete_input(args) {
            Ok(input) => to_value_result(service.build_delete(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "build_list" => match parse_build_list_input(args) {
            Ok(_) => to_value_result(service.build_list().await),
            Err(msg) => invalid_input_result(msg),
        },
        "build_inspect" => match parse_build_inspect_input(args) {
            Ok(input) => to_value_result(service.build_inspect(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "clipboard_parse_text" => match parse_clipboard_parse_text_input(args) {
            Ok(input) => to_value_result(service.clipboard_parse_text(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "clipboard_read_latest" => match parse_clipboard_read_latest_input(args) {
            Ok(input) => to_value_result(service.clipboard_read_latest(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "sim_calc_stats" => match parse_sim_calc_stats_input(args) {
            Ok(input) => to_value_result(service.sim_calc_stats(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "sim_diagnose_defense" => match parse_sim_diagnose_defense_input(args) {
            Ok(input) => to_value_result(service.sim_diagnose_defense(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "sim_stat_weights" => match parse_sim_stat_weights_input(args) {
            Ok(input) => to_value_result(service.sim_stat_weights(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "sim_diff_item" => match parse_sim_diff_item_input(args) {
            Ok(input) => to_value_result(service.sim_diff_item(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "sim_diff_tree" => match parse_sim_diff_tree_input(args) {
            Ok(input) => to_value_result(service.sim_diff_tree(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "item_share" => match parse_item_share_input(args) {
            Ok(input) => to_value_result(service.item_share(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "trade_item_link" => match parse_trade_item_link_input(args) {
            Ok(input) => to_value_result(service.trade_item_link(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "trade_build_weighted_query" => match parse_trade_build_weighted_query_input(args) {
            Ok(input) => to_value_result(service.trade_build_weighted_query(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "trade_search_and_rank" => match parse_trade_search_and_rank_input(args) {
            Ok(input) => to_value_result(service.trade_search_and_rank(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "trade_lookup_stats" => match parse_trade_lookup_stats_input(args) {
            Ok(input) => to_value_result(service.trade_lookup_stats(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "trade_search_items" => match parse_trade_search_items_input(args) {
            Ok(input) => to_value_result(service.trade_search_items(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "plan_create" => match parse_plan_create_input(args) {
            Ok(input) => to_value_result(service.plan_create(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "plan_list" => match parse_plan_list_input(args) {
            Ok(input) => to_value_result(service.plan_list(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "plan_get" => match parse_plan_get_input(args) {
            Ok(input) => to_value_result(service.plan_get(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        "plan_export_html" => match parse_plan_export_html_input(args) {
            Ok(input) => to_value_result(service.plan_export_html(&input).await),
            Err(msg) => invalid_input_result(msg),
        },
        _ => return None,
    };
    Some(res)
}

pub fn parse_ui_tool_action(name: &str, args: Option<Value>) -> Option<Result<UiAction, String>> {
    match name {
        "ui_focus_view" => Some(parse_ui_focus_view_input(args).map(|input| UiAction::FocusView {
            build_id: input.build_id,
            view: input.view,
            message: input.message,
        })),
        "ui_preview_tree" => {
            Some(
                parse_ui_preview_tree_input(args).map(|input| UiAction::PreviewTree {
                    build_id: input.build_id,
                    nodes: input.nodes,
                    summary: input.summary,
                }),
            )
        }
        "ui_preview_item" => {
            Some(
                parse_ui_preview_item_input(args).map(|input| UiAction::PreviewItem {
                    build_id: input.build_id,
                    slot: input.slot,
                    item_text: input.item_text,
                    name: input.name,
                    base: input.base,
                    rarity: input.rarity,
                    mods: input.mods,
                    message: input.message,
                }),
            )
        }
        "ui_preview_plan" => {
            Some(
                parse_ui_preview_plan_input(args).map(|input| UiAction::PreviewPlan {
                    build_id: input.build_id,
                    plan_id: input.plan_id,
                    message: input.message,
                }),
            )
        }
        _ => None,
    }
}

pub trait McpBackend: Send + Sync {
    fn guide_url(&self) -> Option<String> {
        None
    }

    fn has_host(&self) -> bool {
        false
    }

    fn renew_session<'a>(
        &'a self,
        _id: Option<String>,
        _client_name: &'a str,
        _client_version: Option<&'a str>,
    ) -> BoxFuture<'a, Option<String>> {
        Box::pin(async { None })
    }

    fn remove_session<'a>(&'a self, _id: &'a str) -> BoxFuture<'a, ()> {
        Box::pin(async {})
    }

    fn report_tool_activity<'a>(
        &'a self,
        _client_name: &'a str,
        _message: &'a str,
    ) -> BoxFuture<'a, ()> {
        Box::pin(async {})
    }

    fn call_tool<'a>(
        &'a self,
        name: &'a str,
        args: Option<Value>,
        client_name: &'a str,
    ) -> BoxFuture<'a, ToolResult<Value>>;
}

/// 纯本地无守护进程模式：22 个业务工具直连 `Poe2CoreService`，UI 与活动工具安全返回 `daemon_unavailable`。
pub struct LocalCoreBackend {
    service: Arc<Poe2CoreService>,
}

impl LocalCoreBackend {
    pub fn new(service: Arc<Poe2CoreService>) -> Self {
        Self { service }
    }
}

impl McpBackend for LocalCoreBackend {
    fn call_tool<'a>(
        &'a self,
        name: &'a str,
        args: Option<Value>,
        _client_name: &'a str,
    ) -> BoxFuture<'a, ToolResult<Value>> {
        Box::pin(async move {
            if let Some(res) = execute_core_tool(&self.service, name, args.clone()).await {
                return res;
            }
            if let Some(ui_res) = parse_ui_tool_action(name, args.clone()) {
                return match ui_res {
                    Ok(_) => daemon_unavailable("当前未检测到打开的客户端界面", 0.0),
                    Err(msg) => invalid_input_result(msg),
                };
            }
            if name == "agent_activity_report" {
                return match parse_agent_activity_report_input(args) {
                    Ok(_) => daemon_unavailable("当前未检测到打开的客户端界面", 0.0),
                    Err(msg) => invalid_input_result(msg),
                };
            }
            invalid_input_result(format!("未知工具：{name}"))
        })
    }
}

/// 嵌入 `poe2-daemon` 进程内运行的回调桥接：零 HTTP 回路开销，直接驱动 WS 广播与会话列表。
pub trait DaemonHostBridge: Send + Sync {
    fn daemon_url(&self) -> String;
    fn list_mcp_clients(&self) -> Vec<McpClientSession>;
    fn mcp_http_url(&self) -> Option<String>;
    fn desktop_version(&self) -> Option<String>;
    fn renew_mcp_session(&self, input: McpSessionInput) -> McpSessionOutput;
    fn remove_mcp_session(&self, id: &str) -> McpSessionOutput;
    fn report_activity(&self, input: AgentActivityHttpInput) -> ToolResult<AgentActivityReceipt>;
    fn broadcast_ui_action(&self, action: UiAction) -> u64;
    fn on_build_imported(&self, build: BuildSummary);
    fn on_build_selected(&self, selected: BuildSelectOutput);
    fn on_build_deleted(&self, deleted: BuildDeleteOutput);
    fn on_clipboard_parsed(&self, item: ParsedItem, raw_length: u64, origin: &'static str);
}

pub struct EmbeddedDaemonBackend {
    service: Arc<Poe2CoreService>,
    host: Arc<dyn DaemonHostBridge>,
}

impl EmbeddedDaemonBackend {
    pub fn new(service: Arc<Poe2CoreService>, host: Arc<dyn DaemonHostBridge>) -> Self {
        Self { service, host }
    }
}

impl McpBackend for EmbeddedDaemonBackend {
    fn guide_url(&self) -> Option<String> {
        let base = self.host.daemon_url();
        Some(format!("{}{MCP_GUIDE_PATH}", base.trim_end_matches('/')))
    }

    fn has_host(&self) -> bool {
        true
    }

    fn renew_session<'a>(
        &'a self,
        id: Option<String>,
        client_name: &'a str,
        client_version: Option<&'a str>,
    ) -> BoxFuture<'a, Option<String>> {
        Box::pin(async move {
            let out = self.host.renew_mcp_session(McpSessionInput {
                id,
                client_name: client_name.to_owned(),
                client_version: client_version.map(ToOwned::to_owned),
            });
            Some(out.id)
        })
    }

    fn remove_session<'a>(&'a self, id: &'a str) -> BoxFuture<'a, ()> {
        Box::pin(async move {
            let _ = self.host.remove_mcp_session(id);
        })
    }

    fn report_tool_activity<'a>(
        &'a self,
        client_name: &'a str,
        message: &'a str,
    ) -> BoxFuture<'a, ()> {
        Box::pin(async move {
            let _ = self.host.report_activity(AgentActivityHttpInput {
                task_id: "mcp-tool-calls".to_owned(),
                task: "MCP 工具调用".to_owned(),
                kind: AgentActivityKind::Tool,
                message: message.to_owned(),
                event_id: None,
                client_name: Some(truncate_client_name(client_name)),
            });
        })
    }

    fn call_tool<'a>(
        &'a self,
        name: &'a str,
        args: Option<Value>,
        client_name: &'a str,
    ) -> BoxFuture<'a, ToolResult<Value>> {
        Box::pin(async move {
            if name == "system_status" {
                if let Err(msg) = parse_system_status_input(args) {
                    return invalid_input_result(msg);
                }
                let mut res = self.service.system_status().await;
                if let Some(ref mut data) = res.data {
                    data.mcp_clients = Some(self.host.list_mcp_clients());
                    data.mcp_http_url = self.host.mcp_http_url();
                    data.desktop_version = self.host.desktop_version();
                }
                return to_value_result(res);
            }

            if name == "build_import" {
                return match parse_build_import_input(args) {
                    Ok(input) => {
                        let res = self.service.build_import(&input).await;
                        if let Some(ref d) = res.data {
                            self.host.on_build_imported(d.build.clone());
                        }
                        to_value_result(res)
                    }
                    Err(msg) => invalid_input_result(msg),
                };
            }
            if name == "build_save" {
                return match parse_build_save_input(args) {
                    Ok(input) => {
                        let res = self.service.build_save(&input).await;
                        if let Some(ref d) = res.data {
                            self.host.on_build_imported(d.build.clone());
                        }
                        to_value_result(res)
                    }
                    Err(msg) => invalid_input_result(msg),
                };
            }
            if name == "build_select" {
                return match parse_build_select_input(args) {
                    Ok(input) => {
                        let res = self.service.build_select(&input).await;
                        if let Some(ref d) = res.data {
                            self.host.on_build_selected(d.clone());
                        }
                        to_value_result(res)
                    }
                    Err(msg) => invalid_input_result(msg),
                };
            }
            if name == "build_delete" {
                return match parse_build_delete_input(args) {
                    Ok(input) => {
                        let res = self.service.build_delete(&input).await;
                        if let Some(ref d) = res.data {
                            self.host.on_build_deleted(d.clone());
                        }
                        to_value_result(res)
                    }
                    Err(msg) => invalid_input_result(msg),
                };
            }
            if name == "clipboard_parse_text" {
                return match parse_clipboard_parse_text_input(args) {
                    Ok(input) => {
                        let res = self.service.clipboard_parse_text(&input).await;
                        if let Some(ref d) = res.data {
                            self.host
                                .on_clipboard_parsed(d.item.clone(), d.raw_length, "manual");
                        }
                        to_value_result(res)
                    }
                    Err(msg) => invalid_input_result(msg),
                };
            }
            if name == "clipboard_read_latest" {
                return match parse_clipboard_read_latest_input(args) {
                    Ok(input) => {
                        let res = self.service.clipboard_read_latest(&input).await;
                        if let Some(ref d) = res.data {
                            if let Some(ref item) = d.item {
                                self.host
                                    .on_clipboard_parsed(item.clone(), d.raw_length, "read");
                            }
                        }
                        to_value_result(res)
                    }
                    Err(msg) => invalid_input_result(msg),
                };
            }

            if let Some(res) = execute_core_tool(&self.service, name, args.clone()).await {
                return res;
            }

            if let Some(ui_res) = parse_ui_tool_action(name, args.clone()) {
                return match ui_res {
                    Ok(action) => {
                        let build_id_to_check = match &action {
                            UiAction::FocusView { build_id, .. } => build_id.clone(),
                            UiAction::PreviewTree { build_id, .. } => Some(build_id.clone()),
                            UiAction::PreviewItem { build_id, .. } => Some(build_id.clone()),
                            UiAction::PreviewPlan { build_id, .. } => Some(build_id.clone()),
                            UiAction::Notify { .. } => None,
                        };
                        if let Some(bid) = build_id_to_check {
                            let check = self
                                .service
                                .build_inspect(&BuildInspectInput {
                                    build_id: bid,
                                    section: BuildInspectSection::Summary,
                                    slot: None,
                                })
                                .await;
                            if !check.ok {
                                return ToolResult {
                                    ok: false,
                                    data: None,
                                    error: check.error,
                                    meta: check.meta,
                                    hints: None,
                                };
                            }
                        }
                        if let UiAction::PreviewPlan { plan_id, .. } = &action {
                            let plan_check = self
                                .service
                                .plan_get(&poe2_contracts::PlanGetInput {
                                    plan_id: plan_id.clone(),
                                })
                                .await;
                            if !plan_check.ok {
                                return ToolResult {
                                    ok: false,
                                    data: None,
                                    error: plan_check.error,
                                    meta: plan_check.meta,
                                    hints: None,
                                };
                            }
                        }
                        let delivered_clients = self.host.broadcast_ui_action(action.clone());
                        let hints = if delivered_clients == 0 {
                            Some(vec!["当前未检测到打开的客户端界面".to_owned()])
                        } else {
                            None
                        };
                        to_value_result(ok_result(
                            UiActionOutput {
                                delivered_clients,
                                action,
                            },
                            ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
                            hints,
                        ))
                    }
                    Err(msg) => invalid_input_result(msg),
                };
            }

            if name == "agent_activity_report" {
                return match parse_agent_activity_report_input(args) {
                    Ok(report) => to_value_result(self.host.report_activity(
                        AgentActivityHttpInput {
                            task_id: report.task_id,
                            task: report.task,
                            kind: report.kind,
                            message: report.message,
                            event_id: report.event_id,
                            client_name: Some(truncate_client_name(client_name)),
                        },
                    )),
                    Err(msg) => invalid_input_result(msg),
                };
            }

            invalid_input_result(format!("未知工具：{name}"))
        })
    }
}

/// 独立 `stdio` 进程连接已启动的本地 Daemon：通过 HTTP 转发业务/UI/AI 活动并维持会话心跳。
pub struct HttpDaemonBackend {
    base_url: String,
    client: reqwest::Client,
}

impl HttpDaemonBackend {
    pub fn new(base_url: impl Into<String>) -> Result<Self, String> {
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| format!("初始化 Daemon HTTP 客户端失败：{e}"))?;
        Ok(Self {
            base_url: base_url.into().trim_end_matches('/').to_owned(),
            client,
        })
    }

    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    async fn request(
        &self,
        path: &str,
        method: reqwest::Method,
        body: Option<Value>,
        timeout_ms: u64,
    ) -> ToolResult<Value> {
        let started = std::time::Instant::now();
        let url = format!("{}{path}", self.base_url);
        let mut req = self
            .client
            .request(method, &url)
            .timeout(Duration::from_millis(timeout_ms));
        if let Some(payload) = body {
            req = req
                .header("content-type", "application/json")
                .json(&payload);
        }
        if let Ok(resp) = req.send().await {
            if let Ok(parsed) = resp.json::<ToolResult<Value>>().await {
                if parsed.ok {
                    if parsed.data.is_some() {
                        return parsed;
                    }
                } else if parsed.error.is_some() {
                    return parsed;
                }
            }
        }
        daemon_unavailable(
            "本地 Daemon 未响应，请检查客户端是否仍在运行。",
            started.elapsed().as_millis() as f64,
        )
    }
}

impl McpBackend for HttpDaemonBackend {
    fn guide_url(&self) -> Option<String> {
        Some(format!("{}{MCP_GUIDE_PATH}", self.base_url))
    }

    fn has_host(&self) -> bool {
        true
    }

    fn renew_session<'a>(
        &'a self,
        id: Option<String>,
        client_name: &'a str,
        client_version: Option<&'a str>,
    ) -> BoxFuture<'a, Option<String>> {
        Box::pin(async move {
            let body = serde_json::to_value(McpSessionInput {
                id,
                client_name: client_name.to_owned(),
                client_version: client_version.map(ToOwned::to_owned),
            })
            .ok()?;
            let res = self
                .request("/api/v1/mcp/sessions", reqwest::Method::POST, Some(body), 4_000)
                .await;
            if !res.ok {
                return None;
            }
            let data = res.data?;
            serde_json::from_value::<McpSessionOutput>(data)
                .ok()
                .map(|o| o.id)
        })
    }

    fn remove_session<'a>(&'a self, id: &'a str) -> BoxFuture<'a, ()> {
        Box::pin(async move {
            let path = format!("/api/v1/mcp/sessions/{}", urlencoding::encode(id));
            let _ = self
                .request(&path, reqwest::Method::DELETE, None, 2_000)
                .await;
        })
    }

    fn report_tool_activity<'a>(
        &'a self,
        client_name: &'a str,
        message: &'a str,
    ) -> BoxFuture<'a, ()> {
        Box::pin(async move {
            let payload = serde_json::to_value(AgentActivityHttpInput {
                task_id: "mcp-tool-calls".to_owned(),
                task: "MCP 工具调用".to_owned(),
                kind: AgentActivityKind::Tool,
                message: message.to_owned(),
                event_id: None,
                client_name: Some(truncate_client_name(client_name)),
            })
            .ok();
            let _ = self
                .request(AGENT_ACTIVITY_PATH, reqwest::Method::POST, payload, 1_500)
                .await;
        })
    }

    fn call_tool<'a>(
        &'a self,
        name: &'a str,
        args: Option<Value>,
        client_name: &'a str,
    ) -> BoxFuture<'a, ToolResult<Value>> {
        Box::pin(async move {
            if let Some(ui_res) = parse_ui_tool_action(name, args.clone()) {
                return match ui_res {
                    Ok(action) => {
                        let body = serde_json::to_value(action).ok();
                        self.request("/api/v1/ui/action", reqwest::Method::POST, body, 15_000)
                            .await
                    }
                    Err(msg) => invalid_input_result(msg),
                };
            }
            if name == "agent_activity_report" {
                return match parse_agent_activity_report_input(args) {
                    Ok(report) => {
                        let body = serde_json::to_value(AgentActivityHttpInput {
                            task_id: report.task_id,
                            task: report.task,
                            kind: report.kind,
                            message: report.message,
                            event_id: report.event_id,
                            client_name: Some(truncate_client_name(client_name)),
                        })
                        .ok();
                        self.request(AGENT_ACTIVITY_PATH, reqwest::Method::POST, body, 4_000)
                            .await
                    }
                    Err(msg) => invalid_input_result(msg),
                };
            }

            // 先在本地做入参校验，与 packages/mcp-server/src/tools.ts 保持一致
            let validated_body: Result<(reqwest::Method, String, Option<Value>), String> =
                match name {
                    "system_status" => parse_system_status_input(args).map(|_| {
                        (
                            reqwest::Method::GET,
                            "/api/v1/system/status".to_owned(),
                            None,
                        )
                    }),
                    "system_doctor" => parse_system_doctor_input(args).map(|_| {
                        (
                            reqwest::Method::GET,
                            "/api/v1/system/doctor".to_owned(),
                            None,
                        )
                    }),
                    "build_list" => parse_build_list_input(args).map(|_| {
                        (reqwest::Method::GET, "/api/v1/builds".to_owned(), None)
                    }),
                    "ninja_import_har" => parse_ninja_import_har_input(args, false).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/ninja/import-har".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "ninja_analyze_meta" => parse_ninja_analyze_meta_input(args, false).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/ninja/analyze-meta".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "build_import" => parse_build_import_input(args).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/builds/import".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "build_save" => parse_build_save_input(args).map(|v| {
                        let path = format!(
                            "/api/v1/builds/{}/save",
                            urlencoding::encode(&v.build_id)
                        );
                        (reqwest::Method::POST, path, serde_json::to_value(v).ok())
                    }),
                    "build_export" => parse_build_export_input(args).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/builds/export".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "build_select" => parse_build_select_input(args).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/builds/select".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "build_delete" => parse_build_delete_input(args).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/builds/delete".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "build_inspect" => parse_build_inspect_input(args).map(|v| {
                        let section_str = serde_json::to_value(v.section)
                            .ok()
                            .and_then(|s| s.as_str().map(ToOwned::to_owned))
                            .unwrap_or_else(|| "summary".to_owned());
                        let mut qs = format!("section={}", urlencoding::encode(&section_str));
                        if let Some(ref slot) = v.slot {
                            qs.push_str(&format!("&slot={}", urlencoding::encode(slot)));
                        }
                        let path = format!(
                            "/api/v1/builds/{}/inspect?{qs}",
                            urlencoding::encode(&v.build_id)
                        );
                        (reqwest::Method::GET, path, None)
                    }),
                    "clipboard_parse_text" => parse_clipboard_parse_text_input(args).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/clipboard/parse".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "clipboard_read_latest" => parse_clipboard_read_latest_input(args).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/clipboard/read".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "sim_calc_stats" => parse_sim_calc_stats_input(args).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/sim/calc-stats".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "sim_diagnose_defense" => parse_sim_diagnose_defense_input(args).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/sim/diagnose-defense".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "sim_stat_weights" => parse_sim_stat_weights_input(args).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/sim/stat-weights".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "sim_diff_item" => parse_sim_diff_item_input(args).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/sim/diff-item".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "sim_diff_tree" => parse_sim_diff_tree_input(args).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/sim/diff-tree".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "item_share" => parse_item_share_input(args).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/items/share".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "trade_item_link" => parse_trade_item_link_input(args).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/trade/item-link".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "trade_build_weighted_query" => {
                        parse_trade_build_weighted_query_input(args).map(|v| {
                            (
                                reqwest::Method::POST,
                                "/api/v1/trade/build-weighted-query".to_owned(),
                                serde_json::to_value(v).ok(),
                            )
                        })
                    }
                    "trade_search_and_rank" => parse_trade_search_and_rank_input(args).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/trade/search-and-rank".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "trade_lookup_stats" => parse_trade_lookup_stats_input(args).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/trade/lookup-stats".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "trade_search_items" => parse_trade_search_items_input(args).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/trade/search".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "plan_create" => parse_plan_create_input(args).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/plans".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    "plan_list" => parse_plan_list_input(args).map(|v| {
                        let path = match v.build_id {
                            Some(ref bid) => {
                                format!("/api/v1/plans?buildId={}", urlencoding::encode(bid))
                            }
                            None => "/api/v1/plans".to_owned(),
                        };
                        (reqwest::Method::GET, path, None)
                    }),
                    "plan_get" => parse_plan_get_input(args).map(|v| {
                        let path = format!("/api/v1/plans/{}", urlencoding::encode(&v.plan_id));
                        (reqwest::Method::GET, path, None)
                    }),
                    "plan_export_html" => parse_plan_export_html_input(args).map(|v| {
                        (
                            reqwest::Method::POST,
                            "/api/v1/plans/export-html".to_owned(),
                            serde_json::to_value(v).ok(),
                        )
                    }),
                    _ => return invalid_input_result(format!("未知工具：{name}")),
                };

            match validated_body {
                Ok((method, path, body)) => self.request(&path, method, body, 180_000).await,
                Err(msg) => invalid_input_result(msg),
            }
        })
    }
}

pub fn truncate_client_name(name: &str) -> String {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return "MCP".to_owned();
    }
    trimmed.chars().take(80).collect()
}

/// 自动探测本机是否已有运行中的 `poe2-daemon`（读取 `daemon.json` 并回退探测 `127.0.0.1:18888`）。
pub async fn discover_daemon(data_dir: Option<&Path>) -> Option<HttpDaemonBackend> {
    let resolved_dir = data_dir
        .map(Path::to_path_buf)
        .unwrap_or_else(default_data_dir);
    let mut candidates = Vec::new();
    if let Some(info) = read_daemon_location(&resolved_dir).await {
        candidates.push(info.url);
    }
    if !candidates.iter().any(|u| u == DEFAULT_DAEMON_URL) {
        candidates.push(DEFAULT_DAEMON_URL.to_owned());
    }

    for candidate in candidates {
        let Ok(backend) = HttpDaemonBackend::new(candidate) else {
            continue;
        };
        let status = backend
            .request("/api/v1/system/status", reqwest::Method::GET, None, 3_000)
            .await;
        if status.ok {
            if let Some(data) = status.data {
                if serde_json::from_value::<SystemStatusOutput>(data).is_ok() {
                    return Some(backend);
                }
            }
        }
    }
    let _ = json!(null);
    None
}
