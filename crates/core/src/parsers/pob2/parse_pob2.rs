use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use poe2_contracts::{
    GearProperty, GearRequirement, GearSlot, ItemRarity, OfficialPanel, OfficialSkillDps, SkillGem,
    SkillGroup, SpiritSummary, TreeJewel, TreeSummary, WeaponSet,
};
use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;
use regex::Regex;
use serde::Deserialize;

use crate::errors::{CoreError, CoreResult};
use crate::util::looks_like_mod_line;

#[derive(Debug, Clone, PartialEq)]
pub struct ParsedPobBuild {
    pub character_name: Option<String>,
    pub class_name: Option<String>,
    pub ascendancy: Option<String>,
    pub level: Option<i32>,
    pub main_skill: Option<String>,
    pub gear: Vec<GearSlot>,
    pub active_weapon_set: WeaponSet,
    pub skills: Vec<SkillGroup>,
    pub tree: TreeSummary,
    pub spirit: SpiritSummary,
    pub config: BTreeMap<String, String>,
    pub official_panel: Option<OfficialPanel>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CharmMeta {
    duration: serde_json::Value,
    charges_used: serde_json::Value,
    charges_max: serde_json::Value,
    #[serde(default)]
    buff: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct BaseMeta {
    #[serde(default)]
    charm: Option<CharmMeta>,
}

fn format_json_scalar(val: &serde_json::Value) -> String {
    match val {
        serde_json::Value::Number(n) => n.to_string(),
        serde_json::Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn candidate_dict_paths(filename: &str) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Ok(assets_dir) = std::env::var("POE2_ASSETS_DIR") {
        let trimmed = assets_dir.trim();
        if !trimmed.is_empty() {
            paths.push(Path::new(trimmed).join("dict").join(filename));
            paths.push(Path::new(trimmed).join(filename));
        }
    }
    paths.push(PathBuf::from("packages/core/data/dict").join(filename));
    paths.push(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../packages/core/data/dict")
            .join(filename),
    );
    paths
}

fn load_pob_charm_bases() -> &'static BTreeMap<String, CharmMeta> {
    static BASES: OnceLock<BTreeMap<String, CharmMeta>> = OnceLock::new();
    BASES.get_or_init(|| {
        for path in candidate_dict_paths("pob-bases.json") {
            if let Ok(bytes) = std::fs::read(&path) {
                if let Ok(raw) = serde_json::from_slice::<BTreeMap<String, BaseMeta>>(&bytes) {
                    return raw
                        .into_iter()
                        .filter_map(|(key, val)| val.charm.map(|c| (key, c)))
                        .collect();
                }
            }
        }
        BTreeMap::new()
    })
}

pub(crate) fn load_jewel_slots() -> &'static [i64] {
    static SLOTS: OnceLock<Vec<i64>> = OnceLock::new();
    SLOTS.get_or_init(|| {
        for path in candidate_dict_paths("wegame-jewel-slots.json") {
            if let Ok(bytes) = std::fs::read(&path) {
                if let Ok(slots) = serde_json::from_slice::<Vec<i64>>(&bytes) {
                    return slots;
                }
            }
        }
        // 内置 68 个 PoE2 珠宝孔静态备份，确保即使未安装外置 pack-dict 也可无损更新珠宝插槽
        vec![
            26725, 36634, 33989, 41263, 60735, 61834, 31683, 28475, 6230, 48768, 34483, 7960,
            46882, 55190, 61419, 2491, 54127, 32763, 26196, 33631, 21984, 59740, 63132, 36044,
            17788, 62152, 26178, 23960, 39087, 3367, 11184, 36578, 20785, 42961, 11753, 23788,
            54258, 39047, 45196, 40415, 58953, 19598, 15484, 24912, 22613, 42747, 51396, 47055,
            17820, 38296, 53779, 32671, 25809, 15438, 28544, 36130, 50864, 29123, 13511, 25970,
            344, 60028, 38615, 60234, 57242, 27860, 16878, 43398,
        ]
    })
}

fn rarity_from_pob(raw: &str) -> ItemRarity {
    match raw.to_ascii_lowercase().as_str() {
        "normal" => ItemRarity::Normal,
        "magic" => ItemRarity::Magic,
        "rare" => ItemRarity::Rare,
        "unique" | "relic" => ItemRarity::Unique,
        "gem" => ItemRarity::Gem,
        "currency" => ItemRarity::Currency,
        _ => ItemRarity::Unknown,
    }
}

fn rarity_to_int(rarity: ItemRarity) -> i32 {
    match rarity {
        ItemRarity::Magic => 1,
        ItemRarity::Rare => 2,
        ItemRarity::Unique => 3,
        _ => 0,
    }
}

fn pob_property_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)^(物品等级|Quality|Sockets|Level|LevelReq|Requires|需求|质量|插槽|等级|品质|Armour|Evasion|Energy Shield|Ward|Spirit|Physical Damage|Elemental Damage|Chaos Damage|Critical Hit Chance|Attacks per Second|Weapon Range|Reload Time|Block Chance|Charm Slots|Limited to)\s*[:：]",
        )
        .expect("pob property regex")
    })
}

fn pob_meta_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)^(Unique ID|Implicits?|Explicit Mods|Enchant Mods|Rune Mods|Prefix|Suffix|(?:Has|Selected) (?:Alt )?Variant(?: Two| Three| Four| Five)?|Allow Duplicate Variants|Variant|Crafted|League|Radius|Item Level|Stack Size|Class|Item Class|Catalyst)\s*[:：]",
        )
        .expect("pob meta regex")
    })
}

fn grants_skill_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)^(?:Grants Skill|赋予技能|获得技能)\s*[:：]\s*(.+)$")
            .expect("grants skill regex")
    })
}

fn ring_reflection_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?im)^[ \t]*(?:Reflects opposite Ring|映射另一枚戒指)[ \t]*$")
            .expect("ring reflection regex")
    })
}

pub fn has_ring_reflection_mod(text: &str) -> bool {
    ring_reflection_re().is_match(text)
}

fn pob_text_mod_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)^(?:Legacy of |Used when |Grants? |(?:You (?:are )?)?Immune to |Cannot be )")
            .expect("pob text mod regex")
    })
}

fn charm_slot_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)^Charm(?: \d+)?$").expect("charm slot regex"))
}

fn display_property_label(key_lower: &str) -> Option<&'static str> {
    match key_lower {
        "quality" | "品质" | "质量" => Some("品质"),
        "spirit" => Some("精魂"),
        "armour" => Some("护甲"),
        "evasion" => Some("闪避值"),
        "energy shield" => Some("能量护盾"),
        "ward" => Some("符文结界"),
        "block chance" => Some("格挡率"),
        "physical damage" => Some("物理伤害"),
        "elemental damage" => Some("元素伤害"),
        "chaos damage" => Some("混沌伤害"),
        "critical hit chance" => Some("暴击率"),
        "attacks per second" => Some("每秒攻击次数"),
        "charm slots" => Some("咒符栏位"),
        _ => None,
    }
}

fn add_pob_charm_properties(
    base_type: Option<&str>,
    name: &str,
    properties: &mut Vec<GearProperty>,
) {
    let bases = load_pob_charm_bases();
    let charm = if let Some(bt) = base_type {
        bases.get(bt)
    } else {
        bases
            .iter()
            .find(|(key, _)| name.contains(key.as_str()))
            .map(|(_, val)| val)
    };
    let Some(charm) = charm else {
        return;
    };
    properties.push(GearProperty {
        name: "基础持续时间".to_owned(),
        values: vec![format_json_scalar(&charm.duration)],
    });
    properties.push(GearProperty {
        name: "基础充能消耗".to_owned(),
        values: vec![format_json_scalar(&charm.charges_used)],
    });
    properties.push(GearProperty {
        name: "基础充能上限".to_owned(),
        values: vec![format_json_scalar(&charm.charges_max)],
    });
    if let Some(buff) = charm.buff.as_deref().filter(|s| !s.is_empty()) {
        properties.push(GearProperty {
            name: "基础效果".to_owned(),
            values: vec![buff.to_owned()],
        });
    }
}

fn push_requirement(requirements: &mut Vec<GearRequirement>, name: &str, value: String) {
    if let Some(existing) = requirements.iter_mut().find(|entry| entry.name == name) {
        existing.value = value;
        return;
    }
    requirements.push(GearRequirement {
        name: name.to_owned(),
        value,
    });
}

fn parse_pob_property_line(
    line: &str,
    properties: &mut Vec<GearProperty>,
    requirements: &mut Vec<GearRequirement>,
) -> bool {
    static COLON_RE: OnceLock<Regex> = OnceLock::new();
    static REQ_LVL_RE: OnceLock<Regex> = OnceLock::new();
    static REQ_STR_RE: OnceLock<Regex> = OnceLock::new();
    static REQ_DEX_RE: OnceLock<Regex> = OnceLock::new();
    static REQ_INT_RE: OnceLock<Regex> = OnceLock::new();

    let colon_re =
        COLON_RE.get_or_init(|| Regex::new(r"^([^:：]+)\s*[:：]\s*(.+)$").expect("colon re"));
    let Some(cap) = colon_re.captures(line) else {
        return false;
    };
    let raw_key = cap.get(1).map_or("", |m| m.as_str().trim());
    let key_lower = raw_key.to_lowercase();
    let raw_val = cap.get(2).map_or("", |m| m.as_str().trim());

    if key_lower == "levelreq" {
        if let Ok(lvl) = raw_val.parse::<i32>() {
            if lvl > 0 {
                push_requirement(requirements, "等级", lvl.to_string());
            }
        }
        return true;
    }

    if key_lower == "requires" || raw_key == "需求" {
        let lvl_re = REQ_LVL_RE.get_or_init(|| {
            Regex::new(r"(?i)(?:Level|等级)\s*[:：]?\s*(\d+)").expect("req level re")
        });
        if let Some(m) = lvl_re.captures(raw_val).and_then(|c| c.get(1)) {
            if m.as_str().parse::<i32>().unwrap_or(0) > 0 {
                push_requirement(requirements, "等级", m.as_str().to_owned());
            }
        }

        let str_re = REQ_STR_RE.get_or_init(|| {
            Regex::new(r"(?i)(\d+)\s*(?:Str|Strength|力量)|力量\s*[:：]?\s*(\d+)")
                .expect("req str re")
        });
        let dex_re = REQ_DEX_RE.get_or_init(|| {
            Regex::new(r"(?i)(\d+)\s*(?:Dex|Dexterity|敏捷)|敏捷\s*[:：]?\s*(\d+)")
                .expect("req dex re")
        });
        let int_re = REQ_INT_RE.get_or_init(|| {
            Regex::new(r"(?i)(\d+)\s*(?:Int|Intelligence|智慧)|智慧\s*[:：]?\s*(\d+)")
                .expect("req int re")
        });

        for (re, label) in [(str_re, "力量"), (dex_re, "敏捷"), (int_re, "智慧")] {
            if let Some(c) = re.captures(raw_val) {
                if let Some(m) = c.get(1).or_else(|| c.get(2)) {
                    if m.as_str().parse::<i32>().unwrap_or(0) > 0 {
                        push_requirement(requirements, label, m.as_str().to_owned());
                    }
                }
            }
        }
        return true;
    }

    if let Some(cn_label) = display_property_label(&key_lower) {
        if !raw_val.is_empty() {
            let display_val = if cn_label == "品质" {
                let normalized = raw_val.replace('%', "");
                let normalized = normalized.strip_prefix('+').unwrap_or(&normalized);
                format!("+{normalized}%")
            } else {
                raw_val.to_owned()
            };
            if let Some(existing) = properties.iter_mut().find(|entry| entry.name == cn_label) {
                existing.values = vec![display_val];
            } else {
                properties.push(GearProperty {
                    name: cn_label.to_owned(),
                    values: vec![display_val],
                });
            }
            return true;
        }
    }
    false
}

fn clean_pob_mod_tags(line: &str) -> String {
    static TAG_RE: OnceLock<Regex> = OnceLock::new();
    let re = TAG_RE.get_or_init(|| Regex::new(r"\{[^}]*\}").expect("pob tag re"));
    re.replace_all(line, "").trim().to_owned()
}

pub fn parse_pob_item_text(text: &str, slot: &str) -> GearSlot {
    static RARITY_RE: OnceLock<Regex> = OnceLock::new();
    static CORRUPTED_RE: OnceLock<Regex> = OnceLock::new();
    static ITEM_LEVEL_RE: OnceLock<Regex> = OnceLock::new();
    static IMPLICITS_RE: OnceLock<Regex> = OnceLock::new();
    static RUNE_TAG_RE: OnceLock<Regex> = OnceLock::new();
    static ENCHANT_TAG_RE: OnceLock<Regex> = OnceLock::new();

    let rarity_re =
        RARITY_RE.get_or_init(|| Regex::new(r"(?i)^Rarity:\s*([A-Za-z]+)").expect("rarity re"));
    let corrupted_re = CORRUPTED_RE
        .get_or_init(|| Regex::new(r"(?i)^(?:已腐化|Corrupted)$").expect("corrupted re"));
    let item_level_re = ITEM_LEVEL_RE.get_or_init(|| {
        Regex::new(r"(?i)^(?:物品等级|Item Level)\s*[:：]\s*(\d+)").expect("item level re")
    });
    let implicits_re = IMPLICITS_RE
        .get_or_init(|| Regex::new(r"(?i)^Implicits\s*[:：]\s*(\d+)").expect("implicits re"));
    let rune_tag_re = RUNE_TAG_RE.get_or_init(|| Regex::new(r"(?i)\{rune\}").expect("rune tag re"));
    let enchant_tag_re =
        ENCHANT_TAG_RE.get_or_init(|| Regex::new(r"(?i)\{enchant\}").expect("enchant tag re"));

    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !(line.len() >= 4 && line.bytes().all(|b| b == b'-')))
        .collect();

    let mut rarity = ItemRarity::Unknown;
    let mut name = String::new();
    let mut base_type: Option<String> = None;
    let mut item_level: Option<i32> = None;
    let mut corrupted = false;
    let mut implicit_remaining: usize = 0;
    let mut properties: Vec<GearProperty> = Vec::new();
    let mut requirements: Vec<GearRequirement> = Vec::new();
    let mut implicit_mods: Vec<String> = Vec::new();
    let mut enchant_mods: Vec<String> = Vec::new();
    let mut rune_mods: Vec<String> = Vec::new();
    let mut explicit_mods: Vec<String> = Vec::new();
    let mut mods: Vec<String> = Vec::new();
    let mut header_stage: u8 = 0;

    for line in lines {
        if let Some(cap) = rarity_re.captures(line) {
            if let Some(m) = cap.get(1) {
                rarity = rarity_from_pob(m.as_str());
                header_stage = 1;
                continue;
            }
        }
        if header_stage == 1 {
            name = line.to_owned();
            header_stage = if matches!(rarity, ItemRarity::Normal | ItemRarity::Magic) {
                3
            } else {
                2
            };
            continue;
        }
        if header_stage == 2 {
            if !pob_meta_re().is_match(line)
                && !pob_property_re().is_match(line)
                && !corrupted_re.is_match(line)
            {
                base_type = Some(line.to_owned());
                header_stage = 3;
                continue;
            }
            header_stage = 3;
        }
        if corrupted_re.is_match(line) {
            corrupted = true;
            continue;
        }
        if let Some(m) = item_level_re.captures(line).and_then(|c| c.get(1)) {
            item_level = m.as_str().parse::<i32>().ok();
            continue;
        }
        if let Some(m) = implicits_re.captures(line).and_then(|c| c.get(1)) {
            implicit_remaining = m.as_str().parse::<usize>().unwrap_or(0);
            continue;
        }
        if pob_property_re().is_match(line) {
            parse_pob_property_line(line, &mut properties, &mut requirements);
            continue;
        }
        if pob_meta_re().is_match(line) {
            continue;
        }

        let has_rune_tag = rune_tag_re.is_match(line);
        let has_enchant_tag = enchant_tag_re.is_match(line);
        let cleaned = clean_pob_mod_tags(line);
        if cleaned.is_empty() {
            continue;
        }
        let is_grant_skill = grants_skill_re().is_match(&cleaned);
        if implicit_remaining == 0
            && !is_grant_skill
            && !has_rune_tag
            && !has_enchant_tag
            && !ring_reflection_re().is_match(&cleaned)
            && !pob_text_mod_re().is_match(&cleaned)
            && !looks_like_mod_line(&cleaned)
        {
            continue;
        }

        if implicit_remaining > 0 {
            implicit_remaining -= 1;
            if has_rune_tag {
                rune_mods.push(cleaned.clone());
            } else if has_enchant_tag {
                enchant_mods.push(cleaned.clone());
            } else {
                implicit_mods.push(cleaned.clone());
            }
        } else if has_rune_tag {
            rune_mods.push(cleaned.clone());
        } else if has_enchant_tag {
            enchant_mods.push(cleaned.clone());
        } else {
            explicit_mods.push(cleaned.clone());
        }
        mods.push(cleaned);
    }

    if charm_slot_re().is_match(slot) {
        add_pob_charm_properties(base_type.as_deref(), &name, &mut properties);
    }

    GearSlot {
        slot: slot.to_owned(),
        raw_text: Some(text.to_owned()),
        name: if name.is_empty() {
            slot.to_owned()
        } else {
            name
        },
        base_type,
        rarity,
        item_level,
        corrupted,
        slot_index: None,
        foil: None,
        mods: Some(mods),
        runic: None,
        rune_mods: (!rune_mods.is_empty()).then_some(rune_mods),
        icon: None,
        properties: (!properties.is_empty()).then_some(properties),
        requirements: (!requirements.is_empty()).then_some(requirements),
        implicit_mods: (!implicit_mods.is_empty()).then_some(implicit_mods),
        enchant_mods: (!enchant_mods.is_empty()).then_some(enchant_mods),
        explicit_mods: (!explicit_mods.is_empty()).then_some(explicit_mods),
        flavour_text: None,
        socketed_runes: None,
    }
}

/// 补齐旧版存档漏掉的腰带和护符词缀，保留图标和导入来源的其他信息。
pub fn refresh_pob_gear_display(gear: &[GearSlot]) -> Vec<GearSlot> {
    static RARITY_PREFIX_RE: OnceLock<Regex> = OnceLock::new();
    let rarity_prefix = RARITY_PREFIX_RE
        .get_or_init(|| Regex::new(r"(?i)^\s*Rarity:").expect("rarity prefix regex"));

    gear.iter()
        .map(|item| {
            let is_belt_or_charm = item.slot == "Belt" || charm_slot_re().is_match(&item.slot);
            let Some(raw_text) = item.raw_text.as_deref() else {
                return item.clone();
            };
            if !is_belt_or_charm || !rarity_prefix.is_match(raw_text) {
                return item.clone();
            }
            let reparsed = parse_pob_item_text(raw_text, &item.slot);
            let known: HashSet<&str> = item
                .properties
                .as_deref()
                .unwrap_or(&[])
                .iter()
                .map(|p| p.name.as_str())
                .collect();
            let missing: Vec<GearProperty> = reparsed
                .properties
                .unwrap_or_default()
                .into_iter()
                .filter(|p| !known.contains(p.name.as_str()))
                .collect();
            let previous: Vec<String> = if let Some(existing_mods) = &item.mods {
                existing_mods.clone()
            } else {
                let mut combined = item.implicit_mods.clone().unwrap_or_default();
                combined.extend(item.explicit_mods.clone().unwrap_or_default());
                combined
            };
            let reparsed_mods = reparsed.mods.clone().unwrap_or_default();
            let mods_changed = reparsed_mods.len() != previous.len()
                || reparsed_mods
                    .iter()
                    .enumerate()
                    .any(|(idx, m)| previous.get(idx) != Some(m));

            let mut updated = item.clone();
            if mods_changed {
                updated.mods = reparsed.mods;
                updated.implicit_mods = reparsed.implicit_mods;
                updated.explicit_mods = reparsed.explicit_mods;
                updated.enchant_mods = reparsed.enchant_mods;
                updated.rune_mods = reparsed.rune_mods;
            }
            if !missing.is_empty() {
                let mut props = updated.properties.unwrap_or_default();
                props.extend(missing);
                updated.properties = Some(props);
            }
            updated
        })
        .collect()
}

/// 若旧存档的卡兰德之触缺失 `Reflects opposite Ring` 词缀，从原始 XML 恢复。
pub fn restore_kalandra_ring_mods(gear: &[GearSlot], raw_xml: &str) -> Vec<GearSlot> {
    let needs_restore = gear.iter().any(|g| {
        g.rarity == ItemRarity::Unique
            && g.raw_text.as_deref().is_some_and(has_ring_reflection_mod)
            && !g
                .mods
                .as_deref()
                .or(g.explicit_mods.as_deref())
                .unwrap_or(&[])
                .iter()
                .any(|m| has_ring_reflection_mod(m))
    });
    if !needs_restore {
        return gear.to_vec();
    }
    if let Ok(parsed) = parse_pob_xml(raw_xml) {
        if parsed.gear.len() >= gear.len() && !parsed.gear.is_empty() {
            return parsed.gear;
        }
    }
    gear.to_vec()
}

#[derive(Debug, Clone)]
struct XmlElem {
    name: String,
    attrs: Vec<(String, String)>,
    text: String,
    children: Vec<XmlElem>,
}

impl XmlElem {
    fn attr(&self, key: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
    }

    fn int_attr(&self, key: &str) -> Option<i32> {
        self.attr(key)?.trim().parse::<i32>().ok()
    }

    fn child(&self, tag: &str) -> Option<&XmlElem> {
        self.children.iter().find(|c| c.name == tag)
    }

    fn children_named<'a>(&'a self, tag: &'a str) -> Vec<&'a XmlElem> {
        self.children.iter().filter(|c| c.name == tag).collect()
    }
}

fn decode_element_start(start: &BytesStart<'_>, reader: &Reader<&[u8]>) -> CoreResult<XmlElem> {
    let name = reader
        .decoder()
        .decode(start.name().as_ref())
        .map_err(|err| CoreError::pob_parse(format!("XML 标签解码失败：{err}")))?
        .into_owned();
    let mut attrs = Vec::new();
    for attr_res in start.attributes().with_checks(false) {
        let attr =
            attr_res.map_err(|err| CoreError::pob_parse(format!("XML 属性解析失败：{err}")))?;
        let key = reader
            .decoder()
            .decode(attr.key.as_ref())
            .map_err(|err| CoreError::pob_parse(format!("XML 属性名解码失败：{err}")))?
            .into_owned();
        let val = attr
            .unescape_value()
            .map_err(|err| CoreError::pob_parse(format!("XML 属性值转义解析失败：{err}")))?
            .into_owned();
        attrs.push((key, val));
    }
    Ok(XmlElem {
        name,
        attrs,
        text: String::new(),
        children: Vec::new(),
    })
}

fn parse_xml_root(xml: &str) -> CoreResult<XmlElem> {
    if !xml.contains("<PathOfBuilding") {
        return Err(CoreError::pob_parse(
            "XML 缺少 PathOfBuilding 根节点，请确认是 PoE 2 版本的 PoB 存档",
        ));
    }
    let mut reader = Reader::from_str(xml);
    reader.config_mut().check_end_names = true;

    let mut stack: Vec<XmlElem> = Vec::new();
    let mut root_candidates: Vec<XmlElem> = Vec::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(start)) => {
                stack.push(decode_element_start(&start, &reader)?);
            }
            Ok(Event::Empty(empty)) => {
                let elem = decode_element_start(&empty, &reader)?;
                if let Some(parent) = stack.last_mut() {
                    parent.children.push(elem);
                } else {
                    root_candidates.push(elem);
                }
            }
            Ok(Event::End(_)) => {
                if let Some(elem) = stack.pop() {
                    if let Some(parent) = stack.last_mut() {
                        parent.children.push(elem);
                    } else {
                        root_candidates.push(elem);
                    }
                }
            }
            Ok(Event::Text(text)) => {
                if let Some(top) = stack.last_mut() {
                    let decoded = text
                        .unescape()
                        .map_err(|err| CoreError::pob_parse(format!("XML 文本转义失败：{err}")))?;
                    top.text.push_str(&decoded);
                }
            }
            Ok(Event::CData(cdata)) => {
                if let Some(top) = stack.last_mut() {
                    let decoded = reader
                        .decoder()
                        .decode(cdata.as_ref())
                        .map_err(|err| CoreError::pob_parse(format!("XML CDATA 解码失败：{err}")))?;
                    top.text.push_str(&decoded);
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(err) => return Err(CoreError::pob_parse(format!("XML 解析失败：{err}"))),
        }
    }

    if !stack.is_empty() {
        return Err(CoreError::pob_parse("XML 解析失败：存在未闭合标签"));
    }

    root_candidates
        .into_iter()
        .find(|elem| elem.name == "PathOfBuilding" || elem.name == "PathOfBuilding2")
        .ok_or_else(|| CoreError::pob_parse("未找到 PathOfBuilding / PathOfBuilding2 根节点"))
}

fn pick_active<'a>(candidates: &[&'a XmlElem], active_id: Option<i32>) -> Option<&'a XmlElem> {
    if let Some(id) = active_id {
        let id_str = id.to_string();
        if let Some(by_id) = candidates.iter().copied().find(|n| n.attr("id") == Some(&id_str)) {
            return Some(by_id);
        }
        if id >= 1 {
            if let Some(by_idx) = candidates.get((id - 1) as usize).copied() {
                return Some(by_idx);
            }
        }
    }
    candidates.first().copied()
}

fn parse_gems(skill_node: &XmlElem) -> Vec<SkillGem> {
    let mut gem_nodes = skill_node.children_named("Gem");
    if let Some(nested) = skill_node.child("Gems") {
        gem_nodes.extend(nested.children_named("Gem"));
    }
    let mut gems = Vec::new();
    for node in gem_nodes {
        let name = node
            .attr("nameSpec")
            .or_else(|| node.attr("name"))
            .unwrap_or("");
        if name.is_empty() {
            continue;
        }
        let gem_id = node.attr("gemId").unwrap_or("");
        gems.push(SkillGem {
            name: name.to_owned(),
            gem_id: (!gem_id.is_empty()).then(|| gem_id.to_owned()),
            level: node.int_attr("level"),
            quality: node.int_attr("quality"),
            support: node.attr("support") == Some("true") || gem_id.contains("/Support"),
            enabled: node.attr("enabled") != Some("false"),
            corrupted: (node.attr("corrupted") == Some("true")).then_some(true),
            icon: None,
            gem_skill_icon: None,
            level_text: None,
            descriptions: None,
        });
    }
    gems
}

fn parse_skills(root: &XmlElem) -> Vec<SkillGroup> {
    let Some(skills_node) = root.child("Skills") else {
        return Vec::new();
    };
    let active_id = skills_node.int_attr("activeSkillSet");
    let sets = skills_node.children_named("SkillSet");
    let active_set = pick_active(&sets, active_id);
    let candidates = if let Some(set) = active_set {
        set.children_named("Skill")
    } else {
        skills_node.children_named("Skill")
    };

    let mut groups = Vec::new();
    for (index, node) in candidates.into_iter().enumerate() {
        let gems = parse_gems(node);
        if gems.is_empty() {
            continue;
        }
        let enabled = node
            .attr("enabled")
            .or_else(|| node.attr("active"))
            != Some("false");
        let active_gems: Vec<&SkillGem> =
            gems.iter().filter(|gem| gem.enabled && !gem.support).collect();
        let active_index = node.int_attr("mainActiveSkill").unwrap_or(1) - 1;
        let main_gem = if active_index >= 0 {
            active_gems
                .get(active_index as usize)
                .or_else(|| active_gems.first())
                .copied()
        } else {
            active_gems.first().copied()
        };
        let source = node.attr("source").filter(|s| !s.is_empty()).map(str::to_owned);
        let slot = node.attr("slot").filter(|s| !s.is_empty()).map(str::to_owned);
        groups.push(SkillGroup {
            label: node
                .attr("label")
                .or_else(|| node.attr("name"))
                .map(str::to_owned),
            enabled,
            main_skill: main_gem.map(|g| g.name.clone()),
            gems,
            is_main: None,
            pob_index: Some((index + 1) as u32),
            source,
            slot,
        });
    }

    let preferred = root
        .child("Build")
        .and_then(|b| b.int_attr("mainSocketGroup"))
        .and_then(|v| u32::try_from(v).ok());
    let main_pos = preferred
        .and_then(|pref| {
            groups
                .iter()
                .position(|g| g.enabled && g.main_skill.is_some() && g.pob_index == Some(pref))
        })
        .or_else(|| {
            groups
                .iter()
                .position(|g| g.enabled && g.main_skill.is_some())
        });
    if let Some(pos) = main_pos {
        groups[pos].is_main = Some(true);
    }

    groups
}

fn collect_item_texts(
    items_node: &XmlElem,
    item_set: Option<&XmlElem>,
) -> HashMap<String, String> {
    let mut item_text_by_id = HashMap::new();
    let mut sources = Vec::new();
    if let Some(set) = item_set {
        sources.extend(set.children_named("Item"));
    }
    sources.extend(items_node.children_named("Item"));
    for node in sources {
        if let Some(id) = node.attr("id") {
            let trimmed = node.text.trim();
            if !trimmed.is_empty() {
                item_text_by_id.insert(id.to_owned(), trimmed.to_owned());
            }
        }
    }
    item_text_by_id
}

fn parse_items_with_texts(
    root: &XmlElem,
) -> (Vec<GearSlot>, HashMap<String, String>, WeaponSet) {
    let Some(items_node) = root.child("Items") else {
        return (Vec::new(), HashMap::new(), WeaponSet::Set1);
    };
    let item_sets = items_node.children_named("ItemSet");
    let active_id = items_node.int_attr("activeItemSet").unwrap_or(1);
    let item_set = item_sets
        .iter()
        .copied()
        .find(|n| n.int_attr("id") == Some(active_id))
        .or_else(|| item_sets.first().copied());
    let container = item_set.unwrap_or(items_node);
    let active_weapon_set = if container.attr("useSecondWeaponSet") == Some("true") {
        WeaponSet::Set2
    } else {
        WeaponSet::Set1
    };

    let item_text_by_id = collect_item_texts(items_node, item_set);
    let mut gear = Vec::new();
    for slot in container.children_named("Slot") {
        let Some(slot_name) = slot.attr("name") else {
            continue;
        };
        let Some(item_id) = slot.attr("itemId") else {
            continue;
        };
        if let Some(text) = item_text_by_id.get(item_id) {
            gear.push(parse_pob_item_text(text, slot_name));
        }
    }
    (gear, item_text_by_id, active_weapon_set)
}

fn parse_node_id_list(raw: Option<&str>) -> Vec<i64> {
    let Some(raw) = raw else {
        return Vec::new();
    };
    raw.split(',')
        .filter_map(|token| token.trim().parse::<i64>().ok())
        .filter(|&id| id > 0)
        .collect()
}

fn parse_jewels(spec: &XmlElem, item_text_by_id: &HashMap<String, String>) -> Vec<TreeJewel> {
    let Some(sockets_node) = spec.child("Sockets") else {
        return Vec::new();
    };
    let mut jewels = Vec::new();
    for sock in sockets_node.children_named("Socket") {
        let Some(node_id) = sock.attr("nodeId") else {
            continue;
        };
        let Some(item_id) = sock.attr("itemId") else {
            continue;
        };
        if item_id == "0" {
            continue;
        }
        let Some(text) = item_text_by_id.get(item_id) else {
            continue;
        };
        let socket_name = format!("插槽 {node_id}");
        let parsed = parse_pob_item_text(text, &socket_name);
        let jewel_name = if !parsed.name.is_empty() {
            parsed.name.clone()
        } else {
            parsed
                .base_type
                .clone()
                .unwrap_or_else(|| "未知珠宝".to_owned())
        };
        let mods = parsed.mods.clone().unwrap_or_default();
        let rarity = rarity_to_int(parsed.rarity);
        jewels.push(TreeJewel {
            socket_name,
            item: Some(parsed),
            jewel_name,
            mods,
            icon: None,
            rarity: Some(rarity),
        });
    }
    jewels
}

fn parse_tree(
    root: &XmlElem,
    item_text_by_id: &HashMap<String, String>,
    quest_stats: Vec<String>,
) -> TreeSummary {
    let tree_node = root.child("Tree");
    let specs = tree_node
        .map(|t| t.children_named("Spec"))
        .unwrap_or_default();
    let spec = pick_active(&specs, tree_node.and_then(|t| t.int_attr("activeSpec")));
    let Some(spec) = spec else {
        return TreeSummary {
            allocated_node_count: None,
            keystone_count: None,
            mastery_effect_count: None,
            hashes: None,
            weapon_set1_hashes: None,
            weapon_set2_hashes: None,
            jewel_count: None,
            jewels: None,
            skill_overrides: None,
            quest_stats: Some(quest_stats),
            specialisation_count: None,
        };
    };

    let hashes = parse_node_id_list(spec.attr("nodes"));
    let ws1 = parse_node_id_list(spec.child("WeaponSet1").and_then(|n| n.attr("nodes")));
    let ws2 = parse_node_id_list(spec.child("WeaponSet2").and_then(|n| n.attr("nodes")));
    let spec_count = ws1.len().max(ws2.len()) as u64;
    let jewels = parse_jewels(spec, item_text_by_id);

    TreeSummary {
        allocated_node_count: Some(hashes.len() as i64),
        keystone_count: None,
        mastery_effect_count: None,
        hashes: (!hashes.is_empty()).then_some(hashes),
        weapon_set1_hashes: (!ws1.is_empty()).then_some(ws1),
        weapon_set2_hashes: (!ws2.is_empty()).then_some(ws2),
        jewel_count: (!jewels.is_empty()).then_some(jewels.len() as u64),
        jewels: (!jewels.is_empty()).then_some(jewels),
        skill_overrides: None,
        quest_stats: Some(quest_stats),
        specialisation_count: (spec_count > 0).then_some(spec_count),
    }
}

fn fixed_quest_reward(name: &str) -> Option<&'static str> {
    match name {
        "questAct 1ClearfellBeira" => Some("+10% to Cold Resistance"),
        "questAct 1FreythornKing In The Mists" => Some("+30 to Spirit"),
        "questAct 1Ogham ManorCandlemass" => Some("+20 to maximum Life"),
        "questAct 2Spires of DesharSisters of Garukhan Shrine" => {
            Some("+10% to Lightning Resistance")
        }
        "questAct 3Azak BogIgnagduk" => Some("+30 to Spirit"),
        "questAct 3Jiquani's MachinariumBlackjaw" => Some("+10% to Fire Resistance"),
        "questAct 4Eye of HinekoraSilent Hall" => Some("5% increased Maximum Mana"),
        "questInterlude 2Khari CrossingMolten Shrine" => Some("5% increased maximum Life"),
        "questInterlude 3Kriar VillageLythara" => Some("+40 to Spirit"),
        _ => None,
    }
}

fn parse_config_and_quests(root: &XmlElem) -> (BTreeMap<String, String>, Vec<String>) {
    static QUEST_KEY_RE: OnceLock<Regex> = OnceLock::new();
    static NL_ENTITY_RE: OnceLock<Regex> = OnceLock::new();
    static TAB_ENTITY_RE: OnceLock<Regex> = OnceLock::new();

    let quest_key_re = QUEST_KEY_RE
        .get_or_init(|| Regex::new(r"^quest(?:Act|Interlude) \d").expect("quest key re"));
    let nl_entity_re = NL_ENTITY_RE
        .get_or_init(|| Regex::new(r"(?i)&#(?:10|13|x0?[ad]);").expect("nl entity re"));
    let tab_entity_re = TAB_ENTITY_RE
        .get_or_init(|| Regex::new(r"(?i)&#(?:9|x0?9);").expect("tab entity re"));

    let mut ordered_entries: Vec<(String, String)> = Vec::new();
    if let Some(config_node) = root.child("Config") {
        let active_id = config_node.int_attr("activeConfigSet").unwrap_or(1);
        let sets = config_node.children_named("ConfigSet");
        let active_set = pick_active(&sets, Some(active_id));
        let container = active_set.unwrap_or(config_node);
        for input in container.children_named("Input") {
            let Some(name) = input.attr("name") else {
                continue;
            };
            let val = input
                .attr("string")
                .or_else(|| input.attr("number"))
                .or_else(|| input.attr("boolean"));
            if let Some(value) = val {
                if let Some(existing) = ordered_entries.iter_mut().find(|(k, _)| k == name) {
                    existing.1 = value.to_owned();
                } else {
                    ordered_entries.push((name.to_owned(), value.to_owned()));
                }
            }
        }
    }

    let mut quest_stats = Vec::new();
    for (name, value) in &ordered_entries {
        if !quest_key_re.is_match(name)
            || value.is_empty()
            || value.eq_ignore_ascii_case("false")
            || value.eq_ignore_ascii_case("none")
        {
            continue;
        }
        if value == "true" {
            if let Some(stat) = fixed_quest_reward(name) {
                quest_stats.push(stat.to_owned());
            }
            continue;
        }
        let normalized_nl = nl_entity_re.replace_all(value, "\n");
        for raw_line in normalized_nl.split(['\r', '\n']) {
            let with_tabs = tab_entity_re.replace_all(raw_line, "\t");
            let trimmed = with_tabs.trim();
            if !trimmed.is_empty() {
                quest_stats.push(trimmed.to_owned());
            }
        }
    }

    let config_map: BTreeMap<String, String> = ordered_entries.into_iter().collect();
    (config_map, quest_stats)
}

fn js_round(v: f64) -> f64 {
    (v + 0.5).floor()
}

fn parse_player_stats(
    build_node: &XmlElem,
    main_skill: Option<&str>,
) -> (Option<OfficialPanel>, SpiritSummary) {
    let mut stats: HashMap<String, f64> = HashMap::new();
    for node in build_node.children_named("PlayerStat") {
        let Some(key) = node.attr("stat") else {
            continue;
        };
        let Some(raw_val) = node.attr("value") else {
            continue;
        };
        if let Ok(num) = raw_val.trim().parse::<f64>() {
            if num.is_finite() {
                stats.insert(key.to_owned(), num);
            }
        }
    }

    let int_stat_i64 = |key: &str| -> Option<i64> { stats.get(key).map(|&v| js_round(v) as i64) };
    let int_stat_f64 = |key: &str| -> Option<f64> { stats.get(key).map(|&v| js_round(v)) };

    let spirit_max = int_stat_i64("Spirit");
    let spirit_unreserved = int_stat_i64("SpiritUnreserved");
    let spirit_used = match (spirit_max, spirit_unreserved) {
        (Some(max), Some(unres)) => Some((max - unres).max(0)),
        _ => None,
    };
    let spirit = SpiritSummary {
        used: spirit_used,
        max: spirit_max,
    };

    if stats.is_empty() {
        return (None, spirit);
    }

    let movement_speed = stats
        .get("EffectiveMovementSpeedMod")
        .map(|&m| js_round(m * 1000.0) / 10.0);
    let dps_raw = stats
        .get("CombinedDPS")
        .or_else(|| stats.get("TotalDPS"))
        .or_else(|| stats.get("FullDPS"))
        .copied();
    let skills_dps = match dps_raw {
        Some(dps) if dps > 0.0 => vec![OfficialSkillDps {
            skill_id: main_skill.unwrap_or("main_skill").to_owned(),
            skill_name: main_skill.map(str::to_owned),
            dps: js_round(dps),
        }],
        _ => Vec::new(),
    };

    let panel = OfficialPanel {
        life: int_stat_f64("Life"),
        energy_shield: int_stat_f64("EnergyShield"),
        mana: int_stat_f64("Mana"),
        spirit: spirit_max.map(|v| v as f64),
        armour: int_stat_f64("Armour"),
        physical_damage_reduction: int_stat_f64("PhysicalDamageReduction"),
        evasion_rating: int_stat_f64("Evasion"),
        evasion_chance: int_stat_f64("EvadeChance"),
        block_chance: int_stat_f64("EffectiveBlockChance"),
        fire_resist: int_stat_f64("FireResist"),
        cold_resist: int_stat_f64("ColdResist"),
        lightning_resist: int_stat_f64("LightningResist"),
        chaos_resist: int_stat_f64("ChaosResist"),
        movement_speed,
        strength: int_stat_f64("Str"),
        dexterity: int_stat_f64("Dex"),
        intelligence: int_stat_f64("Int"),
        max_power_charges: int_stat_f64("PowerChargesMax"),
        max_frenzy_charges: int_stat_f64("FrenzyChargesMax"),
        max_endurance_charges: int_stat_f64("EnduranceChargesMax"),
        skills_dps,
    };

    (Some(panel), spirit)
}

/// 解析 PoB2 XML 字符串为结构化构筑数据（不含 `buildId` 等仓储元信息）。
pub fn parse_pob_xml(xml: &str) -> CoreResult<ParsedPobBuild> {
    let root = parse_xml_root(xml)?;
    let Some(build_node) = root.child("Build") else {
        return Err(CoreError::pob_parse(
            "XML 缺少 Build 节点，无法读取角色基础信息",
        ));
    };

    let skills = parse_skills(&root);
    let (gear, item_text_by_id, active_weapon_set) = parse_items_with_texts(&root);
    let main_skill = skills
        .iter()
        .find(|group| group.is_main == Some(true))
        .and_then(|group| group.main_skill.clone());
    let (official_panel, spirit) = parse_player_stats(build_node, main_skill.as_deref());
    let (config, quest_stats) = parse_config_and_quests(&root);
    let tree = parse_tree(&root, &item_text_by_id, quest_stats);

    let character_name = build_node
        .attr("characterName")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);

    Ok(ParsedPobBuild {
        character_name,
        class_name: build_node.attr("className").map(str::to_owned),
        ascendancy: build_node.attr("ascendClassName").map(str::to_owned),
        level: build_node.int_attr("level"),
        main_skill,
        gear,
        active_weapon_set,
        skills,
        tree,
        spirit,
        config,
        official_panel,
    })
}
