use std::collections::HashSet;
use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use std::sync::{Arc, OnceLock, RwLock};

use poe2_contracts::{
    BuildDetail, BuildSourceType, DefensePanel, ErrorCode, ToolMetaInput, ToolMetaSource,
};
use poe2_pob_bridge::{
    CalcStatsRequest, CalcStatsResult, DiffItemRequest, DiffItemResult, LuaJitPobAdapter,
    PobEngineError, PobEngineStatus, StatWeightsRequest, StatWeightsResult,
};
use regex::Regex;

use crate::errors::{CoreError, CoreResult};
use crate::parsers::pob2::refresh_pob_gear_display;
use crate::parsers::wegame::{parse_wegame_snapshot, ParsedWeGameBuild};
use crate::store::BuildStore;

use super::wegame_pob_xml::wegame_to_pob_xml_with;

pub type EngineFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

pub trait PobEngine: Send + Sync {
    fn get_status(&self) -> EngineFuture<'_, PobEngineStatus>;
    fn calc_stats<'a>(
        &'a self,
        request: &'a CalcStatsRequest,
    ) -> EngineFuture<'a, Result<CalcStatsResult, PobEngineError>>;
    fn diff_item<'a>(
        &'a self,
        request: &'a DiffItemRequest,
    ) -> EngineFuture<'a, Result<DiffItemResult, PobEngineError>>;
    fn calc_stat_weights<'a>(
        &'a self,
        request: &'a StatWeightsRequest,
    ) -> EngineFuture<'a, Result<StatWeightsResult, PobEngineError>>;
    fn dispose(&self) -> EngineFuture<'_, ()>;
}

impl PobEngine for LuaJitPobAdapter {
    fn get_status(&self) -> EngineFuture<'_, PobEngineStatus> {
        Box::pin(async move { LuaJitPobAdapter::get_status(self).await })
    }

    fn calc_stats<'a>(
        &'a self,
        request: &'a CalcStatsRequest,
    ) -> EngineFuture<'a, Result<CalcStatsResult, PobEngineError>> {
        Box::pin(async move { LuaJitPobAdapter::calc_stats(self, request).await })
    }

    fn diff_item<'a>(
        &'a self,
        request: &'a DiffItemRequest,
    ) -> EngineFuture<'a, Result<DiffItemResult, PobEngineError>> {
        Box::pin(async move { LuaJitPobAdapter::diff_item(self, request).await })
    }

    fn calc_stat_weights<'a>(
        &'a self,
        request: &'a StatWeightsRequest,
    ) -> EngineFuture<'a, Result<StatWeightsResult, PobEngineError>> {
        Box::pin(async move { LuaJitPobAdapter::calc_stat_weights(self, request).await })
    }

    fn dispose(&self) -> EngineFuture<'_, ()> {
        Box::pin(async move { LuaJitPobAdapter::dispose(self).await })
    }
}

pub type SharedPobEngineSlot = Arc<RwLock<Option<Arc<dyn PobEngine>>>>;

pub fn is_wegame_source(source_type: BuildSourceType) -> bool {
    matches!(
        source_type,
        BuildSourceType::WegameFile | BuildSourceType::WegameJson | BuildSourceType::WegameShare
    )
}

pub fn is_poe_ninja_source(source_type: BuildSourceType) -> bool {
    matches!(
        source_type,
        BuildSourceType::PoeNinjaUrl
            | BuildSourceType::PoeNinjaFile
            | BuildSourceType::PoeNinjaJson
    )
}

pub fn apply_wegame_snapshot_to_detail(
    detail: &BuildDetail,
    parsed: ParsedWeGameBuild,
) -> BuildDetail {
    BuildDetail {
        build_id: detail.build_id.clone(),
        alias: detail.alias.clone(),
        character_name: parsed.character_name,
        class_name: parsed.class_name,
        ascendancy: parsed.ascendancy,
        level: parsed.level,
        main_skill: parsed.main_skill,
        source_type: detail.source_type,
        imported_at: detail.imported_at.clone(),
        active_weapon_set: detail.active_weapon_set,
        backpack: detail.backpack.clone(),
        user_saved: detail.user_saved,
        xml_warnings: detail.xml_warnings.clone(),
        gear: parsed.gear,
        skills: parsed.skills,
        tree: parsed.tree,
        spirit: parsed.spirit,
        config: parsed.config,
        official_panel: Some(parsed.official_panel),
    }
}

#[derive(Debug, Clone)]
pub struct LoadedBuildXml {
    pub xml: String,
    pub detail: BuildDetail,
    pub hints: Vec<String>,
    pub engine_warnings: Vec<String>,
}

struct ActiveTreeSpecMatch {
    offset: usize,
    tag_text: String,
}

fn tree_block_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?s)<Tree\b([^>]*)>(.*?)</Tree>").expect("valid tree regex"))
}

fn active_spec_attr_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"\bactiveSpec\s*=\s*["'](\d+)["']"#).expect("valid activeSpec regex")
    })
}

fn spec_open_tag_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"<Spec\b(?:[^>"']|"[^"]*"|'[^']*')*>"#).expect("valid Spec open tag regex")
    })
}

fn nodes_attr_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"\bnodes\s*=\s*(?:"([^"]*)"|'([^']*)')"#).expect("valid nodes attr regex")
    })
}

fn tag_close_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\s*/?>$").expect("valid tag close regex"))
}

fn find_active_tree_spec(xml: &str) -> CoreResult<ActiveTreeSpecMatch> {
    let caps = tree_block_re()
        .captures(xml)
        .ok_or_else(|| CoreError::pob_parse("构筑缺少 Tree 天赋数据"))?;
    let whole = caps.get(0).expect("group 0");
    let tree_attrs = caps.get(1).map_or("", |m| m.as_str());
    let tree_body = caps.get(2).map_or("", |m| m.as_str());
    let active = active_spec_attr_re()
        .captures(tree_attrs)
        .and_then(|c| c.get(1))
        .and_then(|m| m.as_str().parse::<usize>().ok())
        .unwrap_or(1)
        .max(1);

    let specs: Vec<_> = spec_open_tag_re().find_iter(tree_body).collect();
    if specs.is_empty() {
        return Err(CoreError::pob_parse("构筑缺少活动 Spec 天赋方案"));
    }
    let chosen = specs[active.min(specs.len()) - 1];
    let gt_offset = whole
        .as_str()
        .find('>')
        .ok_or_else(|| CoreError::pob_parse("Tree 标签闭合异常"))?;

    Ok(ActiveTreeSpecMatch {
        offset: whole.start() + gt_offset + 1 + chosen.start(),
        tag_text: chosen.as_str().to_owned(),
    })
}

/// 读取当前活动天赋方案已分配的节点 ID 列表（保留顺序并去重）。
pub fn extract_tree_nodes(xml: &str) -> CoreResult<Vec<u64>> {
    let matched = find_active_tree_spec(xml)?;
    let raw = nodes_attr_re()
        .captures(&matched.tag_text)
        .and_then(|c| c.get(1).or_else(|| c.get(2)))
        .map_or("", |m| m.as_str());

    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for part in raw.split(',') {
        if let Ok(num) = part.trim().parse::<u64>() {
            if num > 0 && seen.insert(num) {
                out.push(num);
            }
        }
    }
    Ok(out)
}

/// 仅替换活动天赋方案的节点属性，保留装备原文及其他天赋方案。
pub fn override_tree_nodes(xml: &str, nodes: &[u64]) -> CoreResult<String> {
    let matched = find_active_tree_spec(xml)?;
    let mut seen = HashSet::new();
    let mut unique_nodes = Vec::with_capacity(nodes.len());
    for &id in nodes {
        if seen.insert(id) {
            unique_nodes.push(id.to_string());
        }
    }
    let value = format!(r#"nodes="{}""#, unique_nodes.join(","));
    let replacement = if nodes_attr_re().is_match(&matched.tag_text) {
        nodes_attr_re()
            .replace(&matched.tag_text, value.as_str())
            .into_owned()
    } else {
        tag_close_re()
            .replace(&matched.tag_text, |caps: &regex::Captures<'_>| {
                format!(" {value}{}", &caps[0])
            })
            .into_owned()
    };

    let mut out = String::with_capacity(xml.len() + 32);
    out.push_str(&xml[..matched.offset]);
    out.push_str(&replacement);
    out.push_str(&xml[matched.offset + matched.tag_text.len()..]);
    Ok(out)
}

pub async fn load_build_xml(
    store: &BuildStore,
    build_id: &str,
    assets_dir: Option<&Path>,
) -> CoreResult<LoadedBuildXml> {
    let files = store
        .read_build_files(build_id)
        .await?
        .ok_or_else(|| CoreError::build_not_found(format!("buildId {build_id} 不存在")))?;

    let detail = files.detail;
    let raw = files.raw;

    if is_wegame_source(detail.source_type) && detail.user_saved != Some(true) {
        let current = match raw {
            Some(ref raw_json) => {
                let parsed = parse_wegame_snapshot(raw_json)?;
                apply_wegame_snapshot_to_detail(&detail, parsed)
            }
            None => detail,
        };
        let converted = wegame_to_pob_xml_with(&current, assets_dir)?;
        let preview_len = converted.warnings.len().min(5);
        let rest = converted.warnings.len() - preview_len;
        let hints = if converted.warnings.is_empty() {
            vec!["角色快照已在本地完整转换为 PoB2 XML，数值由内置 PoB2 引擎计算。".to_owned()]
        } else {
            let mut h = Vec::with_capacity(preview_len + 2);
            h.push(format!(
                "角色快照已本地转换为 PoB2 XML，{} 条词缀/物品未能完全还原。",
                converted.warnings.len()
            ));
            h.extend(converted.warnings[..preview_len].iter().cloned());
            if rest > 0 {
                h.push(format!("其余 {rest} 条转换提示已省略。"));
            }
            h
        };
        let mut next_detail = current;
        next_detail.active_weapon_set = Some(converted.active_weapon_set);
        return Ok(LoadedBuildXml {
            xml: converted.xml,
            detail: next_detail,
            hints,
            engine_warnings: converted.warnings,
        });
    }

    let raw_xml = raw.ok_or_else(|| {
        CoreError::store_io(format!("buildId {build_id} 的原始 PoB2 XML 缺失"))
    })?;
    let engine_warnings = detail.xml_warnings.clone().unwrap_or_default();
    let hints: Vec<String> = engine_warnings.iter().take(5).cloned().collect();
    let mut refreshed = detail;
    refreshed.gear = refresh_pob_gear_display(&refreshed.gear);
    Ok(LoadedBuildXml {
        xml: raw_xml,
        detail: refreshed,
        hints,
        engine_warnings,
    })
}

pub fn require_engine(engine_slot: &SharedPobEngineSlot) -> CoreResult<Arc<dyn PobEngine>> {
    let guard = engine_slot.read().expect("pob engine lock poisoned");
    guard.clone().ok_or_else(|| {
        CoreError::new(
            ErrorCode::EngineUnavailable,
            "Headless PoB2 引擎未就绪：可在客户端「设置 → 离线资源包管理」一键下载 PoB2 引擎包（pack-pob2），或运行 poe2 system doctor --json 查看诊断",
        )
    })
}

pub fn map_engine_error(err: PobEngineError) -> CoreError {
    CoreError::new(err.code, err.message)
}

pub fn to_defense_panel(panel: &CalcStatsResult) -> DefensePanel {
    DefensePanel {
        ehp: panel.ehp,
        max_hit: panel.max_hit.clone(),
        resists: panel.resists.clone(),
        spirit: panel.spirit,
        recovery: panel.recovery.clone(),
    }
}

pub fn pct_delta(before: Option<f64>, after: Option<f64>) -> Option<f64> {
    let b = before?;
    let a = after?;
    if b == 0.0 || !b.is_finite() || !a.is_finite() {
        return None;
    }
    Some((((a - b) / b) * 10_000.0).round() / 100.0)
}

pub fn diff_or_null(before: Option<f64>, after: Option<f64>) -> Option<f64> {
    let b = before?;
    let a = after?;
    if !b.is_finite() || !a.is_finite() {
        return None;
    }
    Some(((a - b) * 100.0).round() / 100.0)
}

pub fn engine_meta(status: Option<&PobEngineStatus>, duration_ms: f64) -> ToolMetaInput {
    let mut meta = ToolMetaInput::new(ToolMetaSource::PobEngine, duration_ms);
    if let Some(version) = status.and_then(|s| s.version.clone()) {
        meta.engine_version = Some(version);
    }
    meta
}

pub fn dedup_strings(groups: &[&[String]]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for group in groups {
        for item in *group {
            if seen.insert(item.as_str()) {
                out.push(item.clone());
            }
        }
    }
    out
}
