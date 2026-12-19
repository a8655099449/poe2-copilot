use poe2_contracts::{TreeJewel, TreeSkillOverride, TreeSummary};
use serde_json::Value;

use super::raw_fields::{as_array, as_record, read_int_i32, read_string, v8_ordered_entries};
use super::richtext::strip_rich_text;

fn parse_jewel_entries(raw: Option<&Value>) -> Vec<Value> {
    let Some(val) = raw else {
        return Vec::new();
    };
    let parsed_storage: Value;
    let target: &Value = match val {
        Value::String(text) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                return Vec::new();
            }
            match serde_json::from_str::<Value>(trimmed) {
                Ok(v) => {
                    parsed_storage = v;
                    &parsed_storage
                }
                Err(_) => return Vec::new(),
            }
        }
        other => other,
    };

    match target {
        Value::Array(arr) => arr.clone(),
        Value::Object(map) => v8_ordered_entries(map)
            .into_iter()
            .map(|(_, v)| v.clone())
            .collect(),
        _ => Vec::new(),
    }
}

fn parse_jewels(jewels_root: Option<&Value>, tree_node_jewel_data: Option<&Value>) -> Vec<TreeJewel> {
    let raw_data = as_record(jewels_root)
        .and_then(|r| r.get("jewel_data"))
        .or(tree_node_jewel_data);
    let entries = parse_jewel_entries(raw_data);
    let mut jewels = Vec::new();

    for entry in &entries {
        let Some(record) = as_record(Some(entry)) else {
            continue;
        };
        let socket_name =
            read_string(Some(record), "socket_name").unwrap_or_else(|| "珠宝插槽".to_owned());
        let jewel_node = as_record(record.get("jewel"));
        let jewel_name = read_string(jewel_node, "display_name")
            .or_else(|| read_string(jewel_node, "name"))
            .unwrap_or_else(|| "未知珠宝".to_owned());

        let mut mods = Vec::new();
        for desc in as_array(jewel_node.and_then(|j| j.get("mod_descriptions"))) {
            let Some(desc_rec) = as_record(Some(desc)) else {
                continue;
            };
            for line in as_array(desc_rec.get("values")) {
                if let Some(raw_line) = line.as_str() {
                    let cleaned = strip_rich_text(raw_line);
                    if !cleaned.is_empty() && !mods.contains(&cleaned) {
                        mods.push(cleaned);
                    }
                }
            }
        }

        let icon = read_string(jewel_node, "icon");
        let rarity = read_int_i32(jewel_node, "rarity");

        jewels.push(TreeJewel {
            socket_name,
            item: None,
            jewel_name,
            mods,
            icon,
            rarity,
        });
    }

    jewels
}

fn parse_hashes(raw: Option<&Value>) -> Vec<i64> {
    let Some(arr) = raw.and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        if let Some(n) = item.as_i64() {
            out.push(n);
        } else if let Some(f) = item.as_f64() {
            if f.is_finite() && f.fract() == 0.0 {
                out.push(f as i64);
            }
        }
    }
    out
}

fn parse_skill_overrides(raw: Option<&Value>) -> Vec<TreeSkillOverride> {
    let Some(record) = as_record(raw) else {
        return Vec::new();
    };
    let mut result = Vec::new();
    for (key, value) in v8_ordered_entries(record) {
        let Ok(node_id) = key.parse::<i64>() else {
            continue;
        };
        let node = as_record(Some(value));
        let name = read_string(node, "name").map(|s| strip_rich_text(&s));
        let mut stats = Vec::new();
        for stat in as_array(node.and_then(|n| n.get("stats"))) {
            if let Some(s) = stat.as_str() {
                let cleaned = strip_rich_text(s);
                if !cleaned.is_empty() {
                    stats.push(cleaned);
                }
            }
        }
        result.push(TreeSkillOverride {
            node_id,
            name,
            stats,
        });
    }
    result
}

fn parse_quest_stats(raw: Option<&Value>) -> Vec<String> {
    let mut result = Vec::new();
    for entry in as_array(raw) {
        if let Some(s) = entry.as_str() {
            let cleaned = strip_rich_text(s);
            if !cleaned.is_empty() {
                result.push(cleaned);
            }
        }
    }
    result
}

pub fn parse_tree(
    talent_tree_root: Option<&Value>,
    jewels_root: Option<&Value>,
) -> (TreeSummary, u64) {
    let tree_node = as_record(as_record(talent_tree_root).and_then(|r| r.get("talent_tree")));
    let hashes = parse_hashes(tree_node.and_then(|t| t.get("hashes")));
    let jewels = parse_jewels(jewels_root, tree_node.and_then(|t| t.get("jewel_data")));
    let skill_overrides = parse_skill_overrides(tree_node.and_then(|t| t.get("skill_overrides")));
    let quest_stats = parse_quest_stats(tree_node.and_then(|t| t.get("quest_stats")));
    let specialisation_count = as_record(tree_node.and_then(|t| t.get("specialisations")))
        .map_or(0u64, |m| m.len() as u64);

    let allocated_node_count = if tree_node.is_some() {
        Some(hashes.len() as i64)
    } else {
        None
    };

    let summary = TreeSummary {
        allocated_node_count,
        keystone_count: None,
        mastery_effect_count: None,
        hashes: Some(hashes),
        weapon_set1_hashes: None,
        weapon_set2_hashes: None,
        jewel_count: Some(jewels.len() as u64),
        jewels: Some(jewels),
        skill_overrides: Some(skill_overrides),
        quest_stats: Some(quest_stats),
        specialisation_count: Some(specialisation_count),
    };

    (summary, specialisation_count)
}
