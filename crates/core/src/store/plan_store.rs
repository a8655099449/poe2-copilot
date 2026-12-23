use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;

use poe2_contracts::{PlanSummary, UpgradePlan};
use regex::Regex;
use tokio::sync::Mutex;

use crate::errors::{CoreError, CoreResult};
use crate::util::epoch_millis_now;

static PLAN_SEQ: AtomicU64 = AtomicU64::new(1);

fn plan_id_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^plan_[a-zA-Z0-9_-]{1,64}$").expect("valid plan_id regex"))
}

pub fn is_valid_plan_id(plan_id: &str) -> bool {
    plan_id_re().is_match(plan_id)
}

pub fn validate_plan_id(plan_id: &str) -> CoreResult<&str> {
    let trimmed = plan_id.trim();
    if !is_valid_plan_id(trimmed) {
        return Err(CoreError::invalid_input(format!(
            "无效的 planId 格式：{trimmed}（必须匹配 ^plan_[a-zA-Z0-9_-]{{1,64}}$）"
        )));
    }
    Ok(trimmed)
}

pub fn generate_plan_id(now_ms: u64) -> String {
    let seq = PLAN_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("plan_{now_ms}_{seq}")
}

/// 持久化换装方案存储（`<data_dir>/plans/<plan_id>.json`）。
pub struct PlanStore {
    plans_dir: PathBuf,
    write_lock: Mutex<()>,
}

impl PlanStore {
    pub fn new(data_dir: impl AsRef<Path>) -> Self {
        Self {
            plans_dir: data_dir.as_ref().join("plans"),
            write_lock: Mutex::new(()),
        }
    }

    pub fn plans_dir(&self) -> &Path {
        &self.plans_dir
    }

    fn plan_path(&self, plan_id: &str) -> CoreResult<PathBuf> {
        let valid = validate_plan_id(plan_id)?;
        Ok(self.plans_dir.join(format!("{valid}.json")))
    }

    pub async fn save(&self, plan: &UpgradePlan) -> CoreResult<()> {
        let path = self.plan_path(&plan.plan_id)?;
        let _guard = self.write_lock.lock().await;
        tokio::fs::create_dir_all(&self.plans_dir)
            .await
            .map_err(|err| CoreError::store_io(format!("创建换装方案目录失败：{err}")))?;

        let tmp = path.with_extension(format!(
            "json.tmp-{}-{}",
            std::process::id(),
            epoch_millis_now()
        ));
        let payload = serde_json::to_vec_pretty(plan)
            .map_err(|err| CoreError::store_io(format!("序列化换装方案失败：{err}")))?;

        tokio::fs::write(&tmp, &payload)
            .await
            .map_err(|err| CoreError::store_io(format!("写入临时换装方案失败：{err}")))?;
        if let Err(err) = tokio::fs::rename(&tmp, &path).await {
            let _ = tokio::fs::remove_file(&tmp).await;
            return Err(CoreError::store_io(format!("保存换装方案失败：{err}")));
        }
        Ok(())
    }

    pub async fn get(&self, plan_id: &str) -> CoreResult<UpgradePlan> {
        let path = self.plan_path(plan_id)?;
        let raw = match tokio::fs::read_to_string(&path).await {
            Ok(s) => s,
            Err(err) if err.kind() == ErrorKind::NotFound => {
                return Err(CoreError::plan_not_found(format!(
                    "未找到换装方案：{}",
                    plan_id.trim()
                )));
            }
            Err(err) => {
                return Err(CoreError::store_io(format!("读取换装方案失败：{err}")));
            }
        };
        serde_json::from_str::<UpgradePlan>(&raw)
            .map_err(|err| CoreError::store_io(format!("解析换装方案 JSON 失败：{err}")))
    }

    pub async fn list(&self, build_id: Option<&str>) -> CoreResult<Vec<PlanSummary>> {
        let filter_build = build_id.map(str::trim).filter(|s| !s.is_empty());
        let mut entries = match tokio::fs::read_dir(&self.plans_dir).await {
            Ok(dir) => dir,
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(err) => return Err(CoreError::store_io(format!("读取换装方案目录失败：{err}"))),
        };

        let mut summaries: Vec<PlanSummary> = Vec::new();
        while let Some(entry) = entries
            .next_entry()
            .await
            .map_err(|err| CoreError::store_io(format!("遍历换装方案目录失败：{err}")))?
        {
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if !is_valid_plan_id(stem) {
                continue;
            }
            let Ok(raw) = tokio::fs::read_to_string(&path).await else {
                continue;
            };
            let Ok(plan) = serde_json::from_str::<UpgradePlan>(&raw) else {
                continue;
            };
            if let Some(bid) = filter_build {
                if plan.build_id != bid {
                    continue;
                }
            }
            summaries.push(plan.to_summary());
        }

        summaries.sort_by(|a, b| {
            b.updated_at
                .cmp(&a.updated_at)
                .then_with(|| b.plan_id.cmp(&a.plan_id))
        });
        Ok(summaries)
    }

    pub async fn delete(&self, plan_id: &str) -> CoreResult<bool> {
        let path = self.plan_path(plan_id)?;
        let _guard = self.write_lock.lock().await;
        match tokio::fs::remove_file(&path).await {
            Ok(()) => Ok(true),
            Err(err) if err.kind() == ErrorKind::NotFound => Ok(false),
            Err(err) => Err(CoreError::store_io(format!("删除换装方案失败：{err}"))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_plan_id_blocks_path_traversal_and_accepts_safe_ids() {
        assert!(validate_plan_id("plan_1700000000_1").is_ok());
        assert!(validate_plan_id("plan_boots-upgrade_v2").is_ok());
        assert!(validate_plan_id("../secret").is_err());
        assert!(validate_plan_id("plan_../etc").is_err());
        assert!(validate_plan_id("not_a_plan").is_err());
        assert!(validate_plan_id("").is_err());
    }
}
