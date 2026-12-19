use std::collections::HashSet;
use std::path::Path;
use std::sync::OnceLock;

use poe2_contracts::{
    BuildDetail, ErrorCode, GearSlot, ItemRarity, ParsedItem, SkillGem, SkillGroup, SocketedRune,
    SocketedRuneKind, TreeJewel, WeaponSet, POE2_TREE_VERSION,
};
use regex::Regex;

use crate::errors::{CoreError, CoreResult};

use super::item_text::{expand_range, CandidateItemText};
use super::wegame_dict::{
    load_wegame_dicts_from, resolve_base_name, resolve_class, resolve_gem, resolve_jewel_base,
    resolve_unique_from_art, resolve_unique_name, BaseConfidence, GemContext, WegameDicts,
};
use super::wegame_mods::{translate_mod_line_with, translate_mods_with};

#[derive(Debug, Clone)]
pub struct WegameXmlResult {
    pub xml: String,
    pub warnings: Vec<String>,
    pub active_weapon_set: WeaponSet,
}

fn rarity_label(rarity: ItemRarity) -> &'static str {
    match rarity {
        ItemRarity::Normal => "NORMAL",
        ItemRarity::Magic => "MAGIC",
        ItemRarity::Rare => "RARE",
        ItemRarity::Unique => "UNIQUE",
        _ => "RARE",
    }
}

fn gear_slot_name(slot: &str) -> Option<&'static str> {
    match slot {
        "Weapon" => Some("Weapon 1"),
        "Weapon2" => Some("Weapon 1 Swap"),
        "Offhand" => Some("Weapon 2"),
        "Offhand2" => Some("Weapon 2 Swap"),
        "Helm" => Some("Helmet"),
        "BodyArmour" => Some("Body Armour"),
        "Gloves" => Some("Gloves"),
        "Boots" => Some("Boots"),
        "Amulet" => Some("Amulet"),
        "Ring" => Some("Ring 1"),
        "Ring2" => Some("Ring 2"),
        "Ring3" => Some("Ring 3"),
        "Belt" => Some("Belt"),
        "IncursionArmLeft" => Some("Arm 2"),
        "IncursionArmRight" => Some("Arm 1"),
        "IncursionLegLeft" => Some("Leg 2"),
        "IncursionLegRight" => Some("Leg 1"),
        _ => None,
    }
}

fn dict_slot_from_gear_slot(slot: &str) -> &str {
    match slot {
        "Weapon 1" => "Weapon",
        "Weapon 1 Swap" => "Weapon2",
        "Weapon 2" => "Offhand",
        "Weapon 2 Swap" => "Offhand2",
        "Helmet" => "Helm",
        "Body Armour" => "BodyArmour",
        "Gloves" => "Gloves",
        "Boots" => "Boots",
        "Amulet" => "Amulet",
        "Ring 1" => "Ring",
        "Ring 2" => "Ring2",
        "Ring 3" => "Ring3",
        "Belt" => "Belt",
        "Arm 2" => "IncursionArmLeft",
        "Arm 1" => "IncursionArmRight",
        "Leg 2" => "IncursionLegLeft",
        "Leg 1" => "IncursionLegRight",
        "Flask 1" | "Flask 2" => "Flask",
        "Charm 1" | "Charm 2" | "Charm 3" => "Charm",
        other => other,
    }
}

/// PoB2 固定槽位列表（顺序与官方导出保持一致）。
const ITEM_SET_SLOTS: &[(&str, bool)] = &[
    ("Weapon 1", false),
    ("Weapon 1 Swap", false),
    ("Weapon 2", false),
    ("Weapon 2 Swap", false),
    ("Helmet", false),
    ("Body Armour", false),
    ("Gloves", false),
    ("Boots", false),
    ("Amulet", false),
    ("Ring 1", false),
    ("Ring 2", false),
    ("Ring 3", false),
    ("Belt", false),
    ("Charm 1", true),
    ("Charm 2", true),
    ("Charm 3", true),
    ("Flask 1", true),
    ("Flask 2", true),
    ("Arm 1", false),
    ("Arm 2", false),
    ("Leg 1", false),
    ("Leg 2", false),
];

fn cn_slot_prefix(prefix: &str) -> Option<&'static str> {
    match prefix {
        "头盔" => Some("helmet"),
        "护甲" => Some("armour"),
        "胸甲" => Some("body armour"),
        "手套" => Some("gloves"),
        "长靴" | "鞋子" => Some("boots"),
        "权杖" => Some("sceptre"),
        "盾牌" => Some("shield"),
        "战斗武器" | "武器" => Some("weapon"),
        "弓" => Some("bow"),
        "十字弓" => Some("crossbow"),
        "法杖" => Some("staff"),
        "魔杖" => Some("wand"),
        "长矛" => Some("spear"),
        "长棍" => Some("quarterstaff"),
        _ => None,
    }
}

fn base_type_group(base_type: &str) -> Option<&'static str> {
    match base_type {
        "Sceptre" => Some("sceptre"),
        "Shield" => Some("shield"),
        "Buckler" => Some("buckler"),
        "Focus" => Some("focus"),
        "Bow" => Some("bow"),
        "Crossbow" => Some("crossbow"),
        "Staff" => Some("staff"),
        "Wand" => Some("wand"),
        "Spear" => Some("spear"),
        "Quarterstaff" => Some("quarterstaff"),
        "One Hand Mace" => Some("one hand mace"),
        "Two Hand Mace" => Some("two hand mace"),
        "Talisman" => Some("talisman"),
        _ => None,
    }
}

fn xml_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

fn attr<V: std::fmt::Display>(name: &str, value: V) -> String {
    format!("{name}=\"{}\"", xml_escape(&value.to_string()))
}

pub fn slot_name_of(gear: &GearSlot) -> Option<String> {
    if gear.slot == "Flask" {
        let index = gear.slot_index.unwrap_or(0);
        if (0..=1).contains(&index) {
            return Some(format!("Flask {}", index + 1));
        }
        if (2..=4).contains(&index) {
            return Some(format!("Charm {}", index - 1));
        }
        return None;
    }
    if let Some(mapped) = gear_slot_name(&gear.slot) {
        return Some(mapped.to_owned());
    }
    if ITEM_SET_SLOTS.iter().any(|(name, _)| *name == gear.slot) {
        return Some(gear.slot.clone());
    }
    None
}

fn quality_of(gear: &GearSlot) -> Option<i64> {
    let prop = gear
        .properties
        .as_ref()?
        .iter()
        .find(|entry| entry.name == "品质")?;
    let raw = prop.values.first()?;
    let digits: String = raw
        .chars()
        .skip_while(|c| !c.is_ascii_digit())
        .take_while(|c| c.is_ascii_digit())
        .collect();
    (!digits.is_empty()).then(|| digits.parse::<i64>().ok())?
}

fn level_req_of(gear: &GearSlot) -> Option<i64> {
    let req = gear
        .requirements
        .as_ref()?
        .iter()
        .find(|entry| entry.name == "等级")?;
    req.value.trim().parse::<i64>().ok()
}

fn rune_groups_for_slot(slot_name: &str, base_type: Option<&str>) -> Vec<String> {
    let mut groups = vec!["armour".to_owned(), "weapon".to_owned()];
    match slot_name {
        "Helmet" => groups.push("helmet".to_owned()),
        "Body Armour" => groups.push("body armour".to_owned()),
        "Gloves" => groups.push("gloves".to_owned()),
        "Boots" => groups.push("boots".to_owned()),
        _ => {}
    }
    if let Some(mapped) = base_type.and_then(base_type_group) {
        if !groups.iter().any(|g| g == mapped) {
            groups.push(mapped.to_owned());
        }
    }
    groups
}

fn resolve_rune(
    dicts: &WegameDicts,
    rune: &SocketedRune,
    groups: &[String],
    assets_dir: Option<&Path>,
) -> Option<String> {
    let alias = match rune.name.as_str() {
        "狡兔雕像" => Some("Rabbit Idol"),
        "狐狸雕像" => Some("Fox Idol"),
        "黑豹雕像" => Some("Panther Idol"),
        "鹰隼雕像" => Some("Hawk Idol"),
        "雕琢威严" => Some("Carved Majesty"),
        "伊娜之雕像" => Some("Idol of Yeena"),
        "卡迪甘的顿悟" => Some("Cadigan's Epiphany"),
        _ => None,
    };
    if let Some(name) = alias {
        if dicts.runes.contains_key(name) {
            return Some(name.to_owned());
        }
    }

    let mut expectations: Vec<(String, String)> = Vec::new();
    let mut bonded = false;
    for mod_line in &rune.mods {
        let trimmed = mod_line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.starts_with("羁绊") {
            bonded = true;
            continue;
        }
        if bonded {
            continue;
        }
        let mut group = "";
        let mut payload = trimmed;
        if let Some(colon_idx) = trimmed.find([':', '：']) {
            let prefix = &trimmed[..colon_idx];
            if let Some(mapped) = cn_slot_prefix(prefix) {
                group = mapped;
                let after = &trimmed[colon_idx + trimmed[colon_idx..].chars().next().unwrap().len_utf8()..];
                payload = after.trim_start();
            }
        }
        if payload.is_empty() || payload == "羁绊" {
            continue;
        }
        let translated = translate_mod_line_with(payload, assets_dir);
        let Some(en_line) = translated.en else {
            continue;
        };
        if !group.is_empty() && !groups.iter().any(|g| g == group) {
            continue;
        }
        if group.is_empty() {
            for candidate in groups {
                expectations.push((candidate.clone(), en_line.clone()));
            }
        } else {
            expectations.push((group.to_owned(), en_line));
        }
    }
    if expectations.is_empty() {
        return None;
    }

    let mut best: Option<(String, usize)> = None;
    for (name, slot_map) in &dicts.runes {
        let mut score = 0usize;
        for (grp, line) in &expectations {
            if let Some(slot_data) = slot_map.get(grp) {
                if slot_data.lines.iter().any(|l| l == line) {
                    score += 1;
                }
            }
        }
        if score > 0 && best.as_ref().is_none_or(|(_, best_score)| score > *best_score) {
            best = Some((name.clone(), score));
        }
    }

    best.and_then(|(name, score)| (score >= expectations.len()).then_some(name))
}

fn rune_sockets(
    dicts: &WegameDicts,
    gear: &GearSlot,
    slot_name: &str,
    base_type: Option<&str>,
    assets_dir: Option<&Path>,
) -> CandidateItemText {
    let Some(sockets) = gear.socketed_runes.as_ref().filter(|s| !s.is_empty()) else {
        return CandidateItemText::default();
    };
    let groups = rune_groups_for_slot(slot_name, base_type);
    let mut warnings = Vec::new();
    let socket_tokens: Vec<&str> = sockets
        .iter()
        .map(|s| {
            if s.kind == Some(SocketedRuneKind::Jewel) {
                "J"
            } else {
                "S"
            }
        })
        .collect();
    let mut lines = vec![format!("Sockets: {}", socket_tokens.join(" "))];
    for rune in sockets
        .iter()
        .filter(|r| r.kind != Some(SocketedRuneKind::Jewel))
    {
        if let Some(resolved) = resolve_rune(dicts, rune, &groups, assets_dir) {
            lines.push(format!("Rune: {resolved}"));
        } else {
            lines.push("Rune: None".to_owned());
            warnings.push(format!(
                "{slot_name} 符文/雕像「{}」未在 PoB2 数据中匹配，已按空插槽处理",
                rune.name
            ));
        }
    }
    CandidateItemText {
        text: lines.join("\n"),
        warnings,
    }
}

fn insert_before_implicits(lines: Vec<String>, extra: &[String]) -> Vec<String> {
    if extra.is_empty() {
        return lines;
    }
    if let Some(index) = lines.iter().position(|line| line.starts_with("Implicits:")) {
        let mut out = Vec::with_capacity(lines.len() + extra.len());
        out.extend_from_slice(&lines[..index]);
        out.extend_from_slice(extra);
        out.extend_from_slice(&lines[index..]);
        out
    } else {
        let mut out = lines;
        out.extend_from_slice(extra);
        out
    }
}

fn build_unique_item(
    dicts: &WegameDicts,
    gear: &GearSlot,
    slot_name: &str,
    assets_dir: Option<&Path>,
) -> Option<CandidateItemText> {
    let unique_name = resolve_unique_from_art(dicts, gear.icon.as_deref())
        .or_else(|| resolve_unique_name(dicts, &gear.name))?;
    let entry = dicts.uniques.get(&unique_name)?;
    let mut lines: Vec<String> = entry
        .raw
        .lines()
        .map(|l| l.trim_end_matches('\r'))
        .filter(|line| !line.trim().is_empty())
        .map(str::to_owned)
        .collect();
    if !lines.first().is_some_and(|l| l.starts_with("Rarity:")) {
        lines.insert(0, "Rarity: UNIQUE".to_owned());
    }
    let runes = rune_sockets(dicts, gear, slot_name, Some(&entry.base), assets_dir);
    let extra: Vec<String> = if runes.text.is_empty() {
        Vec::new()
    } else {
        runes.text.lines().map(str::to_owned).collect()
    };
    Some(CandidateItemText {
        text: insert_before_implicits(lines, &extra).join("\n"),
        warnings: runes.warnings,
    })
}

fn build_generic_item(
    dicts: &WegameDicts,
    gear: &GearSlot,
    slot_name: &str,
    assets_dir: Option<&Path>,
) -> CandidateItemText {
    let mut warnings = Vec::new();
    let unique_name = if gear.rarity == ItemRarity::Unique {
        resolve_unique_from_art(dicts, gear.icon.as_deref())
            .or_else(|| resolve_unique_name(dicts, &gear.name))
    } else {
        None
    };
    let dict_slot = dict_slot_from_gear_slot(&gear.slot);
    let base_resolution = resolve_base_name(
        dicts,
        dict_slot,
        gear.base_type.as_deref(),
        unique_name.as_deref(),
        gear.requirements.as_deref().unwrap_or(&[]),
        gear.runic == Some(true),
        None,
    );
    let base_opt = base_resolution
        .as_ref()
        .map(|r| r.name.clone())
        .or_else(|| resolve_jewel_base(dicts, gear.icon.as_deref()));
    let Some(base) = base_opt else {
        let label = gear.base_type.as_deref().unwrap_or(&gear.name);
        warnings.push(format!(
            "{slot_name} 基底「{label}」无法映射到 PoB2 基底，已跳过该装备"
        ));
        return CandidateItemText {
            text: String::new(),
            warnings,
        };
    };

    let base_data = dicts.bases.get(&base);
    let base_implicit = base_data
        .filter(|bd| !bd.implicit.is_empty())
        .map(|bd| expand_range(&bd.implicit));

    let rune_set: HashSet<&str> = gear
        .rune_mods
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .map(String::as_str)
        .collect();
    let implicit_raw = gear.implicit_mods.as_deref().unwrap_or(&[]);
    let enchant_raw = gear.enchant_mods.as_deref().unwrap_or(&[]);
    let all_mods = gear.mods.as_deref().unwrap_or(&[]);

    let explicit_source: Vec<String> = match &gear.explicit_mods {
        None => all_mods.to_vec(),
        Some(exp) => {
            let mut list = exp.clone();
            for line in all_mods {
                if !exp.contains(line)
                    && !implicit_raw.contains(line)
                    && !enchant_raw.contains(line)
                {
                    list.push(line.clone());
                }
            }
            list
        }
    };
    let explicit_filtered: Vec<&str> = explicit_source
        .iter()
        .map(String::as_str)
        .filter(|line| {
            !rune_set.contains(line)
                && !(gear.explicit_mods.is_none() && implicit_raw.iter().any(|i| i == line))
        })
        .collect();
    let explicit = translate_mods_with(&explicit_filtered, assets_dir);

    let mut implicit_input: Vec<String> = Vec::new();
    if let Some(bi) = base_implicit {
        if implicit_raw.is_empty() {
            implicit_input.push(bi);
        }
    }
    implicit_input.extend(implicit_raw.iter().cloned());
    let implicit = translate_mods_with(&implicit_input, assets_dir);

    let raw_implicit_count = implicit.lines.len();
    if base_resolution
        .as_ref()
        .is_some_and(|r| r.confidence == BaseConfidence::Fuzzy)
    {
        warnings.push(format!("槽位 {slot_name} 基底近似匹配为 {base}"));
    }
    let enchant = translate_mods_with(enchant_raw, assets_dir);
    let enchant_lines: Vec<String> = enchant
        .lines
        .into_iter()
        .map(|l| format!("{{enchant}}{l}"))
        .collect();
    let runes = rune_sockets(
        dicts,
        gear,
        slot_name,
        base_data.map(|bd| bd.base_type.as_str()),
        assets_dir,
    );

    warnings.extend(explicit.warnings);
    warnings.extend(implicit.warnings);
    warnings.extend(enchant.warnings);
    warnings.extend(runes.warnings);

    let title = if gear.rarity == ItemRarity::Unique {
        unique_name.as_deref().unwrap_or(&gear.name).to_owned()
    } else if gear.rarity == ItemRarity::Normal {
        base.clone()
    } else if !gear.name.is_empty() {
        gear.name.clone()
    } else {
        base.clone()
    };

    let mut lines = vec![
        format!("Rarity: {}", rarity_label(gear.rarity)),
        title,
        base,
    ];
    if let Some(ilvl) = gear.item_level {
        lines.push(format!("Item Level: {ilvl}"));
    }
    if let Some(q) = quality_of(gear) {
        lines.push(format!("Quality: {q}"));
    }
    if !runes.text.is_empty() {
        lines.extend(runes.text.lines().map(str::to_owned));
    }
    if let Some(lvl) = level_req_of(gear) {
        lines.push(format!("LevelReq: {lvl}"));
    }
    lines.push(format!("Implicits: {raw_implicit_count}"));
    lines.extend(implicit.lines);
    lines.extend(enchant_lines);
    lines.extend(explicit.lines);
    if gear.corrupted {
        lines.push("Corrupted".to_owned());
    }

    CandidateItemText {
        text: lines.join("\n"),
        warnings,
    }
}

pub fn build_gear_item(dicts: &WegameDicts, gear: &GearSlot, slot_name: &str) -> CandidateItemText {
    build_gear_item_with(dicts, gear, slot_name, None)
}

pub fn build_gear_item_with(
    dicts: &WegameDicts,
    gear: &GearSlot,
    slot_name: &str,
    assets_dir: Option<&Path>,
) -> CandidateItemText {
    let explicit_empty = gear.explicit_mods.as_ref().is_none_or(Vec::is_empty);
    if gear.rarity == ItemRarity::Unique
        && explicit_empty
        && !slot_name.starts_with("Flask")
        && !slot_name.starts_with("Charm")
    {
        if let Some(unique) = build_unique_item(dicts, gear, slot_name, assets_dir) {
            return unique;
        }
    }
    build_generic_item(dicts, gear, slot_name, assets_dir)
}

pub fn build_jewel_item(dicts: &WegameDicts, jewel: &TreeJewel) -> CandidateItemText {
    build_jewel_item_with(dicts, jewel, None)
}

pub fn build_jewel_item_with(
    dicts: &WegameDicts,
    jewel: &TreeJewel,
    assets_dir: Option<&Path>,
) -> CandidateItemText {
    let unique_name = if jewel.rarity == Some(3) {
        resolve_unique_from_art(dicts, jewel.icon.as_deref())
            .or_else(|| resolve_unique_name(dicts, &jewel.jewel_name))
    } else {
        None
    };
    let base = unique_name
        .as_deref()
        .and_then(|u| dicts.uniques.get(u).map(|entry| entry.base.clone()))
        .or_else(|| resolve_jewel_base(dicts, jewel.icon.as_deref()));
    let Some(base) = base else {
        return CandidateItemText {
            text: String::new(),
            warnings: vec![format!(
                "珠宝「{}」无法识别基底，已跳过",
                jewel.jewel_name
            )],
        };
    };
    let rarity = if unique_name.is_some() {
        "UNIQUE"
    } else {
        match jewel.rarity {
            Some(2) => "RARE",
            Some(1) => "MAGIC",
            _ => "NORMAL",
        }
    };
    let title = unique_name.as_deref().unwrap_or(&jewel.jewel_name);
    let mods = translate_mods_with(&jewel.mods, assets_dir);
    let mut lines = vec![
        format!("Rarity: {rarity}"),
        title.to_owned(),
        base,
        "Implicits: 0".to_owned(),
    ];
    lines.extend(mods.lines);
    CandidateItemText {
        text: lines.join("\n"),
        warnings: mods.warnings,
    }
}

/// 国服剪贴板珠宝采用与快照珠宝相同的基底字典及词缀翻译。
pub fn parsed_jewel_to_pob_text(item: &ParsedItem) -> CandidateItemText {
    parsed_jewel_to_pob_text_with(item, None, None)
}

pub fn parsed_jewel_to_pob_text_with(
    item: &ParsedItem,
    dicts_opt: Option<&WegameDicts>,
    assets_dir: Option<&Path>,
) -> CandidateItemText {
    let owned_dicts;
    let dicts: &WegameDicts = match dicts_opt {
        Some(d) => d,
        None => match load_wegame_dicts_from(assets_dir) {
            Ok(d) => {
                owned_dicts = d;
                &owned_dicts
            }
            Err(err) => {
                return CandidateItemText {
                    text: String::new(),
                    warnings: vec![err.message],
                };
            }
        },
    };
    let unique_name = if item.rarity == ItemRarity::Unique {
        resolve_unique_name(dicts, &item.name)
    } else {
        None
    };
    let base_name = item.base_type.as_deref().unwrap_or(&item.name);
    let base = unique_name
        .as_deref()
        .and_then(|u| dicts.uniques.get(u).map(|e| e.base.clone()))
        .or_else(|| dicts.base_by_cn.get(base_name).cloned())
        .unwrap_or_else(|| base_name.to_owned());
    if dicts.bases.get(&base).map(|b| b.base_type.as_str()) != Some("Jewel") {
        return CandidateItemText {
            text: String::new(),
            warnings: vec![format!(
                "候选珠宝基底「{base_name}」无法映射到 PoB2 珠宝基底。"
            )],
        };
    }
    let implicit_raw: Vec<&str> = item.implicit_mods.iter().map(|m| m.text.as_str()).collect();
    let explicit_raw: Vec<&str> = item.explicit_mods.iter().map(|m| m.text.as_str()).collect();
    let implicit = translate_mods_with(&implicit_raw, assets_dir);
    let explicit = translate_mods_with(&explicit_raw, assets_dir);
    let mut lines = vec![
        format!("Rarity: {}", rarity_label(item.rarity)),
        unique_name.unwrap_or_else(|| item.name.clone()),
        base,
        format!("Implicits: {}", implicit.lines.len()),
    ];
    lines.extend(implicit.lines);
    lines.extend(explicit.lines);
    if item.corrupted {
        lines.push("Corrupted".to_owned());
    }
    let mut warnings = implicit.warnings;
    warnings.extend(explicit.warnings);
    CandidateItemText {
        text: lines.join("\n"),
        warnings,
    }
}

fn minion_id(name: &str) -> Option<&'static str> {
    match name {
        "灵体：血匪毒蜂" => Some("Metadata/Monsters/PlagueSwarm/BloodDrone"),
        "伙伴：群奔狼人" => Some("Metadata/Monsters/Werewolves/WerewolfPack1"),
        "伙伴：泽廓尔，碾压者" => Some("Metadata/Monsters/Quadrilla/QuadrillaBossMinion2"),
        _ => None,
    }
}

struct SkillGroupXml {
    minions: Vec<(String, &'static str)>,
    xml: String,
    main_active_name: Option<String>,
    source_main_skill: Option<String>,
    matched_desired_main: bool,
    warnings: Vec<String>,
    enabled: bool,
}

fn build_skill_group(
    dicts: &WegameDicts,
    group: &SkillGroup,
    desired_main: Option<&str>,
) -> Option<SkillGroupXml> {
    let mut warnings = Vec::new();
    let mut gems: Vec<(&SkillGem, String, bool)> = Vec::new();
    let group_label = group.label.as_deref().unwrap_or("");
    for gem in &group.gems {
        let Some(resolved) = resolve_gem(
            dicts,
            &gem.name,
            GemContext {
                support: gem.support,
                icon: gem.icon.as_deref(),
                gem_skill_icon: gem.gem_skill_icon.as_deref(),
            },
        ) else {
            warnings.push(format!(
                "技能组「{group_label}」宝石「{}」未匹配到 PoB2 宝石，已忽略",
                gem.name
            ));
            continue;
        };
        gems.push((gem, resolved.name, resolved.produces_active_skill));
    }
    if gems.is_empty() {
        return None;
    }
    if !gems.iter().any(|(_, _, produces_active)| *produces_active) {
        return None;
    }
    let enabled = gems
        .iter()
        .any(|(gem, _, produces_active)| *produces_active && gem.enabled);

    let main_name = group.main_skill.as_deref();
    let mut active_ordinal = 0usize;
    let mut desired_active_skill = 0usize;
    let mut desired_active_name: Option<String> = None;
    let mut matched_desired_main = false;
    let mut group_active_skill = 0usize;
    let mut group_active_name: Option<String> = None;
    let mut first_active_skill = 0usize;
    let mut first_active_name: Option<String> = None;
    let mut gem_xml = Vec::with_capacity(gems.len());
    let mut minions = Vec::new();

    for (gem, name, produces_active) in &gems {
        // 元技能嵌槽内的主动宝石保留实际等级，避免被 support=true 降级为 1 级。
        let level = gem.level.unwrap_or(if gem.support { 1 } else { 20 });
        let quality = gem.quality.unwrap_or(0);
        let attrs = [
            attr("corruptLevel", "0"),
            attr(
                "corrupted",
                if gem.corrupted == Some(true) {
                    "true"
                } else {
                    "nil"
                },
            ),
            attr("count", "1"),
            attr("enableGlobal1", "true"),
            attr("enableGlobal2", "true"),
            attr("enabled", if gem.enabled { "true" } else { "false" }),
            attr("level", level),
            attr("nameSpec", name),
            attr("quality", quality),
        ]
        .join(" ");

        let is_spectre = name == "Summon Spectre";
        let is_companion = name == "Tamed Companion";
        let m_id = minion_id(&gem.name).or_else(|| minion_id(group_label));
        let mut minion_attrs = String::new();
        if is_spectre || is_companion {
            if let Some(id) = m_id {
                minions.push((
                    id.to_owned(),
                    if is_spectre {
                        "Spectre"
                    } else {
                        "BeastCompanion"
                    },
                ));
                minion_attrs = format!(
                    " {} {}",
                    attr("skillMinion", id),
                    attr("skillMinionCalcs", id)
                );
            } else {
                warnings.push(format!(
                    "技能组「{group_label}」未识别召唤灵体/伙伴的怪物类型，PoB2 将使用默认种类"
                ));
            }
        }
        gem_xml.push(format!("<Gem {attrs}{minion_attrs}/>"));

        if *produces_active && gem.enabled {
            active_ordinal += 1;
            if first_active_skill == 0 {
                first_active_skill = active_ordinal;
                first_active_name = Some(name.clone());
            }
            if !gem.support && group_active_skill == 0 && main_name == Some(gem.name.as_str()) {
                group_active_skill = active_ordinal;
                group_active_name = Some(name.clone());
            }
            if let Some(desired) = desired_main {
                if desired_active_skill == 0 && (gem.name == desired || name == desired) {
                    desired_active_skill = active_ordinal;
                    desired_active_name = Some(name.clone());
                    matched_desired_main = true;
                }
            }
        }
    }

    let main_active_skill = if desired_active_skill > 0 {
        desired_active_skill
    } else if group_active_skill > 0 {
        group_active_skill
    } else {
        first_active_skill.max(1)
    };
    let main_active_name = desired_active_name
        .or(group_active_name)
        .or(first_active_name);

    let skill_attrs = [
        attr("enabled", if enabled { "true" } else { "false" }),
        attr("includeInFullDPS", if enabled { "true" } else { "nil" }),
        attr("label", group_label),
        attr("mainActiveSkill", main_active_skill),
        attr("mainActiveSkillCalcs", main_active_skill),
    ]
    .join(" ");

    Some(SkillGroupXml {
        minions,
        xml: format!("<Skill {skill_attrs}>\n{}\n</Skill>", gem_xml.join("\n")),
        main_active_name,
        source_main_skill: group.main_skill.clone(),
        matched_desired_main,
        warnings,
        enabled,
    })
}

pub fn parse_jewel_socket_index(socket_name: &str) -> Option<usize> {
    let trailing_digits: String = socket_name
        .chars()
        .rev()
        .take_while(|c| c.is_ascii_digit())
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    if trailing_digits.is_empty() {
        return socket_name.contains("珠宝插槽").then_some(0);
    }
    trailing_digits.parse::<usize>().ok()
}

struct QuestRegexes {
    ngamahu_str: Regex,
    ngamahu_fire: Regex,
    tasalio_int: Regex,
    tasalio_cold: Regex,
    tawhoa_dex: Regex,
    tawhoa_light: Regex,
    qimah_all_res: Regex,
    qimah_ms: Regex,
    qimah_def: Regex,
    qimah_presence: Regex,
    qimah_cdr: Regex,
    qimah_attr: Regex,
    qimah_xp: Regex,
    tribal_def: Regex,
    tribal_ele_armour: Regex,
    goddess_life: Regex,
    goddess_mana: Regex,
    venom_stun: Regex,
    venom_ailment: Regex,
    venom_mana_regen: Regex,
    medallion_duration: Regex,
    medallion_charges: Regex,
    broken_face: Regex,
}

fn quest_regexes() -> &'static QuestRegexes {
    static RE: OnceLock<QuestRegexes> = OnceLock::new();
    RE.get_or_init(|| QuestRegexes {
        ngamahu_str: Regex::new(r"(?im)(?:^|\n)\+5\s*(?:力量|to Strength)(?:\n|$)").unwrap(),
        ngamahu_fire: Regex::new(r"(?i)火焰抗性\s*\+(?:15|20)%|\+5%\s*to Fire Resistance").unwrap(),
        tasalio_int: Regex::new(r"(?im)(?:^|\n)\+5\s*(?:智慧|to Intelligence)(?:\n|$)").unwrap(),
        tasalio_cold: Regex::new(r"(?i)冰霜抗性\s*\+(?:15|20)%|\+5%\s*to Cold Resistance").unwrap(),
        tawhoa_dex: Regex::new(r"(?im)(?:^|\n)\+5\s*(?:敏捷|to Dexterity)(?:\n|$)").unwrap(),
        tawhoa_light: Regex::new(r"(?i)闪电抗性\s*\+(?:15|20)%|\+5%\s*to Lightning Resistance")
            .unwrap(),
        qimah_all_res: Regex::new(
            r"(?is)所有元素抗性\s*\+5%|\+5%\s*to all Elemental Resistances|(?:火焰抗性\s*\+20%.*冰霜抗性\s*\+20%.*闪电抗性\s*\+20%)",
        )
        .unwrap(),
        qimah_ms: Regex::new(r"(?i)移动速度提高\s*3%|3%\s*increased Movement Speed").unwrap(),
        qimah_def: Regex::new(r"(?i)全局护甲.*15%|15%\s*increased Global Armour").unwrap(),
        qimah_presence: Regex::new(r"(?i)在场.*范围.*20%|20%\s*increased Presence Area Of Effect")
            .unwrap(),
        qimah_cdr: Regex::new(r"(?i)冷却回复速度提高\s*12%|12%\s*increased Cooldown Recovery Rate")
            .unwrap(),
        qimah_attr: Regex::new(r"(?i)\+5\s*(?:全属性|to all Attributes)").unwrap(),
        qimah_xp: Regex::new(r"(?i)经验值获取提高\s*5%|5%\s*increased Experience Gain").unwrap(),
        tribal_def: Regex::new(r"(?i)全局护甲.*30%|30%\s*increased Global Armour").unwrap(),
        tribal_ele_armour: Regex::new(
            r"(?i)15%\s*的?护甲同样作用于元素伤害|Deflection Rating equal to 12%",
        )
        .unwrap(),
        goddess_life: Regex::new(
            r"(?i)药剂的?生命回复提高\s*30%|30%\s*increased Life Recovery from Flasks",
        )
        .unwrap(),
        goddess_mana: Regex::new(
            r"(?i)药剂的?魔力回复提高\s*30%|30%\s*increased Mana Recovery from Flasks",
        )
        .unwrap(),
        venom_stun: Regex::new(
            r"(?i)(?:晕眩|眩晕)阈值提高\s*25%|25%\s*increased Stun Threshold",
        )
        .unwrap(),
        venom_ailment: Regex::new(
            r"(?i)元素异常状态阈值提高\s*30%|30%\s*increased Elemental Ailment Threshold",
        )
        .unwrap(),
        venom_mana_regen: Regex::new(
            r"(?i)魔力(?:回复|再生)速度提高\s*25%|25%\s*increased Mana Regeneration Rate",
        )
        .unwrap(),
        medallion_duration: Regex::new(
            r"(?i)咒符效果(?:的)?持续时间提高\s*30%|30%\s*increased Charm Effect Duration",
        )
        .unwrap(),
        medallion_charges: Regex::new(
            r"(?i)获得的?咒符充能提高\s*30%|30%\s*increased Charm Charges Gained",
        )
        .unwrap(),
        broken_face: Regex::new(
            r"(?im)(?:^|\n)\s*(\d+)\s*(?:个\s*)?(?:Broken Boss Faces?|毁面首领)\s*(?:\n|$)",
        )
        .unwrap(),
    })
}

pub fn wegame_to_pob_xml(detail: &BuildDetail) -> CoreResult<WegameXmlResult> {
    wegame_to_pob_xml_with(detail, None)
}

pub fn wegame_to_pob_xml_with(
    detail: &BuildDetail,
    assets_dir: Option<&Path>,
) -> CoreResult<WegameXmlResult> {
    let dicts = load_wegame_dicts_from(assets_dir)?;
    let mut warnings: Vec<String> = Vec::new();
    if detail
        .official_panel
        .as_ref()
        .is_some_and(|panel| panel.skills_dps.iter().any(|s| s.skill_id.starts_with("player_melee_")))
    {
        warnings.push(
            "官方面板为普通攻击技能估计；PoB2 FullDPS 为已启用技能组的计算总和，不能直接比较。"
                .to_owned(),
        );
    }

    let cls = resolve_class(
        &dicts,
        detail.class_name.as_deref(),
        detail.ascendancy.as_deref(),
    )
    .ok_or_else(|| {
        CoreError::new(
            ErrorCode::UnsupportedOperation,
            format!(
                "无法解析职业「{}」与升华「{}」，请确认国服快照数据完整",
                detail.class_name.as_deref().unwrap_or("未知"),
                detail.ascendancy.as_deref().unwrap_or("无")
            ),
        )
    })?;

    struct PlacedItem {
        id: usize,
        slot_name: String,
        text: String,
    }
    let mut placed: Vec<PlacedItem> = Vec::new();
    let mut next_item_id = 1usize;

    for gear in &detail.gear {
        let Some(slot_name) = slot_name_of(gear) else {
            warnings.push(format!("未知装备槽「{}」，已跳过", gear.slot));
            continue;
        };
        let built = build_gear_item_with(&dicts, gear, &slot_name, assets_dir);
        warnings.extend(built.warnings);
        if built.text.is_empty() {
            continue;
        }
        placed.push(PlacedItem {
            id: next_item_id,
            slot_name: slot_name.clone(),
            text: built.text,
        });
        next_item_id += 1;

        let mut socket_index = 0usize;
        for socket in gear.socketed_runes.as_deref().unwrap_or(&[]) {
            if socket.kind != Some(SocketedRuneKind::Jewel) {
                continue;
            }
            socket_index += 1;
            let base = resolve_jewel_base(&dicts, socket.icon.as_deref())
                .or_else(|| dicts.base_by_cn.get(&socket.name).cloned());
            let Some(base) = base.filter(|b| {
                dicts.bases.get(b).map(|bd| bd.base_type.as_str()) == Some("Jewel")
            }) else {
                warnings.push(format!(
                    "{slot_name} 镶嵌珠宝「{}」无法识别基底",
                    socket.name
                ));
                continue;
            };
            let mods = translate_mods_with(&socket.mods, assets_dir);
            warnings.extend(mods.warnings);
            let mut text_lines = vec![
                format!(
                    "Rarity: {}",
                    rarity_label(socket.rarity.unwrap_or(ItemRarity::Rare))
                ),
                socket.name.clone(),
                base,
                "Implicits: 0".to_owned(),
            ];
            text_lines.extend(mods.lines);
            placed.push(PlacedItem {
                id: next_item_id,
                slot_name: format!("{slot_name} Jewel Socket {socket_index}"),
                text: text_lines.join("\n"),
            });
            next_item_id += 1;
        }
    }

    let mut jewel_sockets: Vec<(usize, i64)> = Vec::new();
    let allocated: HashSet<i64> = detail
        .tree
        .hashes
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .copied()
        .collect();
    for jewel in detail.tree.jewels.as_deref().unwrap_or(&[]) {
        let Some(index) = parse_jewel_socket_index(&jewel.socket_name) else {
            warnings.push(format!("珠宝插槽「{}」无法解析，已跳过", jewel.socket_name));
            continue;
        };
        let Some(&node_id) = dicts.jewel_slots.get(index) else {
            warnings.push(format!(
                "珠宝插槽「{}」超出国服插槽表范围，已跳过",
                jewel.socket_name
            ));
            continue;
        };
        if !allocated.is_empty() && !allocated.contains(&node_id) {
            continue;
        }
        let built = build_jewel_item_with(&dicts, jewel, assets_dir);
        warnings.extend(built.warnings);
        if built.text.is_empty() {
            continue;
        }
        placed.push(PlacedItem {
            id: next_item_id,
            slot_name: format!("Jewel {node_id}"),
            text: built.text,
        });
        jewel_sockets.push((next_item_id, node_id));
        next_item_id += 1;
    }

    let desired_main = detail.main_skill.as_deref();
    let mut skill_groups: Vec<SkillGroupXml> = Vec::new();
    for group in &detail.skills {
        if let Some(built) = build_skill_group(&dicts, group, desired_main) {
            warnings.extend(built.warnings.iter().cloned());
            skill_groups.push(built);
        }
    }
    if skill_groups.is_empty() {
        return Err(CoreError::new(
            ErrorCode::UnsupportedOperation,
            "该角色快照没有可映射到 PoB2 的主动技能宝石，无法进行 DPS 模拟",
        ));
    }
    warnings.push(
        "角色快照可能未记录技能启用/敌人状态和全部战斗配置；PoB2 使用可识别技能及默认条件，不能与官方面板直接等同。"
            .to_owned(),
    );

    let exact_source_index = skill_groups.iter().position(|g| {
        g.enabled && desired_main.is_some() && g.source_main_skill.as_deref() == desired_main
    });
    let embedded_match_index = skill_groups
        .iter()
        .position(|g| g.enabled && g.matched_desired_main);
    let fallback_source_index = skill_groups
        .iter()
        .position(|g| desired_main.is_some() && g.source_main_skill.as_deref() == desired_main);
    let first_enabled_index = skill_groups.iter().position(|g| g.enabled);

    let resolved_main_index = exact_source_index
        .or(embedded_match_index)
        .or(fallback_source_index)
        .or(first_enabled_index)
        .unwrap_or(0);
    let main_socket_group = resolved_main_index + 1;

    if skill_groups
        .get(main_socket_group - 1)
        .or_else(|| skill_groups.first())
        .is_some_and(|chosen| chosen.main_active_name.is_none())
    {
        warnings.push("主技能组未能确定主输出技能，PoB2 可能取首个主动技能".to_owned());
    }

    let mut all_slots: Vec<(String, bool)> = ITEM_SET_SLOTS
        .iter()
        .map(|(n, a)| ((*n).to_owned(), *a))
        .collect();
    for item in &placed {
        if item.slot_name.contains(" Jewel Socket ") {
            all_slots.push((item.slot_name.clone(), false));
        }
    }
    let item_set_slots: Vec<String> = all_slots
        .iter()
        .map(|(slot_name, active)| {
            let id = placed
                .iter()
                .find(|entry| entry.slot_name == *slot_name)
                .map(|entry| entry.id)
                .unwrap_or(0);
            let active_attr = if *active {
                format!(" {}", attr("active", "true"))
            } else {
                String::new()
            };
            format!(
                "<Slot {} {} {}{}/>",
                attr("itemId", id),
                attr("itemPbURL", ""),
                attr("name", slot_name),
                active_attr
            )
        })
        .collect();

    let items_xml = placed
        .iter()
        .map(|entry| {
            format!(
                "<Item {}>\n{}</Item>",
                attr("id", entry.id),
                xml_escape(&entry.text)
            )
        })
        .collect::<Vec<_>>()
        .join("\n");

    let mut hash_list: Vec<i64> = allocated.into_iter().collect();
    hash_list.sort_unstable();
    let hash_str = hash_list
        .iter()
        .map(i64::to_string)
        .collect::<Vec<_>>()
        .join(",");

    let mut str_nodes = Vec::new();
    let mut dex_nodes = Vec::new();
    let mut int_nodes = Vec::new();
    for ov in detail.tree.skill_overrides.as_deref().unwrap_or(&[]) {
        let text = ov.stats.join(" ");
        if text.contains("力量") {
            str_nodes.push(ov.node_id.to_string());
        } else if text.contains("敏捷") {
            dex_nodes.push(ov.node_id.to_string());
        } else if text.contains("智慧") {
            int_nodes.push(ov.node_id.to_string());
        }
    }
    let override_xml = if !str_nodes.is_empty() || !dex_nodes.is_empty() || !int_nodes.is_empty() {
        format!(
            "<Overrides>\n<AttributeOverride {} {} {}/>\n</Overrides>",
            attr("dexNodes", dex_nodes.join(",")),
            attr("intNodes", int_nodes.join(",")),
            attr("strNodes", str_nodes.join(",")),
        )
    } else {
        String::new()
    };

    let sockets_xml = if !jewel_sockets.is_empty() {
        let mut lines = vec!["<Sockets>".to_owned()];
        for (item_id, node_id) in &jewel_sockets {
            lines.push(format!(
                "<Socket {} {}/>",
                attr("itemId", item_id),
                attr("nodeId", node_id)
            ));
        }
        lines.push("</Sockets>".to_owned());
        lines.join("\n")
    } else {
        String::new()
    };

    let spec_attrs = [
        attr("ascendClassId", cls.ascend_class_id),
        attr("ascendancyInternalId", &cls.ascendancy_internal_id),
        attr("classId", cls.class_internal_id),
        attr("classInternalId", cls.class_internal_id),
        attr("masteryEffects", ""),
        attr("nodes", hash_str),
        attr("secondaryAscendClassId", "nil"),
        attr("treeVersion", POE2_TREE_VERSION),
    ]
    .join(" ");

    let build_attrs = [
        attr(
            "ascendClassName",
            cls.ascend_class_name.as_deref().unwrap_or(""),
        ),
        attr("className", &cls.class_name),
        attr("level", detail.level.unwrap_or(100)),
        attr("mainSocketGroup", main_socket_group),
        attr("targetVersion", "0_1"),
        attr("viewMode", "TREE"),
    ]
    .join(" ");

    let q = detail
        .tree
        .quest_stats
        .as_deref()
        .unwrap_or(&[])
        .join("\n");
    let qr = quest_regexes();
    let quest_options: &[(&str, &str, bool)] = &[
        (
            "questAct 4Halls Of The DeadNgamahu's Test",
            "+5 to Strength",
            qr.ngamahu_str.is_match(&q),
        ),
        (
            "questAct 4Halls Of The DeadNgamahu's Test",
            "+5% to Fire Resistance",
            qr.ngamahu_fire.is_match(&q),
        ),
        (
            "questAct 4Halls Of The DeadTasalio's Test",
            "+5 to Intelligence",
            qr.tasalio_int.is_match(&q),
        ),
        (
            "questAct 4Halls Of The DeadTasalio's Test",
            "+5% to Cold Resistance",
            qr.tasalio_cold.is_match(&q),
        ),
        (
            "questAct 4Halls Of The DeadTawhoa's Test",
            "+5 to Dexterity",
            qr.tawhoa_dex.is_match(&q),
        ),
        (
            "questAct 4Halls Of The DeadTawhoa's Test",
            "+5% to Lightning Resistance",
            qr.tawhoa_light.is_match(&q),
        ),
        (
            "questInterlude 2QimahSeven Pillars",
            "+5% to all Elemental Resistances",
            qr.qimah_all_res.is_match(&q),
        ),
        (
            "questInterlude 2QimahSeven Pillars",
            "3% increased Movement Speed",
            qr.qimah_ms.is_match(&q),
        ),
        (
            "questInterlude 2QimahSeven Pillars",
            "15% increased Global Armour, Evasion and Energy Shield",
            qr.qimah_def.is_match(&q),
        ),
        (
            "questInterlude 2QimahSeven Pillars",
            "20% increased Presence Area Of Effect",
            qr.qimah_presence.is_match(&q),
        ),
        (
            "questInterlude 2QimahSeven Pillars",
            "12% increased Cooldown Recovery Rate",
            qr.qimah_cdr.is_match(&q),
        ),
        (
            "questInterlude 2QimahSeven Pillars",
            "+5 to all Attributes",
            qr.qimah_attr.is_match(&q),
        ),
        (
            "questInterlude 2QimahSeven Pillars",
            "5% increased Experience Gain\n\t-5% to all Elemental Resistances\n\t3% reduced Movement Speed\n\t15% reduced Global Armour, Evasion and Energy Shield\n\t20% reduced Presence Area Of Effect\n\t12% reduced Cooldown Recovery Rate\n\t5% reduced Attributes",
            qr.qimah_xp.is_match(&q),
        ),
        (
            "questAct 4Eye of HinekoraTribal Medicine",
            "30% increased Global Armour, Evasion and Energy Shield",
            qr.tribal_def.is_match(&q),
        ),
        (
            "questAct 4Eye of HinekoraTribal Medicine",
            "+15% of Armour also applies to Elemental Damage\n\tGain Deflection Rating equal to 12% of Evasion Rating\n\t12% faster start of Energy Shield Recharge",
            qr.tribal_ele_armour.is_match(&q),
        ),
        (
            "questAct 4Abandoned PrisonGoddess of Justice",
            "30% increased Life Recovery from Flasks",
            qr.goddess_life.is_match(&q),
        ),
        (
            "questAct 4Abandoned PrisonGoddess of Justice",
            "30% increased Mana Recovery from Flasks",
            qr.goddess_mana.is_match(&q),
        ),
        (
            "questAct 3Venom CryptsVenom Draught",
            "25% increased Stun Threshold",
            qr.venom_stun.is_match(&q),
        ),
        (
            "questAct 3Venom CryptsVenom Draught",
            "30% increased Elemental Ailment Threshold",
            qr.venom_ailment.is_match(&q),
        ),
        (
            "questAct 3Venom CryptsVenom Draught",
            "25% increased Mana Regeneration Rate",
            qr.venom_mana_regen.is_match(&q),
        ),
        (
            "questAct 2Valley of the TitansMedallion",
            "30% increased Charm Effect Duration\n\t+1 Charm Slot",
            qr.medallion_duration.is_match(&q),
        ),
        (
            "questAct 2Valley of the TitansMedallion",
            "30% increased Charm Charges Gained\n\t+1 Charm Slot",
            qr.medallion_charges.is_match(&q),
        ),
    ];

    let mut seen_quest_inputs = HashSet::new();
    let mut config_lines: Vec<String> = quest_options
        .iter()
        .filter(|(name, _, selected)| *selected && seen_quest_inputs.insert(*name))
        .map(|(name, value, _)| {
            let escaped = xml_escape(value)
                .replace('\n', "&#10;")
                .replace('\t', "&#9;");
            format!("<Input {} string=\"{escaped}\"/>", attr("name", name))
        })
        .collect();
    if let Some(caps) = qr.broken_face.captures(&q) {
        if let Some(count) = caps.get(1) {
            config_lines.push(format!(
                "<Input name=\"configBossFaceBroken\" number=\"{}\"/>",
                count.as_str()
            ));
        }
    }
    let config_xml = config_lines.join("\n");

    let first_weapon_set = placed
        .iter()
        .any(|item| item.slot_name == "Weapon 1" || item.slot_name == "Weapon 2");
    let second_weapon_set = placed
        .iter()
        .any(|item| item.slot_name == "Weapon 1 Swap" || item.slot_name == "Weapon 2 Swap");
    let active_weapon_set = if !first_weapon_set && second_weapon_set {
        WeaponSet::Set2
    } else {
        WeaponSet::Set1
    };
    let use_second_weapon_set = if active_weapon_set == WeaponSet::Set2 {
        "true"
    } else {
        "false"
    };
    if first_weapon_set && second_weapon_set {
        warnings.push(
            "快照包含双武器组，未提供当前活动组；默认使用第一组，保留第二组装备。".to_owned(),
        );
    }

    let minion_xml: String = skill_groups
        .iter()
        .flat_map(|g| &g.minions)
        .map(|(id, kind)| format!("<{kind} {}/>", attr("id", id)))
        .collect();

    let mut xml_lines: Vec<String> = vec![
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>".to_owned(),
        "<PathOfBuilding2>".to_owned(),
        if minion_xml.is_empty() {
            format!("<Build {build_attrs}/>")
        } else {
            format!("<Build {build_attrs}>{minion_xml}</Build>")
        },
        format!(
            "<Items {} {} {}>",
            attr("activeItemSet", 1),
            attr("showStatDifferences", "true"),
            attr("useSecondWeaponSet", use_second_weapon_set)
        ),
    ];
    if !items_xml.is_empty() {
        xml_lines.push(items_xml);
    }
    xml_lines.push(format!(
        "<ItemSet {} {} {}>",
        attr("id", 1),
        attr("title", "Default"),
        attr("useSecondWeaponSet", use_second_weapon_set)
    ));
    xml_lines.extend(item_set_slots);
    xml_lines.push("</ItemSet>".to_owned());
    xml_lines.push("</Items>".to_owned());
    xml_lines.push(format!(
        "<Skills {} {} {} {}>",
        attr("activeSkillSet", 1),
        attr("defaultGemLevel", "normalMaximum"),
        attr("defaultGemQuality", "0"),
        attr("defaultGemQualityMaximum", "20")
    ));
    xml_lines.push(format!("<SkillSet {}>", attr("id", 1)));
    xml_lines.extend(skill_groups.into_iter().map(|g| g.xml));
    xml_lines.push("</SkillSet>".to_owned());
    xml_lines.push("</Skills>".to_owned());
    xml_lines.push(format!("<Tree {}>", attr("activeSpec", 1)));
    xml_lines.push(format!("<Spec {spec_attrs}>"));
    if !sockets_xml.is_empty() {
        xml_lines.push(sockets_xml);
    }
    if !override_xml.is_empty() {
        xml_lines.push(override_xml);
    }
    xml_lines.push("</Spec>".to_owned());
    xml_lines.push("</Tree>".to_owned());
    xml_lines.push(format!(
        "<Config activeConfigSet=\"1\"><ConfigSet id=\"1\" title=\"Default\">{config_xml}</ConfigSet></Config>"
    ));
    xml_lines.push(format!(
        "<TreeView {} {} {} {} {}/>",
        attr("searchStr", ""),
        attr("showStatDifferences", "true"),
        attr("zoomLevel", 3),
        attr("zoomX", 0),
        attr("zoomY", 0)
    ));
    xml_lines.push("</PathOfBuilding2>".to_owned());

    let mut seen_warn = HashSet::new();
    let unique_warnings: Vec<String> = warnings
        .into_iter()
        .filter(|w| seen_warn.insert(w.clone()))
        .collect();

    Ok(WegameXmlResult {
        xml: xml_lines.join("\n"),
        warnings: unique_warnings,
        active_weapon_set,
    })
}
