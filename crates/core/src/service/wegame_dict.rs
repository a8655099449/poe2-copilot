use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock, RwLock};

use base64::engine::general_purpose::{STANDARD, STANDARD_NO_PAD, URL_SAFE, URL_SAFE_NO_PAD};
use base64::Engine as _;
use poe2_contracts::{ErrorCode, GearRequirement};
use serde::Deserialize;

use crate::errors::{CoreError, CoreResult};

#[derive(Debug, Clone, Deserialize)]
pub struct PobBaseReq {
    pub level: i64,
    pub str: i64,
    pub dex: i64,
    pub int: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PobBaseArmour {
    pub armour: i64,
    pub evasion: i64,
    pub ward: i64,
    pub energy_shield: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PobBaseWeapon {
    pub physical_min: f64,
    pub physical_max: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PobBaseCharm {
    pub duration: f64,
    pub charges_used: i64,
    pub charges_max: i64,
    pub buff: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PobBase {
    #[serde(rename = "type")]
    pub base_type: String,
    pub sub_type: String,
    pub req: PobBaseReq,
    pub armour: PobBaseArmour,
    pub weapon: PobBaseWeapon,
    pub spirit: i64,
    pub socket_limit: i64,
    pub implicit: String,
    #[serde(default)]
    pub charm: Option<PobBaseCharm>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PobGem {
    pub name: String,
    pub base_type_name: String,
    pub game_id: String,
    pub variant_id: String,
    pub granted_effect_id: String,
    pub icon: String,
    pub color: i64,
    pub id: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PobUnique {
    pub base: String,
    pub raw: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalDictFile {
    pub classes: BTreeMap<String, String>,
    pub ascendancies: BTreeMap<String, String>,
    #[serde(default)]
    pub class_aliases: BTreeMap<String, String>,
    #[serde(default)]
    pub ascendancy_aliases: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ElementsDictFile {
    pub bases: BTreeMap<String, String>,
    pub uniques: BTreeMap<String, String>,
    #[serde(default)]
    pub base_aliases: BTreeMap<String, String>,
    #[serde(default)]
    pub unique_aliases: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize)]
struct GemsDictFile {
    pub gems: BTreeMap<String, String>,
    #[serde(default)]
    pub aliases: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PobRuneSlot {
    #[serde(rename = "type")]
    pub slot_type: String,
    pub lines: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AscendancyInfo {
    pub class_name: &'static str,
    pub class_internal_id: i64,
    pub ascendancy_internal_id: &'static str,
    /// PoB2 `<Spec ascendClassId>`：该升华在本职业 ascendancies 数组中的 1-based 序位。
    pub ascend_class_id: i64,
}

/// 1_0 树上的职业/升华内部 ID（与 `vendor/pob2/src/TreeData/1_0/tree.lua` 保持一致）。
pub fn ascendancy_info(name: &str) -> Option<AscendancyInfo> {
    let (class_name, class_internal_id, ascendancy_internal_id, ascend_class_id) = match name {
        "Infernalist" => ("Witch", 1, "Witch1", 1),
        "Blood Mage" => ("Witch", 1, "Witch2", 2),
        "Lich" => ("Witch", 1, "Witch3", 3),
        "Abyssal Lich" => ("Witch", 1, "Witch3b", 4),
        "Deadeye" => ("Ranger", 2, "Ranger1", 1),
        "Pathfinder" => ("Ranger", 2, "Ranger3", 2),
        "Master at Arms" => ("Duelist", 3, "Duelist1", 1),
        "Knight" => ("Duelist", 3, "Duelist2", 2),
        "Assassin" => ("Shadow", 4, "Shadow1", 1),
        "Infiltrator" => ("Shadow", 4, "Shadow2", 2),
        "Titan" => ("Warrior", 6, "Warrior1", 1),
        "Warbringer" => ("Warrior", 6, "Warrior2", 2),
        "Smith of Kitava" => ("Warrior", 6, "Warrior3", 3),
        "Stormweaver" => ("Sorceress", 7, "Sorceress1", 1),
        "Chronomancer" => ("Sorceress", 7, "Sorceress2", 2),
        "Disciple of Varashta" => ("Sorceress", 7, "Sorceress3", 3),
        "Amazon" => ("Huntress", 8, "Huntress1", 1),
        "Spirit Walker" => ("Huntress", 8, "Huntress2", 2),
        "Ritualist" => ("Huntress", 8, "Huntress3", 3),
        "Tactician" => ("Mercenary", 9, "Mercenary1", 1),
        "Witchhunter" => ("Mercenary", 9, "Mercenary2", 2),
        "Gemling Legionnaire" => ("Mercenary", 9, "Mercenary3", 3),
        "Martial Artist" => ("Monk", 10, "Monk1", 1),
        "Invoker" => ("Monk", 10, "Monk2", 2),
        "Acolyte of Chayula" => ("Monk", 10, "Monk3", 3),
        "Oracle" => ("Druid", 11, "Druid1", 1),
        "Shaman" => ("Druid", 11, "Druid2", 2),
        _ => return None,
    };
    Some(AscendancyInfo {
        class_name,
        class_internal_id,
        ascendancy_internal_id,
        ascend_class_id,
    })
}

pub fn class_internal_id(class_name: &str) -> Option<i64> {
    match class_name {
        "Witch" => Some(1),
        "Ranger" => Some(2),
        "Duelist" => Some(3),
        "Shadow" => Some(4),
        "Warrior" => Some(6),
        "Sorceress" => Some(7),
        "Huntress" => Some(8),
        "Mercenary" => Some(9),
        "Monk" => Some(10),
        "Druid" => Some(11),
        _ => None,
    }
}

fn base_alias(cn: &str) -> Option<&'static str> {
    match cn {
        "裂隙戒指" => Some("Breach Ring"),
        "万用腰带" => Some("Utility Belt"),
        "恢弘盛装" => Some("Grand Regalia"),
        "束带长靴" => Some("Cinched Boots"),
        "统御之臂" => Some("Commanding Arm"),
        "疾奔之腿" => Some("Sprinters Leg"),
        "偏转之臂" => Some("Deflective Arm"),
        "闪避之腿" => Some("Evasive Leg"),
        "血岩项链" => Some("Bloodstone Amulet"),
        "浸润咒符" => Some("Dousing Charm"),
        "磐石咒符" => Some("Stone Charm"),
        "黄金咒符" => Some("Golden Charm"),
        "角斗士头盔" => Some("Gladiatorial Helm"),
        "符文瓦尔护手" => Some("Runeforged Vaal Mitts"),
        _ => None,
    }
}

fn unique_alias(cn: &str) -> Option<&'static str> {
    match cn {
        "法师之血" => Some("Mageblood"),
        "无生之辱" => Some("Morior Invictus"),
        "血肉玄炉" => Some("Flesh Crucible"),
        "信念的棱镜" => Some("Prism of Belief"),
        "天神之音" => Some("Voices"),
        _ => None,
    }
}

fn support_art_alias(core: &str) -> Option<&'static str> {
    match core {
        "MoreDuration" => Some("Prolonged Duration"),
        "CooldownReduction" => Some("Cooldown Recovery"),
        "IncreasedAreaOfEffect" => Some("Magnified Area"),
        "Inspiration" => Some("Efficiency"),
        "MinionMeleeSplash" => Some("Minion Splash"),
        "RushedRemnants" => Some("Harmonic Remnants"),
        "Interlude" => Some("Remnant Potency"),
        "RitualisticCurse" => Some("Ritualistic Curse"),
        _ => None,
    }
}

const WEAPON_SLOT_TYPES: &[&str] = &[
    "One Hand Mace",
    "Two Hand Mace",
    "Sceptre",
    "Spear",
    "Staff",
    "Bow",
    "Crossbow",
    "One Hand Sword",
    "Two Hand Sword",
    "One Hand Axe",
    "Two Hand Axe",
    "Claw",
    "Dagger",
    "Wand",
    "Quarterstaff",
    "Flail",
    "Talisman",
    "TrapTool",
];

const OFFHAND_SLOT_TYPES: &[&str] = &[
    "Shield",
    "Buckler",
    "Sceptre",
    "Staff",
    "Focus",
    "Quiver",
    "Dagger",
    "TrapTool",
];

fn slot_types(slot: &str) -> Option<&'static [&'static str]> {
    match slot {
        "Helm" => Some(&["Helmet"]),
        "BodyArmour" => Some(&["Body Armour"]),
        "Gloves" => Some(&["Gloves"]),
        "Boots" => Some(&["Boots"]),
        "Belt" => Some(&["Belt"]),
        "Amulet" => Some(&["Amulet"]),
        "Ring" | "Ring2" | "Ring3" => Some(&["Ring"]),
        "Weapon" | "Weapon2" => Some(WEAPON_SLOT_TYPES),
        "Offhand" | "Offhand2" => Some(OFFHAND_SLOT_TYPES),
        "IncursionArmLeft" | "IncursionArmRight" | "IncursionLegLeft" | "IncursionLegRight" => {
            Some(&["Transcendent Limb"])
        }
        "Flask" => Some(&["Flask", "Charm"]),
        "Charm" => Some(&["Charm"]),
        _ => None,
    }
}

const BASE_CN_TYPE_HINTS: &[(&str, &[&str])] = &[
    ("权杖", &["Sceptre"]),
    ("弓", &["Bow"]),
    ("十字弓", &["Crossbow"]),
    ("法杖", &["Staff"]),
    ("长矛", &["Spear"]),
    ("长棍", &["Quarterstaff"]),
    ("陷阱", &["TrapTool"]),
    ("连枷", &["Flail"]),
    ("魔符", &["Talisman"]),
    ("箭袋", &["Quiver"]),
    ("聚灵器", &["Focus"]),
    ("法器", &["Focus"]),
    ("盾", &["Shield", "Buckler"]),
    ("爪", &["Claw"]),
    ("匕首", &["Dagger"]),
    ("单手剑", &["One Hand Sword"]),
    ("双手剑", &["Two Hand Sword"]),
    ("单手斧", &["One Hand Axe"]),
    ("双手斧", &["Two Hand Axe"]),
    ("钉锤", &["One Hand Mace", "Two Hand Mace"]),
    ("巨锤", &["Two Hand Mace"]),
    ("战锤", &["One Hand Mace", "Two Hand Mace"]),
];

const ACTIVE_GRANTING_SUPPORT_NAMES: &[&str] = &[
    "Accelerated Growth",
    "Accelerated Growth II",
    "Armour Explosion",
    "Battershout",
    "Bone Shrapnel",
    "Brambleslam",
    "Burning Inscription",
    "Bursting Plague",
    "Caltrops",
    "Catalysing Elements",
    "Charged Mark",
    "Concussive Runes",
    "Corrupting Cry I",
    "Corrupting Cry II",
    "Coursing Current",
    "Crater",
    "Creeping Chill",
    "Deadly Resolve",
    "Decaying Hex",
    "Doedre's Undoing",
    "Electromagnetism",
    "Elemental Discharge",
    "Empowered Sparks I",
    "Eonyr's Thunder",
    "Fan The Flames",
    "Fan The Flames II",
    "Fiery Death",
    "Fist Of Kalguur",
    "Flame Pillar",
    "Frozen Spite",
    "Haemocrystals",
    "Hayoxi's Fulmination",
    "Impending Doom",
    "Living Lightning",
    "Living Lightning II",
    "Mana Flare",
    "Morrigan's Insight",
    "Paquate's Pact",
    "Poison Spores",
    "Quill Burst",
    "Runeforged Blades",
    "Skittering Stone I",
    "Skittering Stone II",
    "Static Shocks",
    "Stomping Ground",
    "Tawhoa's Tending",
    "Trickster's Shard",
    "Volcanic Eruption",
    "Wind Wave",
    "Xibaqua's Rending",
];

fn roman_tier(token: &str) -> Option<&'static str> {
    match token {
        "i" => Some("1"),
        "ii" => Some("2"),
        "iii" => Some("3"),
        "iv" => Some("4"),
        "v" => Some("5"),
        _ => None,
    }
}

pub fn decode_poe_art_path(url: Option<&str>) -> Option<String> {
    let url = url?.trim();
    if url.is_empty() {
        return None;
    }
    let marker = "/gen/image/";
    let start = url.find(marker)? + marker.len();
    let rest = &url[start..];
    let token = rest.split('/').next()?;
    if token.is_empty() {
        return None;
    }
    let bytes = STANDARD
        .decode(token)
        .or_else(|_| STANDARD_NO_PAD.decode(token))
        .or_else(|_| URL_SAFE.decode(token))
        .or_else(|_| URL_SAFE_NO_PAD.decode(token))
        .ok()?;
    let decoded: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    let payload = decoded.as_array()?.get(2)?.as_object()?;
    let art = payload
        .get("f")
        .and_then(|v| v.as_str())
        .or_else(|| payload.get("k").and_then(|v| v.as_str()))?;
    (!art.is_empty()).then(|| art.to_owned())
}

fn art_base_name(art: Option<&str>) -> Option<String> {
    let art = art?;
    let file = art.rsplit('/').next()?;
    let lower = file.to_ascii_lowercase();
    let stripped = if lower.ends_with(".dds") || lower.ends_with(".png") || lower.ends_with(".jpg")
    {
        &file[..file.len() - 4]
    } else {
        file
    };
    Some(stripped.to_owned())
}

fn normalize_gem_name(name: &str) -> String {
    let lower = name.to_lowercase();
    let bytes = lower.as_bytes();
    let mut out = String::with_capacity(lower.len());
    let mut i = 0;
    while i < bytes.len() {
        let ch = bytes[i];
        if ch.is_ascii_alphanumeric() || ch == b'_' {
            let start = i;
            i += 1;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            let word = &lower[start..i];
            if let Some(digit) = roman_tier(word) {
                out.push_str(digit);
            } else {
                for c in word.chars() {
                    if c.is_ascii_alphanumeric() {
                        out.push(c);
                    }
                }
            }
        } else {
            i += 1;
        }
    }
    out
}

fn normalize_core_name(core: &str) -> String {
    core.chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .map(|ch| ch.to_ascii_lowercase())
        .collect()
}

fn tier_suffix_from(name: &str) -> &'static str {
    let token = name.split_whitespace().last().unwrap_or("");
    roman_tier(&token.to_ascii_lowercase()).unwrap_or("")
}

fn reverse_unique(values: &BTreeMap<String, String>) -> HashMap<String, String> {
    let mut map: HashMap<String, String> = HashMap::new();
    for (en, cn) in values {
        if en.starts_with("[DNT") {
            continue;
        }
        match map.get(cn) {
            None => {
                map.insert(cn.clone(), en.clone());
            }
            Some(existing) if en.len() < existing.len() => {
                map.insert(cn.clone(), en.clone());
            }
            _ => {}
        }
    }
    map
}

fn reverse_simple(values: &BTreeMap<String, String>) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for (en, cn) in values {
        if en.starts_with("[DNT") {
            continue;
        }
        map.entry(cn.clone()).or_insert_with(|| en.clone());
    }
    map
}

/// 解析国服词库文件（同时支持外置资源包 `userData/assets/dict` 与仓库内 `packages/core/data/dict`）。
pub fn resolve_dict_file_path(file_name: &str, assets_dir: Option<&Path>) -> Option<PathBuf> {
    let mut candidate_dirs: Vec<PathBuf> = Vec::new();
    if let Some(dir) = assets_dir {
        candidate_dirs.push(dir.join("dict"));
        candidate_dirs.push(dir.to_path_buf());
    }
    if let Ok(env_assets) = std::env::var("POE2_ASSETS_DIR") {
        let p = PathBuf::from(env_assets);
        candidate_dirs.push(p.join("dict"));
        candidate_dirs.push(p);
    }
    if let Ok(env_user_data) = std::env::var("POE2_USER_DATA_DIR") {
        candidate_dirs.push(PathBuf::from(env_user_data).join("assets").join("dict"));
    }
    candidate_dirs.push(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../packages/core/data/dict"),
    );
    if let Ok(cwd) = std::env::current_dir() {
        candidate_dirs.push(cwd.join("packages/core/data/dict"));
        candidate_dirs.push(cwd.join("data/dict"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            candidate_dirs.push(exe_dir.join("resources/dict"));
            candidate_dirs.push(exe_dir.join("assets/dict"));
        }
    }

    for dir in candidate_dirs {
        let file = dir.join(file_name);
        if file.is_file() {
            return Some(file);
        }
    }
    None
}

pub fn read_dict_json<T: serde::de::DeserializeOwned>(
    file_name: &str,
    assets_dir: Option<&Path>,
) -> CoreResult<T> {
    let path = resolve_dict_file_path(file_name, assets_dir).ok_or_else(|| {
        CoreError::new(
            ErrorCode::InternalError,
            format!(
                "未找到国服词库文件 {file_name}（请确认已安装外置资源包 pack-dict 或存在 packages/core/data/dict）"
            ),
        )
    })?;
    let raw = fs::read_to_string(&path).map_err(|err| {
        CoreError::new(
            ErrorCode::InternalError,
            format!("读取词库文件 {} 失败: {err}", path.display()),
        )
    })?;
    serde_json::from_str::<T>(&raw).map_err(|err| {
        CoreError::new(
            ErrorCode::InternalError,
            format!("解析词库文件 {} 失败: {err}", path.display()),
        )
    })
}

pub fn dict_cache_key(assets_dir: Option<&Path>, anchor_file: &str) -> PathBuf {
    resolve_dict_file_path(anchor_file, assets_dir)
        .and_then(|p| p.parent().map(|d| fs::canonicalize(d).unwrap_or_else(|_| d.to_path_buf())))
        .unwrap_or_else(|| {
            assets_dir
                .map(Path::to_path_buf)
                .unwrap_or_else(|| PathBuf::from("<default-dict>"))
        })
}

#[derive(Debug, Clone)]
pub struct ResolvedGem {
    pub name: String,
    pub tier: String,
    /// 该宝石在 PoB2 skill group 的 activeSkillList 中是否会产出主动技能位（含主动技能与授予主动技能的辅助宝石）。
    pub produces_active_skill: bool,
}

fn is_support_pob_gem(gem: &PobGem) -> bool {
    gem.base_type_name.is_empty()
        && (gem.granted_effect_id.starts_with("Support") || gem.game_id.contains("Support"))
}

fn to_resolved_gem(gem: &PobGem, tier: &str) -> ResolvedGem {
    let is_active_granting = ACTIVE_GRANTING_SUPPORT_NAMES.contains(&gem.name.as_str());
    ResolvedGem {
        name: gem.name.clone(),
        tier: tier.to_owned(),
        produces_active_skill: !is_support_pob_gem(gem) || is_active_granting,
    }
}

#[derive(Debug)]
pub struct WegameDicts {
    pub classes: GlobalDictFile,
    pub class_by_cn: HashMap<String, String>,
    pub ascendancy_by_cn: HashMap<String, String>,
    pub unique_by_cn: HashMap<String, String>,
    pub base_by_cn: HashMap<String, String>,
    pub gem_by_cn: HashMap<String, String>,
    pub bases: BTreeMap<String, PobBase>,
    pub uniques: BTreeMap<String, PobUnique>,
    pub gems: Vec<PobGem>,
    pub gem_names: HashSet<String>,
    pub gem_by_icon: HashMap<String, Vec<usize>>,
    pub jewel_slots: Vec<i64>,
    pub runes: BTreeMap<String, BTreeMap<String, PobRuneSlot>>,
}

static DICTS_CACHE: OnceLock<RwLock<HashMap<PathBuf, Arc<WegameDicts>>>> = OnceLock::new();

pub fn load_wegame_dicts() -> CoreResult<Arc<WegameDicts>> {
    load_wegame_dicts_from(None)
}

pub fn load_wegame_dicts_from(assets_dir: Option<&Path>) -> CoreResult<Arc<WegameDicts>> {
    let key = dict_cache_key(assets_dir, "classes.json");
    let cache = DICTS_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
    if let Ok(guard) = cache.read() {
        if let Some(existing) = guard.get(&key) {
            return Ok(Arc::clone(existing));
        }
    }

    let classes: GlobalDictFile = read_dict_json("classes.json", assets_dir)?;
    let elements: ElementsDictFile = read_dict_json("items.json", assets_dir)?;
    let gems_dict: GemsDictFile = read_dict_json("gems.json", assets_dir)?;
    let bases: BTreeMap<String, PobBase> = read_dict_json("pob-bases.json", assets_dir)?;
    let uniques: BTreeMap<String, PobUnique> = read_dict_json("pob-uniques.json", assets_dir)?;
    let gems: Vec<PobGem> = read_dict_json("pob-gems.json", assets_dir)?;
    let jewel_slots: Vec<i64> = read_dict_json("wegame-jewel-slots.json", assets_dir)?;
    let runes: BTreeMap<String, BTreeMap<String, PobRuneSlot>> =
        read_dict_json("pob-runes.json", assets_dir)?;

    let mut gem_by_icon: HashMap<String, Vec<usize>> = HashMap::new();
    for (idx, gem) in gems.iter().enumerate() {
        if let Some(base) = art_base_name(Some(&gem.icon)) {
            gem_by_icon
                .entry(base.to_ascii_lowercase())
                .or_default()
                .push(idx);
        }
    }

    let mut class_by_cn = reverse_simple(&classes.classes);
    for (k, v) in &classes.class_aliases {
        class_by_cn.insert(k.clone(), v.clone());
    }

    let mut ascendancy_by_cn = reverse_simple(&classes.ascendancies);
    for (k, v) in &classes.ascendancy_aliases {
        ascendancy_by_cn.insert(k.clone(), v.clone());
    }

    let mut unique_by_cn = reverse_unique(&elements.uniques);
    for (k, v) in &elements.unique_aliases {
        unique_by_cn.insert(k.clone(), v.clone());
    }

    let mut base_by_cn = reverse_simple(&elements.bases);
    for (k, v) in &elements.base_aliases {
        base_by_cn.insert(k.clone(), v.clone());
    }

    let mut gem_by_cn = reverse_simple(&gems_dict.gems);
    for (k, v) in &gems_dict.aliases {
        gem_by_cn.insert(k.clone(), v.clone());
    }

    let gem_names: HashSet<String> = gems.iter().map(|g| g.name.clone()).collect();

    let built = Arc::new(WegameDicts {
        classes,
        class_by_cn,
        ascendancy_by_cn,
        unique_by_cn,
        base_by_cn,
        gem_by_cn,
        bases,
        uniques,
        gems,
        gem_names,
        gem_by_icon,
        jewel_slots,
        runes,
    });

    if let Ok(mut guard) = cache.write() {
        guard.insert(key, Arc::clone(&built));
    }
    Ok(built)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClassResolution {
    pub class_name: String,
    pub class_internal_id: i64,
    pub ascend_class_name: Option<String>,
    pub ascendancy_internal_id: String,
    pub ascend_class_id: i64,
}

pub fn resolve_class(
    dicts: &WegameDicts,
    class_name: Option<&str>,
    ascendancy: Option<&str>,
) -> Option<ClassResolution> {
    let resolve_class_en = |value: &str| -> Option<String> {
        if class_internal_id(value).is_some() {
            return Some(value.to_owned());
        }
        let en = dicts.class_by_cn.get(value)?;
        class_internal_id(en).map(|_| en.clone())
    };
    let resolve_ascend_en = |value: &str| -> Option<String> {
        if ascendancy_info(value).is_some() {
            return Some(value.to_owned());
        }
        let en = dicts.ascendancy_by_cn.get(value)?;
        ascendancy_info(en).map(|_| en.clone())
    };

    let mut ascend = ascendancy.and_then(resolve_ascend_en);
    let mut klass = class_name.and_then(resolve_class_en);
    if klass.is_none() {
        if let Some(cn) = class_name {
            if ascend.is_none() {
                ascend = resolve_ascend_en(cn);
            }
        }
    }
    if klass.is_none() {
        if let Some(ref asc) = ascend {
            klass = ascendancy_info(asc).map(|info| info.class_name.to_owned());
        }
    }
    let klass = klass?;

    if let Some(ref asc) = ascend {
        let info = ascendancy_info(asc)?;
        if info.class_name != klass {
            return None;
        }
        Some(ClassResolution {
            class_name: klass,
            class_internal_id: info.class_internal_id,
            ascend_class_name: Some(asc.clone()),
            ascendancy_internal_id: info.ascendancy_internal_id.to_owned(),
            ascend_class_id: info.ascend_class_id,
        })
    } else {
        Some(ClassResolution {
            class_internal_id: class_internal_id(&klass).unwrap_or(0),
            class_name: klass,
            ascend_class_name: None,
            ascendancy_internal_id: String::new(),
            ascend_class_id: 0,
        })
    }
}

pub fn resolve_unique_name(dicts: &WegameDicts, name: &str) -> Option<String> {
    let direct = unique_alias(name)
        .map(str::to_owned)
        .or_else(|| dicts.unique_by_cn.get(name).cloned())?;
    dicts.uniques.contains_key(&direct).then_some(direct)
}

fn unique_name_from_art(art: Option<&str>) -> Option<String> {
    let base = art_base_name(art)?;
    let chars: Vec<char> = base.chars().collect();
    let mut out = String::with_capacity(base.len() + 4);
    for (idx, &ch) in chars.iter().enumerate() {
        if idx > 0 {
            let prev = chars[idx - 1];
            if (prev.is_ascii_lowercase() || prev.is_ascii_digit()) && ch.is_ascii_uppercase() {
                out.push(' ');
            }
        }
        out.push(ch);
    }
    Some(out)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BaseConfidence {
    Exact,
    Unique,
    Alias,
    Fuzzy,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BaseResolution {
    pub name: String,
    pub confidence: BaseConfidence,
}

pub fn resolve_base_name(
    dicts: &WegameDicts,
    slot: &str,
    base_cn: Option<&str>,
    unique_en: Option<&str>,
    requirements: &[GearRequirement],
    runic: bool,
    class_hint: Option<&str>,
) -> Option<BaseResolution> {
    if let Some(unique_name) = unique_en {
        if let Some(unique) = dicts.uniques.get(unique_name) {
            return Some(BaseResolution {
                name: unique.base.clone(),
                confidence: BaseConfidence::Unique,
            });
        }
    }
    if let Some(cn) = base_cn {
        if dicts.bases.contains_key(cn) {
            return Some(BaseResolution {
                name: cn.to_owned(),
                confidence: BaseConfidence::Exact,
            });
        }
        if let Some(exact) = dicts.base_by_cn.get(cn) {
            if dicts.bases.contains_key(exact) {
                return Some(BaseResolution {
                    name: exact.clone(),
                    confidence: BaseConfidence::Exact,
                });
            }
        }
        if let Some(alias) = base_alias(cn) {
            if dicts.bases.contains_key(alias) {
                return Some(BaseResolution {
                    name: alias.to_owned(),
                    confidence: BaseConfidence::Alias,
                });
            }
        }
    }

    let allowed_slot_types = slot_types(slot)?;
    if allowed_slot_types.is_empty() {
        return None;
    }

    let mut types: Vec<&str> = allowed_slot_types.to_vec();
    if let Some(hint_source) = class_hint.or(base_cn) {
        for (keyword, hinted) in BASE_CN_TYPE_HINTS {
            if !hint_source.contains(keyword) {
                continue;
            }
            let overlap: Vec<&str> = hinted
                .iter()
                .copied()
                .filter(|t| allowed_slot_types.contains(t))
                .collect();
            if !overlap.is_empty() {
                types = overlap;
                break;
            }
        }
    }

    let mut req_level = 0i64;
    let mut req_str = 0i64;
    let mut req_dex = 0i64;
    let mut req_int = 0i64;
    for entry in requirements {
        let Ok(value) = entry.value.trim().parse::<i64>() else {
            continue;
        };
        match entry.name.as_str() {
            "等级" => req_level = value,
            "力量" => req_str = value,
            "敏捷" => req_dex = value,
            "智慧" => req_int = value,
            _ => {}
        }
    }

    let mut best: Option<(String, i64)> = None;
    for (name, base) in &dicts.bases {
        if !types.contains(&base.base_type.as_str()) {
            continue;
        }
        if runic && !name.starts_with("Runeforged ") {
            continue;
        }
        let level_diff = (base.req.level - req_level).abs();
        if req_level > 0 && level_diff > 12 {
            continue;
        }
        let attr_diff = (base.req.str - req_str).abs()
            + (base.req.dex - req_dex).abs()
            + (base.req.int - req_int).abs();
        if req_str + req_dex + req_int > 0 && attr_diff > 25 {
            continue;
        }
        let score = level_diff * 4 + attr_diff;
        if best.as_ref().is_none_or(|(_, best_score)| score < *best_score) {
            best = Some((name.clone(), score));
        }
    }

    best.map(|(name, _)| BaseResolution {
        name,
        confidence: BaseConfidence::Fuzzy,
    })
}

#[derive(Debug, Clone, Copy)]
pub struct GemContext<'a> {
    pub support: bool,
    pub icon: Option<&'a str>,
    pub gem_skill_icon: Option<&'a str>,
}

pub fn resolve_gem(dicts: &WegameDicts, name: &str, context: GemContext<'_>) -> Option<ResolvedGem> {
    let tier = tier_suffix_from(name);
    let alias_override = match name {
        "特克罗的复仇" => Some("Tecrod's Revenge"),
        "卡莉莎的强音" => Some("Kalisa's Crescendo"),
        "阿曼娜姆的奉纳" => Some("Amanamu's Tithe"),
        "布鲁特斯之脑" => Some("Brutus' Brain"),
        _ => None,
    };
    if let Some(dict_name) = alias_override.or_else(|| dicts.gem_by_cn.get(name).map(String::as_str))
    {
        if let Some(matched) = dicts.gems.iter().find(|g| g.name == dict_name) {
            return Some(to_resolved_gem(matched, tier));
        }
    }

    let icon_art = if context.support {
        context.icon
    } else {
        context.gem_skill_icon
    };
    let decoded = decode_poe_art_path(icon_art);
    let base = art_base_name(decoded.as_deref());

    if !context.support {
        if let Some(ref base_str) = base {
            if let Some(indices) = dicts.gem_by_icon.get(&base_str.to_ascii_lowercase()) {
                if !indices.is_empty() {
                    let preferred = indices
                        .iter()
                        .map(|&i| &dicts.gems[i])
                        .find(|gem| {
                            !gem.base_type_name.is_empty()
                                && normalize_gem_name(&gem.base_type_name)
                                    .contains(&normalize_gem_name(&gem.name))
                        })
                        .unwrap_or(&dicts.gems[indices[0]]);
                    return Some(to_resolved_gem(preferred, tier));
                }
            }
        }
    }

    if context.support {
        if let Some(ref base_str) = base {
            let core = base_str.strip_suffix("SupportGem").unwrap_or(base_str);
            let core_key = format!("{}{tier}", normalize_core_name(core));
            if let Some(alias) = support_art_alias(core) {
                let target = normalize_gem_name(&format!("{alias}{tier}"));
                if let Some(by_alias) = dicts
                    .gems
                    .iter()
                    .find(|gem| normalize_gem_name(&gem.name) == target)
                {
                    return Some(to_resolved_gem(by_alias, tier));
                }
            }
            if let Some(by_name) = dicts
                .gems
                .iter()
                .find(|gem| normalize_gem_name(&gem.name) == core_key)
            {
                return Some(to_resolved_gem(by_name, tier));
            }
            if base_str.ends_with("SupportGem") {
                let core_lower = core.to_ascii_lowercase();
                if let Some(by_game_id) = dicts.gems.iter().find(|gem| {
                    gem.game_id.to_ascii_lowercase().contains(&core_lower)
                        && (tier.is_empty() || normalize_gem_name(&gem.name).ends_with(tier))
                }) {
                    return Some(to_resolved_gem(by_game_id, tier));
                }
            }
        }
    }

    let target = normalize_gem_name(name);
    dicts
        .gems
        .iter()
        .find(|gem| normalize_gem_name(&gem.name) == target)
        .map(|gem| to_resolved_gem(gem, tier))
}

pub fn resolve_jewel_base(dicts: &WegameDicts, icon: Option<&str>) -> Option<String> {
    let decoded = decode_poe_art_path(icon);
    let base = art_base_name(decoded.as_deref())?;
    let stripped = base.strip_suffix("Jewel").unwrap_or(&base);
    if let Some(alias) = dicts.base_by_cn.get(stripped) {
        return Some(alias.clone());
    }
    if dicts.bases.contains_key(stripped) {
        return Some(stripped.to_owned());
    }
    let with_suffix = format!("{stripped} Jewel");
    if dicts.bases.contains_key(&with_suffix) {
        return Some(with_suffix);
    }
    None
}

pub fn resolve_unique_from_art(dicts: &WegameDicts, icon: Option<&str>) -> Option<String> {
    let decoded = decode_poe_art_path(icon);
    let candidate = unique_name_from_art(decoded.as_deref())?;
    if dicts.uniques.contains_key(&candidate) {
        return Some(candidate);
    }
    let lower = candidate.to_ascii_lowercase();
    for key in dicts.uniques.keys() {
        if key.to_ascii_lowercase() == lower {
            return Some(key.clone());
        }
    }
    None
}

pub fn pob_gem_exists(dicts: &WegameDicts, name: &str) -> bool {
    dicts.gem_names.contains(name)
}
