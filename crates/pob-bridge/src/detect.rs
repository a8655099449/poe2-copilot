use std::collections::HashMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default)]
pub struct DetectOptions {
    pub env: Option<HashMap<String, String>>,
    pub repo_root: Option<PathBuf>,
    pub package_root: Option<PathBuf>,
    pub assets_dir: Option<PathBuf>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EnvFlags {
    pub poe2_luajit_path: bool,
    pub poe2_pob_dir: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PobRuntimeDetection {
    pub luajit_path: Option<PathBuf>,
    pub pob_dir: Option<PathBuf>,
    pub bridge_script: Option<PathBuf>,
    pub engine_ready: bool,
    pub env_flags: EnvFlags,
    pub checked: Vec<PathBuf>,
}

fn get_env_var(env_override: Option<&HashMap<String, String>>, key: &str) -> Option<String> {
    match env_override {
        Some(map) => map.get(key).cloned(),
        None => std::env::var(key).ok(),
    }
}

fn non_empty_path(raw: Option<String>) -> Option<PathBuf> {
    raw.and_then(|value| {
        let trimmed = value.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(PathBuf::from(trimmed))
        }
    })
}

fn first_existing_path(candidates: Vec<Option<PathBuf>>) -> (Option<PathBuf>, Vec<PathBuf>) {
    let mut checked = Vec::new();
    for candidate in candidates.into_iter().flatten() {
        if candidate.as_os_str().is_empty() {
            continue;
        }
        let exists = candidate.exists();
        checked.push(candidate.clone());
        if exists {
            return (Some(candidate), checked);
        }
    }
    (None, checked)
}

pub const fn luajit_binary_name() -> &'static str {
    if cfg!(windows) {
        "luajit.exe"
    } else {
        "luajit"
    }
}

fn default_repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
}

/// 探测 Headless PoB2 运行环境：环境变量优先，其次外置已安装资源包 `assets/pob2`，最后仓库内 `vendor/`。
/// 仅做只读存在性检查，绝不自动下载或修改用户环境。
pub fn detect_pob_runtime(options: &DetectOptions) -> PobRuntimeDetection {
    let env_map = options.env.as_ref();
    let repo_root = options
        .repo_root
        .clone()
        .unwrap_or_else(default_repo_root);
    let package_root = options
        .package_root
        .clone()
        .unwrap_or_else(|| repo_root.join("packages").join("pob-bridge"));

    let env_luajit = non_empty_path(get_env_var(env_map, "POE2_LUAJIT_PATH"));
    let env_pob_dir = non_empty_path(get_env_var(env_map, "POE2_POB_DIR"));
    let assets_dir = options
        .assets_dir
        .clone()
        .or_else(|| non_empty_path(get_env_var(env_map, "POE2_ASSETS_DIR")));
    let packed_pob_root = assets_dir
        .as_ref()
        .filter(|dir| !dir.as_os_str().is_empty())
        .map(|dir| dir.join("pob2"));

    let bin = luajit_binary_name();
    let mut luajit_candidates = vec![
        env_luajit.clone(),
        packed_pob_root
            .as_ref()
            .map(|root| root.join("luajit").join(bin)),
        packed_pob_root.as_ref().map(|root| root.join(bin)),
        Some(repo_root.join("vendor").join("luajit").join(bin)),
        Some(repo_root.join("vendor").join(bin)),
    ];
    if !cfg!(windows) && options.env.is_none() {
        luajit_candidates.push(Some(PathBuf::from("/usr/local/bin/luajit")));
        luajit_candidates.push(Some(PathBuf::from("/usr/bin/luajit")));
    }

    let (luajit_path, mut checked) = first_existing_path(luajit_candidates);

    let (pob_dir, checked_pob) = first_existing_path(vec![
        env_pob_dir.clone(),
        packed_pob_root.as_ref().map(|root| root.join("pob2-slim")),
        packed_pob_root.as_ref().map(|root| root.join("pob2")),
        Some(repo_root.join("vendor").join("pob2")),
        Some(repo_root.join("vendor").join("pob2-slim")),
    ]);
    checked.extend(checked_pob);

    let (bridge_script, checked_bridge) = first_existing_path(vec![
        packed_pob_root
            .as_ref()
            .map(|root| root.join("headless_bridge.lua")),
        Some(package_root.join("lua").join("headless_bridge.lua")),
    ]);
    checked.extend(checked_bridge);

    let engine_ready = luajit_path.is_some() && pob_dir.is_some() && bridge_script.is_some();

    PobRuntimeDetection {
        luajit_path,
        pob_dir,
        bridge_script,
        engine_ready,
        env_flags: EnvFlags {
            poe2_luajit_path: env_luajit.is_some(),
            poe2_pob_dir: env_pob_dir.is_some(),
        },
        checked,
    }
}
