use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::mcp::McpClientSession;
use crate::models::{
    BackpackItem, BuildSourceType, BuildSummary, GearSlot, OfficialPanel, ParsedItem, Realm,
    SkillGroup, SpiritSummary, TreeJewel, TreeSummary, WeaponSet,
};
use crate::sim::{DefensePanel, Vulnerability};
use crate::trade::TradeRateLimitState;

pub const CHARACTER_BUNDLE_FORMAT: &str = "poe2-copilot-character";
pub const CHARACTER_SHARE_PREFIX: &str = "POE2C1-";
pub const CHARACTER_SHARE_MAX_LENGTH: usize = 2 * 1024 * 1024;
pub const CLIPBOARD_WATCH_MIN_INTERVAL_MS: u64 = 800;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemStatusInput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub realm: Option<Realm>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardPlatformStatus {
    pub platform: String,
    pub provider: Option<String>,
    pub available: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemStatusOutput {
    pub realm: Realm,
    pub pob_engine_ready: bool,
    pub pob_version: Option<String>,
    pub active_build_id: Option<String>,
    pub build_count: u64,
    pub watcher_count: u64,
    pub trade_rate_limit_state: Option<TradeRateLimitState>,
    pub clipboard: ClipboardPlatformStatus,
    pub data_dir: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mcp_clients: Option<Vec<McpClientSession>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mcp_http_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub desktop_version: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CharacterBundleCharacter {
    pub alias: Option<String>,
    pub character_name: Option<String>,
    pub class_name: Option<String>,
    pub ascendancy: Option<String>,
    pub level: Option<i32>,
    pub main_skill: Option<String>,
    pub source_type: BuildSourceType,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_weapon_set: Option<WeaponSet>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backpack: Option<Vec<BackpackItem>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub xml_warnings: Option<Vec<String>>,
    pub gear: Vec<GearSlot>,
    pub skills: Vec<SkillGroup>,
    pub tree: TreeSummary,
    pub spirit: SpiritSummary,
    pub config: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub official_panel: Option<OfficialPanel>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CharacterBundle {
    pub format: String,
    pub version: u8,
    pub character: CharacterBundleCharacter,
    pub xml: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BuildImportSourceType {
    PobCode,
    PobbUrl,
    XmlFile,
    RawXml,
    WegameFile,
    WegameJson,
    WegameShare,
    PoeNinjaUrl,
    PoeNinjaFile,
    PoeNinjaJson,
    CharacterBundle,
    CharacterCode,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildImportInput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub character_id: Option<String>,
    pub source_type: BuildImportSourceType,
    pub payload: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alias: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub realm: Option<Realm>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildImportOutput {
    pub build: BuildSummary,
    pub character_summary: BuildSummary,
    pub gear_count: u64,
    pub skill_group_count: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BuildSaveMode {
    Overwrite,
    SaveAs,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildSaveInput {
    pub build_id: String,
    pub mode: BuildSaveMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alias: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gear: Option<Vec<GearSlot>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_weapon_set: Option<WeaponSet>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tree_hashes: Option<Vec<i64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tree_jewels: Option<Vec<TreeJewel>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skills: Option<Vec<SkillGroup>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backpack: Option<Vec<BackpackItem>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildSaveOutput {
    pub build: BuildSummary,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BuildSelectionTarget {
    Active,
    Player,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildSelectInput {
    pub selection: BuildSelectionTarget,
    pub build_id: Option<String>,
}

pub type BuildSelectOutput = BuildSelectInput;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildDeleteInput {
    pub build_id: String,
    pub confirm: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildDeleteOutput {
    pub build_id: String,
    pub active_build_id: Option<String>,
    pub player_build_id: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BuildExportDetail {
    Summary,
    Full,
    Share,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildExportInput {
    pub build_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<BuildExportDetail>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildExportOutput {
    pub build: BuildSummary,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bundle: Option<CharacterBundle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub share_code: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct BuildListInput {}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildListOutput {
    pub active_build_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub player_build_id: Option<String>,
    pub total_count: u64,
    pub builds: Vec<BuildSummary>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BuildInspectSection {
    #[default]
    Summary,
    Gear,
    Skills,
    Defense,
    Spirit,
    Tree,
    Backpack,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildInspectInput {
    pub build_id: String,
    #[serde(default)]
    pub section: BuildInspectSection,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slot: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildInspectOutput {
    pub build_id: String,
    pub section: BuildInspectSection,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<BuildSummary>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_weapon_set: Option<WeaponSet>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cn_league: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub progress_phrase: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gear: Option<Vec<GearSlot>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backpack: Option<Vec<BackpackItem>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skills: Option<Vec<SkillGroup>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tree: Option<TreeSummary>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spirit: Option<SpiritSummary>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub defense: Option<DefensePanel>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub official_panel: Option<OfficialPanel>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vulnerabilities: Option<Vec<Vulnerability>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardParseTextInput {
    pub raw_text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub realm: Option<Realm>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardParseTextOutput {
    pub item: ParsedItem,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gear: Option<GearSlot>,
    pub raw_length: u64,
}

fn default_true() -> bool {
    true
}

fn default_max_raw_chars() -> usize {
    4000
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardReadLatestInput {
    #[serde(default = "default_true")]
    pub auto_parse: bool,
    #[serde(default = "default_max_raw_chars")]
    pub max_raw_chars: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardReadLatestOutput {
    pub parsed: bool,
    pub raw_length: u64,
    pub item: Option<ParsedItem>,
    pub raw_text: Option<String>,
}

fn default_watch_interval_ms() -> u64 {
    1500
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardWatchInput {
    pub enabled: bool,
    #[serde(default = "default_watch_interval_ms")]
    pub interval_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardWatchOutput {
    pub watching: bool,
    pub interval_ms: Option<u64>,
}
