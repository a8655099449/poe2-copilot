use std::path::PathBuf;
use std::sync::Arc;

use poe2_contracts::{
    ok_result, RuntimePath, SystemDoctorEngine, SystemDoctorEnv, SystemDoctorOutput,
    SystemDoctorRuntime, ToolMetaInput, ToolMetaSource, ToolResult,
};
use poe2_pob_bridge::{detect_pob_runtime, DetectOptions, PobRuntimeDetection};

use super::sim_shared::SharedPobEngineSlot;

pub type DetectRuntimeFn = Arc<dyn Fn() -> PobRuntimeDetection + Send + Sync>;

fn to_runtime_path(path: Option<PathBuf>) -> RuntimePath {
    RuntimePath {
        available: path.is_some(),
        path: path.map(|p| p.to_string_lossy().into_owned()),
    }
}

pub async fn run_system_doctor(
    engine_slot: &SharedPobEngineSlot,
    now: &(dyn Fn() -> u64 + Send + Sync),
    detect_runtime: Option<&DetectRuntimeFn>,
    assets_dir: Option<PathBuf>,
) -> ToolResult<SystemDoctorOutput> {
    let started_at = now();
    let detection = match detect_runtime {
        Some(f) => f(),
        None => detect_pob_runtime(&DetectOptions {
            assets_dir,
            ..DetectOptions::default()
        }),
    };

    let engine = {
        let guard = engine_slot.read().expect("pob engine lock poisoned");
        guard.clone()
    };
    let status = match engine {
        Some(ref active) => Some(active.get_status().await),
        None => None,
    };

    let mut hints = Vec::new();
    if detection.luajit_path.is_none() {
        hints.push(
            "未找到 LuaJIT：请设置 POE2_LUAJIT_PATH，或运行 powershell -File scripts/setup-pob2.ps1 查看安装指引。"
                .to_owned(),
        );
    }
    if detection.pob_dir.is_none() {
        hints.push(
            "未找到 PoB2 数据目录：请设置 POE2_POB_DIR，或将 PathOfBuilding-PoE2 克隆到 vendor/pob2。"
                .to_owned(),
        );
    }
    if detection.bridge_script.is_none() {
        hints.push("未找到 packages/pob-bridge/lua/headless_bridge.lua，请确认安装包完整。".to_owned());
    }
    if detection.engine_ready {
        hints.push("运行环境齐备；首次 sim_* 调用会按需拉起 LuaJIT 子进程。".to_owned());
    }

    let output = SystemDoctorOutput {
        engine_ready: detection.engine_ready,
        runtime: SystemDoctorRuntime {
            luajit: to_runtime_path(detection.luajit_path),
            pob_dir: to_runtime_path(detection.pob_dir),
            bridge_script: to_runtime_path(detection.bridge_script),
        },
        env: SystemDoctorEnv {
            poe2_luajit_path: detection.env_flags.poe2_luajit_path,
            poe2_pob_dir: detection.env_flags.poe2_pob_dir,
        },
        engine: SystemDoctorEngine {
            running: status.as_ref().is_some_and(|s| s.running),
            version: status.as_ref().and_then(|s| s.version.clone()),
            restarts: status.as_ref().map_or(0, |s| s.restarts),
        },
        hints,
    };

    ok_result(
        output,
        ToolMetaInput::new(
            ToolMetaSource::LocalStore,
            now().saturating_sub(started_at) as f64,
        ),
        None,
    )
}
