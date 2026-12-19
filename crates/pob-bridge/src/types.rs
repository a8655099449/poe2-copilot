use poe2_contracts::{
    AttributeShortfall, CharacterStats, CombatDetails, MaxHit, Recovery, Resists, SimMetric,
    SimPreset, SimStatWeightEntry, SimStatWeightsBaseline, SpiritSummary, WeaponSet,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PobEngineStatus {
    pub running: bool,
    pub version: Option<String>,
    pub restarts: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CalcStatsRequest {
    pub build_xml: String,
    pub preset: SimPreset,
    pub map_mods: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalcStatsResult {
    pub ehp: Option<f64>,
    pub max_hit: MaxHit,
    pub resists: Resists,
    pub spirit: SpiritSummary,
    pub recovery: Recovery,
    pub full_dps: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub character_stats: Option<CharacterStats>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub combat_details: Option<CombatDetails>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weapon_set_used: Option<WeaponSet>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engine_warnings: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DiffItemRequest {
    pub build_xml: String,
    pub slot: String,
    pub item_text: String,
    pub preset: SimPreset,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffItemResult {
    pub baseline: CalcStatsResult,
    pub candidate: CalcStatsResult,
    pub requirement_broken: bool,
    pub attribute_shortfalls: Vec<AttributeShortfall>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StatWeightsRequest {
    pub build_xml: String,
    pub metric: SimMetric,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatWeightsResult {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engine_warnings: Option<Vec<String>>,
    pub baseline: SimStatWeightsBaseline,
    pub weights: Vec<SimStatWeightEntry>,
}
