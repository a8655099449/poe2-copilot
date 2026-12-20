use std::collections::HashSet;

use poe2_contracts::{OfficialPanel, OfficialSkillDps, SkillGroup};
use serde_json::Value;

use super::raw_fields::{as_array, as_record, read_number, read_string};
use super::skill_alias::resolve_skill_cn_name;

fn parse_skills_dps(raw: Option<&Value>, known_names: &HashSet<String>) -> Vec<OfficialSkillDps> {
    let root = as_record(raw);
    let mut entries = Vec::new();
    for item in as_array(root.and_then(|r| r.get("skills_dps"))) {
        let Some(node) = as_record(Some(item)) else {
            continue;
        };
        let Some(skill_id) = read_string(Some(node), "id") else {
            continue;
        };
        let Some(dps) = read_number(Some(node), "dps") else {
            continue;
        };
        let skill_name = resolve_skill_cn_name(&skill_id, known_names);
        entries.push(OfficialSkillDps {
            skill_id,
            skill_name,
            dps,
        });
    }
    entries.sort_by(|a, b| b.dps.partial_cmp(&a.dps).unwrap_or(std::cmp::Ordering::Equal));
    entries
}

pub fn parse_official_panel(
    panel_attr: Option<&Value>,
    skills_dps: Option<&Value>,
    known_skill_names: &HashSet<String>,
) -> OfficialPanel {
    let node = as_record(panel_attr);
    OfficialPanel {
        life: read_number(node, "life"),
        energy_shield: read_number(node, "energy_shield"),
        mana: read_number(node, "mana"),
        spirit: read_number(node, "spirit"),
        armour: read_number(node, "armour"),
        physical_damage_reduction: read_number(node, "estimated_physical_damage_reduction"),
        evasion_rating: read_number(node, "evasion_rating"),
        evasion_chance: read_number(node, "estimated_evasion_chance"),
        block_chance: read_number(node, "block_chance"),
        fire_resist: read_number(node, "fire_resistance"),
        cold_resist: read_number(node, "cold_resistance"),
        lightning_resist: read_number(node, "lightning_resistance"),
        chaos_resist: read_number(node, "chaos_resistance"),
        movement_speed: read_number(node, "movement_velocity"),
        strength: read_number(node, "strength"),
        dexterity: read_number(node, "dexterity"),
        intelligence: read_number(node, "intelligence"),
        max_power_charges: read_number(node, "maximum_power_charges"),
        max_frenzy_charges: read_number(node, "maximum_frenzy_charges"),
        max_endurance_charges: read_number(node, "maximum_endurance_charges"),
        skills_dps: parse_skills_dps(skills_dps, known_skill_names),
    }
}

pub fn pick_main_skill(panel: &OfficialPanel, groups: &[SkillGroup]) -> Option<String> {
    let is_basic_or_item_skill = |id: &str| {
        id.starts_with("player_melee_") || id == "maligaros_perfection" || id == "remnants_of_kalguur"
    };
    if let Some(top) = panel
        .skills_dps
        .iter()
        .find(|entry| entry.skill_name.is_some() && entry.dps > 0.0 && !is_basic_or_item_skill(&entry.skill_id))
    {
        return top.skill_name.clone();
    }
    if let Some(top) = panel
        .skills_dps
        .iter()
        .find(|entry| entry.skill_name.is_some() && entry.dps > 0.0)
    {
        return top.skill_name.clone();
    }
    groups
        .iter()
        .filter(|g| g.enabled && g.main_skill.is_some())
        .max_by_key(|g| {
            let not_asc = u8::from(g.source.as_deref() != Some("AscendancySkills"));
            (not_asc, g.gems.len())
        })
        .and_then(|g| g.main_skill.clone())
}
