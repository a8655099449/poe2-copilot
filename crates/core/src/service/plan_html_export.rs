use std::path::{Path, PathBuf};

use poe2_contracts::{BuildDetail, SimCalcStatsOutput, UpgradePlan};
use serde::Serialize;

use crate::errors::{CoreError, CoreResult};
use crate::util::iso_timestamp_from_epoch_ms;

const WORKBENCH_TEMPLATE: &str = include_str!("../../assets/plan-workbench.template.html");

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkbenchHtmlPayload<'a> {
    exported_at: String,
    embed_tree: bool,
    build: SanitizedBuildView,
    #[serde(skip_serializing_if = "Option::is_none")]
    plan: Option<UpgradePlan>,
    #[serde(skip_serializing_if = "Option::is_none")]
    baseline_stats: Option<&'a SimCalcStatsOutput>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SanitizedBuildView {
    build_id: String,
    alias: Option<String>,
    character_name: Option<String>,
    class_name: Option<String>,
    ascendancy: Option<String>,
    level: Option<i32>,
    main_skill: Option<String>,
    gear: Vec<poe2_contracts::GearSlot>,
    backpack: Option<Vec<poe2_contracts::BackpackItem>>,
    skills: Vec<poe2_contracts::SkillGroup>,
    tree: poe2_contracts::TreeSummary,
}

fn escape_html_title(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

/// 防止 JSON 字符串中的 `</script>` 或 Unicode 行分隔符破坏内联 `<script>`。
pub fn escape_json_for_inline_script(json_str: &str) -> String {
    json_str
        .replace("</", "<\\/")
        .replace("<!--", "<\\!--")
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029")
}

pub fn sanitize_https_url(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("https://") {
        Some(trimmed.to_owned())
    } else {
        None
    }
}

fn sanitize_plan_urls(mut plan: UpgradePlan, embed_tree: bool) -> UpgradePlan {
    for ch in &mut plan.slot_changes {
        ch.trade_url = sanitize_https_url(ch.trade_url.as_deref());
        for bk in &mut ch.backups {
            bk.trade_url = sanitize_https_url(bk.trade_url.as_deref());
        }
    }
    if !embed_tree {
        plan.tree_nodes_override = None;
    }
    plan
}

pub fn sanitize_export_filename_segment(raw: &str, fallback: &str) -> String {
    let mut cleaned = String::new();
    for ch in raw.trim().chars() {
        if matches!(
            ch,
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0'..='\x1f'
        ) {
            continue;
        }
        if ch.is_whitespace() {
            if !cleaned.ends_with('-') {
                cleaned.push('-');
            }
        } else {
            cleaned.push(ch);
        }
        if cleaned.chars().count() >= 36 {
            break;
        }
    }
    let trimmed = cleaned.trim_matches(|c| c == '-' || c == '.');
    if trimmed.is_empty() {
        fallback.to_owned()
    } else {
        trimmed.to_owned()
    }
}

fn compact_timestamp_tag(now_ms: u64) -> String {
    // Convert ISO `2026-12-22T19:30:00.000Z` -> `20261222-1930`
    let iso = iso_timestamp_from_epoch_ms(now_ms);
    let digits: String = iso.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() >= 12 {
        format!("{}-{}", &digits[0..8], &digits[8..12])
    } else {
        now_ms.to_string()
    }
}

/// 返回本机允许导出和读取离线 HTML 的目录集合（优先 `<Documents>/PoE2-Copilot/exports`，兜底 `<data_dir>/exports`）。
pub fn candidate_export_dirs(data_dir: &Path) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(windows)]
    if let Ok(profile) = std::env::var("USERPROFILE") {
        let docs = PathBuf::from(profile).join("Documents");
        if docs.is_dir() {
            dirs.push(docs.join("PoE2-Copilot").join("exports"));
        }
    }
    #[cfg(not(windows))]
    if let Ok(home) = std::env::var("HOME") {
        let docs = PathBuf::from(home).join("Documents");
        if docs.is_dir() {
            dirs.push(docs.join("PoE2-Copilot").join("exports"));
        }
    }
    dirs.push(data_dir.join("exports"));
    dirs
}

pub fn default_export_dir(data_dir: &Path) -> PathBuf {
    candidate_export_dirs(data_dir)
        .into_iter()
        .next()
        .unwrap_or_else(|| data_dir.join("exports"))
}

pub fn build_default_export_filename(
    detail: &BuildDetail,
    plan: Option<&UpgradePlan>,
    now_ms: u64,
) -> String {
    let char_seg = sanitize_export_filename_segment(
        detail
            .character_name
            .as_deref()
            .or(detail.alias.as_deref())
            .unwrap_or(&detail.build_id),
        "角色",
    );
    let plan_seg = sanitize_export_filename_segment(
        plan.map(|p| p.title.as_str()).unwrap_or("角色快照"),
        "换装方案",
    );
    let ts = compact_timestamp_tag(now_ms);
    format!("{char_seg}-{plan_seg}-{ts}.html")
}

pub fn render_plan_workbench_html(
    detail: &BuildDetail,
    plan: Option<&UpgradePlan>,
    baseline_stats: Option<&SimCalcStatsOutput>,
    embed_tree: bool,
    now_ms: u64,
    forbidden_secrets: &[&str],
) -> CoreResult<(String, String)> {
    let char_label = detail
        .character_name
        .as_deref()
        .or(detail.alias.as_deref())
        .unwrap_or(&detail.build_id);
    let page_title = match plan {
        Some(p) => format!("{char_label} · {} - PoE2 Copilot 离线换装工作台", p.title),
        None => format!("{char_label} - PoE2 Copilot 离线角色工作台"),
    };

    let mut tree = detail.tree.clone();
    if !embed_tree {
        tree.hashes = None;
        tree.weapon_set1_hashes = None;
        tree.weapon_set2_hashes = None;
    }

    let sanitized_plan = plan.cloned().map(|p| sanitize_plan_urls(p, embed_tree));
    let payload = WorkbenchHtmlPayload {
        exported_at: iso_timestamp_from_epoch_ms(now_ms),
        embed_tree,
        build: SanitizedBuildView {
            build_id: detail.build_id.clone(),
            alias: detail.alias.clone(),
            character_name: detail.character_name.clone(),
            class_name: detail.class_name.clone(),
            ascendancy: detail.ascendancy.clone(),
            level: detail.level,
            main_skill: detail.main_skill.clone(),
            gear: detail.gear.clone(),
            backpack: detail.backpack.clone(),
            skills: detail.skills.clone(),
            tree,
        },
        plan: sanitized_plan,
        baseline_stats: if plan.is_none() { baseline_stats } else { None },
    };

    let raw_json = serde_json::to_string(&payload)
        .map_err(|err| CoreError::internal(format!("序列化离线 HTML 数据失败：{err}")))?;
    let safe_json = escape_json_for_inline_script(&raw_json);

    let html = WORKBENCH_TEMPLATE
        .replace("__POE2_PAGE_TITLE__", &escape_html_title(&page_title))
        .replace("/*__POE2_WORKBENCH_DATA__*/ null", &safe_json);

    // Zero-leakage post-render security guard
    if html.contains("POESESSID=") || html.contains("POETOKEN=") {
        return Err(CoreError::internal(
            "安全拦截：检测到导出的 HTML 含有敏感会话标识，已拒绝写出。",
        ));
    }
    for secret in forbidden_secrets {
        let trimmed = secret.trim();
        if trimmed.len() >= 12 && html.contains(trimmed) {
            return Err(CoreError::internal(
                "安全拦截：检测到导出的 HTML 含有本机私密凭据，已拒绝写出。",
            ));
        }
    }

    Ok((html, page_title))
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use poe2_contracts::{
        BuildSourceType, GearSlot, ItemRarity, PlanItemStatus, PlanSlotChange, SpiritSummary,
        TreeSummary,
    };

    use super::*;

    fn sample_detail() -> BuildDetail {
        BuildDetail {
            build_id: "b_test_01".to_owned(),
            alias: Some("猎魔人测试".to_owned()),
            character_name: Some("闪电追猎".to_owned()),
            class_name: Some("游侠".to_owned()),
            ascendancy: Some("追猎者".to_owned()),
            level: Some(92),
            main_skill: Some("闪电箭矢".to_owned()),
            source_type: BuildSourceType::PobCode,
            imported_at: "2026-12-22T00:00:00.000Z".to_owned(),
            active_weapon_set: None,
            backpack: None,
            user_saved: None,
            xml_warnings: None,
            gear: vec![GearSlot {
                slot: "Boots".to_owned(),
                raw_text: None,
                name: "旧草鞋</script><script>alert(1)</script>".to_owned(),
                base_type: Some("羽饰胫甲".to_owned()),
                rarity: ItemRarity::Rare,
                item_level: Some(72),
                corrupted: false,
                slot_index: None,
                foil: None,
                mods: None,
                runic: None,
                rune_mods: None,
                icon: None,
                properties: None,
                requirements: None,
                implicit_mods: None,
                enchant_mods: None,
                explicit_mods: Some(vec!["+55 最大生命".to_owned()]),
                flavour_text: None,
                socketed_runes: None,
            }],
            skills: Vec::new(),
            tree: TreeSummary {
                allocated_node_count: Some(110),
                keystone_count: Some(2),
                mastery_effect_count: None,
                hashes: Some(vec![1001, 1002]),
                weapon_set1_hashes: None,
                weapon_set2_hashes: None,
                jewel_count: None,
                jewels: None,
                skill_overrides: None,
                quest_stats: None,
                specialisation_count: None,
            },
            spirit: SpiritSummary {
                used: Some(100),
                max: Some(130),
            },
            config: BTreeMap::new(),
            official_panel: None,
        }
    }

    #[test]
    fn render_plan_workbench_html_escapes_script_breakout_strips_javascript_urls_and_blocks_secrets()
    {
        let detail = sample_detail();
        let plan = UpgradePlan {
            plan_id: "plan_1700_1".to_owned(),
            build_id: detail.build_id.clone(),
            title: "百崇高换鞋方案".to_owned(),
            summary: Some("补满混沌抗与30移速".to_owned()),
            budget_label: Some("100 崇高石".to_owned()),
            created_at: "2026-12-22T00:00:00.000Z".to_owned(),
            updated_at: "2026-12-22T00:00:00.000Z".to_owned(),
            slot_changes: vec![PlanSlotChange {
                slot: "Boots".to_owned(),
                new_item: GearSlot {
                    slot: "Boots".to_owned(),
                    raw_text: None,
                    name: "疾风之踏".to_owned(),
                    base_type: Some("专家羽饰胫甲".to_owned()),
                    rarity: ItemRarity::Rare,
                    item_level: Some(81),
                    corrupted: false,
                    slot_index: None,
                    foil: None,
                    mods: None,
                    runic: None,
                    rune_mods: None,
                    icon: None,
                    properties: None,
                    requirements: None,
                    implicit_mods: None,
                    enchant_mods: None,
                    explicit_mods: Some(vec![
                        "移动速度提高 30%".to_owned(),
                        "+118 最大生命".to_owned(),
                    ]),
                    flavour_text: None,
                    socketed_runes: None,
                },
                replaced_item: Some(detail.gear[0].clone()),
                price_label: Some("80 崇高石".to_owned()),
                seller: Some("ExileSeller#1234".to_owned()),
                trade_url: Some("javascript:alert(1)".to_owned()),
                tier_note: Some("T1 生命 + 30% 移速".to_owned()),
                status: PlanItemStatus::Pending,
                backups: Vec::new(),
            }],
            tree_nodes_override: Some(vec![1001, 1003]),
            anoint_recommendation: Some("雷霆之击".to_owned()),
            notes: vec!["换上后混沌抗达标".to_owned()],
            before_stats: None,
            after_stats: None,
        };

        let (html, title) = render_plan_workbench_html(
            &detail,
            Some(&plan),
            None,
            true,
            1_766_431_800_000,
            &["f0e1d2c3b4a5968778695a4b3c2d1e0f"],
        )
        .expect("render ok");

        assert!(title.contains("闪电追猎"));
        assert!(html.contains("<!doctype html>"));
        assert!(!html.contains("</script><script>alert(1)"));
        assert!(html.contains("<\\/script>"));
        assert!(!html.contains("javascript:alert(1)"));
        assert!(!html.contains("POESESSID"));
        assert!(!html.contains("POETOKEN"));
    }
}
