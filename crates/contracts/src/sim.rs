use serde::{Deserialize, Serialize};

use crate::models::{
    DangerSeverity, GearSlot, ParsedItem, SkillGroup, SpiritSummary, TreeJewel, WaystoneDangerTag,
    WeaponSet,
};

pub const RESIST_CAP: i32 = 75;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SimPreset {
    #[default]
    Mapping,
    PinnacleBoss,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SimMetric {
    Dps,
    Ehp,
    #[default]
    Balanced,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MaxHit {
    pub phys: Option<f64>,
    pub fire: Option<f64>,
    pub cold: Option<f64>,
    pub lightning: Option<f64>,
    pub chaos: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResistOvercap {
    pub fire: Option<f64>,
    pub cold: Option<f64>,
    pub lightning: Option<f64>,
    pub chaos: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Resists {
    pub fire: Option<f64>,
    pub cold: Option<f64>,
    pub lightning: Option<f64>,
    pub chaos: Option<f64>,
    pub max_fire: Option<f64>,
    pub max_cold: Option<f64>,
    pub max_lightning: Option<f64>,
    pub max_chaos: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overcap: Option<ResistOvercap>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recovery {
    pub life_per_second: Option<f64>,
    pub es_per_second: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub life_leech_per_second: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub es_leech_per_second: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub life_on_hit: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub es_on_hit: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub es_recharge_per_second: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub es_recharge_delay: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DefensePanel {
    pub ehp: Option<f64>,
    pub max_hit: MaxHit,
    pub resists: Resists,
    pub spirit: SpiritSummary,
    pub recovery: Recovery,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CharacterStats {
    pub strength: Option<f64>,
    pub dexterity: Option<f64>,
    pub intelligence: Option<f64>,
    pub movement_speed: Option<f64>,
    pub life: Option<f64>,
    pub energy_shield: Option<f64>,
    pub mana: Option<f64>,
    pub armour: Option<f64>,
    pub physical_damage_reduction: Option<f64>,
    pub evasion_rating: Option<f64>,
    pub evasion_chance: Option<f64>,
    pub block_chance: Option<f64>,
    pub max_power_charges: Option<f64>,
    pub max_frenzy_charges: Option<f64>,
    pub max_endurance_charges: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DamageType {
    Physical,
    Fire,
    Cold,
    Lightning,
    Chaos,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DamageTypeBreakdown {
    #[serde(rename = "type")]
    pub damage_type: DamageType,
    pub average_hit: f64,
    pub share_pct: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DamageRateType {
    Hit,
    Attack,
    Cast,
    Trigger,
    Trap,
    Mine,
    Totem,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DamageScalingBreakdown {
    pub rate: Option<f64>,
    pub rate_type: Option<DamageRateType>,
    pub crit_multiplier: Option<f64>,
    pub crit_effect: Option<f64>,
    pub dominant_type: Option<DamageType>,
    pub increased_pct: Option<f64>,
    pub more_multiplier: Option<f64>,
    pub enemy_resist_pct: Option<f64>,
    pub penetration_pct: Option<f64>,
    pub skill_tags: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DamageBreakdown {
    pub hit_dps: f64,
    pub dot_dps: f64,
    pub hit_share_pct: f64,
    pub dot_share_pct: f64,
    pub types: Vec<DamageTypeBreakdown>,
    pub scaling: DamageScalingBreakdown,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillBreakdownEntry {
    pub name: String,
    pub dps: f64,
    pub hit_dps: f64,
    pub dot_dps: f64,
    pub share_pct: f64,
    pub rate: Option<f64>,
    pub crit_chance: Option<f64>,
    pub triggered_by: Option<String>,
    pub is_main: bool,
    pub included_in_full_dps: bool,
    pub is_minion: bool,
    pub weapon_set: Option<WeaponSet>,
    pub dominant_type: Option<DamageType>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AilmentDamage {
    pub dps: Option<f64>,
    pub damage_per_application: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AilmentsSummary {
    pub ignite: AilmentDamage,
    pub bleed: AilmentDamage,
    pub poison: AilmentDamage,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AverageHitByWeapon {
    pub main_hand: f64,
    pub off_hand: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DpsScope {
    Full,
    MainSkill,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CombatContribution {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub part: Option<String>,
    pub dps: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CombatMana {
    pub cost_per_use: Option<f64>,
    pub percent_cost_per_use: Option<f64>,
    pub sustained_cost: Option<f64>,
    pub percent_sustained_cost: Option<f64>,
    pub regen_per_second: Option<f64>,
    pub leech_per_second: Option<f64>,
    pub on_hit_per_second: Option<f64>,
    pub estimated_net_per_second: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CombatDetails {
    pub dps: Option<f64>,
    pub dps_scope: Option<DpsScope>,
    pub main_skill: Option<String>,
    pub average_hit: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub average_hit_by_weapon: Option<AverageHitByWeapon>,
    pub hit_chance: Option<f64>,
    pub effective_crit_chance: Option<f64>,
    pub ailments: AilmentsSummary,
    pub contributions: Vec<CombatContribution>,
    pub contribution_count: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub damage_breakdown: Option<DamageBreakdown>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skill_breakdown: Option<Vec<SkillBreakdownEntry>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skill_breakdown_count: Option<u64>,
    pub mana: CombatMana,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimCalcStatsInput {
    pub build_id: String,
    #[serde(default)]
    pub preset: SimPreset,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub map_mods: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nodes_override: Option<Vec<u64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gear_override: Option<Vec<GearSlot>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jewels_override: Option<Vec<TreeJewel>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skills_override: Option<Vec<SkillGroup>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weapon_set_override: Option<WeaponSet>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimCalcStatsOutput {
    pub build_id: String,
    pub preset: SimPreset,
    pub full_dps: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub character_stats: Option<CharacterStats>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub combat_details: Option<CombatDetails>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weapon_set_used: Option<WeaponSet>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engine_warnings: Option<Vec<String>>,
    pub ehp: Option<f64>,
    pub max_hit: MaxHit,
    pub resists: Resists,
    pub spirit: SpiritSummary,
    pub recovery: Recovery,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Vulnerability {
    pub code: String,
    pub severity: DangerSeverity,
    pub label: String,
    pub detail: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metric: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub threshold: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum MapTextOrMods {
    Text(String),
    Mods(Vec<String>),
}

fn default_target_tier() -> i32 {
    15
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimDiagnoseDefenseInput {
    pub build_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub map_text_or_mods: Option<MapTextOrMods>,
    #[serde(default = "default_target_tier")]
    pub target_tier: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RiskLevel {
    Low,
    Medium,
    High,
    Critical,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimDiagnoseDefenseOutput {
    pub build_id: String,
    pub target_tier: i32,
    pub risk_level: RiskLevel,
    pub vulnerabilities: Vec<Vulnerability>,
    pub baseline: DefensePanel,
    pub with_map_mods: Option<DefensePanel>,
    pub waystone_danger_tags: Vec<WaystoneDangerTag>,
    pub waystone_danger_score: f64,
    pub map_mods: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimStatWeightEntry {
    pub stat: String,
    pub unit: String,
    pub gain_pct: f64,
    pub gain_value: Option<f64>,
}

fn default_stat_weights_top_n() -> u32 {
    10
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimStatWeightsInput {
    pub build_id: String,
    #[serde(default)]
    pub metric: SimMetric,
    #[serde(default = "default_stat_weights_top_n")]
    pub top_n: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimStatWeightsBaseline {
    pub full_dps: Option<f64>,
    pub ehp: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimStatWeightsOutput {
    pub build_id: String,
    pub metric: SimMetric,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engine_warnings: Option<Vec<String>>,
    pub baseline: SimStatWeightsBaseline,
    pub weights: Vec<SimStatWeightEntry>,
    pub total_count: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AttributeKey {
    Strength,
    Dexterity,
    Intelligence,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttributeShortfall {
    pub attribute: AttributeKey,
    pub required: i64,
    pub actual: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimDiffItemInput {
    pub build_id: String,
    pub slot: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item: Option<ParsedItem>,
    #[serde(default)]
    pub preset: SimPreset,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResistDelta {
    pub fire: Option<f64>,
    pub cold: Option<f64>,
    pub lightning: Option<f64>,
    pub chaos: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimDiffItemOutput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engine_warnings: Option<Vec<String>>,
    pub build_id: String,
    pub slot: String,
    pub preset: SimPreset,
    pub dps_delta_pct: Option<f64>,
    pub ehp_delta_pct: Option<f64>,
    pub max_hit_delta: MaxHit,
    pub resist_delta: ResistDelta,
    pub attribute_shortfalls: Vec<AttributeShortfall>,
    pub spirit_delta: Option<f64>,
    pub requirement_broken: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimDiffTreeInput {
    pub build_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nodes: Option<Vec<u64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub add_nodes: Option<Vec<u64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remove_nodes: Option<Vec<u64>>,
    #[serde(default)]
    pub preset: SimPreset,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub map_mods: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimTreeSnapshot {
    pub full_dps: Option<f64>,
    pub ehp: Option<f64>,
    pub life: Option<f64>,
    pub energy_shield: Option<f64>,
    pub mana: Option<f64>,
    pub spirit: SpiritSummary,
    pub resists: Resists,
    pub max_hit: MaxHit,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub character_stats: Option<CharacterStats>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimDiffTreeOutput {
    pub build_id: String,
    pub preset: SimPreset,
    pub baseline_node_count: u64,
    pub candidate_node_count: u64,
    pub net_node_delta: i64,
    pub added_nodes: Vec<u64>,
    pub removed_nodes: Vec<u64>,
    pub final_nodes: Vec<u64>,
    pub dps_delta_pct: Option<f64>,
    pub ehp_delta_pct: Option<f64>,
    pub life_delta: Option<f64>,
    pub energy_shield_delta: Option<f64>,
    pub mana_delta: Option<f64>,
    pub spirit_delta: Option<f64>,
    pub max_hit_delta: MaxHit,
    pub resist_delta: ResistDelta,
    pub baseline: SimTreeSnapshot,
    pub candidate: SimTreeSnapshot,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engine_warnings: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimePath {
    pub available: bool,
    pub path: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SystemDoctorInput {}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemDoctorRuntime {
    pub luajit: RuntimePath,
    pub pob_dir: RuntimePath,
    pub bridge_script: RuntimePath,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SystemDoctorEnv {
    #[serde(rename = "POE2_LUAJIT_PATH")]
    pub poe2_luajit_path: bool,
    #[serde(rename = "POE2_POB_DIR")]
    pub poe2_pob_dir: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemDoctorEngine {
    pub running: bool,
    pub version: Option<String>,
    pub restarts: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemDoctorOutput {
    pub engine_ready: bool,
    pub runtime: SystemDoctorRuntime,
    pub env: SystemDoctorEnv,
    pub engine: SystemDoctorEngine,
    pub hints: Vec<String>,
}
