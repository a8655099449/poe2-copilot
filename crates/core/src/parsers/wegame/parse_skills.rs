use std::collections::HashSet;

use poe2_contracts::{SkillGem, SkillGroup};
use serde_json::{Map, Value};

use super::raw_fields::{as_array, as_record, read_string};
use super::richtext::strip_rich_text;

#[derive(Debug, Clone)]
pub struct ParsedSkillsResult {
    pub groups: Vec<SkillGroup>,
    pub known_names: HashSet<String>,
}

fn find_property<'a>(properties: &'a [Value], prop_name: &str) -> Option<&'a Map<String, Value>> {
    for entry in properties {
        let Some(node) = as_record(Some(entry)) else {
            continue;
        };
        if read_string(Some(node), "name").as_deref() == Some(prop_name) {
            return Some(node);
        }
    }
    None
}

fn parse_leading_int(text: &str) -> Option<i32> {
    let trimmed = text.trim_start();
    let mut end = 0usize;
    let bytes = trimmed.as_bytes();
    if bytes.first().is_some_and(|b| *b == b'+' || *b == b'-') {
        end += 1;
    }
    let digit_start = end;
    while end < bytes.len() && bytes[end].is_ascii_digit() {
        end += 1;
    }
    if end == digit_start {
        return None;
    }
    trimmed[..end].parse::<i32>().ok()
}

fn read_property_int(properties: &[Value], prop_name: &str) -> Option<i32> {
    let node = find_property(properties, prop_name)?;
    let first = node
        .get("values")
        .and_then(Value::as_array)
        .and_then(|arr| arr.first())
        .and_then(Value::as_array)
        .and_then(|tuple| tuple.first())
        .and_then(Value::as_str)?;
    parse_leading_int(&strip_rich_text(first))
}

fn read_property_text(properties: &[Value], prop_name: &str) -> Option<String> {
    let node = find_property(properties, prop_name)?;
    let first = node
        .get("values")
        .and_then(Value::as_array)
        .and_then(|arr| arr.first())
        .and_then(Value::as_array)
        .and_then(|tuple| tuple.first())
        .and_then(Value::as_str)?;
    let cleaned = strip_rich_text(first);
    (!cleaned.is_empty()).then_some(cleaned)
}

fn collect_gem_descriptions(node: &Map<String, Value>, known_names: &mut HashSet<String>) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    for tab in as_array(node.get("gemTabs")) {
        let Some(tab_rec) = as_record(Some(tab)) else {
            continue;
        };
        for page in as_array(tab_rec.get("pages")) {
            let Some(page_rec) = as_record(Some(page)) else {
                continue;
            };
            if let Some(sub_name) = read_string(Some(page_rec), "skillName") {
                known_names.insert(sub_name);
            }
            for stat in as_array(page_rec.get("stats")) {
                if let Some(raw) = stat.as_str() {
                    let cleaned = strip_rich_text(raw);
                    if !cleaned.is_empty() && !lines.contains(&cleaned) {
                        lines.push(cleaned);
                    }
                }
            }
        }
    }
    if lines.len() > 12 {
        lines.truncate(12);
    }
    lines
}

fn is_gem_enabled(node: &Map<String, Value>) -> bool {
    node.get("enabled").and_then(Value::as_bool) != Some(false)
        && node.get("disabled").and_then(Value::as_bool) != Some(true)
        && node.get("isEnabled").and_then(Value::as_bool) != Some(false)
}

fn build_gem(
    node: &Map<String, Value>,
    support: bool,
    known_names: &mut HashSet<String>,
) -> Option<SkillGem> {
    let name = read_string(Some(node), "baseType").or_else(|| read_string(Some(node), "typeLine"))?;
    let prop_vec: Vec<Value> = node
        .get("properties")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let icon = read_string(Some(node), "icon");
    let gem_skill_icon = read_string(Some(node), "gemSkill");
    let level_text = read_property_text(&prop_vec, "等级");
    let descriptions = collect_gem_descriptions(node, known_names);
    let corrupted = (node.get("corrupted").and_then(Value::as_bool) == Some(true)).then_some(true);

    Some(SkillGem {
        name,
        gem_id: None,
        level: read_property_int(&prop_vec, "等级"),
        quality: read_property_int(&prop_vec, "品质"),
        support,
        enabled: is_gem_enabled(node),
        corrupted,
        icon,
        gem_skill_icon,
        level_text,
        descriptions: (!descriptions.is_empty()).then_some(descriptions),
    })
}

pub fn parse_skills(skills_root: Option<&Value>) -> ParsedSkillsResult {
    let root = as_record(skills_root);
    let raw_list = root.and_then(|r| r.get("skills"));
    let mut groups = Vec::new();
    let mut known_names = HashSet::new();

    for entry in as_array(raw_list) {
        let Some(node) = as_record(Some(entry)) else {
            continue;
        };
        let Some(active) = build_gem(node, false, &mut known_names) else {
            continue;
        };
        known_names.insert(active.name.clone());

        let mut supports = Vec::new();
        for socketed in as_array(node.get("socketedItems")) {
            let Some(sub) = as_record(Some(socketed)) else {
                continue;
            };
            if let Some(gem) = build_gem(sub, true, &mut known_names) {
                known_names.insert(gem.name.clone());
                supports.push(gem);
            }
        }

        let label = active.name.clone();
        let enabled = active.enabled;
        let mut gems = Vec::with_capacity(1 + supports.len());
        gems.push(active);
        gems.extend(supports);

        let source = read_string(Some(node), "inventoryId")
            .filter(|inv| inv == "AscendancySkills");
        groups.push(SkillGroup {
            label: Some(label.clone()),
            enabled,
            main_skill: Some(label),
            gems,
            is_main: None,
            pob_index: None,
            source,
            slot: None,
        });
    }

    ParsedSkillsResult {
        groups,
        known_names,
    }
}
