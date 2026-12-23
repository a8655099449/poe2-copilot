use std::path::Path;
use std::sync::OnceLock;

use poe2_contracts::{
    GearProperty, GearRequirement, GearSlot, ItemKind, ItemRarity, ItemRequirements, ModKind,
    ParsedItem, ParsedMod, Realm, TradeRealm,
};
use poe2_trade::TradeListing;
use regex::Regex;
use serde_json::{Map, Value};

use super::item_text::{parsed_item_to_pob_text_with, CandidateItemText};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExtractedTradeItem {
    pub gear: GearSlot,
    pub rune_sockets: Option<u32>,
    pub note: Option<String>,
}

fn parse_rarity(raw: Option<&str>, frame_type: Option<i64>) -> ItemRarity {
    if let Some(r) = raw {
        if let Some(parsed) = ItemRarity::parse_lenient(r) {
            return parsed;
        }
    }
    match frame_type {
        Some(0) => ItemRarity::Normal,
        Some(1) => ItemRarity::Magic,
        Some(2) => ItemRarity::Rare,
        Some(3 | 10) => ItemRarity::Unique,
        Some(4) => ItemRarity::Gem,
        Some(5) => ItemRarity::Currency,
        _ => ItemRarity::Normal,
    }
}

fn rarity_label(rarity: ItemRarity) -> &'static str {
    match rarity {
        ItemRarity::Normal => "NORMAL",
        ItemRarity::Magic => "MAGIC",
        ItemRarity::Rare => "RARE",
        ItemRarity::Unique => "UNIQUE",
        _ => "NORMAL",
    }
}

fn string_or_none<'a>(map: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    map.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn piped_bracket_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\[([^\]|]+)\|([^\]]+)\]").expect("valid"))
}

fn bare_bracket_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\[([^\]]+)\]").expect("valid"))
}

/// 官方物品描述带 `[Armour|Armour]` 之类标记，转换为 PoB 可读纯文本。
pub fn sanitize_trade_mod_text(text: &str) -> String {
    let step1 = piped_bracket_re().replace_all(text, "$2");
    bare_bracket_re()
        .replace_all(&step1, "$1")
        .trim()
        .to_owned()
}

pub fn mod_descriptions(value: Option<&Value>) -> Vec<String> {
    let Some(arr) = value.and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in arr {
        let raw_opt = entry.as_str().or_else(|| {
            entry
                .as_object()
                .and_then(|m| m.get("description"))
                .and_then(Value::as_str)
        });
        if let Some(desc) = raw_opt.map(str::trim).filter(|s| !s.is_empty()) {
            let cleaned = sanitize_trade_mod_text(desc);
            if !cleaned.is_empty() {
                out.push(cleaned);
            }
        }
    }
    out
}

fn combined_explicit_mods(item: &Map<String, Value>) -> Vec<String> {
    let mut out = mod_descriptions(item.get("fracturedMods"));
    out.extend(mod_descriptions(item.get("explicitMods")));
    out.extend(mod_descriptions(item.get("desecratedMods")));
    out.extend(mod_descriptions(item.get("craftedMods")));
    out
}

fn extract_properties(item: &Map<String, Value>) -> Vec<GearProperty> {
    let Some(props) = item.get("properties").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for prop in props {
        let Some(obj) = prop.as_object() else {
            continue;
        };
        let Some(name_raw) = obj.get("name").and_then(Value::as_str) else {
            continue;
        };
        let clean_name = sanitize_trade_mod_text(name_raw);
        if clean_name.is_empty() {
            continue;
        }
        let values: Vec<String> = obj
            .get("values")
            .and_then(Value::as_array)
            .map(|vals| {
                vals.iter()
                    .filter_map(|pair| pair.as_array()?.first())
                    .filter_map(|v| {
                        v.as_str()
                            .map(str::to_owned)
                            .or_else(|| v.as_i64().map(|n| n.to_string()))
                    })
                    .map(|v| sanitize_trade_mod_text(&v))
                    .filter(|v| !v.is_empty())
                    .collect()
            })
            .unwrap_or_default();
        out.push(GearProperty {
            name: clean_name,
            values,
        });
    }
    out
}

fn extract_requirements(item: &Map<String, Value>) -> Vec<GearRequirement> {
    let Some(reqs) = item.get("requirements").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for req in reqs {
        let Some(obj) = req.as_object() else {
            continue;
        };
        let Some(name_raw) = obj.get("name").and_then(Value::as_str) else {
            continue;
        };
        let clean_name = sanitize_trade_mod_text(name_raw);
        if clean_name.is_empty() {
            continue;
        }
        let first_val = obj
            .get("values")
            .and_then(Value::as_array)
            .and_then(|vals| vals.first())
            .and_then(Value::as_array)
            .and_then(|pair| pair.first())
            .and_then(|v| {
                v.as_str()
                    .map(str::to_owned)
                    .or_else(|| v.as_i64().map(|n| n.to_string()))
            })
            .map(|s| sanitize_trade_mod_text(&s))
            .unwrap_or_default();
        if !first_val.is_empty() {
            out.push(GearRequirement {
                name: clean_name,
                value: first_val,
            });
        }
    }
    out
}

fn property_value(item: &Map<String, Value>, names: &[&str]) -> Option<String> {
    let props = item.get("properties")?.as_array()?;
    for prop in props {
        let obj = prop.as_object()?;
        let name = obj.get("name").and_then(Value::as_str)?;
        if !names.iter().any(|cand| name.contains(cand)) {
            continue;
        }
        let text = obj
            .get("values")
            .and_then(Value::as_array)
            .and_then(|vals| vals.first())
            .and_then(Value::as_array)
            .and_then(|pair| pair.first())
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())?;
        return Some(text.to_owned());
    }
    None
}

fn requirement_value(item: &Map<String, Value>, names: &[&str]) -> Option<i32> {
    let reqs = item.get("requirements")?.as_array()?;
    for req in reqs {
        let Some(obj) = req.as_object() else {
            continue;
        };
        let Some(name) = obj.get("name").and_then(Value::as_str) else {
            continue;
        };
        if !names.iter().any(|cand| name.contains(cand)) {
            continue;
        }
        let first_val = obj
            .get("values")
            .and_then(Value::as_array)
            .and_then(|vals| vals.first())
            .and_then(Value::as_array)
            .and_then(|pair| pair.first());
        if let Some(v) = first_val {
            if let Some(n) = v.as_i64() {
                return Some(n as i32);
            }
            if let Some(s) = v.as_str() {
                if let Ok(parsed) = s.trim().parse::<i32>() {
                    return Some(parsed);
                }
            }
        }
    }
    None
}

fn parse_quality(item: &Map<String, Value>) -> Option<i32> {
    let text = property_value(item, &["Quality", "品质"])?;
    let digits: String = text.chars().filter(|c| c.is_ascii_digit()).collect();
    (!digits.is_empty()).then(|| digits.parse::<i32>().ok())?
}

fn to_parsed_mods(lines: Vec<String>, kind: ModKind) -> Vec<ParsedMod> {
    lines
        .into_iter()
        .map(|text| ParsedMod {
            text,
            kind,
            value: None,
        })
        .collect()
}

fn build_intl_item_text(item: &Map<String, Value>) -> Option<String> {
    let type_line =
        string_or_none(item, "typeLine").or_else(|| string_or_none(item, "baseType"))?;
    let name = string_or_none(item, "name");
    let frame_type = item.get("frameType").and_then(Value::as_i64);
    let rarity = parse_rarity(string_or_none(item, "rarity"), frame_type);
    let mut lines = vec![format!("Rarity: {}", rarity_label(rarity))];
    if let Some(n) = name.filter(|&n| n != type_line) {
        lines.push(n.to_owned());
    }
    lines.push(type_line.to_owned());
    if let Some(ilvl) = item.get("ilvl").and_then(Value::as_i64) {
        lines.push(format!("Item Level: {ilvl}"));
    }
    if let Some(quality) = parse_quality(item).filter(|&q| q > 0) {
        lines.push(format!("Quality: +{quality}%"));
    }
    lines.push("--------".to_owned());
    let mut implicits = mod_descriptions(item.get("enchantMods"));
    implicits.extend(mod_descriptions(item.get("implicitMods")));
    implicits.extend(mod_descriptions(item.get("runeMods")));
    if !implicits.is_empty() {
        lines.push(format!("Implicits: {}", implicits.len()));
        lines.extend(implicits);
        lines.push("--------".to_owned());
    }
    lines.extend(combined_explicit_mods(item));
    if item.get("corrupted").and_then(Value::as_bool) == Some(true) {
        lines.push("Corrupted".to_owned());
    }
    Some(lines.join("\n"))
}

fn build_cn_parsed_item(item: &Map<String, Value>) -> Option<ParsedItem> {
    let type_line = string_or_none(item, "typeLine")
        .or_else(|| string_or_none(item, "baseType"))?
        .to_owned();
    let name = string_or_none(item, "name")
        .map(str::to_owned)
        .unwrap_or_else(|| type_line.clone());
    let frame_type = item.get("frameType").and_then(Value::as_i64);
    let rarity = parse_rarity(string_or_none(item, "rarity"), frame_type);
    let item_class = item
        .get("properties")
        .and_then(Value::as_array)
        .and_then(|arr| arr.first())
        .and_then(Value::as_object)
        .and_then(|m| string_or_none(m, "name"))
        .map(sanitize_trade_mod_text);

    let mut implicits = to_parsed_mods(mod_descriptions(item.get("enchantMods")), ModKind::Enchant);
    implicits.extend(to_parsed_mods(
        mod_descriptions(item.get("implicitMods")),
        ModKind::Implicit,
    ));
    implicits.extend(to_parsed_mods(
        mod_descriptions(item.get("runeMods")),
        ModKind::Rune,
    ));

    let mut explicits = to_parsed_mods(
        mod_descriptions(item.get("fracturedMods")),
        ModKind::Fractured,
    );
    explicits.extend(to_parsed_mods(
        mod_descriptions(item.get("explicitMods")),
        ModKind::Explicit,
    ));
    explicits.extend(to_parsed_mods(
        mod_descriptions(item.get("desecratedMods")),
        ModKind::Explicit,
    ));
    explicits.extend(to_parsed_mods(
        mod_descriptions(item.get("craftedMods")),
        ModKind::Crafted,
    ));

    Some(ParsedItem {
        realm: Realm::Cn,
        kind: ItemKind::Equipment,
        item_class,
        name,
        base_type: Some(type_line),
        rarity,
        item_level: item.get("ilvl").and_then(Value::as_i64).map(|n| n as i32),
        quality: parse_quality(item),
        requirements: Some(ItemRequirements {
            level: requirement_value(item, &["Level", "等级"]),
            strength: requirement_value(item, &["Strength", "力量"]),
            dexterity: requirement_value(item, &["Dexterity", "敏捷"]),
            intelligence: requirement_value(item, &["Intelligence", "智慧", "智力"]),
        }),
        sockets: Vec::new(),
        runes: Vec::new(),
        soul_cores: Vec::new(),
        corrupted: item.get("corrupted").and_then(Value::as_bool) == Some(true),
        implicit_mods: implicits,
        explicit_mods: explicits,
        flavour_text: None,
        waystone: None,
        gem: None,
        raw_text: None,
    })
}

/// 将官方市集挂单提取为标准 `GearSlot`（不带残留旧 `mods`，便于直接送入 `UpgradePlan` 或换装预览）。
pub fn extract_trade_listing_item(listing: &TradeListing, slot: &str) -> Option<ExtractedTradeItem> {
    let item = &listing.item;
    let base_type = string_or_none(item, "baseType")
        .or_else(|| string_or_none(item, "typeLine"))
        .map(sanitize_trade_mod_text)?;
    let raw_name = string_or_none(item, "name").map(sanitize_trade_mod_text);
    let name = raw_name
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| base_type.clone());
    let frame_type = item.get("frameType").and_then(Value::as_i64);
    let rarity = parse_rarity(string_or_none(item, "rarity"), frame_type);

    let implicit_mods = mod_descriptions(item.get("implicitMods"));
    let enchant_mods = mod_descriptions(item.get("enchantMods"));
    let rune_mods = mod_descriptions(item.get("runeMods"));
    let explicit_mods = combined_explicit_mods(item);
    let properties = extract_properties(item);
    let requirements = extract_requirements(item);
    let rune_sockets = item
        .get("sockets")
        .and_then(Value::as_array)
        .map(|arr| arr.len() as u32)
        .filter(|&n| n > 0);
    let note = string_or_none(item, "note").map(str::to_owned);
    let icon = string_or_none(item, "icon").map(str::to_owned);
    let flavour_text = item
        .get("flavourText")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join("\n")
        })
        .filter(|s| !s.is_empty());

    let gear = GearSlot {
        slot: slot.to_owned(),
        raw_text: None,
        name,
        base_type: Some(base_type),
        rarity,
        item_level: item.get("ilvl").and_then(Value::as_i64).map(|n| n as i32),
        corrupted: item.get("corrupted").and_then(Value::as_bool) == Some(true),
        slot_index: None,
        foil: (frame_type == Some(10)).then_some(true),
        mods: None,
        runic: (!rune_mods.is_empty()).then_some(true),
        rune_mods: (!rune_mods.is_empty()).then_some(rune_mods),
        icon,
        properties: (!properties.is_empty()).then_some(properties),
        requirements: (!requirements.is_empty()).then_some(requirements),
        implicit_mods: (!implicit_mods.is_empty()).then_some(implicit_mods),
        enchant_mods: (!enchant_mods.is_empty()).then_some(enchant_mods),
        explicit_mods: (!explicit_mods.is_empty()).then_some(explicit_mods),
        flavour_text,
        socketed_runes: None,
    };

    Some(ExtractedTradeItem {
        gear,
        rune_sockets,
        note,
    })
}

fn short_id(id: &str) -> String {
    id.chars().take(8).collect()
}

/// 把市集挂单物品转为可送进 PoB2 `diff_item` 的英文物品文本。
pub fn trade_listing_to_pob_text(
    listing: &TradeListing,
    realm: TradeRealm,
    slot: &str,
) -> CandidateItemText {
    trade_listing_to_pob_text_with(listing, realm, slot, None)
}

pub fn trade_listing_to_pob_text_with(
    listing: &TradeListing,
    realm: TradeRealm,
    slot: &str,
    assets_dir: Option<&Path>,
) -> CandidateItemText {
    if realm == TradeRealm::Intl || realm == TradeRealm::Tw {
        if realm == TradeRealm::Tw {
            let serialized = serde_json::to_string(&listing.item).unwrap_or_default();
            if serialized
                .chars()
                .any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c))
            {
                return CandidateItemText {
                    text: String::new(),
                    warnings: vec![
                        "台服挂单为繁体中文，当前引擎词库仅保证国服简体映射，已跳过以避免误算。"
                            .to_owned(),
                    ],
                };
            }
        }
        return match build_intl_item_text(&listing.item) {
            Some(text) => CandidateItemText {
                text,
                warnings: Vec::new(),
            },
            None => CandidateItemText {
                text: String::new(),
                warnings: vec![format!("挂单 {} 缺少物品名称，已跳过", short_id(&listing.id))],
            },
        };
    }

    let Some(parsed) = build_cn_parsed_item(&listing.item) else {
        return CandidateItemText {
            text: String::new(),
            warnings: vec![format!("挂单 {} 缺少物品名称，已跳过", short_id(&listing.id))],
        };
    };
    parsed_item_to_pob_text_with(&parsed, slot, None, assets_dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn mod_descriptions_parses_both_plain_string_arrays_and_description_objects() {
        let plain = json!(["+90 最大生命", "[Armour|护甲值]提高 42%"]);
        assert_eq!(
            mod_descriptions(Some(&plain)),
            vec!["+90 最大生命".to_owned(), "护甲值提高 42%".to_owned()]
        );

        let objs = json!([{"description": "+32% 火焰抗性"}, {"description": ""}]);
        assert_eq!(
            mod_descriptions(Some(&objs)),
            vec!["+32% 火焰抗性".to_owned()]
        );
    }

    #[test]
    fn extract_trade_listing_item_builds_clean_gear_slot_with_all_mod_groups() {
        let mut item = Map::new();
        item.insert("name".to_owned(), json!("末日之踏"));
        item.insert("typeLine".to_owned(), json!("专家羽饰胫甲"));
        item.insert("rarity".to_owned(), json!("Rare"));
        item.insert("ilvl".to_owned(), json!(81));
        item.insert("corrupted".to_owned(), json!(false));
        item.insert("implicitMods".to_owned(), json!(["+12% 闪电抗性"]));
        item.insert("fracturedMods".to_owned(), json!(["移动速度提高 30%"]));
        item.insert(
            "explicitMods".to_owned(),
            json!(["+115 最大生命", "+35% 混沌抗性"]),
        );
        item.insert("runeMods".to_owned(), json!(["+12% 火焰抗性"]));
        item.insert("sockets".to_owned(), json!([{"group": 0}, {"group": 0}]));
        let listing = TradeListing {
            id: "listing_01".to_owned(),
            item,
            price: None,
            seller_online: true,
            seller_account: Some(" ExileSeller#1234 ".to_owned()),
            seller_character: Some("雷暴猎手".to_owned()),
        };

        let extracted = extract_trade_listing_item(&listing, "Boots").expect("extracted");
        assert_eq!(extracted.rune_sockets, Some(2));
        assert_eq!(extracted.gear.slot, "Boots");
        assert_eq!(extracted.gear.name, "末日之踏");
        assert_eq!(extracted.gear.base_type.as_deref(), Some("专家羽饰胫甲"));
        assert_eq!(extracted.gear.mods, None);
        assert_eq!(
            extracted.gear.explicit_mods,
            Some(vec![
                "移动速度提高 30%".to_owned(),
                "+115 最大生命".to_owned(),
                "+35% 混沌抗性".to_owned(),
            ])
        );
        assert_eq!(
            extracted.gear.rune_mods,
            Some(vec!["+12% 火焰抗性".to_owned()])
        );
    }
}
