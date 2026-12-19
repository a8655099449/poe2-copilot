use std::path::Path;
use std::sync::OnceLock;

use poe2_contracts::{GearRequirement, ItemKind, ItemRarity, ParsedItem};
use regex::Regex;

use super::wegame_dict::{
    load_wegame_dicts_from, resolve_base_name, resolve_unique_name, BaseConfidence, WegameDicts,
};
use super::wegame_mods::translate_mods_with;

fn engine_slot_to_dict_slot(engine_slot: &str) -> Option<&'static str> {
    match engine_slot {
        "Helmet" => Some("Helm"),
        "Body Armour" => Some("BodyArmour"),
        "Gloves" => Some("Gloves"),
        "Boots" => Some("Boots"),
        "Belt" => Some("Belt"),
        "Amulet" => Some("Amulet"),
        "Ring 1" | "Ring 2" | "Ring 3" => Some("Ring"),
        "Weapon 1" | "Weapon 1 Swap" => Some("Weapon"),
        "Weapon 2" | "Weapon 2 Swap" => Some("Offhand"),
        "Arm 1" => Some("IncursionArmLeft"),
        "Arm 2" => Some("IncursionArmRight"),
        "Leg 1" => Some("IncursionLegLeft"),
        "Leg 2" => Some("IncursionLegRight"),
        "Flask 1" | "Flask 2" => Some("Flask"),
        "Charm 1" | "Charm 2" | "Charm 3" => Some("Charm"),
        _ => None,
    }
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

fn range_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\((\d+)-(\d+)\)").expect("valid"))
}

pub fn expand_range(text: &str) -> String {
    range_re().replace_all(text, "$2").into_owned()
}

fn requirement_list(item: &ParsedItem) -> Vec<GearRequirement> {
    let Some(ref req) = item.requirements else {
        return Vec::new();
    };
    let mut list = Vec::new();
    if let Some(v) = req.level {
        list.push(GearRequirement {
            name: "等级".to_owned(),
            value: v.to_string(),
        });
    }
    if let Some(v) = req.strength {
        list.push(GearRequirement {
            name: "力量".to_owned(),
            value: v.to_string(),
        });
    }
    if let Some(v) = req.dexterity {
        list.push(GearRequirement {
            name: "敏捷".to_owned(),
            value: v.to_string(),
        });
    }
    if let Some(v) = req.intelligence {
        list.push(GearRequirement {
            name: "智慧".to_owned(),
            value: v.to_string(),
        });
    }
    list
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CandidateItemText {
    pub text: String,
    pub warnings: Vec<String>,
}

fn item_kind_str(kind: ItemKind) -> &'static str {
    match kind {
        ItemKind::Equipment => "equipment",
        ItemKind::Waystone => "waystone",
        ItemKind::Gem => "gem",
        ItemKind::Currency => "currency",
        ItemKind::Unknown => "unknown",
    }
}

/// 将国服剪贴板解析出的候选装备转换为 PoB2 可解析的英文物品文本。
pub fn parsed_item_to_pob_text(item: &ParsedItem, engine_slot: &str) -> CandidateItemText {
    parsed_item_to_pob_text_with(item, engine_slot, None, None)
}

pub fn parsed_item_to_pob_text_with(
    item: &ParsedItem,
    engine_slot: &str,
    dicts_opt: Option<&WegameDicts>,
    assets_dir: Option<&Path>,
) -> CandidateItemText {
    let mut warnings = Vec::new();
    if item.kind != ItemKind::Equipment {
        warnings.push(format!(
            "「{}」不是可换装装备（kind={}），无法进行换装模拟。",
            item.name,
            item_kind_str(item.kind)
        ));
        return CandidateItemText {
            text: String::new(),
            warnings,
        };
    }
    let Some(dict_slot) = engine_slot_to_dict_slot(engine_slot) else {
        warnings.push(format!("槽位「{engine_slot}」不支持换装模拟。"));
        return CandidateItemText {
            text: String::new(),
            warnings,
        };
    };

    let owned_dicts;
    let dicts: &WegameDicts = match dicts_opt {
        Some(d) => d,
        None => match load_wegame_dicts_from(assets_dir) {
            Ok(d) => {
                owned_dicts = d;
                &owned_dicts
            }
            Err(err) => {
                warnings.push(err.message);
                return CandidateItemText {
                    text: String::new(),
                    warnings,
                };
            }
        },
    };

    let unique_name = if item.rarity == ItemRarity::Unique {
        resolve_unique_name(dicts, &item.name)
    } else {
        None
    };
    let base_resolution = resolve_base_name(
        dicts,
        dict_slot,
        item.base_type.as_deref(),
        unique_name.as_deref(),
        &requirement_list(item),
        false,
        item.item_class.as_deref(),
    );
    let Some(resolution) = base_resolution else {
        let label = item.base_type.as_deref().unwrap_or(&item.name);
        warnings.push(format!(
            "候选装备基底「{label}」无法映射到 PoB2 基底，已终止模拟。"
        ));
        return CandidateItemText {
            text: String::new(),
            warnings,
        };
    };
    if resolution.confidence == BaseConfidence::Fuzzy {
        warnings.push(format!(
            "候选装备基底按属性近似匹配为 {}，结果可能与游戏内完全一致有所偏差。",
            resolution.name
        ));
    }
    let base = resolution.name;

    let base_data = dicts.bases.get(&base);
    let mut implicit_input: Vec<String> = Vec::new();
    if let Some(bd) = base_data {
        if !bd.implicit.is_empty() && item.implicit_mods.is_empty() {
            implicit_input.push(expand_range(&bd.implicit));
        }
    }
    implicit_input.extend(item.implicit_mods.iter().map(|m| m.text.clone()));
    let implicit = translate_mods_with(&implicit_input, assets_dir);
    let mut implicit_lines: Vec<String> = Vec::new();
    for line in implicit.lines {
        if !implicit_lines.contains(&line) {
            implicit_lines.push(line);
        }
    }
    let explicit_raw: Vec<&str> = item.explicit_mods.iter().map(|m| m.text.as_str()).collect();
    let explicit = translate_mods_with(&explicit_raw, assets_dir);
    warnings.extend(implicit.warnings);
    warnings.extend(explicit.warnings);

    let rarity = rarity_label(item.rarity);
    let title = unique_name.as_deref().unwrap_or(&item.name);
    let mut lines = vec![format!("Rarity: {rarity}"), title.to_owned(), base];
    if let Some(ilvl) = item.item_level {
        lines.push(format!("Item Level: {ilvl}"));
    }
    if let Some(q) = item.quality.filter(|&q| q > 0) {
        lines.push(format!("Quality: {q}"));
    }
    if !item.sockets.is_empty() {
        lines.push(format!("Sockets: {}", item.sockets.join(" ")));
    }
    if !item.runes.is_empty() {
        warnings.push(format!(
            "候选装备上的符文/雕像「{}」暂未还原为 PoB2 物品文本，差异不含符文词缀。",
            item.runes.join("、")
        ));
    }
    if let Some(lvl) = item.requirements.as_ref().and_then(|r| r.level) {
        lines.push(format!("LevelReq: {lvl}"));
    }
    lines.push(format!("Implicits: {}", implicit_lines.len()));
    lines.extend(implicit_lines);
    lines.extend(explicit.lines);
    if item.corrupted {
        lines.push("Corrupted".to_owned());
    }

    CandidateItemText {
        text: lines.join("\n"),
        warnings,
    }
}
