pub mod adapter;
pub mod detect;
pub mod errors;
pub mod protocol;
pub mod types;

pub use adapter::*;
pub use detect::*;
pub use errors::*;
pub use protocol::*;
pub use types::*;

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Arc;

    use poe2_contracts::{AttributeKey, ErrorCode, SimMetric, SimPreset};

    use super::*;

    static TEMP_SEQ: AtomicU64 = AtomicU64::new(1);

    struct TempDirGuard(PathBuf);

    impl TempDirGuard {
        fn new(prefix: &str) -> Self {
            let id = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "{prefix}-{}-{id}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).expect("create temp dir");
            Self(dir)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn touch(path: &Path) -> PathBuf {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        std::fs::write(path, b"").unwrap();
        path.to_path_buf()
    }

    fn make_vendor_layout(base: &Path) -> (PathBuf, PathBuf) {
        let repo_root = base.join("repo");
        let package_root = repo_root.join("packages").join("pob-bridge");
        touch(&repo_root.join("vendor").join("luajit").join(luajit_binary_name()));
        std::fs::create_dir_all(repo_root.join("vendor").join("pob2")).unwrap();
        touch(&package_root.join("lua").join("headless_bridge.lua"));
        (repo_root, package_root)
    }

    #[test]
    fn detect_runtime_vendor_and_assets_pack_and_env_precedence() {
        let tmp = TempDirGuard::new("poe2-rust-detect");
        let (repo_root, package_root) = make_vendor_layout(tmp.path());

        // 1. vendor 目录齐备时 engine_ready = true 且 env_flags = false
        let detection = detect_pob_runtime(&DetectOptions {
            env: Some(HashMap::new()),
            repo_root: Some(repo_root.clone()),
            package_root: Some(package_root.clone()),
            assets_dir: None,
        });
        assert!(detection.engine_ready);
        assert_eq!(
            detection.luajit_path,
            Some(repo_root.join("vendor").join("luajit").join(luajit_binary_name()))
        );
        assert_eq!(detection.pob_dir, Some(repo_root.join("vendor").join("pob2")));
        assert_eq!(
            detection.bridge_script,
            Some(package_root.join("lua").join("headless_bridge.lua"))
        );
        assert_eq!(
            detection.env_flags,
            EnvFlags {
                poe2_luajit_path: false,
                poe2_pob_dir: false
            }
        );

        // 2. 外置资源包 assets/pob2 优先于 vendor/
        let assets_dir = tmp.path().join("assets");
        let packed_luajit = touch(
            &assets_dir
                .join("pob2")
                .join("luajit")
                .join(luajit_binary_name()),
        );
        let packed_pob = assets_dir.join("pob2").join("pob2-slim");
        std::fs::create_dir_all(&packed_pob).unwrap();
        let packed_bridge = touch(&assets_dir.join("pob2").join("headless_bridge.lua"));

        let from_pack = detect_pob_runtime(&DetectOptions {
            env: Some(HashMap::new()),
            repo_root: Some(repo_root.clone()),
            package_root: Some(package_root.clone()),
            assets_dir: Some(assets_dir),
        });
        assert!(from_pack.engine_ready);
        assert_eq!(from_pack.luajit_path, Some(packed_luajit));
        assert_eq!(from_pack.pob_dir, Some(packed_pob));
        assert_eq!(from_pack.bridge_script, Some(packed_bridge));

        // 3. 环境变量最高优先级并标记 env_flags
        let ext_luajit = touch(&tmp.path().join("ext").join(luajit_binary_name()));
        let ext_pob = tmp.path().join("ext-pob");
        std::fs::create_dir_all(&ext_pob).unwrap();
        let mut env_map = HashMap::new();
        env_map.insert(
            "POE2_LUAJIT_PATH".to_owned(),
            ext_luajit.to_string_lossy().into_owned(),
        );
        env_map.insert(
            "POE2_POB_DIR".to_owned(),
            ext_pob.to_string_lossy().into_owned(),
        );
        let from_env = detect_pob_runtime(&DetectOptions {
            env: Some(env_map),
            repo_root: Some(repo_root.clone()),
            package_root: Some(package_root.clone()),
            assets_dir: None,
        });
        assert!(from_env.engine_ready);
        assert_eq!(from_env.luajit_path, Some(ext_luajit));
        assert_eq!(from_env.pob_dir, Some(ext_pob));
        assert!(from_env.env_flags.poe2_luajit_path);
        assert!(from_env.env_flags.poe2_pob_dir);

        // 4. 缺少 PoB2 目录时诚实返回 engine_ready = false
        std::fs::remove_dir_all(repo_root.join("vendor").join("pob2")).unwrap();
        let missing_pob = detect_pob_runtime(&DetectOptions {
            env: Some(HashMap::new()),
            repo_root: Some(repo_root),
            package_root: Some(package_root),
            assets_dir: None,
        });
        assert!(!missing_pob.engine_ready);
        assert!(missing_pob.pob_dir.is_none());
    }

    fn fake_bridge_script() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("packages")
            .join("pob-bridge")
            .join("test")
            .join("fixtures")
            .join("fake-bridge.mjs")
    }

    fn make_fake_adapter(
        request_timeout_ms: u64,
        env_overrides: HashMap<String, String>,
    ) -> Arc<LuaJitPobAdapter> {
        let mut opts = PobProcessOptions::new("node", fake_bridge_script());
        opts.request_timeout_ms = request_timeout_ms;
        opts.stat_weights_timeout_ms = 5_000;
        opts.env = env_overrides;
        Arc::new(LuaJitPobAdapter::new(opts))
    }

    #[tokio::test]
    async fn concurrent_warmup_dedupes_and_cache_distinguishes_inputs() {
        let tmp = TempDirGuard::new("poe2-rust-bridge-cache");
        let log_path = tmp.path().join("calls.log");
        let mut env = HashMap::new();
        env.insert(
            "FAKE_CALL_LOG".to_owned(),
            log_path.to_string_lossy().into_owned(),
        );
        let adapter = make_fake_adapter(2_000, env);

        let req = CalcStatsRequest {
            build_xml: "<Build/>".to_owned(),
            preset: SimPreset::Mapping,
            map_mods: None,
        };
        let a1 = Arc::clone(&adapter);
        let a2 = Arc::clone(&adapter);
        let a3 = Arc::clone(&adapter);
        let r1 = req.clone();
        let r2 = req.clone();

        let (_, first, second) = tokio::join!(
            a1.get_status(),
            async move { a2.calc_stats(&r1).await.unwrap() },
            async move { a3.calc_stats(&r2).await.unwrap() },
        );
        assert_eq!(first, second);
        assert_eq!(first.full_dps, Some(1_000_000.0));
        assert_eq!(first.ehp, Some(6_000.0));

        // 区分 preset、mapMods、buildXml
        adapter
            .calc_stats(&CalcStatsRequest {
                preset: SimPreset::PinnacleBoss,
                ..req.clone()
            })
            .await
            .unwrap();
        let modded = adapter
            .calc_stats(&CalcStatsRequest {
                map_mods: Some(vec!["test".to_owned()]),
                ..req.clone()
            })
            .await
            .unwrap();
        assert_eq!(modded.full_dps, Some(1_000_042.0));
        adapter
            .calc_stats(&CalcStatsRequest {
                build_xml: "<Build nodes='1'/>".to_owned(),
                ..req.clone()
            })
            .await
            .unwrap();

        let diff_req = DiffItemRequest {
            build_xml: "<Build/>".to_owned(),
            slot: "Weapon 1".to_owned(),
            item_text: "Ruby".to_owned(),
            preset: SimPreset::Mapping,
        };
        let d1 = adapter.diff_item(&diff_req).await.unwrap();
        let d2 = adapter.diff_item(&diff_req).await.unwrap();
        assert_eq!(d1, d2);
        assert!(d1.requirement_broken);
        assert_eq!(d1.attribute_shortfalls[0].attribute, AttributeKey::Strength);

        adapter
            .diff_item(&DiffItemRequest {
                item_text: "Emerald".to_owned(),
                ..diff_req
            })
            .await
            .unwrap();

        let weights = adapter
            .calc_stat_weights(&StatWeightsRequest {
                build_xml: "<PathOfBuilding/>".to_owned(),
                metric: SimMetric::Dps,
            })
            .await
            .unwrap();
        assert_eq!(weights.weights[0].stat, "生命%");

        let status = adapter.get_status().await;
        assert!(status.running);
        assert_eq!(status.version.as_deref(), Some("fake-pob-0.9.0"));
        assert_eq!(status.restarts, 0);

        let log_text = std::fs::read_to_string(&log_path).unwrap();
        let calls: Vec<&str> = log_text.lines().collect();
        assert_eq!(calls.iter().filter(|&&m| m == "ping").count(), 1);
        assert_eq!(calls.iter().filter(|&&m| m == "warmup").count(), 1);
        assert_eq!(calls.iter().filter(|&&m| m == "calc_stats").count(), 4);
        assert_eq!(calls.iter().filter(|&&m| m == "diff_item").count(), 2);

        adapter.dispose().await;
    }

    #[tokio::test]
    async fn engine_errors_garbage_timeout_crash_recovery_and_dispose() {
        // 1. 业务错误映射为标准错误码
        let normal = make_fake_adapter(2_000, HashMap::new());
        let parse_err = normal
            .calc_stats(&CalcStatsRequest {
                build_xml: "ERR:POB_PARSE_FAILED".to_owned(),
                preset: SimPreset::Mapping,
                map_mods: None,
            })
            .await
            .unwrap_err();
        assert_eq!(parse_err.code, ErrorCode::PobParseFailed);
        assert!(!parse_err.retryable);
        normal.dispose().await;

        // 2. 非 JSON 输出按协议异常熔断
        let mut garbage_env = HashMap::new();
        garbage_env.insert("FAKE_BEHAVIOR".to_owned(), "garbage".to_owned());
        let garbage = make_fake_adapter(2_000, garbage_env);
        let proto_err = garbage
            .calc_stats(&CalcStatsRequest {
                build_xml: "<PathOfBuilding/>".to_owned(),
                preset: SimPreset::Mapping,
                map_mods: None,
            })
            .await
            .unwrap_err();
        assert_eq!(proto_err.code, ErrorCode::EngineUnavailable);
        assert!(proto_err.message.contains("PoB2 引擎返回数据异常"));
        garbage.dispose().await;

        // 3. 请求超时立即熔断重启并返回 ENGINE_RESTARTED
        let mut slow_env = HashMap::new();
        slow_env.insert("FAKE_BEHAVIOR".to_owned(), "slow".to_owned());
        let slow = make_fake_adapter(150, slow_env);
        let timeout_err = slow
            .calc_stats(&CalcStatsRequest {
                build_xml: "<PathOfBuilding/>".to_owned(),
                preset: SimPreset::Mapping,
                map_mods: None,
            })
            .await
            .unwrap_err();
        assert_eq!(timeout_err.code, ErrorCode::EngineRestarted);
        assert!(timeout_err.retryable);
        let slow_status = slow.get_status().await;
        assert!(!slow_status.running);
        assert!(slow_status.restarts >= 1);
        slow.dispose().await;

        // 4. 子进程崩溃后下一次调用自动拉起干净实例
        let tmp = TempDirGuard::new("poe2-rust-bridge-crash");
        let marker = tmp.path().join("crash-once.marker");
        let mut crash_env = HashMap::new();
        crash_env.insert("FAKE_BEHAVIOR".to_owned(), "crash_once".to_owned());
        crash_env.insert(
            "FAKE_CRASH_MARKER".to_owned(),
            marker.to_string_lossy().into_owned(),
        );
        let crash_once = make_fake_adapter(2_000, crash_env);
        let first_err = crash_once
            .calc_stats(&CalcStatsRequest {
                build_xml: "<PathOfBuilding/>".to_owned(),
                preset: SimPreset::Mapping,
                map_mods: None,
            })
            .await
            .unwrap_err();
        assert_eq!(first_err.code, ErrorCode::EngineRestarted);

        let recovered = crash_once
            .calc_stats(&CalcStatsRequest {
                build_xml: "<PathOfBuilding/>".to_owned(),
                preset: SimPreset::Mapping,
                map_mods: None,
            })
            .await
            .unwrap();
        assert_eq!(recovered.full_dps, Some(1_000_000.0));
        let recovered_status = crash_once.get_status().await;
        assert!(recovered_status.running);
        assert_eq!(recovered_status.restarts, 1);

        // 5. dispose 后拒绝后续请求并返回 ENGINE_UNAVAILABLE
        crash_once.dispose().await;
        let disposed_err = crash_once
            .calc_stats(&CalcStatsRequest {
                build_xml: "<PathOfBuilding/>".to_owned(),
                preset: SimPreset::Mapping,
                map_mods: None,
            })
            .await
            .unwrap_err();
        assert_eq!(disposed_err.code, ErrorCode::EngineUnavailable);
    }
}
