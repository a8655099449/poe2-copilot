use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use poe2_contracts::{
    BackpackItem, BuildDeleteOutput, BuildDetail, BuildSelectionTarget, BuildSourceType,
    BuildSummary, GearSlot, OfficialPanel, SkillGroup, SpiritSummary, TreeSummary, WeaponSet,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::Mutex;

use crate::errors::{CoreError, CoreResult};
use crate::util::epoch_millis_now;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredIndex {
    pub active_build_id: Option<String>,
    pub player_build_id: Option<String>,
    pub builds: Vec<BuildSummary>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_build_number: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveBuildDetailInput {
    pub character_name: Option<String>,
    pub class_name: Option<String>,
    pub ascendancy: Option<String>,
    pub level: Option<i32>,
    pub main_skill: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_weapon_set: Option<WeaponSet>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backpack: Option<Vec<BackpackItem>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user_saved: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub xml_warnings: Option<Vec<String>>,
    pub gear: Vec<GearSlot>,
    pub skills: Vec<SkillGroup>,
    pub tree: TreeSummary,
    pub spirit: SpiritSummary,
    pub config: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub official_panel: Option<OfficialPanel>,
}

impl SaveBuildDetailInput {
    pub fn from_build_detail(detail: &BuildDetail) -> Self {
        Self {
            character_name: detail.character_name.clone(),
            class_name: detail.class_name.clone(),
            ascendancy: detail.ascendancy.clone(),
            level: detail.level,
            main_skill: detail.main_skill.clone(),
            active_weapon_set: detail.active_weapon_set,
            backpack: detail.backpack.clone(),
            user_saved: detail.user_saved,
            xml_warnings: detail.xml_warnings.clone(),
            gear: detail.gear.clone(),
            skills: detail.skills.clone(),
            tree: detail.tree.clone(),
            spirit: detail.spirit,
            config: detail.config.clone(),
            official_panel: detail.official_panel.clone(),
        }
    }
}

#[derive(Debug, Clone)]
pub struct SaveBuildInput {
    pub alias: Option<String>,
    pub source_type: BuildSourceType,
    pub imported_at: String,
    pub detail: SaveBuildDetailInput,
    pub raw_xml: String,
}

#[derive(Debug, Clone)]
pub struct BuildSnapshot {
    pub build: BuildSummary,
    pub detail: Option<BuildDetail>,
    pub raw: Option<String>,
}

#[derive(Debug, Clone)]
pub struct BuildFiles {
    pub detail: BuildDetail,
    pub raw: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeletedBuildRecord {
    pub deleted: BuildDeleteOutput,
    pub files_removed: bool,
}

fn is_valid_build_id(build_id: &str) -> bool {
    let Some(digits) = build_id.strip_prefix("build_") else {
        return false;
    };
    !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit())
}

fn parse_build_id_number(build_id: &str) -> Option<u64> {
    let digits = build_id.strip_prefix("build_")?;
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse::<u64>().ok()
}

pub fn default_data_dir() -> PathBuf {
    if let Ok(from_env) = std::env::var("POE2_DATA_DIR") {
        let trimmed = from_env.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    std::env::current_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("data")
        .join("builds")
}

/// 基于文件系统的本地 Build 仓储（100% 兼容现有 `builds/` 目录结构与 `build_001` 短 ID 规则）。
/// 每个 Build 落盘为 `${id}.json`（结构化详情）+ `${id}.xml`（原始存档），`index.json` 维护列表与激活 ID。
pub struct BuildStore {
    dir: PathBuf,
    write_lock: Mutex<()>,
}

impl BuildStore {
    pub fn new(data_dir: impl AsRef<Path>) -> Self {
        let dir = data_dir.as_ref().to_path_buf();
        Self {
            dir,
            write_lock: Mutex::new(()),
        }
    }

    pub fn data_dir(&self) -> &Path {
        &self.dir
    }

    fn index_path(&self) -> PathBuf {
        self.dir.join("index.json")
    }

    fn detail_path(&self, build_id: &str) -> PathBuf {
        self.dir.join(format!("{build_id}.json"))
    }

    fn raw_xml_path(&self, build_id: &str) -> PathBuf {
        self.dir.join(format!("{build_id}.xml"))
    }

    pub async fn ensure_ready(&self) -> CoreResult<()> {
        tokio::fs::create_dir_all(&self.dir).await.map_err(|err| {
            CoreError::store_io(format!(
                "无法创建数据目录 {}：{err}",
                self.dir.to_string_lossy()
            ))
        })
    }

    async fn read_index_unlocked(&self) -> CoreResult<StoredIndex> {
        self.ensure_ready().await?;
        let raw = match tokio::fs::read_to_string(self.index_path()).await {
            Ok(content) => content,
            Err(err) if err.kind() == ErrorKind::NotFound => {
                return Ok(StoredIndex {
                    active_build_id: None,
                    player_build_id: None,
                    builds: Vec::new(),
                    last_build_number: None,
                });
            }
            Err(err) => {
                return Err(CoreError::store_io(format!("读取 index.json 失败：{err}")));
            }
        };

        let parsed: Value = serde_json::from_str(&raw)
            .map_err(|err| CoreError::store_io(format!("读取 index.json 失败：{err}")))?;
        let Some(obj) = parsed.as_object() else {
            return Err(CoreError::store_io("index.json 结构损坏"));
        };
        let Some(builds_val) = obj.get("builds") else {
            return Err(CoreError::store_io("index.json 结构损坏"));
        };
        if !builds_val.is_array() {
            return Err(CoreError::store_io("index.json 结构损坏"));
        }
        let builds: Vec<BuildSummary> = serde_json::from_value(builds_val.clone())
            .map_err(|err| CoreError::store_io(format!("读取 index.json 失败：{err}")))?;
        let active_build_id = obj
            .get("activeBuildId")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        let player_build_id = obj
            .get("playerBuildId")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        let last_build_number = obj.get("lastBuildNumber").and_then(Value::as_u64);

        Ok(StoredIndex {
            active_build_id,
            player_build_id,
            builds,
            last_build_number,
        })
    }

    async fn write_text_atomic(&self, path: &Path, value: &str) -> CoreResult<()> {
        let temp_path = path.with_extension(format!(
            "{}.tmp-{}",
            path.extension()
                .and_then(|s| s.to_str())
                .unwrap_or("json"),
            epoch_millis_now()
        ));
        if let Err(err) = tokio::fs::write(&temp_path, value.as_bytes()).await {
            let _ = tokio::fs::remove_file(&temp_path).await;
            return Err(CoreError::store_io(format!(
                "写入 {} 失败：{err}",
                path.to_string_lossy()
            )));
        }
        if let Err(err) = tokio::fs::rename(&temp_path, path).await {
            let _ = tokio::fs::remove_file(&temp_path).await;
            return Err(CoreError::store_io(format!(
                "写入 {} 失败：{err}",
                path.to_string_lossy()
            )));
        }
        Ok(())
    }

    async fn write_json_atomic<T: Serialize>(&self, path: &Path, value: &T) -> CoreResult<()> {
        let json = serde_json::to_string_pretty(value)
            .map_err(|err| CoreError::store_io(format!("序列化 JSON 失败：{err}")))?;
        self.write_text_atomic(path, &json).await
    }

    fn compute_last_build_number(index: &StoredIndex) -> u64 {
        let mut max_num = index.last_build_number.unwrap_or(0);
        for build in &index.builds {
            if let Some(num) = parse_build_id_number(&build.build_id) {
                if num > max_num {
                    max_num = num;
                }
            }
        }
        max_num
    }

    pub async fn list(&self) -> CoreResult<Vec<BuildSummary>> {
        Ok(self.read_index_unlocked().await?.builds)
    }

    pub async fn get_roster(&self) -> CoreResult<StoredIndex> {
        self.read_index_unlocked().await
    }

    pub async fn get_active_build_id(&self) -> CoreResult<Option<String>> {
        Ok(self.read_index_unlocked().await?.active_build_id)
    }

    pub async fn select_build(
        &self,
        selection: BuildSelectionTarget,
        build_id: Option<&str>,
    ) -> CoreResult<bool> {
        let _guard = self.write_lock.lock().await;
        let mut index = self.read_index_unlocked().await?;
        if let Some(target_id) = build_id {
            if !index.builds.iter().any(|b| b.build_id == target_id) {
                return Ok(false);
            }
        }
        let next = build_id.map(ToOwned::to_owned);
        let changed = match selection {
            BuildSelectionTarget::Active => {
                if index.active_build_id != next {
                    index.active_build_id = next;
                    true
                } else {
                    false
                }
            }
            BuildSelectionTarget::Player => {
                if index.player_build_id != next {
                    index.player_build_id = next;
                    true
                } else {
                    false
                }
            }
        };
        if changed {
            self.write_json_atomic(&self.index_path(), &index).await?;
        }
        Ok(true)
    }

    async fn get_detail_unlocked(&self, build_id: &str) -> CoreResult<Option<BuildDetail>> {
        if !is_valid_build_id(build_id) {
            return Ok(None);
        }
        let index = self.read_index_unlocked().await?;
        if !index.builds.iter().any(|b| b.build_id == build_id) {
            return Ok(None);
        }
        let raw = match tokio::fs::read_to_string(self.detail_path(build_id)).await {
            Ok(content) => content,
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
            Err(err) => {
                return Err(CoreError::store_io(format!(
                    "读取 {build_id} 详情失败：{err}"
                )));
            }
        };
        let detail: BuildDetail = serde_json::from_str(&raw)
            .map_err(|err| CoreError::store_io(format!("读取 {build_id} 详情失败：{err}")))?;
        Ok(Some(detail))
    }

    pub async fn get_detail(&self, build_id: &str) -> CoreResult<Option<BuildDetail>> {
        self.get_detail_unlocked(build_id).await
    }

    pub async fn read_raw_xml(&self, build_id: &str) -> CoreResult<Option<String>> {
        match tokio::fs::read_to_string(self.raw_xml_path(build_id)).await {
            Ok(content) => Ok(Some(content)),
            Err(err) if err.kind() == ErrorKind::NotFound => Ok(None),
            Err(err) => Err(CoreError::store_io(format!(
                "读取 {build_id} 原始 XML 失败：{err}"
            ))),
        }
    }

    pub async fn read_snapshot(
        &self,
        build_id: &str,
        include_raw: bool,
    ) -> CoreResult<Option<BuildSnapshot>> {
        let _guard = self.write_lock.lock().await;
        let index = self.read_index_unlocked().await?;
        let Some(build) = index.builds.iter().find(|b| b.build_id == build_id).cloned() else {
            return Ok(None);
        };
        if !include_raw {
            return Ok(Some(BuildSnapshot {
                build,
                detail: None,
                raw: None,
            }));
        }
        let detail = self
            .get_detail_unlocked(build_id)
            .await?
            .ok_or_else(|| CoreError::store_io(format!("构筑 {build_id} 的详情文件缺失")))?;
        let raw = self
            .read_raw_xml(build_id)
            .await?
            .ok_or_else(|| CoreError::store_io(format!("构筑 {build_id} 的原始文件缺失")))?;
        Ok(Some(BuildSnapshot {
            build,
            detail: Some(detail),
            raw: Some(raw),
        }))
    }

    pub async fn read_build_files(&self, build_id: &str) -> CoreResult<Option<BuildFiles>> {
        let _guard = self.write_lock.lock().await;
        let Some(detail) = self.get_detail_unlocked(build_id).await? else {
            return Ok(None);
        };
        let raw = self.read_raw_xml(build_id).await?;
        Ok(Some(BuildFiles { detail, raw }))
    }

    pub async fn save(&self, input: SaveBuildInput) -> CoreResult<BuildSummary> {
        let _guard = self.write_lock.lock().await;
        let index = self.read_index_unlocked().await?;
        let next_num = Self::compute_last_build_number(&index) + 1;
        let build_id = format!("build_{next_num:03}");

        let summary = BuildSummary {
            build_id: build_id.clone(),
            alias: input.alias.clone(),
            character_name: input.detail.character_name.clone(),
            class_name: input.detail.class_name.clone(),
            ascendancy: input.detail.ascendancy.clone(),
            level: input.detail.level,
            main_skill: input.detail.main_skill.clone(),
            source_type: input.source_type,
            imported_at: input.imported_at.clone(),
        };

        let detail = BuildDetail {
            build_id: build_id.clone(),
            alias: input.alias,
            character_name: input.detail.character_name,
            class_name: input.detail.class_name,
            ascendancy: input.detail.ascendancy,
            level: input.detail.level,
            main_skill: input.detail.main_skill,
            source_type: input.source_type,
            imported_at: input.imported_at,
            active_weapon_set: input.detail.active_weapon_set,
            backpack: input.detail.backpack,
            user_saved: input.detail.user_saved,
            xml_warnings: input.detail.xml_warnings,
            gear: input.detail.gear,
            skills: input.detail.skills,
            tree: input.detail.tree,
            spirit: input.detail.spirit,
            config: input.detail.config,
            official_panel: input.detail.official_panel,
        };

        let detail_path = self.detail_path(&build_id);
        let xml_path = self.raw_xml_path(&build_id);
        let mut builds = index.builds;
        builds.push(summary.clone());
        let next_index = StoredIndex {
            active_build_id: Some(build_id.clone()),
            player_build_id: index.player_build_id,
            builds,
            last_build_number: Some(next_num),
        };

        let write_outcome = async {
            self.write_json_atomic(&detail_path, &detail).await?;
            self.write_text_atomic(&xml_path, &input.raw_xml).await?;
            self.write_json_atomic(&self.index_path(), &next_index)
                .await
        }
        .await;

        if let Err(err) = write_outcome {
            let _ = tokio::fs::remove_file(&detail_path).await;
            let _ = tokio::fs::remove_file(&xml_path).await;
            return Err(err);
        }

        Ok(summary)
    }

    pub async fn overwrite(&self, detail: BuildDetail, xml: &str) -> CoreResult<BuildSummary> {
        let _guard = self.write_lock.lock().await;
        let index = self.read_index_unlocked().await?;
        let Some(existing) = index.builds.iter().find(|b| b.build_id == detail.build_id) else {
            return Err(CoreError::store_io("构筑不在索引中"));
        };
        let summary = BuildSummary {
            alias: detail.alias.clone(),
            level: detail.level,
            main_skill: detail.main_skill.clone(),
            ..existing.clone()
        };

        let previous = self
            .get_detail_unlocked(&detail.build_id)
            .await?
            .ok_or_else(|| CoreError::store_io("构筑文件缺失"))?;
        let previous_xml = self
            .read_raw_xml(&detail.build_id)
            .await?
            .ok_or_else(|| CoreError::store_io("构筑文件缺失"))?;

        let detail_path = self.detail_path(&detail.build_id);
        let xml_path = self.raw_xml_path(&detail.build_id);
        let updated_builds: Vec<BuildSummary> = index
            .builds
            .into_iter()
            .map(|b| {
                if b.build_id == detail.build_id {
                    summary.clone()
                } else {
                    b
                }
            })
            .collect();
        let next_index = StoredIndex {
            active_build_id: Some(detail.build_id.clone()),
            player_build_id: index.player_build_id,
            builds: updated_builds,
            last_build_number: index.last_build_number,
        };

        let write_outcome = async {
            self.write_text_atomic(&xml_path, xml).await?;
            self.write_json_atomic(&detail_path, &detail).await?;
            self.write_json_atomic(&self.index_path(), &next_index)
                .await
        }
        .await;

        if let Err(err) = write_outcome {
            let _ = self.write_text_atomic(&xml_path, &previous_xml).await;
            let _ = self.write_json_atomic(&detail_path, &previous).await;
            return Err(err);
        }

        Ok(summary)
    }

    pub async fn delete_build(&self, build_id: &str) -> CoreResult<Option<DeletedBuildRecord>> {
        let _guard = self.write_lock.lock().await;
        let index = self.read_index_unlocked().await?;
        if !is_valid_build_id(build_id) || !index.builds.iter().any(|b| b.build_id == build_id) {
            return Ok(None);
        }
        let last_build_number = Self::compute_last_build_number(&index);
        let builds: Vec<BuildSummary> = index
            .builds
            .into_iter()
            .filter(|b| b.build_id != build_id)
            .collect();
        let player_build_id = if index.player_build_id.as_deref() == Some(build_id) {
            None
        } else {
            index.player_build_id
        };
        let active_build_id = if index.active_build_id.as_deref() == Some(build_id) {
            player_build_id
                .clone()
                .or_else(|| builds.last().map(|b| b.build_id.clone()))
        } else {
            index.active_build_id
        };

        let next_index = StoredIndex {
            active_build_id: active_build_id.clone(),
            player_build_id: player_build_id.clone(),
            builds,
            last_build_number: Some(last_build_number),
        };
        self.write_json_atomic(&self.index_path(), &next_index)
            .await?;

        let detail_rm = remove_file_lenient(&self.detail_path(build_id)).await;
        let xml_rm = remove_file_lenient(&self.raw_xml_path(build_id)).await;

        Ok(Some(DeletedBuildRecord {
            deleted: BuildDeleteOutput {
                build_id: build_id.to_owned(),
                active_build_id,
                player_build_id,
            },
            files_removed: detail_rm && xml_rm,
        }))
    }

    pub async fn update_detail(&self, detail: &BuildDetail) -> CoreResult<()> {
        let _guard = self.write_lock.lock().await;
        self.ensure_ready().await?;
        let Some(current) = self.get_detail_unlocked(&detail.build_id).await? else {
            return Ok(());
        };
        if current.user_saved == Some(true) && detail.user_saved != Some(true) {
            return Ok(());
        }
        self.write_json_atomic(&self.detail_path(&detail.build_id), detail)
            .await
    }
}

async fn remove_file_lenient(path: &Path) -> bool {
    match tokio::fs::remove_file(path).await {
        Ok(()) => true,
        Err(err) if err.kind() == ErrorKind::NotFound => true,
        Err(_) => false,
    }
}
