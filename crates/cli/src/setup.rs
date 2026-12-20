use std::path::{Path, PathBuf};

use poe2_core::util::epoch_millis_now;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetupSkillsOutput {
    pub installed: Vec<String>,
    pub backups: Vec<String>,
}

fn default_home_dir() -> Result<PathBuf, String> {
    if let Ok(home) = std::env::var("HOME") {
        if !home.trim().is_empty() {
            return Ok(PathBuf::from(home));
        }
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        if !profile.trim().is_empty() {
            return Ok(PathBuf::from(profile));
        }
    }
    Err("无法解析用户主目录（HOME / USERPROFILE）".to_owned())
}

fn default_skill_source_dir() -> Result<PathBuf, String> {
    let mut candidates = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("skills/poe2-copilot"));
    }
    candidates.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../skills/poe2-copilot"));
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("skills/poe2-copilot"));
            if let Some(parent) = dir.parent() {
                candidates.push(parent.join("skills/poe2-copilot"));
            }
        }
    }
    for candidate in candidates {
        if candidate.join("SKILL.md").is_file() {
            return Ok(candidate);
        }
    }
    Err("未找到 skills/poe2-copilot/SKILL.md".to_owned())
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry_res in std::fs::read_dir(src)? {
        let entry = entry_res?;
        let file_type = entry.file_type()?;
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_recursive(&from, &to)?;
        } else if file_type.is_file() {
            std::fs::copy(&from, &to)?;
        }
    }
    Ok(())
}

pub fn setup_skills(
    home_override: Option<&Path>,
    source_override: Option<&Path>,
) -> Result<SetupSkillsOutput, String> {
    let home = match home_override {
        Some(h) => h.to_path_buf(),
        None => default_home_dir()?,
    };
    let source = match source_override {
        Some(s) => {
            if !s.join("SKILL.md").is_file() {
                return Err(format!("未找到 {}", s.join("SKILL.md").display()));
            }
            s.to_path_buf()
        }
        None => default_skill_source_dir()?,
    };

    let mut installed = Vec::with_capacity(4);
    let mut backups = Vec::new();
    let now_ms = epoch_millis_now();

    for client in [".agents", ".claude", ".codex", ".gemini"] {
        let skills_dir = home.join(client).join("skills");
        std::fs::create_dir_all(&skills_dir)
            .map_err(|e| format!("创建目录 {} 失败：{e}", skills_dir.display()))?;
        let destination = skills_dir.join("poe2-copilot");
        if destination.exists() {
            let backup = PathBuf::from(format!("{}.{now_ms}.bak", destination.display()));
            copy_dir_recursive(&destination, &backup)
                .map_err(|e| format!("备份旧 Skill 目录失败：{e}"))?;
            backups.push(backup.to_string_lossy().into_owned());
        }
        copy_dir_recursive(&source, &destination)
            .map_err(|e| format!("复制 Skill 目录失败：{e}"))?;
        installed.push(destination.to_string_lossy().into_owned());
    }

    Ok(SetupSkillsOutput { installed, backups })
}
