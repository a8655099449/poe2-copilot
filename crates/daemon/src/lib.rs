pub mod events;
pub mod http_util;
pub mod mcp_sessions;
pub mod routes;
pub mod server;
pub mod static_files;
pub mod watcher;

pub use events::{DaemonEvent, EventHub, EventSubscription};
pub use http_util::{is_allowed_origin, is_loopback_origin, OriginCheckOptions};
pub use mcp_sessions::{McpSessions, SESSION_TTL_MS};
pub use routes::{build_daemon_router, DaemonState};
pub use server::{
    start_daemon, DaemonHandle, DaemonOptions, DesktopSelfUpdateConfig, DesktopUpdateConfig,
    DEFAULT_DAEMON_PORT, LOOPBACK_HOST,
};
pub use static_files::{resolve_web_dist_dir, serve_web_asset};
pub use watcher::ClipboardWatcher;

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Arc;

    use base64::Engine as _;
    use poe2_contracts::{
        AgentActivityReceipt, AssetPackState, AssetStatusOutput, BuildImportOutput,
        BuildInspectOutput, BuildListOutput, ClipboardParseTextOutput, DesktopInstallerState,
        DesktopUpdateRuntimeState, ErrorCode, ItemShareOutput, SystemStatusOutput, ToolResult,
        TradeAuthSource, TradeAuthStatusOutput, TradeItemLinkOutput,
    };
    use poe2_core::{
        create_poe2_core_service, create_tar_gz_buffer, sha256_hex, CoreServiceOptions,
        StaticClipboardProvider, TarFileEntry,
    };
    use serde_json::{json, Value};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;

    use super::*;

    struct TempTestDir {
        path: PathBuf,
    }

    impl TempTestDir {
        fn new(label: &str) -> Self {
            static SEQ: AtomicU64 = AtomicU64::new(1);
            let id = SEQ.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "poe2-daemon-test-{label}-{}-{id}",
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

    async fn spawn_test_daemon(tmp: &TempTestDir) -> DaemonHandle {
        let web_dist = tmp.path.join("web_dist");
        std::fs::create_dir_all(web_dist.join("assets")).unwrap();
        std::fs::create_dir_all(web_dist.join("tree")).unwrap();
        std::fs::write(
            web_dist.join("index.html"),
            "<!doctype html><title>PoE2 Copilot</title>",
        )
        .unwrap();
        std::fs::write(web_dist.join("assets/app.js"), "console.log('bundled');").unwrap();
        std::fs::write(
            web_dist.join("tree/wegame_tree.json"),
            r#"{"source":"bundled_web_dist"}"#,
        )
        .unwrap();

        let data_dir = tmp.path.join("user_data");
        let core_opts = CoreServiceOptions {
            data_dir: Some(data_dir),
            pob_engine: Some(None),
            clipboard: Some(Arc::new(StaticClipboardProvider::new(Some(
                "稀 有 度: 传奇\n星界旋律\n专家级 信徒长袍\n--------\n物品等级: 72\n--------\n+25% 火焰抗性"
                    .to_owned(),
            )))),
            ..CoreServiceOptions::default()
        };
        let svc = Arc::new(create_poe2_core_service(core_opts).expect("create service"));

        start_daemon(DaemonOptions {
            service: Some(svc),
            port: Some(0),
            web_dist_dir: Some(Some(web_dist)),
            heartbeat_ms: Some(0),
            desktop_update: Some(DesktopUpdateConfig {
                version: "0.1.15".to_owned(),
                repository: "a8655099449/poe2-copilot".to_owned(),
            }),
            open_external: Some(Arc::new(|_| Ok(()))),
            ..DaemonOptions::default()
        })
        .await
        .expect("start test daemon")
    }

    /// 极简 RFC 6455 客户端帧读取器（仅用于单测验证真实 TCP + HTTP 101 Upgrade + 服务端文本帧）。
    async fn connect_ws_and_read_frames(
        port: u16,
        origin: &str,
    ) -> Result<(TcpStream, Vec<u8>), u16> {
        let mut stream = TcpStream::connect(("127.0.0.1", port))
            .await
            .expect("tcp connect");
        let key = base64::engine::general_purpose::STANDARD.encode(b"poe2-ws-test-key");
        let req = format!(
            "GET /ws HTTP/1.1\r\n\
             Host: 127.0.0.1:{port}\r\n\
             Origin: {origin}\r\n\
             Upgrade: websocket\r\n\
             Connection: Upgrade\r\n\
             Sec-WebSocket-Key: {key}\r\n\
             Sec-WebSocket-Version: 13\r\n\r\n"
        );
        stream.write_all(req.as_bytes()).await.unwrap();

        let mut buf = Vec::with_capacity(4096);
        let mut chunk = [0u8; 1024];
        loop {
            let n = stream.read(&mut chunk).await.unwrap();
            assert!(n > 0, "unexpected EOF during WS handshake");
            buf.extend_from_slice(&chunk[..n]);
            if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                let header_str = String::from_utf8_lossy(&buf[..pos]);
                let status_line = header_str.lines().next().unwrap_or("");
                let code: u16 = status_line
                    .split_whitespace()
                    .nth(1)
                    .and_then(|s| s.parse().ok())
                    .unwrap_or(0);
                if code != 101 {
                    return Err(code);
                }
                let remaining = buf[pos + 4..].to_vec();
                return Ok((stream, remaining));
            }
        }
    }

    async fn read_next_ws_text(stream: &mut TcpStream, buffer: &mut Vec<u8>) -> Value {
        loop {
            if buffer.len() >= 2 {
                let b0 = buffer[0];
                let b1 = buffer[1];
                let opcode = b0 & 0x0f;
                let masked = (b1 & 0x80) != 0;
                assert!(!masked, "server frames must not be masked");
                let mut len = (b1 & 0x7f) as usize;
                let mut offset = 2usize;
                let have_header = if len == 126 {
                    if buffer.len() >= 4 {
                        len = u16::from_be_bytes([buffer[2], buffer[3]]) as usize;
                        offset = 4;
                        true
                    } else {
                        false
                    }
                } else if len == 127 {
                    if buffer.len() >= 10 {
                        let mut bytes = [0u8; 8];
                        bytes.copy_from_slice(&buffer[2..10]);
                        len = u64::from_be_bytes(bytes) as usize;
                        offset = 10;
                        true
                    } else {
                        false
                    }
                } else {
                    true
                };

                if have_header && buffer.len() >= offset + len {
                    let payload = buffer[offset..offset + len].to_vec();
                    buffer.drain(..offset + len);
                    if opcode == 0x1 {
                        return serde_json::from_slice(&payload).expect("valid ws event json");
                    }
                    continue;
                }
            }

            let mut tmp = [0u8; 2048];
            let n = tokio::time::timeout(
                std::time::Duration::from_secs(5),
                stream.read(&mut tmp),
            )
            .await
            .expect("ws read timeout")
            .expect("ws read io");
            assert!(n > 0, "ws closed unexpectedly");
            buffer.extend_from_slice(&tmp[..n]);
        }
    }

    #[tokio::test]
    async fn rest_routes_origin_guards_and_mcp_http_match_daemon_contracts() {
        let tmp = TempTestDir::new("rest-mcp");
        let mut daemon = spawn_test_daemon(&tmp).await;
        let client = reqwest::Client::new();
        let base = daemon.url.clone();

        // 1. system_status, system_doctor, mcp-config
        let status_res: ToolResult<SystemStatusOutput> = client
            .get(format!("{base}/api/v1/system/status"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(status_res.ok);
        let status_data = status_res.data.unwrap();
        assert_eq!(status_data.desktop_version.as_deref(), Some("0.1.15"));
        assert_eq!(
            status_data.mcp_http_url.as_deref(),
            Some(format!("{base}/mcp").as_str())
        );

        let mcp_cfg: ToolResult<Value> = client
            .get(format!("{base}/api/v1/system/mcp-config"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(mcp_cfg.ok);
        assert!(mcp_cfg.data.unwrap()["mcpServers"]["poe2-copilot"]["command"].is_string());

        // 2. build import -> list -> inspect
        let xml = r#"<PathOfBuilding><Build level="88" className="Witch" ascendClassName="Blood Mage" mainSocketGroup="1"/><Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1"><Gem nameSpec="Spark" level="20" quality="20" enabled="true"/></Skill></SkillSet></Skills><Tree activeSpec="1"><Spec id="1" nodes="101,202"/></Tree><Items activeItemSet="1"><ItemSet id="1"/></Items></PathOfBuilding>"#;
        let imp_res: ToolResult<BuildImportOutput> = client
            .post(format!("{base}/api/v1/builds/import"))
            .json(&json!({
                "sourceType": "raw_xml",
                "payload": xml,
                "alias": "测试血法"
            }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(imp_res.ok);
        let build_id = imp_res.data.unwrap().build.build_id;
        assert_eq!(build_id, "build_001");

        let list_res: ToolResult<BuildListOutput> = client
            .get(format!("{base}/api/v1/builds"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(list_res.data.unwrap().builds.len(), 1);

        let inspect_res: ToolResult<BuildInspectOutput> = client
            .get(format!(
                "{base}/api/v1/builds/{build_id}/inspect?section=summary"
            ))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(
            inspect_res.data.unwrap().summary.unwrap().alias.as_deref(),
            Some("测试血法")
        );

        // 3. clipboard parse (CN client text + PoB2 item text) + item share + trade item-link
        let cn_clip_res: ToolResult<ClipboardParseTextOutput> = client
            .post(format!("{base}/api/v1/clipboard/parse"))
            .json(&json!({
                "rawText": "稀 有 度: 稀有\n烈焰指环\n红玉戒指\n--------\n物品等级: 80\n--------\n+25% 火焰抗性\n--------\n+60 最大生命"
            }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(cn_clip_res.ok);
        let cn_clip_data = cn_clip_res.data.unwrap();
        assert!(cn_clip_data.gear.is_none());
        assert_eq!(cn_clip_data.item.base_type.as_deref(), Some("红玉戒指"));

        let clip_res: ToolResult<ClipboardParseTextOutput> = client
            .post(format!("{base}/api/v1/clipboard/parse"))
            .json(&json!({
                "rawText": "Rarity: RARE\n烈焰指环\n红玉戒指\nItem Level: 80\nImplicits: 1\n+25% 火焰抗性\n+60 最大生命"
            }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(clip_res.ok);
        let parsed_gear = clip_res.data.unwrap().gear.expect("gear snapshot");

        let share_res: ToolResult<ItemShareOutput> = client
            .post(format!("{base}/api/v1/items/share"))
            .json(&json!({
                "item": {
                    "kind": "equipment",
                    "gear": parsed_gear
                }
            }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(share_res.ok);
        match share_res.data.unwrap() {
            ItemShareOutput::Encoded { code } => assert!(code.starts_with("POE2I1-")),
            other => panic!("expected Encoded, got {other:?}"),
        }

        let link_res: ToolResult<TradeItemLinkOutput> = client
            .post(format!("{base}/api/v1/trade/item-link"))
            .json(&json!({
                "baseType": "红玉戒指",
                "affixes": { "explicitMods": ["+60 最大生命"] }
            }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(link_res.ok);
        assert!(link_res.data.unwrap().web_url.contains("poe.game.qq.com"));

        // 4. Trade auth Origin guard (403 on evil origin, 200 on loopback, masked POESESSID)
        let evil_auth = client
            .post(format!("{base}/api/v1/trade/auth"))
            .header("origin", "https://evil.example")
            .json(&json!({ "poeSessionId": "a1b2c3d4e5f60718293a4b5c6d7e8f90" }))
            .send()
            .await
            .unwrap();
        assert_eq!(evil_auth.status(), 403);

        let ok_auth: ToolResult<TradeAuthStatusOutput> = client
            .post(format!("{base}/api/v1/trade/auth"))
            .header("origin", &base)
            .json(&json!({ "poeSessionId": "a1b2c3d4e5f60718293a4b5c6d7e8f90" }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(ok_auth.ok);
        let auth_data = ok_auth.data.unwrap();
        assert!(auth_data.configured);
        assert_eq!(auth_data.source, TradeAuthSource::Saved);
        assert!(!auth_data
            .masked_hint
            .unwrap()
            .contains("a1b2c3d4e5f60718293a4b5c6d7e8f90"));

        // 5. Agent activity Content-Type (415) & valid UUID receipt (200) + unknown /api 404
        let bad_ct = client
            .post(format!("{base}/api/v1/agent/activity"))
            .header("content-type", "text/plain")
            .body("{}")
            .send()
            .await
            .unwrap();
        assert_eq!(bad_ct.status(), 415);

        let act_ok: ToolResult<AgentActivityReceipt> = client
            .post(format!("{base}/api/v1/agent/activity"))
            .json(&json!({
                "taskId": "phase4a-check",
                "task": "测试活动",
                "kind": "progress",
                "message": "Daemon HTTP 活动上报正常"
            }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(act_ok.ok);
        assert!(poe2_mcp::is_valid_uuid(&act_ok.data.unwrap().id));

        let unknown_api = client
            .get(format!("{base}/api/v1/not-exist"))
            .send()
            .await
            .unwrap();
        assert_eq!(unknown_api.status(), 404);
        let unknown_body: ToolResult<Value> = unknown_api.json().await.unwrap();
        assert_eq!(unknown_body.error.unwrap().code, ErrorCode::InvalidInput);

        // 6. Embedded Streamable HTTP /mcp registers session visible in system_status
        let mcp_init = client
            .post(format!("{base}/mcp"))
            .json(&json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-03-26",
                    "clientInfo": { "name": "agy-agent", "version": "2.0" }
                }
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(mcp_init.status(), 200);
        let mcp_sid = mcp_init
            .headers()
            .get("mcp-session-id")
            .unwrap()
            .to_str()
            .unwrap()
            .to_owned();

        let mcp_notif = client
            .post(format!("{base}/mcp"))
            .header("mcp-session-id", &mcp_sid)
            .json(&json!({
                "jsonrpc": "2.0",
                "method": "notifications/initialized"
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(mcp_notif.status(), 202);

        let status_after_mcp: ToolResult<SystemStatusOutput> = client
            .get(format!("{base}/api/v1/system/status"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let mcp_clients = status_after_mcp.data.unwrap().mcp_clients.unwrap();
        assert_eq!(mcp_clients.len(), 1);
        assert_eq!(mcp_clients[0].client_name, "agy-agent");

        // Also verify discover_daemon finds this running daemon via daemon.json
        let discovered = poe2_mcp::discover_daemon(Some(&tmp.path.join("user_data")))
            .await
            .expect("discover running daemon");
        assert_eq!(discovered.base_url(), base);

        // 7. open-external Origin guard & allowlist enforcement
        let ext_evil_origin = client
            .post(format!("{base}/api/v1/system/open-external"))
            .header("origin", "https://evil.example")
            .json(&json!({ "url": "https://poe2-assets.kkjss.top/PoE2-Copilot-Setup-0.1.19-x64.exe" }))
            .send()
            .await
            .unwrap();
        assert_eq!(ext_evil_origin.status(), 403);

        let ext_bad_host = client
            .post(format!("{base}/api/v1/system/open-external"))
            .header("origin", &base)
            .json(&json!({ "url": "https://evil.example/payload.exe" }))
            .send()
            .await
            .unwrap();
        assert_eq!(ext_bad_host.status(), 400);

        let ext_ok = client
            .post(format!("{base}/api/v1/system/open-external"))
            .header("origin", &base)
            .json(&json!({ "url": "https://poe2-assets.kkjss.top/PoE2-Copilot-Setup-0.1.19-x64.exe" }))
            .send()
            .await
            .unwrap();
        assert_eq!(ext_ok.status(), 200);

        // 8. Desktop update runtime state, skip persistence & Origin guard
        let upd_state: ToolResult<DesktopUpdateRuntimeState> = client
            .get(format!("{base}/api/v1/system/update/state"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(upd_state.ok);
        let upd_state_data = upd_state.data.unwrap();
        assert!(!upd_state_data.can_self_update);
        assert_eq!(upd_state_data.installer, DesktopInstallerState::Idle);
        assert!(upd_state_data.skipped_versions.is_empty());

        let skip_evil = client
            .post(format!("{base}/api/v1/system/update/skip"))
            .header("origin", "https://evil.example")
            .json(&json!({ "version": "0.1.21" }))
            .send()
            .await
            .unwrap();
        assert_eq!(skip_evil.status(), 403);

        let skip_ok: ToolResult<DesktopUpdateRuntimeState> = client
            .post(format!("{base}/api/v1/system/update/skip"))
            .header("origin", &base)
            .json(&json!({ "version": "0.1.21" }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(skip_ok.ok);
        assert_eq!(skip_ok.data.unwrap().skipped_versions, vec!["0.1.21"]);

        // 9. cURL trade auth + trade_lookup_stats + UpgradePlan CRUD & confined HTML export serving
        let curl_auth: ToolResult<TradeAuthStatusOutput> = client
            .post(format!("{base}/api/v1/trade/auth"))
            .header("origin", &base)
            .json(&json!({
                "cookieInput": "curl 'https://poe.game.qq.com/api/trade2/search/poe2/%E7%93%A6' -H 'Cookie: _ga=1; POESESSID=a1b2c3d4e5f60718293a4b5c6d7e8f90; POETOKEN=tok9876543210abcdef123456'"
            }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(curl_auth.ok);
        let curl_auth_data = curl_auth.data.unwrap();
        assert_eq!(curl_auth_data.has_token, Some(true));
        let curl_hint = curl_auth_data.masked_hint.unwrap();
        assert!(!curl_hint.contains("a1b2c3d4e5f60718293a4b5c6d7e8f90"));
        assert!(!curl_hint.contains("tok9876543210abcdef123456"));

        let lookup_res: ToolResult<Value> = client
            .post(format!("{base}/api/v1/trade/lookup-stats"))
            .json(&json!({ "query": "移动速度", "limit": 5 }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(lookup_res.ok);
        assert!(
            !lookup_res.data.unwrap()["entries"]
                .as_array()
                .unwrap()
                .is_empty()
        );

        let plan_created: ToolResult<Value> = client
            .post(format!("{base}/api/v1/plans"))
            .header("origin", &base)
            .json(&json!({
                "buildId": "build_001",
                "title": "三抗补齐淘漏方案",
                "budgetLabel": "300 崇高石",
                "slotChanges": [
                    {
                        "slot": "Helmet",
                        "priceLabel": "80 崇高石",
                        "tradeUrl": "https://poe.game.qq.com/trade2/search/poe2/%E7%93%A6%E5%B0%94%E5%85%8B%E6%8B%89%E6%96%AF%E5%BE%81%E6%9C%8D%E8%80%85?q=H4sI",
                        "newItem": {
                            "slot": "Helmet",
                            "name": "寒霜冠冕",
                            "base": "专家级 羽冠",
                            "rarity": "rare",
                            "mods": ["+95 最大生命", "+38% 冰霜抗性", "+32% 闪电抗性"]
                        }
                    }
                ]
            }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(plan_created.ok);
        let plan_id = plan_created.data.as_ref().unwrap()["plan"]["planId"]
            .as_str()
            .unwrap()
            .to_owned();

        let patched_plan: ToolResult<Value> = client
            .patch(format!("{base}/api/v1/plans/{plan_id}/items/Helmet"))
            .header("origin", &base)
            .json(&json!({ "status": "bought" }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(patched_plan.ok);
        assert_eq!(
            patched_plan.data.unwrap()["plan"]["slotChanges"][0]["status"],
            "bought"
        );

        let exported_html: ToolResult<Value> = client
            .post(format!("{base}/api/v1/plans/{plan_id}/export-html"))
            .header("origin", &base)
            .json(&json!({}))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(exported_html.ok);
        let preview_url = exported_html.data.as_ref().unwrap()["previewUrl"]
            .as_str()
            .unwrap()
            .to_owned();
        let served_html = client
            .get(format!("{base}{preview_url}"))
            .send()
            .await
            .unwrap();
        assert_eq!(served_html.status(), 200);
        assert!(served_html
            .headers()
            .get("content-security-policy")
            .is_some());
        let html_text = served_html.text().await.unwrap();
        assert!(html_text.contains("三抗补齐淘漏方案"));
        assert!(!html_text.contains("a1b2c3d4e5f60718293a4b5c6d7e8f90"));
        assert!(!html_text.contains("tok9876543210abcdef123456"));

        let bad_traversal = client
            .get(format!("{base}/api/v1/plans/exports/..%2Fsecret.html"))
            .send()
            .await
            .unwrap();
        assert!(matches!(bad_traversal.status().as_u16(), 400 | 404));

        daemon.close().await;
    }

    #[tokio::test]
    async fn ws_broadcast_assets_import_and_external_pack_static_priority_work() {
        let tmp = TempTestDir::new("ws-static");
        let mut daemon = spawn_test_daemon(&tmp).await;
        let client = reqwest::Client::new();
        let base = daemon.url.clone();

        // 1. Plain HTTP GET /ws returns 426 Upgrade Required; cross-origin WS upgrade returns 403
        let plain_ws = client.get(format!("{base}/ws")).send().await.unwrap();
        assert_eq!(plain_ws.status(), 426);

        let forbidden_ws = connect_ws_and_read_frames(daemon.port, "https://evil.example").await;
        assert_eq!(forbidden_ws.unwrap_err(), 403);

        // 2. Valid loopback WS connection receives 3 initial snapshot frames + live broadcasts
        let (mut ws_stream, mut ws_buf) =
            connect_ws_and_read_frames(daemon.port, &base)
                .await
                .expect("101 Switching Protocols");
        let ev1 = read_next_ws_text(&mut ws_stream, &mut ws_buf).await;
        let ev2 = read_next_ws_text(&mut ws_stream, &mut ws_buf).await;
        let ev3 = read_next_ws_text(&mut ws_stream, &mut ws_buf).await;
        assert_eq!(ev1["type"], "daemon_heartbeat");
        assert_eq!(ev2["type"], "mcp_clients_changed");
        assert_eq!(ev3["type"], "agent_activity_snapshot");

        // Before external pack import, /tree/wegame_tree.json serves bundled web_dist fallback
        let bundled_tree = client
            .get(format!("{base}/tree/wegame_tree.json"))
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        assert_eq!(bundled_tree, r#"{"source":"bundled_web_dist"}"#);

        // 3. Offline import pack-tree via POST /api/v1/assets/import/pack-tree -> WS receives asset_pack_progress
        //    and /tree/wegame_tree.json immediately prioritizes userData/assets/tree/wegame_tree.json!
        let tree_archive = create_tar_gz_buffer(&[TarFileEntry::new(
            "wegame_tree.json",
            br#"{"source":"external_asset_pack"}"#.to_vec(),
        )])
        .unwrap();
        let sha = sha256_hex(&tree_archive);
        let import_resp = client
            .post(format!(
                "{base}/api/v1/assets/import/pack-tree?sha256={sha}&version=0.1.16"
            ))
            .body(tree_archive)
            .send()
            .await
            .unwrap();
        assert_eq!(import_resp.status(), 200);
        let import_json: ToolResult<Value> = import_resp.json().await.unwrap();
        assert!(import_json.ok);

        // Drain WS events until we observe asset_pack_progress reaching Installed
        let mut saw_installed_event = false;
        for _ in 0..4 {
            let ev = read_next_ws_text(&mut ws_stream, &mut ws_buf).await;
            if ev["type"] == "asset_pack_progress"
                && ev["payload"]["pack"]["state"] == "installed"
            {
                saw_installed_event = true;
                break;
            }
        }
        assert!(saw_installed_event);

        // Verify /api/v1/assets/status reflects installed pack-tree
        let asset_status: ToolResult<AssetStatusOutput> = client
            .get(format!("{base}/api/v1/assets/status"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let tree_pack = asset_status
            .data
            .unwrap()
            .packs
            .into_iter()
            .find(|p| p.extract_dir == "tree")
            .unwrap();
        assert_eq!(tree_pack.state, AssetPackState::Installed);

        // Priority static resolution now hits userData/assets/tree/wegame_tree.json
        let external_tree = client
            .get(format!("{base}/tree/wegame_tree.json"))
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        assert_eq!(external_tree, r#"{"source":"external_asset_pack"}"#);

        // Import pack-dict with locales/mods-cn.json and verify /locales/mods-cn.json maps to assets/dict/locales/mods-cn.json
        let dict_archive = create_tar_gz_buffer(&[TarFileEntry::new(
            "locales/mods-cn.json",
            br#"{"pack":"dict"}"#.to_vec(),
        )])
        .unwrap();
        let dict_resp = client
            .post(format!("{base}/api/v1/assets/import/pack-dict"))
            .body(dict_archive)
            .send()
            .await
            .unwrap();
        assert_eq!(dict_resp.status(), 200);
        let locales_text = client
            .get(format!("{base}/locales/mods-cn.json"))
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        assert_eq!(locales_text, r#"{"pack":"dict"}"#);

        // Verify immutable cache header on /assets/*, SPA fallback on /builds/overview, and 404 on path traversal
        let app_js_resp = client
            .get(format!("{base}/assets/app.js"))
            .send()
            .await
            .unwrap();
        assert_eq!(app_js_resp.status(), 200);
        assert_eq!(
            app_js_resp
                .headers()
                .get("cache-control")
                .unwrap()
                .to_str()
                .unwrap(),
            "public, max-age=31536000, immutable"
        );

        let spa_resp = client
            .get(format!("{base}/builds/overview"))
            .send()
            .await
            .unwrap();
        assert_eq!(spa_resp.status(), 200);
        assert!(spa_resp.text().await.unwrap().contains("PoE2 Copilot"));

        let traversal_resp = client
            .get(format!("{base}/tree/..%2F..%2Fetc%2Fpasswd"))
            .send()
            .await
            .unwrap();
        assert_eq!(traversal_resp.status(), 404);

        // Also trigger ui_action notify and verify WS push
        let ui_resp: ToolResult<Value> = client
            .post(format!("{base}/api/v1/ui/action"))
            .json(&json!({
                "type": "notify",
                "level": "info",
                "message": "WS 推送连通"
            }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(ui_resp.ok);
        assert_eq!(ui_resp.data.unwrap()["deliveredClients"], 1);

        let mut saw_ui_action = false;
        for _ in 0..5 {
            let ev = read_next_ws_text(&mut ws_stream, &mut ws_buf).await;
            if ev["type"] == "ui_action" && ev["payload"]["message"] == "WS 推送连通" {
                saw_ui_action = true;
                break;
            }
        }
        assert!(saw_ui_action);

        daemon.close().await;
    }
}
