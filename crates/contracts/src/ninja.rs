use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NinjaGroup {
    Skills,
    Keypassives,
    Items,
    Weaponmode,
    Allskills,
    Spiritgems,
    Traits,
    Anointed,
    Class,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum NinjaAnalyzeSection {
    #[serde(rename = "summary")]
    Summary,
    #[serde(rename = "rows")]
    Rows,
    #[serde(rename = "combinations")]
    Combinations,
    #[serde(rename = "dpsSkills")]
    DpsSkills,
    #[serde(rename = "damageTypes")]
    DamageTypes,
    #[serde(rename = "rowSkills")]
    RowSkills,
    #[serde(rename = "rowPassives")]
    RowPassives,
    #[serde(rename = "skills")]
    Skills,
    #[serde(rename = "keypassives")]
    Keypassives,
    #[serde(rename = "items")]
    Items,
    #[serde(rename = "weaponmode")]
    Weaponmode,
    #[serde(rename = "allskills")]
    Allskills,
    #[serde(rename = "spiritgems")]
    Spiritgems,
    #[serde(rename = "traits")]
    Traits,
    #[serde(rename = "anointed")]
    Anointed,
    #[serde(rename = "class")]
    Class,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NinjaRowStat {
    Rate,
    Critchance,
    Critmulti,
    Hitchance,
    Projectiles,
    Forks,
    Chains,
    Splits,
    Pierces,
    Aoeradius,
    Duration,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NinjaRange {
    pub min: u64,
    pub median: f64,
    pub max: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NinjaSearchSummary {
    pub search_id: String,
    pub overview: Option<String>,
    pub class_name: Option<String>,
    pub matched: u64,
    pub rows: u64,
    pub dps_reported: u64,
    pub dps_missing: u64,
    pub level: Option<NinjaRange>,
    pub life: Option<NinjaRange>,
    pub energy_shield: Option<NinjaRange>,
    pub column_count: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NinjaCharacterLink {
    pub search_id: String,
    pub row: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NinjaCharacterEntry {
    pub character_id: String,
    pub class_name: Option<String>,
    pub level: Option<u64>,
    pub main_skill: Option<String>,
    pub links: Vec<NinjaCharacterLink>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NinjaImportHarInput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub har_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NinjaImportHarOutput {
    pub search_count: u64,
    pub character_count: u64,
    pub skipped: u64,
    pub searches: Vec<NinjaSearchSummary>,
    pub characters: Vec<NinjaCharacterEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum NinjaFrequencyId {
    Int(u64),
    Text(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NinjaNameSource {
    Dictionary,
    Detail,
    Category,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NinjaFrequencyEntry {
    pub id: NinjaFrequencyId,
    pub name: Option<String>,
    pub name_source: Option<NinjaNameSource>,
    pub count: u64,
    pub percent: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum NinjaGroupScope {
    #[serde(rename = "matches")]
    Matches,
    #[serde(rename = "rows")]
    Rows,
    #[serde(rename = "reportedDps")]
    ReportedDps,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NinjaGroupData {
    pub scope: NinjaGroupScope,
    pub denominator: u64,
    pub total: u64,
    pub entries: Vec<NinjaFrequencyEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NinjaDamageShare {
    pub physical: u64,
    pub lightning: u64,
    pub cold: u64,
    pub fire: u64,
    pub chaos: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NinjaMetaRow {
    pub stats: BTreeMap<NinjaRowStat, String>,
    pub dps_mode: Option<u64>,
    pub row: u64,
    pub character_id: Option<String>,
    pub class_id: u64,
    pub level: u64,
    pub life: u64,
    pub energy_shield: u64,
    pub skills: Vec<u64>,
    pub keypassives: Vec<u64>,
    pub dps: Option<String>,
    pub ehp: Option<String>,
    pub dps_skill: Option<u64>,
    pub damage_share: Option<NinjaDamageShare>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NinjaAnalyzeMetaInput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub har_text: Option<String>,
    pub search_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub section: Option<NinjaAnalyzeSection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub top_n: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NinjaAnalyzeMetaOutput {
    pub search: NinjaSearchSummary,
    pub groups: BTreeMap<String, NinjaGroupData>,
    pub rows: Vec<NinjaMetaRow>,
    pub dictionary_versions: BTreeMap<String, String>,
}
