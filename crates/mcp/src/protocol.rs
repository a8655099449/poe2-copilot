use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::Mutex;
use tokio::task::JoinHandle;

use crate::backend::{truncate_client_name, McpBackend};
use crate::schemas::{build_mcp_tool_specs, McpToolSpec, TOOL_NAMES};

pub const SERVER_NAME: &str = "poe2-copilot";
pub const SERVER_VERSION: &str = env!("CARGO_PKG_VERSION");

pub const SUPPORTED_PROTOCOL_VERSIONS: [&str; 4] = [
    "2025-11-25",
    "2025-06-18",
    "2025-03-26",
    "2024-11-05",
];
pub const DEFAULT_PROTOCOL_VERSION: &str = "2025-03-26";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JsonRpcErrorObj {
    pub code: i32,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JsonRpcResponse {
    pub jsonrpc: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<JsonRpcErrorObj>,
    pub id: Value,
}

impl JsonRpcResponse {
    pub fn ok(id: Value, result: Value) -> Self {
        Self {
            jsonrpc: "2.0".to_owned(),
            result: Some(result),
            error: None,
            id,
        }
    }

    pub fn err(id: Value, code: i32, message: impl Into<String>) -> Self {
        Self {
            jsonrpc: "2.0".to_owned(),
            result: None,
            error: Some(JsonRpcErrorObj {
                code,
                message: message.into(),
                data: None,
            }),
            id,
        }
    }
}

#[derive(Debug, Default)]
struct SessionInner {
    initialized: bool,
    negotiated_version: String,
    client_name: Option<String>,
    client_version: Option<String>,
    daemon_session_id: Option<String>,
    heartbeat_task: Option<JoinHandle<()>>,
}

pub struct McpServerSession {
    backend: Arc<dyn McpBackend>,
    tools: Arc<Vec<McpToolSpec>>,
    inner: Arc<Mutex<SessionInner>>,
}

impl McpServerSession {
    pub fn new(backend: Arc<dyn McpBackend>) -> Self {
        Self {
            backend,
            tools: Arc::new(build_mcp_tool_specs()),
            inner: Arc::new(Mutex::new(SessionInner {
                initialized: false,
                negotiated_version: DEFAULT_PROTOCOL_VERSION.to_owned(),
                client_name: None,
                client_version: None,
                daemon_session_id: None,
                heartbeat_task: None,
            })),
        }
    }

    pub fn is_initialize_message(msg: &Value) -> bool {
        msg.get("method").and_then(Value::as_str) == Some("initialize")
            && msg.get("id").is_some()
    }

    pub fn is_request_message(msg: &Value) -> bool {
        msg.get("method").and_then(Value::as_str).is_some()
            && msg.get("id").is_some()
            && !msg.get("id").unwrap_or(&Value::Null).is_null()
            || (msg.get("method").and_then(Value::as_str).is_some()
                && msg.as_object().map(|m| m.contains_key("id")).unwrap_or(false))
    }

    pub async fn client_name(&self) -> String {
        let guard = self.inner.lock().await;
        guard
            .client_name
            .as_deref()
            .map(truncate_client_name)
            .unwrap_or_else(|| "MCP".to_owned())
    }

    /// 处理一条 JSON-RPC 消息（请求返回 `Some(JsonRpcResponse)`，通知返回 `None`）。
    pub async fn handle_message(&self, msg: Value) -> Option<JsonRpcResponse> {
        let Some(obj) = msg.as_object() else {
            return Some(JsonRpcResponse::err(
                Value::Null,
                -32600,
                "Invalid Request: Expected JSON object",
            ));
        };

        if obj.get("jsonrpc").and_then(Value::as_str) != Some("2.0") {
            let id = obj.get("id").cloned().unwrap_or(Value::Null);
            return Some(JsonRpcResponse::err(
                id,
                -32600,
                "Invalid Request: jsonrpc must be '2.0'",
            ));
        }

        let has_id = obj.contains_key("id");
        let id = obj.get("id").cloned().unwrap_or(Value::Null);
        let Some(method) = obj.get("method").and_then(Value::as_str) else {
            // 客户端对服务端请求的响应帧（无 method）直接忽略
            if has_id && (obj.contains_key("result") || obj.contains_key("error")) {
                return None;
            }
            return Some(JsonRpcResponse::err(
                id,
                -32600,
                "Invalid Request: Missing method",
            ));
        };
        let params = obj.get("params").cloned();

        if !has_id {
            self.handle_notification(method, params).await;
            return None;
        }

        Some(self.handle_request(id, method, params).await)
    }

    /// 处理单条或批量 JSON-RPC 载荷；若全部为通知则返回空 Vec。
    pub async fn handle_payload(
        &self,
        payload: Value,
    ) -> Result<(bool, Vec<JsonRpcResponse>), Box<JsonRpcResponse>> {
        match payload {
            Value::Array(items) => {
                if items.is_empty() {
                    return Err(Box::new(JsonRpcResponse::err(
                        Value::Null,
                        -32600,
                        "Invalid Request: Empty batch",
                    )));
                }
                if items.len() > 64 {
                    return Err(Box::new(JsonRpcResponse::err(
                        Value::Null,
                        -32600,
                        "Invalid Request: Batch must not exceed 64 messages",
                    )));
                }
                let mut responses = Vec::new();
                for item in items {
                    if let Some(resp) = self.handle_message(item).await {
                        responses.push(resp);
                    }
                }
                Ok((true, responses))
            }
            Value::Object(_) => {
                let mut responses = Vec::new();
                if let Some(resp) = self.handle_message(payload).await {
                    responses.push(resp);
                }
                Ok((false, responses))
            }
            _ => Err(Box::new(JsonRpcResponse::err(
                Value::Null,
                -32600,
                "Invalid Request: Expected JSON-RPC message or batch",
            ))),
        }
    }

    async fn handle_notification(&self, method: &str, _params: Option<Value>) {
        if method == "notifications/initialized" {
            self.ensure_heartbeat_started().await;
        }
    }

    async fn ensure_heartbeat_started(&self) {
        if !self.backend.has_host() {
            return;
        }
        let (cname, cver, existing_id, already_running) = {
            let guard = self.inner.lock().await;
            let Some(ref cname) = guard.client_name else {
                return;
            };
            (
                cname.clone(),
                guard.client_version.clone(),
                guard.daemon_session_id.clone(),
                guard.heartbeat_task.is_some(),
            )
        };
        if already_running {
            return;
        }
        if let Some(sid) = self
            .backend
            .renew_session(existing_id, &cname, cver.as_deref())
            .await
        {
            let mut guard = self.inner.lock().await;
            guard.daemon_session_id = Some(sid);
        }

        let backend = Arc::clone(&self.backend);
        let inner = Arc::clone(&self.inner);
        let handle = tokio::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_millis(5_000));
            ticker.tick().await;
            loop {
                ticker.tick().await;
                let (current_id, name_opt, ver_opt) = {
                    let guard = inner.lock().await;
                    (
                        guard.daemon_session_id.clone(),
                        guard.client_name.clone(),
                        guard.client_version.clone(),
                    )
                };
                let Some(name) = name_opt else {
                    break;
                };
                if let Some(new_id) = backend
                    .renew_session(current_id, &name, ver_opt.as_deref())
                    .await
                {
                    let mut guard = inner.lock().await;
                    guard.daemon_session_id = Some(new_id);
                }
            }
        });
        let mut guard = self.inner.lock().await;
        if guard.heartbeat_task.is_none() {
            guard.heartbeat_task = Some(handle);
        } else {
            handle.abort();
        }
    }

    async fn handle_request(&self, id: Value, method: &str, params: Option<Value>) -> JsonRpcResponse {
        match method {
            "initialize" => self.handle_initialize(id, params).await,
            "ping" => JsonRpcResponse::ok(id, json!({})),
            "tools/list" => {
                let list: Vec<Value> = self
                    .tools
                    .iter()
                    .map(|t| {
                        json!({
                            "name": t.name,
                            "title": t.title,
                            "description": t.description,
                            "inputSchema": t.input_schema,
                        })
                    })
                    .collect();
                JsonRpcResponse::ok(id, json!({ "tools": list }))
            }
            "tools/call" => self.handle_tool_call(id, params).await,
            "resources/list" => JsonRpcResponse::ok(id, json!({ "resources": [] })),
            "prompts/list" => JsonRpcResponse::ok(id, json!({ "prompts": [] })),
            _ => JsonRpcResponse::err(id, -32601, format!("Method not found: {method}")),
        }
    }

    async fn handle_initialize(&self, id: Value, params: Option<Value>) -> JsonRpcResponse {
        let requested_version = params
            .as_ref()
            .and_then(|p| p.get("protocolVersion"))
            .and_then(Value::as_str);
        let negotiated = requested_version
            .filter(|v| SUPPORTED_PROTOCOL_VERSIONS.contains(v))
            .unwrap_or(DEFAULT_PROTOCOL_VERSION)
            .to_owned();

        let client_info = params.as_ref().and_then(|p| p.get("clientInfo"));
        let client_name = client_info
            .and_then(|c| c.get("name"))
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        let client_version = client_info
            .and_then(|c| c.get("version"))
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);

        {
            let mut guard = self.inner.lock().await;
            guard.initialized = true;
            guard.negotiated_version = negotiated.clone();
            guard.client_name = client_name;
            guard.client_version = client_version;
        }

        let mut result = json!({
            "protocolVersion": negotiated,
            "capabilities": {
                "tools": {
                    "listChanged": true
                }
            },
            "serverInfo": {
                "name": SERVER_NAME,
                "version": SERVER_VERSION
            }
        });

        if let Some(guide_url) = self.backend.guide_url() {
            let instructions = [
                format!("PoE2 Copilot MCP 使用指南 {guide_url}"),
                "先调用 system_status 和 build_list 确认当前构筑，再按任务选择工具。".to_owned(),
                "客户端会自动显示 MCP 工具调用。处理多步任务时，通过 agent_activity_report 上报玩家可见的计划、关键进展和最终结果或失败。同一任务复用 taskId，只发送简短摘要。上报失败时继续完成主要任务。".to_owned(),
            ]
            .join("\n");
            if let Some(obj) = result.as_object_mut() {
                obj.insert("instructions".to_owned(), Value::String(instructions));
            }
        }

        JsonRpcResponse::ok(id, result)
    }

    async fn handle_tool_call(&self, id: Value, params: Option<Value>) -> JsonRpcResponse {
        let Some(params_obj) = params.as_ref().and_then(Value::as_object) else {
            return JsonRpcResponse::err(id, -32602, "Invalid params: expected object");
        };
        let Some(tool_name) = params_obj.get("name").and_then(Value::as_str) else {
            return JsonRpcResponse::err(id, -32602, "Invalid params: missing tool name");
        };
        if !TOOL_NAMES.contains(&tool_name) {
            return JsonRpcResponse::err(id, -32602, format!("Unknown tool: {tool_name}"));
        }
        let arguments = params_obj.get("arguments").cloned();
        let cname = self.client_name().await;

        let record_activity = self.backend.has_host() && tool_name != "agent_activity_report";
        let started = Instant::now();
        let slow_timer = if record_activity {
            let backend = Arc::clone(&self.backend);
            let cname_cl = cname.clone();
            let tname = tool_name.to_owned();
            Some(tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(1_000)).await;
                backend
                    .report_tool_activity(&cname_cl, &format!("{tname} 正在执行"))
                    .await;
            }))
        } else {
            None
        };

        let result = self.backend.call_tool(tool_name, arguments, &cname).await;

        if let Some(timer) = slow_timer {
            timer.abort();
        }
        if record_activity {
            let elapsed_ms = started.elapsed().as_millis();
            let outcome = if result.ok {
                "完成".to_owned()
            } else {
                let code = result
                    .error
                    .as_ref()
                    .and_then(|e| serde_json::to_value(e.code).ok())
                    .and_then(|v| v.as_str().map(ToOwned::to_owned))
                    .unwrap_or_else(|| "INTERNAL_ERROR".to_owned());
                format!("失败（{code}）")
            };
            let backend = Arc::clone(&self.backend);
            let cname_cl = cname.clone();
            let msg = format!("{tool_name} {outcome} · {elapsed_ms} ms");
            tokio::spawn(async move {
                backend.report_tool_activity(&cname_cl, &msg).await;
            });
        }

        let serialized = serde_json::to_string(&result).unwrap_or_else(|_| {
            r#"{"ok":false,"error":{"code":"INTERNAL_ERROR","message":"序列化结果失败","retryable":false},"meta":{"schemaVersion":"1.0","source":"local_store","durationMs":0}}"#.to_owned()
        });
        let is_error = !result.ok;

        JsonRpcResponse::ok(
            id,
            json!({
                "content": [
                    {
                        "type": "text",
                        "text": serialized
                    }
                ],
                "isError": is_error
            }),
        )
    }

    pub async fn close(&self) {
        let (task, sid) = {
            let mut guard = self.inner.lock().await;
            (guard.heartbeat_task.take(), guard.daemon_session_id.take())
        };
        if let Some(handle) = task {
            handle.abort();
        }
        if let Some(id) = sid {
            self.backend.remove_session(&id).await;
        }
    }
}
