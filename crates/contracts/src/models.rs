use std::collections::BTreeMap;

use serde::{de, Deserialize, Deserializer, Serialize, Serializer};

pub const POE2_GAME_VERSION: &str = "1.0";
pub const POE2_TREE_VERSION: &str = "1_0";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Realm {
    #[default]
    Cn,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemKind {
    Equipment,
    Waystone,
    Gem,
    Currency,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemRarity {
    Normal,
    Magic,
    Rare,
    Unique,
    Currency,
    Gem,
    Waystone,
    #[default]
    Unknown,
}

impl ItemRarity {
    pub fn parse_lenient(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "normal" | "runicnormal" => Some(ItemRarity::Normal),
            "magic" | "runicmagic" => Some(ItemRarity::Magic),
            "rare" | "runicrare" => Some(ItemRarity::Rare),
            "unique" | "runicunique" | "foil" => Some(ItemRarity::Unique),
            "currency" => Some(ItemRarity::Currency),
            "gem" => Some(ItemRarity::Gem),
            "waystone" => Some(ItemRarity::Waystone),
            "unknown" => Some(ItemRarity::Unknown),
            _ => None,
        }
    }
}

impl<'de> Deserialize<'de> for ItemRarity {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let raw = String::deserialize(deserializer)?;
        ItemRarity::parse_lenient(&raw)
            .ok_or_else(|| de::Error::unknown_variant(&raw, &["normal", "magic", "rare", "unique", "currency", "gem", "waystone", "unknown"]))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ModKind {
    Implicit,
    Explicit,
    Enchant,
    Crafted,
    Fractured,
    Rune,
    SoulCore,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedMod {
    pub text: String,
    pub kind: ModKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DangerTagCode {
    MinusMaxResist,
    ExtraChaosDamage,
    ExtraElementalDamage,
    ElementalPenetration,
    MonsterCrit,
    MonsterCritDamage,
    ReducedRecovery,
    NoRegen,
    PlayerLossDot,
    ReducedArmour,
    ReducedEvasion,
    MonsterDamage,
    MonsterSpeed,
    ExtraProjectiles,
    AilmentChance,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DangerSeverity {
    Critical,
    High,
    Medium,
    Low,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WaystoneDangerTag {
    pub code: DangerTagCode,
    pub severity: DangerSeverity,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub matched_text: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WaystoneDetail {
    pub tier: Option<i32>,
    pub tier_label: Option<String>,
    pub monster_level: Option<i32>,
    pub item_quantity: Option<i32>,
    pub item_rarity: Option<i32>,
    pub pack_size: Option<i32>,
    pub monster_effectiveness: Option<i32>,
    pub mods: Vec<ParsedMod>,
    pub danger_tags: Vec<WaystoneDangerTag>,
    pub danger_score: f64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GemDetail {
    pub level: Option<i32>,
    pub quality: Option<i32>,
    pub tags: Vec<String>,
    pub support: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemRequirements {
    pub level: Option<i32>,
    pub strength: Option<i32>,
    pub dexterity: Option<i32>,
    pub intelligence: Option<i32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedItem {
    pub realm: Realm,
    pub kind: ItemKind,
    pub item_class: Option<String>,
    pub name: String,
    pub base_type: Option<String>,
    pub rarity: ItemRarity,
    pub item_level: Option<i32>,
    pub quality: Option<i32>,
    pub requirements: Option<ItemRequirements>,
    pub sockets: Vec<String>,
    pub runes: Vec<String>,
    pub soul_cores: Vec<String>,
    pub corrupted: bool,
    pub implicit_mods: Vec<ParsedMod>,
    pub explicit_mods: Vec<ParsedMod>,
    pub flavour_text: Option<String>,
    pub waystone: Option<WaystoneDetail>,
    pub gem: Option<GemDetail>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw_text: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BuildSourceType {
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
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildSummary {
    pub build_id: String,
    pub alias: Option<String>,
    pub character_name: Option<String>,
    pub class_name: Option<String>,
    pub ascendancy: Option<String>,
    pub level: Option<i32>,
    pub main_skill: Option<String>,
    pub source_type: BuildSourceType,
    pub imported_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GearProperty {
    pub name: String,
    pub values: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GearRequirement {
    pub name: String,
    pub value: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SocketedRuneKind {
    Augment,
    Jewel,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SocketedRune {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<SocketedRuneKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rarity: Option<ItemRarity>,
    pub name: String,
    pub icon: Option<String>,
    pub mods: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GearSlot {
    pub slot: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw_text: Option<String>,
    pub name: String,
    #[serde(default, alias = "base")]
    pub base_type: Option<String>,
    #[serde(default)]
    pub rarity: ItemRarity,
    #[serde(default)]
    pub item_level: Option<i32>,
    #[serde(default)]
    pub corrupted: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slot_index: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub foil: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mods: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runic: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rune_mods: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub properties: Option<Vec<GearProperty>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub requirements: Option<Vec<GearRequirement>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub implicit_mods: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub enchant_mods: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub explicit_mods: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flavour_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub socketed_runes: Option<Vec<SocketedRune>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillGem {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gem_id: Option<String>,
    pub level: Option<i32>,
    pub quality: Option<i32>,
    pub support: bool,
    pub enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub corrupted: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gem_skill_icon: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub level_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub descriptions: Option<Vec<String>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BackpackItemKind {
    Gear,
    Jewel,
    Gem,
    Currency,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BackpackItemSource {
    Craft,
    Clipboard,
    Unequipped,
    Ai,
    Share,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackpackItem {
    pub id: String,
    pub kind: BackpackItemKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slot_hint: Option<String>,
    pub item: GearSlot,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gem: Option<SkillGem>,
    #[serde(default)]
    pub raw_text: String,
    pub source: BackpackItemSource,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillGroup {
    pub label: Option<String>,
    pub enabled: bool,
    pub main_skill: Option<String>,
    pub gems: Vec<SkillGem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_main: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pob_index: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slot: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeJewel {
    pub socket_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item: Option<GearSlot>,
    pub jewel_name: String,
    pub mods: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rarity: Option<i32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeSkillOverride {
    pub node_id: i64,
    pub name: Option<String>,
    pub stats: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeSummary {
    pub allocated_node_count: Option<i64>,
    pub keystone_count: Option<i64>,
    pub mastery_effect_count: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hashes: Option<Vec<i64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weapon_set1_hashes: Option<Vec<i64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weapon_set2_hashes: Option<Vec<i64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jewel_count: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jewels: Option<Vec<TreeJewel>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skill_overrides: Option<Vec<TreeSkillOverride>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quest_stats: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub specialisation_count: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpiritSummary {
    pub used: Option<i64>,
    pub max: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfficialSkillDps {
    pub skill_id: String,
    pub skill_name: Option<String>,
    pub dps: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfficialPanel {
    pub life: Option<f64>,
    pub energy_shield: Option<f64>,
    pub mana: Option<f64>,
    pub spirit: Option<f64>,
    pub armour: Option<f64>,
    pub physical_damage_reduction: Option<f64>,
    pub evasion_rating: Option<f64>,
    pub evasion_chance: Option<f64>,
    pub block_chance: Option<f64>,
    pub fire_resist: Option<f64>,
    pub cold_resist: Option<f64>,
    pub lightning_resist: Option<f64>,
    pub chaos_resist: Option<f64>,
    pub movement_speed: Option<f64>,
    pub strength: Option<f64>,
    pub dexterity: Option<f64>,
    pub intelligence: Option<f64>,
    pub max_power_charges: Option<f64>,
    pub max_frenzy_charges: Option<f64>,
    pub max_endurance_charges: Option<f64>,
    pub skills_dps: Vec<OfficialSkillDps>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum WeaponSet {
    Set1,
    Set2,
}

impl WeaponSet {
    pub const fn as_u8(self) -> u8 {
        match self {
            WeaponSet::Set1 => 1,
            WeaponSet::Set2 => 2,
        }
    }
}

impl Serialize for WeaponSet {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_u8(self.as_u8())
    }
}

impl<'de> Deserialize<'de> for WeaponSet {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let value = u8::deserialize(deserializer)?;
        match value {
            1 => Ok(WeaponSet::Set1),
            2 => Ok(WeaponSet::Set2),
            _ => Err(de::Error::invalid_value(
                de::Unexpected::Unsigned(u64::from(value)),
                &"1 or 2",
            )),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildDetail {
    pub build_id: String,
    pub alias: Option<String>,
    pub character_name: Option<String>,
    pub class_name: Option<String>,
    pub ascendancy: Option<String>,
    pub level: Option<i32>,
    pub main_skill: Option<String>,
    pub source_type: BuildSourceType,
    pub imported_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_weapon_set: Option<WeaponSet>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backpack: Option<Vec<BackpackItem>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user_saved: Option<bool>,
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
