pub mod agent_activity;
pub mod assets;
pub mod desktop_update;
pub mod errors;
pub mod item_share;
pub mod mcp;
pub mod models;
pub mod ninja;
pub mod plan;
pub mod result;
pub mod sim;
pub mod tools;
pub mod trade;

pub use agent_activity::*;
pub use assets::*;
pub use desktop_update::*;
pub use errors::*;
pub use item_share::*;
pub use mcp::*;
pub use models::*;
pub use ninja::*;
pub use plan::*;
pub use result::*;
pub use sim::*;
pub use tools::*;
pub use trade::*;

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::*;

    #[test]
    fn tool_result_ok_and_err_envelope_match_typescript_snapshot() {
        let status = SystemStatusOutput {
            realm: Realm::Cn,
            pob_engine_ready: false,
            pob_version: None,
            active_build_id: Some("build_1".to_owned()),
            build_count: 2,
            watcher_count: 0,
            trade_rate_limit_state: None,
            clipboard: ClipboardPlatformStatus {
                platform: "win32".to_owned(),
                provider: Some("tauri".to_owned()),
                available: true,
            },
            data_dir: "C:\\Users\\player\\AppData\\Roaming\\PoE2 Copilot".to_owned(),
            mcp_clients: None,
            mcp_http_url: Some("http://127.0.0.1:18889/mcp".to_owned()),
            desktop_version: Some("0.1.15".to_owned()),
        };

        let envelope = ok_result(
            status,
            ToolMetaInput::new(ToolMetaSource::LocalStore, 12.6),
            Some(vec!["引擎按需下载后可解锁精确 DPS".to_owned()]),
        );

        let serialized = serde_json::to_value(&envelope).expect("serialize ok_result");
        assert_eq!(
            serialized,
            json!({
                "ok": true,
                "data": {
                    "realm": "cn",
                    "pobEngineReady": false,
                    "pobVersion": null,
                    "activeBuildId": "build_1",
                    "buildCount": 2,
                    "watcherCount": 0,
                    "tradeRateLimitState": null,
                    "clipboard": {
                        "platform": "win32",
                        "provider": "tauri",
                        "available": true
                    },
                    "dataDir": "C:\\Users\\player\\AppData\\Roaming\\PoE2 Copilot",
                    "mcpHttpUrl": "http://127.0.0.1:18889/mcp",
                    "desktopVersion": "0.1.15"
                },
                "meta": {
                    "schemaVersion": "1.0",
                    "source": "local_store",
                    "durationMs": 13
                },
                "hints": ["引擎按需下载后可解锁精确 DPS"]
            })
        );

        // Round-trip deserialize back into ToolResult<SystemStatusOutput>
        let decoded: ToolResult<SystemStatusOutput> =
            serde_json::from_value(serialized).expect("deserialize ok_result");
        assert_eq!(decoded, envelope);

        // Error envelope omits data & empty hints, preserves camelCase fields
        let err_env: ToolResult<Value> = err_result(
            ToolError {
                code: ErrorCode::TradeRateLimited,
                message: "市集限流退避中".to_owned(),
                retryable: true,
                retry_after_ms: Some(5000),
                suggested_next_action: Some(
                    error_catalog(ErrorCode::TradeRateLimited)
                        .suggested_next_action
                        .to_owned(),
                ),
            },
            ToolMetaInput::new(ToolMetaSource::TradeApi, -3.0),
        );
        let err_val = serde_json::to_value(&err_env).expect("serialize err_result");
        assert_eq!(
            err_val,
            json!({
                "ok": false,
                "error": {
                    "code": "TRADE_RATE_LIMITED",
                    "message": "市集限流退避中",
                    "retryable": true,
                    "retryAfterMs": 5000,
                    "suggestedNextAction": "等待 retryAfterMs 后重试，并降低并发，严禁绕过官方限流。"
                },
                "meta": {
                    "schemaVersion": "1.0",
                    "source": "trade_api",
                    "durationMs": 0
                }
            })
        );
    }

    #[test]
    fn item_rarity_aliases_and_numeric_weapon_set_match_ts_contracts() {
        let r1: ItemRarity = serde_json::from_value(json!("RunicRare")).unwrap();
        let r2: ItemRarity = serde_json::from_value(json!("RunicUnique")).unwrap();
        let r3: ItemRarity = serde_json::from_value(json!("Foil")).unwrap();
        assert_eq!(r1, ItemRarity::Rare);
        assert_eq!(r2, ItemRarity::Unique);
        assert_eq!(r3, ItemRarity::Unique);
        assert_eq!(serde_json::to_value(r2).unwrap(), json!("unique"));

        let ws1: WeaponSet = serde_json::from_value(json!(1)).unwrap();
        let ws2: WeaponSet = serde_json::from_value(json!(2)).unwrap();
        assert_eq!(ws1, WeaponSet::Set1);
        assert_eq!(ws2, WeaponSet::Set2);
        assert_eq!(serde_json::to_value(ws2).unwrap(), json!(2));
        assert!(serde_json::from_value::<WeaponSet>(json!(3)).is_err());
    }

    #[test]
    fn asset_manifest_and_status_snapshot_parity() {
        let status = AssetStatusOutput {
            assets_root: "/data/assets".to_owned(),
            manifest_url: None,
            packs: AssetPackId::ALL
                .into_iter()
                .map(|pack_id| {
                    let cat = asset_pack_catalog(pack_id);
                    AssetPackStatus {
                        pack_id,
                        title: cat.title.to_owned(),
                        description: cat.description.to_owned(),
                        state: AssetPackState::NotInstalled,
                        source: AssetPackSource::None,
                        version: None,
                        installed_version: None,
                        extract_dir: cat.extract_dir.to_owned(),
                        estimated_size_bytes: cat.estimated_size_bytes,
                        received_bytes: 0,
                        total_bytes: cat.estimated_size_bytes,
                        progress_pct: 0.0,
                        bytes_per_second: 0.0,
                        sha256: None,
                        installed_at: None,
                        error: None,
                    }
                })
                .collect(),
        };
        let value = serde_json::to_value(&status).unwrap();
        assert_eq!(value["packs"][0]["packId"], json!("pack-dict"));
        assert_eq!(value["packs"][1]["packId"], json!("pack-pob2"));
        assert_eq!(value["packs"][2]["packId"], json!("pack-tree"));
        assert_eq!(value["packs"][3]["packId"], json!("pack-icons"));
        assert!(value["manifestUrl"].is_null());
        assert!(value["packs"][0]["installedVersion"].is_null());
    }

    #[test]
    fn trade_league_normalization_and_ui_action_discriminated_unions() {
        assert_eq!(normalize_cn_trade_league("标准").unwrap(), "永久");
        assert_eq!(
            normalize_cn_trade_league(" 瓦尔克拉斯征服者 ").unwrap(),
            "瓦尔克拉斯征服者"
        );
        assert!(normalize_cn_trade_league("../etc").is_err());

        let action = UiAction::PreviewTree {
            build_id: "build_42".to_owned(),
            nodes: vec![101, 202],
            summary: Some("测试天赋预览".to_owned()),
        };
        let val = serde_json::to_value(&action).unwrap();
        assert_eq!(
            val,
            json!({
                "type": "preview_tree",
                "buildId": "build_42",
                "nodes": [101, 202],
                "summary": "测试天赋预览"
            })
        );
    }

    #[test]
    fn all_error_codes_roundtrip_and_have_non_empty_catalog() {
        for code in ErrorCode::ALL {
            let wire = serde_json::to_string(&code).unwrap();
            assert_eq!(wire, format!("\"{}\"", code.as_str()));
            let parsed: ErrorCode = serde_json::from_str(&wire).unwrap();
            assert_eq!(parsed, code);
            assert_eq!(ErrorCode::from_wire_code(code.as_str()), Some(code));
            let cat = code.catalog();
            assert!(!cat.description.is_empty());
            assert!(!cat.suggested_next_action.is_empty());
        }
    }
}
