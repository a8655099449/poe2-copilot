use std::path::PathBuf;
use std::sync::Arc;

use poe2_contracts::{
    ok_result, BackpackItem, BackpackItemKind, BackpackItemSource, BuildDetail, BuildSaveInput,
    BuildSaveMode, GearSlot, PlanApplyToBuildInput, PlanApplyToBuildOutput, PlanCreateInput,
    PlanCreateOutput, PlanDeleteInput, PlanDeleteOutput, PlanExportHtmlInput, PlanExportHtmlOutput,
    PlanGetInput, PlanGetOutput, PlanListInput, PlanListOutput, PlanSlotChange,
    PlanUpdateItemStateInput, PlanUpdateItemStateOutput, SimCalcStatsInput, SimPreset,
    ToolMetaInput, ToolMetaSource, ToolResult, UpgradePlan,
};
use poe2_trade::CnTradeCookies;

use crate::errors::{failure_result, CoreError, CoreResult};
use crate::store::{
    generate_plan_id, validate_plan_id, BuildStore, PlanStore, TradeAuthStore,
};
use crate::util::iso_timestamp_from_epoch_ms;

use super::build_service::BuildService;
use super::plan_html_export::{
    build_default_export_filename, candidate_export_dirs, default_export_dir,
    render_plan_workbench_html, sanitize_https_url,
};
use super::sim_service::SimService;
use super::sim_shared::load_build_xml;

fn normalize_plan_gear_slot(mut gear: GearSlot, slot: &str) -> GearSlot {
    gear.slot = slot.to_owned();
    let has_explicit = gear
        .explicit_mods
        .as_ref()
        .is_some_and(|list| !list.is_empty());
    if has_explicit {
        gear.mods = None;
    } else if let Some(legacy_mods) = gear.mods.take() {
        if !legacy_mods.is_empty() {
            gear.explicit_mods = Some(legacy_mods);
        }
    }
    gear
}

pub struct PlanService {
    store: Arc<BuildStore>,
    plan_store: Arc<PlanStore>,
    sim_service: Arc<SimService>,
    build_service: Arc<BuildService>,
    trade_auth_store: Arc<TradeAuthStore>,
    env_cn_cookies: Option<CnTradeCookies>,
    now: Arc<dyn Fn() -> u64 + Send + Sync>,
    assets_dir: Option<PathBuf>,
}

impl PlanService {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        store: Arc<BuildStore>,
        plan_store: Arc<PlanStore>,
        sim_service: Arc<SimService>,
        build_service: Arc<BuildService>,
        trade_auth_store: Arc<TradeAuthStore>,
        env_cn_cookies: Option<CnTradeCookies>,
        now: Arc<dyn Fn() -> u64 + Send + Sync>,
        assets_dir: Option<PathBuf>,
    ) -> Self {
        Self {
            store,
            plan_store,
            sim_service,
            build_service,
            trade_auth_store,
            env_cn_cookies,
            now,
            assets_dir,
        }
    }

    fn elapsed(&self, started_at: u64) -> f64 {
        (self.now)().saturating_sub(started_at) as f64
    }

    async fn load_detail(&self, build_id: &str) -> CoreResult<BuildDetail> {
        let trimmed = build_id.trim();
        if trimmed.is_empty() {
            return Err(CoreError::invalid_input("buildId 不能为空"));
        }
        if let Ok(loaded) = load_build_xml(&self.store, trimmed, self.assets_dir.as_deref()).await {
            return Ok(loaded.detail);
        }
        self.store
            .get_detail(trimmed)
            .await?
            .ok_or_else(|| CoreError::build_not_found(format!("未找到角色构筑：{trimmed}")))
    }

    async fn collect_forbidden_secrets(&self) -> Vec<String> {
        let mut secrets = Vec::new();
        if let Some(saved) = self.trade_auth_store.read_cn_cookies().await {
            secrets.push(saved.poe_session_id);
            if let Some(tok) = saved.poe_token {
                secrets.push(tok);
            }
        }
        if let Some(ref env_c) = self.env_cn_cookies {
            secrets.push(env_c.poe_session_id.clone());
            if let Some(ref tok) = env_c.poe_token {
                secrets.push(tok.clone());
            }
        }
        secrets
    }

    pub async fn plan_create(&self, input: &PlanCreateInput) -> ToolResult<PlanCreateOutput> {
        let started_at = (self.now)();
        let run = async {
            let title = input.title.trim();
            if title.is_empty() {
                return Err(CoreError::invalid_input("换装方案标题 title 不能为空"));
            }
            if input.slot_changes.is_empty() && input.tree_nodes_override.is_none() {
                return Err(CoreError::invalid_input(
                    "换装方案至少需要包含 1 件装备变更（slotChanges）或天赋节点覆盖（treeNodesOverride）",
                ));
            }

            let detail = self.load_detail(&input.build_id).await?;
            let now_iso = iso_timestamp_from_epoch_ms(started_at);

            let (plan_id, created_at) = match input
                .plan_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                Some(explicit_id) => {
                    let valid = validate_plan_id(explicit_id)?.to_owned();
                    let prev_created = self
                        .plan_store
                        .get(&valid)
                        .await
                        .ok()
                        .map(|p| p.created_at)
                        .unwrap_or_else(|| now_iso.clone());
                    (valid, prev_created)
                }
                None => (generate_plan_id(started_at), now_iso.clone()),
            };

            let mut normalized_changes: Vec<PlanSlotChange> =
                Vec::with_capacity(input.slot_changes.len());
            for ch in &input.slot_changes {
                let slot = ch.slot.trim();
                if slot.is_empty() {
                    return Err(CoreError::invalid_input("slotChanges.slot 不能为空"));
                }
                let new_item = normalize_plan_gear_slot(ch.new_item.clone(), slot);
                let replaced_item = ch
                    .replaced_item
                    .clone()
                    .map(|old| normalize_plan_gear_slot(old, slot))
                    .or_else(|| detail.gear.iter().find(|g| g.slot == slot).cloned());

                let mut backups = ch.backups.clone().unwrap_or_default();
                for bk in &mut backups {
                    bk.trade_url = sanitize_https_url(bk.trade_url.as_deref());
                }

                // Deduplicate same-slot entries by keeping the latest specification
                normalized_changes.retain(|existing| existing.slot != slot);
                normalized_changes.push(PlanSlotChange {
                    slot: slot.to_owned(),
                    new_item,
                    replaced_item,
                    price_label: ch
                        .price_label
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned),
                    seller: ch
                        .seller
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned),
                    trade_url: sanitize_https_url(ch.trade_url.as_deref()),
                    tier_note: ch
                        .tier_note
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned),
                    status: ch.status.unwrap_or_default(),
                    backups,
                });
            }

            // Build combined draft gear for Headless PoB2 before/after comparison
            let mut draft_gear = detail.gear.clone();
            for ch in &normalized_changes {
                if let Some(existing) = draft_gear.iter_mut().find(|g| g.slot == ch.slot) {
                    *existing = ch.new_item.clone();
                } else {
                    draft_gear.push(ch.new_item.clone());
                }
            }

            let preset = input.preset.unwrap_or(SimPreset::Mapping);
            let mut hints = Vec::new();

            let before_res = self
                .sim_service
                .sim_calc_stats(&SimCalcStatsInput {
                    build_id: detail.build_id.clone(),
                    preset,
                    map_mods: None,
                    nodes_override: None,
                    gear_override: None,
                    jewels_override: None,
                    skills_override: None,
                    weapon_set_override: None,
                })
                .await;

            let after_res = self
                .sim_service
                .sim_calc_stats(&SimCalcStatsInput {
                    build_id: detail.build_id.clone(),
                    preset,
                    map_mods: None,
                    nodes_override: input.tree_nodes_override.clone(),
                    gear_override: Some(draft_gear),
                    jewels_override: None,
                    skills_override: None,
                    weapon_set_override: None,
                })
                .await;

            let (before_stats, after_stats, source) = match (before_res.data, after_res.data) {
                (Some(b), Some(a)) => {
                    hints.push(format!(
                        "已通过 Headless PoB2 完成换装前后整套联算（替换 {} 个部位）。",
                        normalized_changes.len()
                    ));
                    (Some(b), Some(a), ToolMetaSource::PobEngine)
                }
                _ => {
                    hints.push(
                        "当前 Headless PoB2 引擎未就绪，已保存换装方案结构（安装模拟引擎后将自动包含前后 DPS/EHP/抗性对比）。"
                            .to_owned(),
                    );
                    (None, None, ToolMetaSource::LocalStore)
                }
            };

            let plan = UpgradePlan {
                plan_id,
                build_id: detail.build_id,
                title: title.to_owned(),
                summary: input
                    .summary
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned),
                budget_label: input
                    .budget_label
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned),
                created_at,
                updated_at: now_iso,
                slot_changes: normalized_changes,
                tree_nodes_override: input.tree_nodes_override.clone(),
                anoint_recommendation: input
                    .anoint_recommendation
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned),
                notes: input.notes.clone().unwrap_or_default(),
                before_stats,
                after_stats,
            };

            self.plan_store.save(&plan).await?;
            Ok((PlanCreateOutput { plan }, source, hints))
        };

        match run.await {
            Ok((data, source, hints)) => ok_result(
                data,
                ToolMetaInput::new(source, self.elapsed(started_at)),
                Some(hints),
            ),
            Err(err) => failure_result(err, ToolMetaSource::LocalStore, self.elapsed(started_at)),
        }
    }

    pub async fn plan_list(&self, input: &PlanListInput) -> ToolResult<PlanListOutput> {
        let started_at = (self.now)();
        match self.plan_store.list(input.build_id.as_deref()).await {
            Ok(plans) => ok_result(
                PlanListOutput { plans },
                ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
                None,
            ),
            Err(err) => failure_result(err, ToolMetaSource::LocalStore, self.elapsed(started_at)),
        }
    }

    pub async fn plan_get(&self, input: &PlanGetInput) -> ToolResult<PlanGetOutput> {
        let started_at = (self.now)();
        match self.plan_store.get(&input.plan_id).await {
            Ok(plan) => ok_result(
                PlanGetOutput { plan },
                ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
                None,
            ),
            Err(err) => failure_result(err, ToolMetaSource::LocalStore, self.elapsed(started_at)),
        }
    }

    pub async fn plan_update_item_state(
        &self,
        input: &PlanUpdateItemStateInput,
    ) -> ToolResult<PlanUpdateItemStateOutput> {
        let started_at = (self.now)();
        let run = async {
            let mut plan = self.plan_store.get(&input.plan_id).await?;
            let slot = input.slot.trim();
            let Some(target) = plan.slot_changes.iter_mut().find(|c| c.slot == slot) else {
                return Err(CoreError::invalid_input(format!(
                    "方案 {} 中不存在部位 {}",
                    plan.plan_id, slot
                )));
            };
            target.status = input.status;
            plan.updated_at = iso_timestamp_from_epoch_ms(started_at);
            self.plan_store.save(&plan).await?;
            Ok(PlanUpdateItemStateOutput { plan })
        };

        match run.await {
            Ok(data) => ok_result(
                data,
                ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
                None,
            ),
            Err(err) => failure_result(err, ToolMetaSource::LocalStore, self.elapsed(started_at)),
        }
    }

    pub async fn plan_apply_to_build(
        &self,
        input: &PlanApplyToBuildInput,
    ) -> ToolResult<PlanApplyToBuildOutput> {
        let started_at = (self.now)();
        let run = async {
            let plan = self.plan_store.get(&input.plan_id).await?;
            let detail = self.load_detail(&plan.build_id).await?;
            let only_bought = input.only_bought.unwrap_or(false);

            let selected_changes: Vec<&PlanSlotChange> = plan
                .slot_changes
                .iter()
                .filter(|c| !only_bought || c.status.is_acquired())
                .collect();

            if selected_changes.is_empty() && plan.tree_nodes_override.is_none() {
                return Err(CoreError::invalid_input(
                    "当前没有可应用的装备变更（若勾选「仅应用已购」，请先将对应部位标记为已购）。",
                ));
            }

            let mut next_gear = detail.gear.clone();
            let mut next_backpack = detail.backpack.clone().unwrap_or_default();
            let mut applied_slots = Vec::new();
            let mut moved_to_backpack = 0usize;
            let now_iso = iso_timestamp_from_epoch_ms(started_at);

            for (idx, ch) in selected_changes.iter().enumerate() {
                if let Some(pos) = next_gear.iter().position(|g| g.slot == ch.slot) {
                    let old_gear = next_gear[pos].clone();
                    next_gear[pos] = ch.new_item.clone();
                    next_backpack.insert(
                        0,
                        BackpackItem {
                            id: format!("bp_plan_{started_at}_{idx}"),
                            kind: BackpackItemKind::Gear,
                            slot_hint: Some(ch.slot.clone()),
                            item: old_gear,
                            gem: None,
                            raw_text: String::new(),
                            source: BackpackItemSource::Unequipped,
                            created_at: now_iso.clone(),
                        },
                    );
                    moved_to_backpack += 1;
                } else {
                    next_gear.push(ch.new_item.clone());
                }
                applied_slots.push(ch.slot.clone());
            }

            let tree_hashes = (!only_bought)
                .then(|| {
                    plan.tree_nodes_override
                        .as_ref()
                        .map(|nodes| nodes.iter().map(|&n| n as i64).collect::<Vec<i64>>())
                })
                .flatten();

            let save_res = self
                .build_service
                .build_save(&BuildSaveInput {
                    build_id: plan.build_id.clone(),
                    mode: BuildSaveMode::Overwrite,
                    alias: None,
                    gear: Some(next_gear),
                    active_weapon_set: None,
                    tree_hashes,
                    tree_jewels: None,
                    skills: None,
                    backpack: Some(next_backpack),
                })
                .await;

            if !save_res.ok {
                let msg = save_res
                    .error
                    .map(|e| e.message)
                    .unwrap_or_else(|| "应用换装方案写回角色失败".to_owned());
                return Err(CoreError::store_io(msg));
            }

            Ok(PlanApplyToBuildOutput {
                plan_id: plan.plan_id,
                build_id: plan.build_id,
                applied_slots,
                moved_to_backpack,
            })
        };

        match run.await {
            Ok(data) => ok_result(
                data,
                ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
                None,
            ),
            Err(err) => failure_result(err, ToolMetaSource::LocalStore, self.elapsed(started_at)),
        }
    }

    pub async fn plan_delete(&self, input: &PlanDeleteInput) -> ToolResult<PlanDeleteOutput> {
        let started_at = (self.now)();
        let plan_id = input.plan_id.trim().to_owned();
        match self.plan_store.delete(&plan_id).await {
            Ok(deleted) => ok_result(
                PlanDeleteOutput { plan_id, deleted },
                ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
                None,
            ),
            Err(err) => failure_result(err, ToolMetaSource::LocalStore, self.elapsed(started_at)),
        }
    }

    pub async fn plan_export_html(
        &self,
        input: &PlanExportHtmlInput,
    ) -> ToolResult<PlanExportHtmlOutput> {
        let started_at = (self.now)();
        let run = async {
            let plan = match input
                .plan_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                Some(pid) => Some(self.plan_store.get(pid).await?),
                None => None,
            };

            let target_build_id = if let Some(ref p) = plan {
                p.build_id.clone()
            } else if let Some(bid) = input
                .build_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                bid.to_owned()
            } else {
                self.store
                    .get_active_build_id()
                    .await?
                    .ok_or_else(|| CoreError::invalid_input("请指定 planId 或 buildId"))?
            };

            let detail = self.load_detail(&target_build_id).await?;
            let baseline_stats = if plan.is_none() {
                self.sim_service
                    .sim_calc_stats(&SimCalcStatsInput {
                        build_id: detail.build_id.clone(),
                        preset: SimPreset::Mapping,
                        map_mods: None,
                        nodes_override: None,
                        gear_override: None,
                        jewels_override: None,
                        skills_override: None,
                        weapon_set_override: None,
                    })
                    .await
                    .data
            } else {
                None
            };

            let embed_tree = input.embed_tree.unwrap_or(true);
            let secrets = self.collect_forbidden_secrets().await;
            let secret_refs: Vec<&str> = secrets.iter().map(String::as_str).collect();
            let (html, title) = render_plan_workbench_html(
                &detail,
                plan.as_ref(),
                baseline_stats.as_ref(),
                embed_tree,
                started_at,
                &secret_refs,
            )?;

            let default_name =
                build_default_export_filename(&detail, plan.as_ref(), started_at);

            let (final_path, file_name, is_managed_dir) = match input
                .output_path
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                Some(explicit_path) => {
                    if explicit_path.contains('\0') {
                        return Err(CoreError::invalid_input("outputPath 包含非法字符"));
                    }
                    let pb = PathBuf::from(explicit_path);
                    let ext_ok = pb
                        .extension()
                        .and_then(|e| e.to_str())
                        .is_some_and(|e| e.eq_ignore_ascii_case("html"));
                    if !ext_ok {
                        return Err(CoreError::invalid_input(
                            "outputPath 必须以 .html 结尾",
                        ));
                    }
                    let fname = pb
                        .file_name()
                        .and_then(|n| n.to_str())
                        .ok_or_else(|| CoreError::invalid_input("无效的 outputPath 文件名"))?
                        .to_owned();
                    if let Some(parent) = pb.parent().filter(|p| !p.as_os_str().is_empty()) {
                        tokio::fs::create_dir_all(parent).await.map_err(|err| {
                            CoreError::store_io(format!("创建导出目录失败：{err}"))
                        })?;
                    }
                    (pb, fname, false)
                }
                None => {
                    let preferred_dir = default_export_dir(self.store.data_dir());
                    let chosen_dir = if tokio::fs::create_dir_all(&preferred_dir).await.is_ok() {
                        preferred_dir
                    } else {
                        let fallback = self.store.data_dir().join("exports");
                        tokio::fs::create_dir_all(&fallback).await.map_err(|err| {
                            CoreError::store_io(format!("创建本地导出目录失败：{err}"))
                        })?;
                        fallback
                    };
                    (chosen_dir.join(&default_name), default_name, true)
                }
            };

            let bytes = html.len() as u64;
            let tmp_path = final_path.with_extension(format!(
                "html.tmp-{}-{}",
                std::process::id(),
                started_at
            ));
            tokio::fs::write(&tmp_path, html.as_bytes())
                .await
                .map_err(|err| CoreError::store_io(format!("写入离线 HTML 失败：{err}")))?;
            if let Err(err) = tokio::fs::rename(&tmp_path, &final_path).await {
                let _ = tokio::fs::remove_file(&tmp_path).await;
                return Err(CoreError::store_io(format!("落盘离线 HTML 失败：{err}")));
            }

            let preview_url = is_managed_dir
                .then(|| format!("/api/v1/plans/exports/{}", urlencoding::encode(&file_name)));

            Ok(PlanExportHtmlOutput {
                plan_id: plan.map(|p| p.plan_id),
                build_id: detail.build_id,
                title,
                file_path: final_path.to_string_lossy().into_owned(),
                file_name,
                bytes,
                preview_url,
            })
        };

        match run.await {
            Ok(data) => {
                let hints = vec![format!(
                    "已导出独立离线 HTML 工作台（{} bytes）：{}",
                    data.bytes, data.file_path
                )];
                ok_result(
                    data,
                    ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
                    Some(hints),
                )
            }
            Err(err) => failure_result(err, ToolMetaSource::LocalStore, self.elapsed(started_at)),
        }
    }

    pub fn allowed_export_dirs(&self) -> Vec<PathBuf> {
        candidate_export_dirs(self.store.data_dir())
    }
}
