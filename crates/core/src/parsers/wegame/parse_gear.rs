use std::sync::OnceLock;

use poe2_contracts::{
    GearProperty, GearRequirement, GearSlot, ItemRarity, SocketedRune, SocketedRuneKind,
};
use regex::Regex;
use serde_json::{Map, Value};

use super::raw_fields::{as_array, as_record, read_int_i32, read_string};
use super::richtext::{clean_flavour_text, clean_mod_text, strip_rich_text};

fn map_rarity(frame_type_id: Option<&str>) -> ItemRarity {
    let Some(raw) = frame_type_id else {
        return ItemRarity::Unknown;
    };
    ItemRarity::parse_lenient(raw).unwrap_or(ItemRarity::Unknown)
}

fn collect_mods(value: Option<&Value>) -> Vec<String> {
    let mut result: Vec<String> = Vec::new();
    for entry in as_array(value) {
        if let Some(text) = clean_mod_text(entry) {
            if !result.contains(&text) {
                result.push(text);
            }
        }
    }
    result
}

fn dedup_strings<I: IntoIterator<Item = String>>(iter: I) -> Vec<String> {
    let mut out = Vec::new();
    for item in iter {
        if !out.contains(&item) {
            out.push(item);
        }
    }
    out
}

fn read_value_tuples(raw: Option<&Value>) -> Vec<String> {
    let mut out = Vec::new();
    for entry in as_array(raw) {
        let first = match entry {
            Value::Array(arr) => arr.first().and_then(Value::as_str),
            Value::String(s) => Some(s.as_str()),
            _ => None,
        };
        if let Some(s) = first {
            let text = strip_rich_text(s);
            if !text.is_empty() {
                out.push(text);
            }
        }
    }
    out
}

fn fill_placeholders(template: &str, values: &[String]) -> String {
    static PLACEHOLDER_RE: OnceLock<Regex> = OnceLock::new();
    let re = PLACEHOLDER_RE
        .get_or_init(|| Regex::new(r"\{(\d+)\}").expect("valid placeholder regex"));
    re.replace_all(template, |caps: &regex::Captures<'_>| {
        let token = caps.get(0).map_or("", |m| m.as_str());
        let Some(idx) = caps.get(1).and_then(|m| m.as_str().parse::<usize>().ok()) else {
            return token.to_owned();
        };
        values
            .get(idx)
            .cloned()
            .unwrap_or_else(|| token.to_owned())
    })
    .into_owned()
}

fn parse_properties(raw: Option<&Value>) -> Vec<GearProperty> {
    let mut result = Vec::new();
    for entry in as_array(raw) {
        let Some(node) = as_record(Some(entry)) else {
            continue;
        };
        let Some(raw_name) = read_string(Some(node), "name") else {
            continue;
        };
        let name = strip_rich_text(&raw_name);
        if name.is_empty() {
            continue;
        }
        let values = read_value_tuples(node.get("values"));
        if name.contains("{0}") {
            result.push(GearProperty {
                name: fill_placeholders(&name, &values),
                values: Vec::new(),
            });
            continue;
        }
        if values.is_empty() && read_int_i32(Some(node), "type") != Some(109) {
            continue;
        }
        result.push(GearProperty { name, values });
    }
    result
}

fn parse_requirements(raw: Option<&Value>) -> Vec<GearRequirement> {
    let mut result = Vec::new();
    for entry in as_array(raw) {
        let Some(node) = as_record(Some(entry)) else {
            continue;
        };
        let Some(raw_name) = read_string(Some(node), "name") else {
            continue;
        };
        let name = strip_rich_text(&raw_name);
        let values = read_value_tuples(node.get("values"));
        let Some(value) = values.into_iter().next() else {
            continue;
        };
        if !name.is_empty() {
            result.push(GearRequirement { name, value });
        }
    }
    result
}

fn parse_socketed_items(raw: Option<&Value>) -> Vec<SocketedRune> {
    let mut result = Vec::new();
    for entry in as_array(raw) {
        let Some(node) = as_record(Some(entry)) else {
            continue;
        };
        let frame_type = read_string(Some(node), "frameTypeId").map(|s| s.to_ascii_lowercase());
        if frame_type.as_deref() == Some("gem") || read_int_i32(Some(node), "frameType") == Some(4)
        {
            continue;
        }
        let is_jewel = matches!(
            frame_type.as_deref(),
            Some("normal" | "magic" | "rare" | "unique")
        );
        let name = node
            .get("typeLine")
            .and_then(clean_mod_text)
            .or_else(|| node.get("baseType").and_then(clean_mod_text));
        let Some(name) = name else {
            continue;
        };
        let mods = dedup_strings(
            collect_mods(node.get("explicitMods"))
                .into_iter()
                .chain(collect_mods(node.get("bondedMods"))),
        );
        result.push(SocketedRune {
            kind: Some(if is_jewel {
                SocketedRuneKind::Jewel
            } else {
                SocketedRuneKind::Augment
            }),
            rarity: if is_jewel {
                Some(map_rarity(frame_type.as_deref()))
            } else {
                None
            },
            name,
            icon: read_string(Some(node), "icon"),
            mods,
        });
    }
    result
}

pub fn parse_gear_record(node: &Map<String, Value>) -> Option<GearSlot> {
    let slot = read_string(Some(node), "inventoryId")?;
    let raw_rarity = read_string(Some(node), "frameTypeId");
    let runic = raw_rarity
        .as_deref()
        .is_some_and(|v| v.to_ascii_lowercase().starts_with("runic"));
    let foil = raw_rarity
        .as_deref()
        .is_some_and(|v| v.eq_ignore_ascii_case("foil"));
    let base_type = read_string(Some(node), "baseType");
    let name = read_string(Some(node), "name")
        .or_else(|| read_string(Some(node), "typeLine"))
        .or_else(|| base_type.clone())
        .unwrap_or_else(|| slot.clone());

    let implicit_mods = collect_mods(node.get("implicitMods"));
    let explicit_mods = collect_mods(node.get("explicitMods"));
    let enchant_mods = collect_mods(node.get("enchantMods"));
    let rune_mods = dedup_strings(
        collect_mods(node.get("runeMods"))
            .into_iter()
            .chain(collect_mods(node.get("bondedMods"))),
    );
    let utility_mods = collect_mods(node.get("utilityMods"));
    let mods = dedup_strings(
        implicit_mods
            .iter()
            .cloned()
            .chain(explicit_mods.iter().cloned())
            .chain(enchant_mods.iter().cloned())
            .chain(rune_mods.iter().cloned())
            .chain(utility_mods.iter().cloned()),
    );

    let mut properties = parse_properties(node.get("properties"));
    let is_charm_base = base_type
        .as_deref()
        .is_some_and(|b| b.ends_with("咒符") || b.ends_with("Charm"));
    if !raw_rarity
        .as_deref()
        .is_some_and(|r| r.eq_ignore_ascii_case("gem"))
        && is_charm_base
        && !utility_mods.is_empty()
    {
        properties.push(GearProperty {
            name: "基础效果".to_owned(),
            values: utility_mods,
        });
    }

    let requirements = parse_requirements(node.get("requirements"));
    let socketed_runes = parse_socketed_items(node.get("socketedItems"));
    let flavour_text = clean_flavour_text(node.get("flavourText"));
    let slot_index = read_int_i32(Some(node), "x");
    let icon = read_string(Some(node), "icon");

    Some(GearSlot {
        slot,
        raw_text: None,
        name,
        base_type,
        rarity: map_rarity(raw_rarity.as_deref()),
        item_level: read_int_i32(Some(node), "ilvl"),
        corrupted: node.get("corrupted").and_then(Value::as_bool) == Some(true),
        slot_index,
        foil: foil.then_some(true),
        mods: (!mods.is_empty()).then_some(mods),
        runic: runic.then_some(true),
        rune_mods: (!rune_mods.is_empty()).then_some(rune_mods),
        icon,
        properties: (!properties.is_empty()).then_some(properties),
        requirements: (!requirements.is_empty()).then_some(requirements),
        implicit_mods: (!implicit_mods.is_empty()).then_some(implicit_mods),
        enchant_mods: (!enchant_mods.is_empty()).then_some(enchant_mods),
        explicit_mods: (!explicit_mods.is_empty()).then_some(explicit_mods),
        flavour_text,
        socketed_runes: (!socketed_runes.is_empty()).then_some(socketed_runes),
    })
}

pub fn parse_gear(raw: &Value) -> Option<GearSlot> {
    parse_gear_record(as_record(Some(raw))?)
}

pub fn parse_gear_list(raw: Option<&Value>) -> Vec<GearSlot> {
    as_array(raw)
        .into_iter()
        .filter_map(parse_gear)
        .collect()
}
