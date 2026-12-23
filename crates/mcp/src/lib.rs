pub mod backend;
pub mod http;
pub mod protocol;
pub mod schemas;
pub mod stdio;
pub mod uuid_util;
pub mod validation;

pub use backend::{
    daemon_unavailable, discover_daemon, execute_core_tool, parse_ui_tool_action,
    truncate_client_name, BoxFuture, DaemonHostBridge, EmbeddedDaemonBackend, HttpDaemonBackend,
    LocalCoreBackend, McpBackend, DEFAULT_DAEMON_URL,
};
pub use http::{accepts_local_mcp_request, rpc_error_response, McpHttpHub};
pub use protocol::{
    JsonRpcErrorObj, JsonRpcResponse, McpServerSession, DEFAULT_PROTOCOL_VERSION, SERVER_NAME,
    SERVER_VERSION, SUPPORTED_PROTOCOL_VERSIONS,
};
pub use schemas::{build_mcp_tool_specs, McpToolSpec, TOOL_NAMES};
pub use stdio::{run_stdio_loop, start_stdio_server, StdioServerOptions};
pub use uuid_util::{generate_uuid_v4, is_valid_uuid};

#[cfg(test)]
mod tests {
    use std::io::Cursor;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{Arc, Mutex as StdMutex};

    use axum::body::{to_bytes, Body};
    use axum::http::{HeaderMap, HeaderValue, Method, StatusCode};
    use poe2_contracts::{
        AgentActivityHttpInput, AgentActivityReceipt, BuildDeleteOutput, BuildSelectOutput,
        BuildSummary, ErrorCode, McpClientSession, McpSessionInput, McpSessionOutput, ParsedItem,
        ToolResult, UiAction,
    };
    use poe2_core::{
        create_poe2_core_service, AgentActivityService, CoreServiceOptions,
        StaticClipboardProvider,
    };
    use serde_json::{json, Value};
    use tokio::io::BufReader;

    use super::*;

    struct TempTestDir {
        path: PathBuf,
    }

    impl TempTestDir {
        fn new(label: &str) -> Self {
            static SEQ: AtomicU64 = AtomicU64::new(1);
            let id = SEQ.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "poe2-mcp-test-{label}-{}-{id}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).expect("create temp dir");
            Self { path }
        }
    }

    impl Drop for TempTestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }

    fn make_test_service(dir: &TempTestDir) -> Arc<poe2_core::Poe2CoreService> {
        let opts = CoreServiceOptions {
            data_dir: Some(dir.path.clone()),
            pob_engine: Some(None),
            clipboard: Some(Arc::new(StaticClipboardProvider::new(Some(
                "稀 有 度: 传奇\n星界旋律\n专家级 信徒长袍\n--------\n物品等级: 72\n--------\n+25% 火焰抗性"
                    .to_owned(),
            )))),
            ..CoreServiceOptions::default()
        };
        Arc::new(create_poe2_core_service(opts).expect("create core service"))
    }

    struct FakeHostBridge {
        clients: StdMutex<Vec<McpClientSession>>,
        ui_actions: StdMutex<Vec<UiAction>>,
        activity: AgentActivityService,
    }

    impl FakeHostBridge {
        fn new() -> Self {
            Self {
                clients: StdMutex::new(Vec::new()),
                ui_actions: StdMutex::new(Vec::new()),
                activity: AgentActivityService::with_deps(
                    Arc::new(|_| {}),
                    Arc::new(|| 1_700_000_000_000),
                    Arc::new(generate_uuid_v4),
                ),
            }
        }
    }

    impl DaemonHostBridge for FakeHostBridge {
        fn daemon_url(&self) -> String {
            "http://127.0.0.1:18888".to_owned()
        }

        fn list_mcp_clients(&self) -> Vec<McpClientSession> {
            self.clients.lock().expect("lock clients").clone()
        }

        fn mcp_http_url(&self) -> Option<String> {
            Some("http://127.0.0.1:18888/mcp".to_owned())
        }

        fn desktop_version(&self) -> Option<String> {
            Some("0.1.15".to_owned())
        }

        fn renew_mcp_session(&self, input: McpSessionInput) -> McpSessionOutput {
            let id = input.id.unwrap_or_else(generate_uuid_v4);
            let mut guard = self.clients.lock().expect("lock clients");
            guard.retain(|c| c.id != id);
            guard.push(McpClientSession {
                id: id.clone(),
                client_name: input.client_name,
                client_version: input.client_version,
                connected_at: "2026-12-19T00:00:00.000Z".to_owned(),
                last_seen_at: "2026-12-19T00:00:01.000Z".to_owned(),
            });
            McpSessionOutput {
                id,
                clients: guard.clone(),
            }
        }

        fn remove_mcp_session(&self, id: &str) -> McpSessionOutput {
            let mut guard = self.clients.lock().expect("lock clients");
            guard.retain(|c| c.id != id);
            McpSessionOutput {
                id: id.to_owned(),
                clients: guard.clone(),
            }
        }

        fn report_activity(&self, input: AgentActivityHttpInput) -> ToolResult<AgentActivityReceipt> {
            self.activity.report(&input)
        }

        fn broadcast_ui_action(&self, action: UiAction) -> u64 {
            self.ui_actions.lock().expect("lock ui").push(action);
            1
        }

        fn on_build_imported(&self, _build: BuildSummary) {}
        fn on_build_selected(&self, _selected: BuildSelectOutput) {}
        fn on_build_deleted(&self, _deleted: BuildDeleteOutput) {}
        fn on_clipboard_parsed(&self, _item: ParsedItem, _raw_length: u64, _origin: &'static str) {}
    }

    #[tokio::test]
    async fn mcp_handshake_tools_list_26_and_tools_call_match_contract() {
        let tmp = TempTestDir::new("protocol");
        let svc = make_test_service(&tmp);
        let host = Arc::new(FakeHostBridge::new());
        let backend = Arc::new(EmbeddedDaemonBackend::new(
            Arc::clone(&svc),
            Arc::clone(&host) as Arc<dyn DaemonHostBridge>,
        ));
        let session = McpServerSession::new(backend);

        // 1. initialize handshake
        let init_resp = session
            .handle_message(json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-03-26",
                    "capabilities": {},
                    "clientInfo": { "name": "codex-cli", "version": "1.2.3" }
                }
            }))
            .await
            .expect("initialize response");
        assert!(init_resp.error.is_none());
        let init_res = init_resp.result.expect("init result");
        assert_eq!(init_res["protocolVersion"], "2025-03-26");
        assert_eq!(init_res["serverInfo"]["name"], "poe2-copilot");
        assert!(init_res["instructions"]
            .as_str()
            .expect("instructions")
            .contains("/docs/mcp-guide.md"));

        // 2. notifications/initialized registers MCP session without returning a response frame
        let notif = session
            .handle_message(json!({
                "jsonrpc": "2.0",
                "method": "notifications/initialized"
            }))
            .await;
        assert!(notif.is_none());
        assert_eq!(host.list_mcp_clients().len(), 1);
        assert_eq!(host.list_mcp_clients()[0].client_name, "codex-cli");

        // 3. tools/list returns all 33 tools with valid JSON object schemas
        let list_resp = session
            .handle_message(json!({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/list"
            }))
            .await
            .expect("tools/list response");
        let tools = list_resp.result.expect("tools result")["tools"]
            .as_array()
            .expect("tools array")
            .clone();
        assert_eq!(tools.len(), 33);
        let names: Vec<&str> = tools
            .iter()
            .map(|t| t["name"].as_str().expect("tool name"))
            .collect();
        assert_eq!(names, TOOL_NAMES.to_vec());
        for tool in &tools {
            assert_eq!(tool["inputSchema"]["type"], "object");
            assert!(!tool["description"].as_str().unwrap_or("").is_empty());
        }

        // Verify trade_lookup_stats works end-to-end via MCP tools/call
        let lookup_call = session
            .handle_message(json!({
                "jsonrpc": "2.0",
                "id": 22,
                "method": "tools/call",
                "params": {
                    "name": "trade_lookup_stats",
                    "arguments": { "query": "冰抗", "limit": 5 }
                }
            }))
            .await
            .expect("trade_lookup_stats call");
        let lookup_res = lookup_call.result.expect("lookup res");
        assert_eq!(lookup_res["isError"], false);
        let lookup_payload: ToolResult<Value> =
            serde_json::from_str(lookup_res["content"][0]["text"].as_str().unwrap()).unwrap();
        assert!(lookup_payload.ok);
        assert!(
            !lookup_payload.data.unwrap()["entries"]
                .as_array()
                .unwrap()
                .is_empty()
        );

        // 4. tools/call on system_status, ui_focus_view, agent_activity_report, and invalid input
        let status_call = session
            .handle_message(json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": { "name": "system_status", "arguments": {} }
            }))
            .await
            .expect("system_status call");
        let status_res = status_call.result.expect("call result");
        assert_eq!(status_res["isError"], false);
        let status_payload: ToolResult<Value> = serde_json::from_str(
            status_res["content"][0]["text"]
                .as_str()
                .expect("text content"),
        )
        .expect("parse ToolResult");
        assert!(status_payload.ok);
        assert_eq!(
            status_payload.data.as_ref().expect("data")["mcpHttpUrl"],
            "http://127.0.0.1:18888/mcp"
        );

        let ui_call = session
            .handle_message(json!({
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "ui_focus_view",
                    "arguments": { "view": "talent", "message": "查看天赋" }
                }
            }))
            .await
            .expect("ui_focus_view call");
        assert_eq!(ui_call.result.expect("ui res")["isError"], false);
        assert_eq!(host.ui_actions.lock().expect("lock ui").len(), 1);

        let act_call = session
            .handle_message(json!({
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {
                    "name": "agent_activity_report",
                    "arguments": {
                        "taskId": "check-1",
                        "task": "构筑体检",
                        "kind": "plan",
                        "message": "开始读取当前构筑"
                    }
                }
            }))
            .await
            .expect("activity call");
        let act_res = act_call.result.expect("act res");
        assert_eq!(act_res["isError"], false);
        let act_tool_res: ToolResult<AgentActivityReceipt> =
            serde_json::from_str(act_res["content"][0]["text"].as_str().expect("act text"))
                .expect("receipt");
        assert!(is_valid_uuid(&act_tool_res.data.expect("receipt data").id));

        let bad_call = session
            .handle_message(json!({
                "jsonrpc": "2.0",
                "id": 6,
                "method": "tools/call",
                "params": {
                    "name": "build_delete",
                    "arguments": { "buildId": "../escape", "confirm": true }
                }
            }))
            .await
            .expect("bad build_delete call");
        let bad_res = bad_call.result.expect("bad res");
        assert_eq!(bad_res["isError"], true);
        let bad_tool_res: ToolResult<Value> =
            serde_json::from_str(bad_res["content"][0]["text"].as_str().expect("bad text"))
                .expect("bad ToolResult");
        assert!(!bad_tool_res.ok);
        assert_eq!(
            bad_tool_res.error.expect("err").code,
            ErrorCode::InvalidInput
        );

        session.close().await;
        assert!(host.list_mcp_clients().is_empty());
    }

    #[tokio::test]
    async fn stdio_loop_emits_pure_jsonrpc_lines_with_zero_stdout_noise() {
        let tmp = TempTestDir::new("stdio");
        let svc = make_test_service(&tmp);
        let session = McpServerSession::new(Arc::new(LocalCoreBackend::new(svc)));

        let input_lines = [
            serde_json::to_string(&json!({
                "jsonrpc": "2.0",
                "id": "init-1",
                "method": "initialize",
                "params": {
                    "protocolVersion": "2024-11-05",
                    "clientInfo": { "name": "stdio-test", "version": "0.1" }
                }
            }))
            .unwrap(),
            serde_json::to_string(&json!({
                "jsonrpc": "2.0",
                "method": "notifications/initialized"
            }))
            .unwrap(),
            serde_json::to_string(&json!({
                "jsonrpc": "2.0",
                "id": "clip-1",
                "method": "tools/call",
                "params": {
                    "name": "clipboard_read_latest",
                    "arguments": { "autoParse": true }
                }
            }))
            .unwrap(),
        ]
        .join("\n")
            + "\n";

        let reader = BufReader::new(Cursor::new(input_lines.into_bytes()));
        let mut output = Vec::new();
        run_stdio_loop(reader, &mut output, &session)
            .await
            .expect("stdio loop");

        let out_str = String::from_utf8(output).expect("utf8 stdout");
        let lines: Vec<&str> = out_str.lines().collect();
        // notifications/initialized MUST NOT produce a stdout line
        assert_eq!(lines.len(), 2);
        let first: Value = serde_json::from_str(lines[0]).expect("line 0 valid jsonrpc");
        assert_eq!(first["id"], "init-1");
        let second: Value = serde_json::from_str(lines[1]).expect("line 1 valid jsonrpc");
        assert_eq!(second["id"], "clip-1");
        assert_eq!(second["result"]["isError"], false);
    }

    #[tokio::test]
    async fn streamable_http_hub_enforces_host_session_and_delete_lifecycle() {
        let tmp = TempTestDir::new("http-hub");
        let svc = make_test_service(&tmp);
        let hub = McpHttpHub::with_shared_backend(Arc::new(LocalCoreBackend::new(svc)));

        // Reject evil Host header (DNS rebinding protection)
        let mut bad_headers = HeaderMap::new();
        bad_headers.insert("host", HeaderValue::from_static("evil.example:18888"));
        bad_headers.insert("content-type", HeaderValue::from_static("application/json"));
        let forbidden = hub
            .handle_request(Method::POST, bad_headers, Body::from("{}"), 18888, false)
            .await;
        assert_eq!(forbidden.status(), StatusCode::FORBIDDEN);

        // Initialize session
        let mut headers = HeaderMap::new();
        headers.insert("host", HeaderValue::from_static("127.0.0.1:18888"));
        headers.insert("content-type", HeaderValue::from_static("application/json"));
        headers.insert(
            "accept",
            HeaderValue::from_static("application/json, text/event-stream"),
        );
        let init_body = serde_json::to_vec(&json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-03-26",
                "clientInfo": { "name": "http-client", "version": "1.0" }
            }
        }))
        .unwrap();
        let init_res = hub
            .handle_request(
                Method::POST,
                headers.clone(),
                Body::from(init_body),
                18888,
                false,
            )
            .await;
        assert_eq!(init_res.status(), StatusCode::OK);
        let sid = init_res
            .headers()
            .get("mcp-session-id")
            .expect("mcp-session-id header")
            .to_str()
            .unwrap()
            .to_owned();
        assert!(is_valid_uuid(&sid));

        // Notification returns 202 Accepted
        let mut session_headers = headers.clone();
        session_headers.insert("mcp-session-id", HeaderValue::from_str(&sid).unwrap());
        let notif_res = hub
            .handle_request(
                Method::POST,
                session_headers.clone(),
                Body::from(
                    serde_json::to_vec(&json!({
                        "jsonrpc": "2.0",
                        "method": "notifications/initialized"
                    }))
                    .unwrap(),
                ),
                18888,
                false,
            )
            .await;
        assert_eq!(notif_res.status(), StatusCode::ACCEPTED);

        // Call tools/list using session id
        let list_res = hub
            .handle_request(
                Method::POST,
                session_headers.clone(),
                Body::from(
                    serde_json::to_vec(&json!({
                        "jsonrpc": "2.0",
                        "id": 2,
                        "method": "tools/list"
                    }))
                    .unwrap(),
                ),
                18888,
                false,
            )
            .await;
        assert_eq!(list_res.status(), StatusCode::OK);
        let list_bytes = to_bytes(list_res.into_body(), 1024 * 1024).await.unwrap();
        let list_json: Value = serde_json::from_slice(&list_bytes).unwrap();
        assert_eq!(
            list_json["result"]["tools"].as_array().unwrap().len(),
            TOOL_NAMES.len()
        );

        // DELETE terminates session; subsequent requests return 404
        let del_res = hub
            .handle_request(
                Method::DELETE,
                session_headers.clone(),
                Body::empty(),
                18888,
                false,
            )
            .await;
        assert_eq!(del_res.status(), StatusCode::OK);

        let after_del = hub
            .handle_request(
                Method::POST,
                session_headers,
                Body::from(
                    serde_json::to_vec(&json!({
                        "jsonrpc": "2.0",
                        "id": 3,
                        "method": "ping"
                    }))
                    .unwrap(),
                ),
                18888,
                false,
            )
            .await;
        assert_eq!(after_del.status(), StatusCode::NOT_FOUND);
    }
}
