use std::path::Path;
use std::sync::OnceLock;

use poe2_contracts::{ItemKind, ItemRarity, ItemRequirements, ModKind, ParsedItem, ParsedMod, Realm, TradeRealm};
use poe2_trade::TradeListing;
use regex::Regex;
use serde_json::{Map, Value};

use super::item_text::{parsed_item_to_pob_text_with, CandidateItemText};

fn parse_rarity(raw: Option<&str>) -> ItemRarity {
    match raw.unwrap_or("normal").to_ascii_lowercase().as_str() {
        "normal" => ItemRarity::Normal,
        "magic" => ItemRarity::Magic,
        "rare" => ItemRarity::Rare,
        "unique" => ItemRarity::Unique,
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
    map.get(key).and_then(Value::as_str).filter(|s| !s.is_empty())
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

fn mod_descriptions(value: Option<&Value>) -> Vec<String> {
    let Some(arr) = value.and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in arr {
        if let Some(desc) = entry
            .as_object()
            .and_then(|m| m.get("description"))
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            out.push(sanitize_trade_mod_text(desc));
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
    let type_line = string_or_none(item, "typeLine").or_else(|| string_or_none(item, "baseType"))?;
    let name = string_or_none(item, "name");
    let rarity = parse_rarity(string_or_none(item, "rarity"));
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
    let implicits = mod_descriptions(item.get("implicitMods"));
    if !implicits.is_empty() {
        lines.push(format!("Implicits: {}", implicits.len()));
        lines.extend(implicits);
        lines.push("--------".to_owned());
    }
    lines.extend(mod_descriptions(item.get("explicitMods")));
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
    let rarity = parse_rarity(string_or_none(item, "rarity"));
    let item_class = item
        .get("properties")
        .and_then(Value::as_array)
        .and_then(|arr| arr.first())
        .and_then(Value::as_object)
        .and_then(|m| string_or_none(m, "name"))
        .map(str::to_owned);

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
        implicit_mods: to_parsed_mods(mod_descriptions(item.get("implicitMods")), ModKind::Implicit),
        explicit_mods: to_parsed_mods(mod_descriptions(item.get("explicitMods")), ModKind::Explicit),
        flavour_text: None,
        waystone: None,
        gem: None,
        raw_text: None,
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
