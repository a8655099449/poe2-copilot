use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{Arc, OnceLock};

use poe2_contracts::{
    ok_result, DefensePanel, MaxHit, ParsedItem, ResistDelta, RiskLevel, SimCalcStatsInput,
    SimCalcStatsOutput, SimDiagnoseDefenseInput, SimDiagnoseDefenseOutput, SimDiffItemInput,
    SimDiffItemOutput, SimDiffTreeInput, SimDiffTreeOutput, SimPreset, SimStatWeightsInput,
    SimStatWeightsOutput, SimTreeSnapshot, SystemDoctorOutput, ToolMetaSource, ToolResult,
};
use poe2_pob_bridge::{
    CalcStatsRequest, CalcStatsResult, DiffItemRequest, PobEngineStatus, StatWeightsRequest,
};
use regex::Regex;

use crate::errors::{failure_result, CoreError, CoreResult};
use crate::parsers::cn_clipboard::{looks_like_cn_clipboard_text, parse_cn_clipboard_text};
use crate::parsers::pob2::{update_build_xml_with, BuildXmlPatch};
use crate::store::BuildStore;

use super::item_text::{parsed_item_to_pob_text_with, CandidateItemText};
use super::sim_defense::{analyze_defense, parse_map_mod_input, AnalyzeDefenseParams};
use super::sim_doctor::{run_system_doctor, DetectRuntimeFn};
use super::sim_shared::{
    dedup_strings, diff_or_null, engine_meta, extract_tree_nodes, load_build_xml,
    map_engine_error, override_tree_nodes, pct_delta, require_engine, to_defense_panel,
    SharedPobEngineSlot,
};
use super::wegame_pob_xml::parsed_jewel_to_pob_text_with;

fn jewel_slot_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^(?:Jewel|插槽)\s+(\d+)$").expect("valid jewel slot regex"))
}

const fn risk_level_str(level: RiskLevel) -> &'static str {
    match level {
        RiskLevel::Low => "low",
        RiskLevel::Medium => "medium",
        RiskLevel::High => "high",
        RiskLevel::Critical => "critical",
    }
}

fn format_score(score: f64) -> String {
    if (score - score.round()).abs() < 1e-9 {
        format!("{}", score.round() as i64)
    } else {
        format!("{score}")
    }
}

fn spirit_int_diff(before: Option<i64>, after: Option<i64>) -> Option<f64> {
    let b = before?;
    let a = after?;
    Some((a - b) as f64)
}

pub struct LoadedDefensePanel {
    pub defense: DefensePanel,
    pub hints: Vec<String>,
}

pub struct SimService {
    store: Arc<BuildStore>,
    engine: SharedPobEngineSlot,
    now: Arc<dyn Fn() -> u64 + Send + Sync>,
    detect_runtime: Option<DetectRuntimeFn>,
    assets_dir: Option<PathBuf>,
}

impl SimService {
    pub fn new(
        store: Arc<BuildStore>,
        engine: SharedPobEngineSlot,
        now: Arc<dyn Fn() -> u64 + Send + Sync>,
        detect_runtime: Option<DetectRuntimeFn>,
        assets_dir: Option<PathBuf>,
    ) -> Self {
        Self {
            store,
            engine,
            now,
            detect_runtime,
            assets_dir,
        }
    }

    fn elapsed(&self, started_at: u64) -> f64 {
        (self.now)().saturating_sub(started_at) as f64
    }

    async fn status_of(&self) -> Option<PobEngineStatus> {
        let active = {
            let guard = self.engine.read().expect("pob engine lock poisoned");
            guard.clone()
        }?;
        Some(active.get_status().await)
    }

    pub async fn system_doctor(&self) -> ToolResult<SystemDoctorOutput> {
        run_system_doctor(
            &self.engine,
            &*self.now,
            self.detect_runtime.as_ref(),
            self.assets_dir.clone(),
        )
        .await
    }

    pub async fn load_defense_panel(&self, build_id: &str) -> CoreResult<LoadedDefensePanel> {
        let loaded = load_build_xml(&self.store, build_id, self.assets_dir.as_deref()).await?;
        let active = require_engine(&self.engine)?;
        let panel = active
            .calc_stats(&CalcStatsRequest {
                build_xml: loaded.xml,
                preset: SimPreset::Mapping,
                map_mods: None,
            })
            .await
            .map_err(map_engine_error)?;

        let panel_warnings = panel.engine_warnings.clone().unwrap_or_default();
        let hints = dedup_strings(&[&loaded.hints, &loaded.engine_warnings, &panel_warnings]);
        Ok(LoadedDefensePanel {
            defense: to_defense_panel(&panel),
            hints,
        })
    }

    pub async fn sim_calc_stats(&self, input: &SimCalcStatsInput) -> ToolResult<SimCalcStatsOutput> {
        let started_at = (self.now)();
        let run = async {
            let loaded =
                load_build_xml(&self.store, &input.build_id, self.assets_dir.as_deref()).await?;
            let mut warnings = loaded.engine_warnings.clone();
            let gear_override = input.gear_override.clone();
            let mut draft_detail = loaded.detail.clone();
            if let Some(ref gear) = gear_override {
                draft_detail.gear = gear.clone();
            }
            if let Some(ref skills) = input.skills_override {
                draft_detail.skills = skills.clone();
            }
            if let Some(ref jewels) = input.jewels_override {
                draft_detail.tree.jewels = Some(jewels.clone());
            }

            let with_items = update_build_xml_with(
                &loaded.xml,
                &loaded.detail,
                &mut draft_detail,
                &BuildXmlPatch {
                    gear: gear_override,
                    active_weapon_set: input.weapon_set_override,
                    tree_hashes: None,
                    tree_jewels: input.jewels_override.clone(),
                    skills: input.skills_override.clone(),
                },
                &mut warnings,
                self.assets_dir.as_deref(),
            )?;

            let final_xml = match &input.nodes_override {
                Some(nodes) => override_tree_nodes(&with_items, nodes)?,
                None => with_items,
            };

            let active = require_engine(&self.engine)?;
            let panel = active
                .calc_stats(&CalcStatsRequest {
                    build_xml: final_xml,
                    preset: input.preset,
                    map_mods: input.map_mods.clone(),
                })
                .await
                .map_err(map_engine_error)?;
            let status = self.status_of().await;

            let panel_warnings = panel.engine_warnings.clone().unwrap_or_default();
            let merged_warnings = dedup_strings(&[&warnings, &panel_warnings]);

            let mut hints = Vec::new();
            if let Some(ref mods) = input.map_mods {
                if !mods.is_empty() {
                    hints.push(format!(
                        "已叠加 {} 条假设地图词缀，未污染已保存基准 Build。",
                        mods.len()
                    ));
                }
            }
            hints.extend(loaded.hints);
            if input.nodes_override.is_some()
                || input.gear_override.is_some()
                || input.jewels_override.is_some()
                || input.skills_override.is_some()
                || input.weapon_set_override.is_some()
            {
                hints.push("已按临时构筑草稿重新计算，已保存构筑保持原样。".to_owned());
            }

            let defense = to_defense_panel(&panel);
            Ok::<_, CoreError>((
                SimCalcStatsOutput {
                    build_id: input.build_id.clone(),
                    preset: input.preset,
                    full_dps: panel.full_dps,
                    character_stats: panel.character_stats,
                    combat_details: panel.combat_details,
                    weapon_set_used: panel.weapon_set_used,
                    engine_warnings: Some(merged_warnings),
                    ehp: defense.ehp,
                    max_hit: defense.max_hit,
                    resists: defense.resists,
                    spirit: defense.spirit,
                    recovery: defense.recovery,
                },
                status,
                hints,
            ))
        };

        match run.await {
            Ok((output, status, hints)) => ok_result(
                output,
                engine_meta(status.as_ref(), self.elapsed(started_at)),
                Some(hints),
            ),
            Err(err) => failure_result(err, ToolMetaSource::PobEngine, self.elapsed(started_at)),
        }
    }

    pub async fn sim_diagnose_defense(
        &self,
        input: &SimDiagnoseDefenseInput,
    ) -> ToolResult<SimDiagnoseDefenseOutput> {
        let started_at = (self.now)();
        let run = async {
            let loaded =
                load_build_xml(&self.store, &input.build_id, self.assets_dir.as_deref()).await?;
            let map_info = parse_map_mod_input(input.map_text_or_mods.as_ref());
            let active = require_engine(&self.engine)?;

            let baseline = active
                .calc_stats(&CalcStatsRequest {
                    build_xml: loaded.xml.clone(),
                    preset: SimPreset::Mapping,
                    map_mods: None,
                })
                .await
                .map_err(map_engine_error)?;

            let with_map_mods = if !map_info.mods.is_empty() {
                Some(
                    active
                        .calc_stats(&CalcStatsRequest {
                            build_xml: loaded.xml,
                            preset: SimPreset::Mapping,
                            map_mods: Some(map_info.mods.clone()),
                        })
                        .await
                        .map_err(map_engine_error)?,
                )
            } else {
                None
            };

            let baseline_panel = to_defense_panel(&baseline);
            let modded_panel = with_map_mods.as_ref().map(to_defense_panel);
            let analysis = analyze_defense(AnalyzeDefenseParams {
                baseline: &baseline_panel,
                with_map_mods: modded_panel.as_ref(),
                danger_tags: &map_info.danger_tags,
                target_tier: input.target_tier,
            });
            let status = self.status_of().await;

            let mut hints = vec![format!(
                "风险等级 {}，共 {} 项防御短板；换界石静态恐怖指数 dangerScore={}。",
                risk_level_str(analysis.risk_level),
                analysis.vulnerabilities.len(),
                format_score(map_info.danger_score)
            )];
            hints.extend(loaded.hints);
            hints.extend(loaded.engine_warnings);
            if let Some(bw) = baseline.engine_warnings {
                hints.extend(bw);
            }

            Ok::<_, CoreError>((
                SimDiagnoseDefenseOutput {
                    build_id: input.build_id.clone(),
                    target_tier: input.target_tier,
                    risk_level: analysis.risk_level,
                    vulnerabilities: analysis.vulnerabilities,
                    baseline: baseline_panel,
                    with_map_mods: modded_panel,
                    waystone_danger_tags: map_info.danger_tags,
                    waystone_danger_score: map_info.danger_score,
                    map_mods: map_info.mods,
                },
                status,
                hints,
            ))
        };

        match run.await {
            Ok((output, status, hints)) => ok_result(
                output,
                engine_meta(status.as_ref(), self.elapsed(started_at)),
                Some(hints),
            ),
            Err(err) => failure_result(err, ToolMetaSource::PobEngine, self.elapsed(started_at)),
        }
    }

    pub async fn sim_stat_weights(
        &self,
        input: &SimStatWeightsInput,
    ) -> ToolResult<SimStatWeightsOutput> {
        let started_at = (self.now)();
        let run = async {
            let loaded =
                load_build_xml(&self.store, &input.build_id, self.assets_dir.as_deref()).await?;
            let active = require_engine(&self.engine)?;
            let result = active
                .calc_stat_weights(&StatWeightsRequest {
                    build_xml: loaded.xml,
                    metric: input.metric,
                })
                .await
                .map_err(map_engine_error)?;
            let status = self.status_of().await;

            let total_len = result.weights.len();
            let take_n = (input.top_n as usize).min(total_len);
            let weights = result.weights[..take_n].to_vec();
            let truncated = weights.len() < total_len;
            let result_warnings = result.engine_warnings.unwrap_or_default();
            let merged_warnings = dedup_strings(&[&loaded.engine_warnings, &result_warnings]);

            let mut hints = Vec::new();
            if truncated {
                hints.push(format!(
                    "共 {total_len} 条词缀权重，已按 topN={} 裁剪；提高 --top 可展开更多。",
                    input.top_n
                ));
            }
            hints.extend(loaded.hints);

            Ok::<_, CoreError>((
                SimStatWeightsOutput {
                    build_id: input.build_id.clone(),
                    metric: input.metric,
                    engine_warnings: Some(merged_warnings),
                    baseline: result.baseline,
                    weights,
                    total_count: total_len as u64,
                },
                status,
                truncated,
                total_len as u64,
                hints,
            ))
        };

        match run.await {
            Ok((output, status, truncated, total_count, hints)) => {
                let mut meta = engine_meta(status.as_ref(), self.elapsed(started_at));
                if truncated {
                    meta.truncated = Some(true);
                    meta.total_count = Some(total_count);
                }
                ok_result(output, meta, Some(hints))
            }
            Err(err) => failure_result(err, ToolMetaSource::PobEngine, self.elapsed(started_at)),
        }
    }

    pub async fn sim_diff_item(&self, input: &SimDiffItemInput) -> ToolResult<SimDiffItemOutput> {
        let started_at = (self.now)();
        let run = async {
            let loaded =
                load_build_xml(&self.store, &input.build_id, self.assets_dir.as_deref()).await?;
            let mut candidate_warnings: Vec<String> = Vec::new();

            let jewel_id = jewel_slot_re()
                .captures(input.slot.trim())
                .and_then(|c| c.get(1))
                .and_then(|m| m.as_str().parse::<u64>().ok());
            let engine_slot = match jewel_id {
                Some(id) => format!("Jewel {id}"),
                None => input.slot.clone(),
            };

            let convert = |item: &ParsedItem| -> CandidateItemText {
                if jewel_id.is_none() {
                    parsed_item_to_pob_text_with(
                        item,
                        &engine_slot,
                        None,
                        self.assets_dir.as_deref(),
                    )
                } else {
                    parsed_jewel_to_pob_text_with(item, None, self.assets_dir.as_deref())
                }
            };

            let item_text = if let Some(ref item) = input.item {
                let built = convert(item);
                candidate_warnings.extend(built.warnings);
                built.text
            } else if let Some(ref raw_text) = input.item_text {
                if looks_like_cn_clipboard_text(raw_text) {
                    let parsed = parse_cn_clipboard_text(raw_text)?;
                    let built = convert(&parsed);
                    candidate_warnings.extend(built.warnings);
                    built.text
                } else {
                    raw_text.clone()
                }
            } else {
                return Err(CoreError::invalid_input(
                    "diff_item 需要 itemText 或 item 之一",
                ));
            };

            if item_text.is_empty() {
                return Err(CoreError::invalid_input(
                    candidate_warnings
                        .last()
                        .cloned()
                        .unwrap_or_else(|| "候选物品无法转换为 PoB2 物品文本".to_owned()),
                ));
            }

            let active = require_engine(&self.engine)?;
            let result = active
                .diff_item(&DiffItemRequest {
                    build_xml: loaded.xml,
                    slot: engine_slot,
                    item_text,
                    preset: input.preset,
                })
                .await
                .map_err(map_engine_error)?;
            let status = self.status_of().await;

            let base_warnings = result.baseline.engine_warnings.clone().unwrap_or_default();
            let cand_warnings = result.candidate.engine_warnings.clone().unwrap_or_default();
            let merged_warnings = dedup_strings(&[
                &loaded.engine_warnings,
                &candidate_warnings,
                &base_warnings,
                &cand_warnings,
            ]);

            let mut hints = vec![
                if result.requirement_broken {
                    "换装后存在属性/精魂缺口，禁止只看 DPS 涨幅直接推荐。".to_owned()
                } else {
                    "换装后属性与精魂需求均满足。".to_owned()
                },
                "假设性对比在引擎临时副本内完成，未污染已保存基准 Build。".to_owned(),
            ];
            hints.extend(candidate_warnings);
            hints.extend(loaded.hints);

            let b = &result.baseline;
            let c = &result.candidate;

            Ok::<_, CoreError>((
                SimDiffItemOutput {
                    engine_warnings: Some(merged_warnings),
                    build_id: input.build_id.clone(),
                    slot: input.slot.clone(),
                    preset: input.preset,
                    dps_delta_pct: pct_delta(b.full_dps, c.full_dps),
                    ehp_delta_pct: pct_delta(b.ehp, c.ehp),
                    max_hit_delta: MaxHit {
                        phys: diff_or_null(b.max_hit.phys, c.max_hit.phys),
                        fire: diff_or_null(b.max_hit.fire, c.max_hit.fire),
                        cold: diff_or_null(b.max_hit.cold, c.max_hit.cold),
                        lightning: diff_or_null(b.max_hit.lightning, c.max_hit.lightning),
                        chaos: diff_or_null(b.max_hit.chaos, c.max_hit.chaos),
                    },
                    resist_delta: ResistDelta {
                        fire: diff_or_null(b.resists.fire, c.resists.fire),
                        cold: diff_or_null(b.resists.cold, c.resists.cold),
                        lightning: diff_or_null(b.resists.lightning, c.resists.lightning),
                        chaos: diff_or_null(b.resists.chaos, c.resists.chaos),
                    },
                    attribute_shortfalls: result.attribute_shortfalls,
                    spirit_delta: spirit_int_diff(b.spirit.used, c.spirit.used),
                    requirement_broken: result.requirement_broken,
                },
                status,
                hints,
            ))
        };

        match run.await {
            Ok((output, status, hints)) => ok_result(
                output,
                engine_meta(status.as_ref(), self.elapsed(started_at)),
                Some(hints),
            ),
            Err(err) => failure_result(err, ToolMetaSource::PobEngine, self.elapsed(started_at)),
        }
    }

    pub async fn sim_diff_tree(&self, input: &SimDiffTreeInput) -> ToolResult<SimDiffTreeOutput> {
        let started_at = (self.now)();
        let run = async {
            if input.nodes.is_none() && input.add_nodes.is_none() && input.remove_nodes.is_none() {
                return Err(CoreError::invalid_input(
                    "sim_diff_tree 至少需要提供 nodes、addNodes 或 removeNodes 之一",
                ));
            }

            let loaded =
                load_build_xml(&self.store, &input.build_id, self.assets_dir.as_deref()).await?;
            let baseline_nodes = extract_tree_nodes(&loaded.xml)?;
            let baseline_set: HashSet<u64> = baseline_nodes.iter().copied().collect();

            let final_nodes: Vec<u64> = if let Some(ref explicit_nodes) = input.nodes {
                let mut seen = HashSet::new();
                let mut list = Vec::with_capacity(explicit_nodes.len());
                for &id in explicit_nodes {
                    if seen.insert(id) {
                        list.push(id);
                    }
                }
                list
            } else {
                let remove_set: HashSet<u64> = input
                    .remove_nodes
                    .as_deref()
                    .unwrap_or(&[])
                    .iter()
                    .copied()
                    .collect();
                let mut seen = HashSet::new();
                let mut list: Vec<u64> = baseline_nodes
                    .iter()
                    .copied()
                    .filter(|id| !remove_set.contains(id) && seen.insert(*id))
                    .collect();
                for &id in input.add_nodes.as_deref().unwrap_or(&[]) {
                    if seen.insert(id) {
                        list.push(id);
                    }
                }
                list
            };

            let final_set: HashSet<u64> = final_nodes.iter().copied().collect();
            let added_nodes: Vec<u64> = final_nodes
                .iter()
                .copied()
                .filter(|id| !baseline_set.contains(id))
                .collect();
            let removed_nodes: Vec<u64> = baseline_nodes
                .iter()
                .copied()
                .filter(|id| !final_set.contains(id))
                .collect();

            let active = require_engine(&self.engine)?;
            let baseline_panel = active
                .calc_stats(&CalcStatsRequest {
                    build_xml: loaded.xml.clone(),
                    preset: input.preset,
                    map_mods: input.map_mods.clone(),
                })
                .await
                .map_err(map_engine_error)?;

            let candidate_panel = if added_nodes.is_empty() && removed_nodes.is_empty() {
                baseline_panel.clone()
            } else {
                let candidate_xml = override_tree_nodes(&loaded.xml, &final_nodes)?;
                active
                    .calc_stats(&CalcStatsRequest {
                        build_xml: candidate_xml,
                        preset: input.preset,
                        map_mods: input.map_mods.clone(),
                    })
                    .await
                    .map_err(map_engine_error)?
            };
            let status = self.status_of().await;

            let to_snapshot = |panel: &CalcStatsResult| SimTreeSnapshot {
                full_dps: panel.full_dps,
                ehp: panel.ehp,
                life: panel.character_stats.as_ref().and_then(|s| s.life),
                energy_shield: panel.character_stats.as_ref().and_then(|s| s.energy_shield),
                mana: panel.character_stats.as_ref().and_then(|s| s.mana),
                spirit: panel.spirit,
                resists: panel.resists.clone(),
                max_hit: panel.max_hit.clone(),
                character_stats: panel.character_stats.clone(),
            };

            let base_warnings = baseline_panel.engine_warnings.clone().unwrap_or_default();
            let cand_warnings = candidate_panel.engine_warnings.clone().unwrap_or_default();
            let merged_warnings =
                dedup_strings(&[&loaded.engine_warnings, &base_warnings, &cand_warnings]);

            let mut hints = vec![
                format!(
                    "假设性点天赋对比在引擎临时副本内完成（+{} / -{}），未修改已保存构筑。",
                    added_nodes.len(),
                    removed_nodes.len()
                ),
                "如需在客户端高亮预览该加点路径可调用 ui_preview_tree，如需持久化请调用 build_save。"
                    .to_owned(),
            ];
            hints.extend(loaded.hints);

            let baseline_count = baseline_nodes.len() as u64;
            let candidate_count = final_nodes.len() as u64;
            let net_node_delta = (final_nodes.len() as i64) - (baseline_nodes.len() as i64);

            Ok::<_, CoreError>((
                SimDiffTreeOutput {
                    build_id: input.build_id.clone(),
                    preset: input.preset,
                    baseline_node_count: baseline_count,
                    candidate_node_count: candidate_count,
                    net_node_delta,
                    added_nodes,
                    removed_nodes,
                    final_nodes,
                    dps_delta_pct: pct_delta(baseline_panel.full_dps, candidate_panel.full_dps),
                    ehp_delta_pct: pct_delta(baseline_panel.ehp, candidate_panel.ehp),
                    life_delta: diff_or_null(
                        baseline_panel.character_stats.as_ref().and_then(|s| s.life),
                        candidate_panel
                            .character_stats
                            .as_ref()
                            .and_then(|s| s.life),
                    ),
                    energy_shield_delta: diff_or_null(
                        baseline_panel
                            .character_stats
                            .as_ref()
                            .and_then(|s| s.energy_shield),
                        candidate_panel
                            .character_stats
                            .as_ref()
                            .and_then(|s| s.energy_shield),
                    ),
                    mana_delta: diff_or_null(
                        baseline_panel.character_stats.as_ref().and_then(|s| s.mana),
                        candidate_panel
                            .character_stats
                            .as_ref()
                            .and_then(|s| s.mana),
                    ),
                    spirit_delta: spirit_int_diff(
                        baseline_panel.spirit.max,
                        candidate_panel.spirit.max,
                    ),
                    max_hit_delta: MaxHit {
                        phys: diff_or_null(
                            baseline_panel.max_hit.phys,
                            candidate_panel.max_hit.phys,
                        ),
                        fire: diff_or_null(
                            baseline_panel.max_hit.fire,
                            candidate_panel.max_hit.fire,
                        ),
                        cold: diff_or_null(
                            baseline_panel.max_hit.cold,
                            candidate_panel.max_hit.cold,
                        ),
                        lightning: diff_or_null(
                            baseline_panel.max_hit.lightning,
                            candidate_panel.max_hit.lightning,
                        ),
                        chaos: diff_or_null(
                            baseline_panel.max_hit.chaos,
                            candidate_panel.max_hit.chaos,
                        ),
                    },
                    resist_delta: ResistDelta {
                        fire: diff_or_null(
                            baseline_panel.resists.fire,
                            candidate_panel.resists.fire,
                        ),
                        cold: diff_or_null(
                            baseline_panel.resists.cold,
                            candidate_panel.resists.cold,
                        ),
                        lightning: diff_or_null(
                            baseline_panel.resists.lightning,
                            candidate_panel.resists.lightning,
                        ),
                        chaos: diff_or_null(
                            baseline_panel.resists.chaos,
                            candidate_panel.resists.chaos,
                        ),
                    },
                    baseline: to_snapshot(&baseline_panel),
                    candidate: to_snapshot(&candidate_panel),
                    engine_warnings: Some(merged_warnings),
                },
                status,
                hints,
            ))
        };

        match run.await {
            Ok((output, status, hints)) => ok_result(
                output,
                engine_meta(status.as_ref(), self.elapsed(started_at)),
                Some(hints),
            ),
            Err(err) => failure_result(err, ToolMetaSource::PobEngine, self.elapsed(started_at)),
        }
    }
}
