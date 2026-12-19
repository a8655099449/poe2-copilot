use std::collections::{BTreeMap, HashSet};

use poe2_contracts::{
    BuildDetail, BuildSourceType, ErrorCode, GearSlot, OfficialPanel, SkillGroup, SpiritSummary,
    TreeSummary,
};
use serde_json::Value;

use crate::errors::{CoreError, CoreResult};

use super::parse_gear::parse_gear_list;
use super::parse_panel::{parse_official_panel, pick_main_skill};
use super::parse_skills::parse_skills;
use super::parse_tree::parse_tree;
use super::raw_fields::{as_array, as_record, read_int_i32, read_string};

pub const WEGAME_SNAPSHOT_SCHEMA: &str = "wegame_poe2_profile_snapshot_v1";

#[derive(Debug, Clone)]
pub struct ParsedWeGameBuild {
    pub character_name: Option<String>,
    pub class_name: Option<String>,
    pub ascendancy: Option<String>,
    pub level: Option<i32>,
    pub main_skill: Option<String>,
    pub gear: Vec<GearSlot>,
    pub skills: Vec<SkillGroup>,
    pub tree: TreeSummary,
    pub spirit: SpiritSummary,
    pub config: BTreeMap<String, String>,
    pub official_panel: OfficialPanel,
}

impl ParsedWeGameBuild {
    pub fn into_build_detail(
        self,
        build_id: String,
        alias: Option<String>,
        source_type: BuildSourceType,
        imported_at: String,
    ) -> BuildDetail {
        BuildDetail {
            build_id,
            alias,
            character_name: self.character_name,
            class_name: self.class_name,
            ascendancy: self.ascendancy,
            level: self.level,
            main_skill: self.main_skill,
            source_type,
            imported_at,
            active_weapon_set: None,
            backpack: None,
            user_saved: None,
            xml_warnings: None,
            gear: self.gear,
            skills: self.skills,
            tree: self.tree,
            spirit: self.spirit,
            config: self.config,
            official_panel: Some(self.official_panel),
        }
    }
}

fn read_league(skills_root: Option<&Value>) -> Option<String> {
    let mut leagues = HashSet::new();
    for entry in as_array(as_record(skills_root).and_then(|r| r.get("skills"))) {
        if let Some(league) = read_string(as_record(Some(entry)), "league") {
            leagues.insert(league);
        }
    }
    if leagues.len() == 1 {
        leagues.into_iter().next()
    } else {
        None
    }
}

pub fn parse_wegame_snapshot(raw_json: &str) -> CoreResult<ParsedWeGameBuild> {
    let parsed: Value = serde_json::from_str(raw_json).map_err(|_| {
        CoreError::new(ErrorCode::PobParseFailed, "WeGame 快照不是合法 JSON")
    })?;
    let snapshot = as_record(Some(&parsed)).ok_or_else(|| {
        CoreError::new(
            ErrorCode::PobParseFailed,
            format!("WeGame 快照 schema 不符，期望 {WEGAME_SNAPSHOT_SCHEMA}"),
        )
    })?;
    if read_string(Some(snapshot), "schema").as_deref() != Some(WEGAME_SNAPSHOT_SCHEMA) {
        return Err(CoreError::new(
            ErrorCode::PobParseFailed,
            format!("WeGame 快照 schema 不符，期望 {WEGAME_SNAPSHOT_SCHEMA}"),
        ));
    }

    let role = as_record(as_record(snapshot.get("roleInfo")).and_then(|r| r.get("role")));
    let character_name = read_string(role, "name");
    if character_name.is_none() && as_record(snapshot.get("equipments")).is_none() {
        return Err(CoreError::new(
            ErrorCode::PobParseFailed,
            "WeGame 快照缺少 roleInfo.role 与 equipments，无法识别角色",
        ));
    }

    let gear = parse_gear_list(
        as_record(snapshot.get("equipments")).and_then(|eq| eq.get("equipments")),
    );
    let parsed_skills = parse_skills(snapshot.get("skills"));
    let (tree, specialisation_count) =
        parse_tree(snapshot.get("talentTree"), snapshot.get("jewels"));
    let official_panel = parse_official_panel(
        snapshot.get("panelAttr"),
        snapshot.get("skillsDps"),
        &parsed_skills.known_names,
    );
    let main_skill = pick_main_skill(&official_panel, &parsed_skills.groups);

    let mut config = BTreeMap::new();
    config.insert(
        "snapshotSchema".to_owned(),
        WEGAME_SNAPSHOT_SCHEMA.to_owned(),
    );
    config.insert(
        "specialisationCount".to_owned(),
        specialisation_count.to_string(),
    );
    if let Some(captured_at) = read_string(Some(snapshot), "capturedAt") {
        config.insert("capturedAt".to_owned(), captured_at);
    }
    if let Some(phrase) = read_string(role, "phrase") {
        config.insert("progressPhrase".to_owned(), phrase);
    }
    if let Some(league) = read_league(snapshot.get("skills")) {
        config.insert("league".to_owned(), league);
    }

    let spirit_max = official_panel.spirit.map(|v| v.trunc() as i64);

    Ok(ParsedWeGameBuild {
        character_name,
        class_name: read_string(role, "class_name"),
        ascendancy: None,
        level: read_int_i32(role, "level"),
        main_skill,
        gear,
        skills: parsed_skills.groups,
        tree,
        spirit: SpiritSummary {
            used: None,
            max: spirit_max,
        },
        config,
        official_panel,
    })
}
