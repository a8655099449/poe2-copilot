use std::sync::OnceLock;

use poe2_contracts::{
    GemDetail, ItemKind, ItemRarity, ItemRequirements, ModKind, ParsedItem, ParsedMod, Realm,
    WaystoneDetail,
};
use regex::Regex;

use crate::errors::{CoreError, CoreResult};
use crate::util::{
    compact, extract_unsigned_int, first_int_after, looks_like_mod_line, split_lines,
};

use super::waystone_danger::{compute_danger_score, match_danger_tags};

fn rarity_from_cn_label(label: &str) -> ItemRarity {
    match label {
        "普通" => ItemRarity::Normal,
        "魔法" => ItemRarity::Magic,
        "稀有" => ItemRarity::Rare,
        "暗金" | "传奇" => ItemRarity::Unique,
        "通货" => ItemRarity::Currency,
        "宝石" | "技能宝石" => ItemRarity::Gem,
        "换界石" | "地图" => ItemRarity::Waystone,
        _ => ItemRarity::Unknown,
    }
}

fn property_key_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"^(物品类别|稀有度|质量|物品等级|需求|插槽|符文|灵魂核心|精魂|品质|等级|标签|物品数量|物品稀有度|怪物群大小|怪物效果|地图等级|怪物等级|地图阶位|地图阶级|攻击速度|物理伤害|暴击几率|护甲|闪避值|能量护盾|保留|持续时间|范围|充能)\s*[:：]",
        )
        .expect("valid property key regex")
    })
}

fn corrupted_line_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^已(腐化|污染)$").expect("valid corrupted regex"))
}

fn mod_suffixes() -> &'static [(Regex, ModKind)] {
    static SUFFIXES: OnceLock<Vec<(Regex, ModKind)>> = OnceLock::new();
    SUFFIXES.get_or_init(|| {
        let specs: &[(&str, ModKind)] = &[
            (r"(?i)\s*[（(]implicit[)）]\s*$", ModKind::Implicit),
            (r"\s*[（(](?:基底|隐式)[)）]\s*$", ModKind::Implicit),
            (r"(?i)\s*[（(]enchant[)）]\s*$", ModKind::Enchant),
            (
                r"(?i)\s*[（(](?:附魔|已附魔|符文|rune)[)）]\s*$",
                ModKind::Enchant,
            ),
            (r"(?i)\s*[（(]crafted[)）]\s*$", ModKind::Crafted),
            (r"\s*[（(](?:工艺|已工艺)[)）]\s*$", ModKind::Crafted),
            (r"(?i)\s*[（(]fractured[)）]\s*$", ModKind::Fractured),
            (r"\s*[（(](?:破裂|已破裂)[)）]\s*$", ModKind::Fractured),
        ];
        specs
            .iter()
            .map(|(pat, kind)| (Regex::new(pat).expect("valid mod suffix regex"), *kind))
            .collect()
    })
}

fn requirement_section_line_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^(需求|等级|力量|敏捷|智慧)\s*[:：]?").expect("valid req line regex")
    })
}

fn is_requirement_section(section: &[String]) -> bool {
    if section.is_empty() {
        return false;
    }
    let req_re = requirement_section_line_regex();
    let compacted: Vec<String> = section.iter().map(|line| compact(line)).collect();
    compacted
        .iter()
        .any(|line| line.starts_with("需求:") || line.starts_with("需求："))
        && compacted.iter().all(|line| req_re.is_match(line))
}

fn split_sections(text: &str) -> Vec<Vec<String>> {
    let mut sections = Vec::new();
    let mut current = Vec::new();
    for line in split_lines(text) {
        if line.len() >= 4 && line.bytes().all(|b| b == b'-') {
            if !current.is_empty() {
                sections.push(std::mem::take(&mut current));
            }
            continue;
        }
        if !line.is_empty() {
            current.push(line);
        }
    }
    if !current.is_empty() {
        sections.push(current);
    }
    sections
}

struct HeaderInfo {
    item_class: Option<String>,
    rarity_label: Option<String>,
    rarity: ItemRarity,
    name: String,
    second_line: Option<String>,
}

fn parse_header(header: &[String]) -> CoreResult<HeaderInfo> {
    static CLASS_RE: OnceLock<Regex> = OnceLock::new();
    static RARITY_RE: OnceLock<Regex> = OnceLock::new();
    let class_re =
        CLASS_RE.get_or_init(|| Regex::new(r"^物品类别\s*[:：]\s*(.+)$").expect("class regex"));
    let rarity_re =
        RARITY_RE.get_or_init(|| Regex::new(r"^稀有度[:：](.+)$").expect("rarity regex"));

    let mut item_class: Option<String> = None;
    let mut rarity_label: Option<String> = None;
    let mut rest: Vec<&str> = Vec::new();

    for line in header {
        if let Some(cap) = class_re.captures(line) {
            if let Some(m) = cap.get(1) {
                item_class = Some(m.as_str().trim().to_owned());
                continue;
            }
        }
        let compacted = compact(line);
        if let Some(cap) = rarity_re.captures(&compacted) {
            if let Some(m) = cap.get(1) {
                rarity_label = Some(m.as_str().trim().to_owned());
                continue;
            }
        }
        rest.push(line.as_str());
    }

    let name = rest.first().map(|s| s.trim()).unwrap_or("");
    if name.is_empty() {
        return Err(CoreError::clipboard_parse(
            "剪贴板文本缺少物品名称，无法识别为 PoE 2 物品文本",
        ));
    }
    let rarity = rarity_label
        .as_deref()
        .map_or(ItemRarity::Unknown, rarity_from_cn_label);

    Ok(HeaderInfo {
        item_class,
        rarity_label,
        rarity,
        name: name.to_owned(),
        second_line: rest
            .get(1)
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(str::to_owned),
    })
}

fn detect_kind(header: &HeaderInfo) -> ItemKind {
    let class_has_waystone = header
        .item_class
        .as_deref()
        .is_some_and(|cls| cls.contains("换界石") || cls.contains("地图"));
    if class_has_waystone
        || header.name.contains("换界石")
        || header
            .second_line
            .as_deref()
            .is_some_and(|second| second.contains("换界石"))
    {
        return ItemKind::Waystone;
    }
    if header.rarity == ItemRarity::Gem
        || header
            .item_class
            .as_deref()
            .is_some_and(|cls| cls.contains("宝石"))
    {
        return ItemKind::Gem;
    }
    if header.rarity == ItemRarity::Currency
        || header
            .item_class
            .as_deref()
            .is_some_and(|cls| cls.contains("通货"))
    {
        return ItemKind::Currency;
    }
    if matches!(
        header.rarity,
        ItemRarity::Normal | ItemRarity::Magic | ItemRarity::Rare | ItemRarity::Unique
    ) {
        return ItemKind::Equipment;
    }
    ItemKind::Unknown
}

#[derive(Default)]
struct WaystonePropsAcc {
    monster_level: Option<i32>,
    item_quantity: Option<i32>,
    item_rarity: Option<i32>,
    pack_size: Option<i32>,
    monster_effectiveness: Option<i32>,
    tier_from_prop: Option<i32>,
    tier_label_from_prop: Option<String>,
}

#[derive(Default)]
struct Accumulator {
    item_level: Option<i32>,
    quality: Option<i32>,
    requirement_text: String,
    sockets: Vec<String>,
    runes: Vec<String>,
    soul_cores: Vec<String>,
    corrupted: bool,
    waystone_props: WaystonePropsAcc,
    gem_level: Option<i32>,
    gem_quality: Option<i32>,
}

fn strip_after_colon(line: &str) -> &str {
    if let Some(idx) = line.find([':', '：']) {
        let ch_len = line[idx..]
            .chars()
            .next()
            .map_or(1, char::len_utf8);
        line[idx + ch_len..].trim_start()
    } else {
        line
    }
}

fn strip_paren_suffix(part: &str) -> &str {
    if let Some(idx) = part.find(['(', '（']) {
        part[..idx].trim()
    } else {
        part.trim()
    }
}

fn absorb_property_line(line: &str, acc: &mut Accumulator) -> bool {
    if !property_key_regex().is_match(line) && !corrupted_line_regex().is_match(line) {
        return false;
    }
    let subject = compact(line);
    let subject_colon = strip_after_colon(&subject);

    if subject.starts_with("物品等级:") || subject.starts_with("物品等级：") {
        acc.item_level = extract_unsigned_int(&subject).or(acc.item_level);
    } else if subject.starts_with("质量:") || subject.starts_with("质量：") {
        acc.quality = extract_unsigned_int(&subject).or(acc.quality);
    } else if subject.starts_with("需求:") || subject.starts_with("需求：") {
        acc.requirement_text.push(' ');
        acc.requirement_text.push_str(&subject);
    } else if subject.starts_with("插槽:") || subject.starts_with("插槽：") {
        let socket_value = strip_after_colon(line);
        for token in socket_value.split(|ch: char| {
            ch.is_whitespace() || matches!(ch, ',' | '，' | '、')
        }) {
            if !token.is_empty() {
                acc.sockets.push(token.to_owned());
            }
        }
    } else if subject.starts_with("符文:") || subject.starts_with("符文：") {
        for part in subject_colon.split([',', '，', '、']) {
            let name = strip_paren_suffix(part);
            if !name.is_empty() {
                acc.runes.push(name.to_owned());
            }
        }
    } else if subject.starts_with("灵魂核心:") || subject.starts_with("灵魂核心：") {
        for part in subject_colon.split([',', '，', '、']) {
            let name = strip_paren_suffix(part);
            if !name.is_empty() {
                acc.soul_cores.push(name.to_owned());
            }
        }
    } else if subject.contains("腐化") || subject.contains("污染") {
        acc.corrupted = true;
    } else if subject.starts_with("物品数量:")
        || subject.starts_with("物品数量：")
        || subject.starts_with("掉落数量:")
        || subject.starts_with("掉落数量：")
    {
        acc.waystone_props.item_quantity = extract_unsigned_int(&subject);
    } else if subject.starts_with("物品稀有度:") || subject.starts_with("物品稀有度：")
    {
        acc.waystone_props.item_rarity = extract_unsigned_int(&subject);
    } else if subject.starts_with("怪物群大小:") || subject.starts_with("怪物群大小：")
    {
        acc.waystone_props.pack_size = extract_unsigned_int(&subject);
    } else if subject.starts_with("怪物效果:") || subject.starts_with("怪物效果：") {
        acc.waystone_props.monster_effectiveness = extract_unsigned_int(&subject);
    } else if subject.starts_with("怪物等级:")
        || subject.starts_with("怪物等级：")
        || subject.starts_with("地图等级:")
        || subject.starts_with("地图等级：")
    {
        acc.waystone_props.monster_level = extract_unsigned_int(&subject);
    } else if subject.starts_with("地图阶位:")
        || subject.starts_with("地图阶位：")
        || subject.starts_with("地图阶级:")
        || subject.starts_with("地图阶级：")
    {
        acc.waystone_props.tier_from_prop = extract_unsigned_int(&subject);
        acc.waystone_props.tier_label_from_prop = Some(subject);
    } else if subject.starts_with("等级:") || subject.starts_with("等级：") {
        acc.gem_level = extract_unsigned_int(&subject);
    } else if subject.starts_with("品质:") || subject.starts_with("品质：") {
        acc.gem_quality = extract_unsigned_int(&subject);
    }

    true
}

fn clean_mod_line(line: &str) -> (String, Option<ModKind>) {
    for (suffix, kind) in mod_suffixes() {
        if let Some(m) = suffix.find(line) {
            return (line[..m.start()].trim().to_owned(), Some(*kind));
        }
    }
    (line.to_owned(), None)
}

fn parse_requirements(requirement_text: &str) -> Option<ItemRequirements> {
    if requirement_text.trim().is_empty() {
        return None;
    }
    let level = first_int_after(requirement_text, &["等级"]);
    let strength = first_int_after(requirement_text, &["力量"]);
    let dexterity = first_int_after(requirement_text, &["敏捷"]);
    let intelligence = first_int_after(requirement_text, &["智慧"]);
    if level.is_none() && strength.is_none() && dexterity.is_none() && intelligence.is_none() {
        return None;
    }
    Some(ItemRequirements {
        level,
        strength,
        dexterity,
        intelligence,
    })
}

fn parse_tier(text: &str) -> (Option<i32>, Option<String>) {
    static PATTERNS: OnceLock<Vec<Regex>> = OnceLock::new();
    let patterns = PATTERNS.get_or_init(|| {
        vec![
            Regex::new(r"阶位\s*(\d{1,2})").expect("tier pattern 1"),
            Regex::new(r"阶级\s*(\d{1,2})").expect("tier pattern 2"),
            Regex::new(r"\bT(\d{1,2})\b").expect("tier pattern 3"),
        ]
    });
    for pattern in patterns {
        if let Some(cap) = pattern.captures(text) {
            if let Some(m) = cap.get(1) {
                if let Ok(tier) = m.as_str().parse::<i32>() {
                    if (1..=16).contains(&tier) {
                        return (Some(tier), Some(format!("T{tier}")));
                    }
                }
            }
        }
    }
    (None, None)
}

/// 判断传入文本是否为国服剪贴板格式（而非 PoB2 英文物品文本）。
pub fn looks_like_cn_clipboard_text(text: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE
        .get_or_init(|| Regex::new(r"(?m)^\s*(物品类别|稀有度)[:：]").expect("cn clipboard regex"));
    re.is_match(text)
}

/// 解析国服《流放之路 2》客户端 Ctrl+C 复制的物品 / 换界石 / 宝石文本。
/// 输入不是 PoE 2 物品文本时返回 `CoreError`（`CLIPBOARD_NOT_POE2_ITEM`）。
pub fn parse_cn_clipboard_text(raw_text: &str) -> CoreResult<ParsedItem> {
    let normalized = raw_text.trim_start_matches('\u{FEFF}').trim();
    if normalized.chars().count() < 10 {
        return Err(CoreError::clipboard_parse(
            "剪贴板文本过短，无法识别为 PoE 2 物品文本",
        ));
    }
    let sections = split_sections(normalized);
    let Some(header) = sections.first() else {
        return Err(CoreError::clipboard_parse(
            "剪贴板文本为空，无法识别为 PoE 2 物品文本",
        ));
    };
    let header_info = parse_header(header)?;
    if header_info.rarity_label.is_none() {
        return Err(CoreError::clipboard_parse(
            "未找到『稀 有 度』字段，这不是 PoE 2 游戏内 Ctrl+C 复制的物品文本",
        ));
    }
    let kind = detect_kind(&header_info);
    let mut acc = Accumulator::default();

    struct ModSection {
        lines: Vec<(String, Option<ModKind>)>,
        kind: Option<ModKind>,
    }

    let mut mod_sections: Vec<ModSection> = Vec::new();
    let mut flavour_lines: Vec<String> = Vec::new();

    for section in sections.iter().skip(1) {
        if is_requirement_section(section) {
            for line in section {
                acc.requirement_text.push(' ');
                acc.requirement_text.push_str(&compact(line));
            }
            continue;
        }
        let mut other_lines = Vec::new();
        for line in section {
            if !absorb_property_line(line, &mut acc) {
                other_lines.push(line.as_str());
            }
        }
        if other_lines.is_empty() {
            continue;
        }
        let is_flavour = header_info.rarity == ItemRarity::Unique
            && other_lines
                .iter()
                .all(|line| !looks_like_mod_line(line) && !line.contains(':'));
        if is_flavour {
            for line in other_lines {
                flavour_lines.push(line.to_owned());
            }
            continue;
        }
        let cleaned: Vec<(String, Option<ModKind>)> =
            other_lines.into_iter().map(clean_mod_line).collect();
        let kinds: Vec<ModKind> = cleaned.iter().filter_map(|(_, k)| *k).collect();
        let section_kind = if !kinds.is_empty() && kinds.iter().all(|k| *k == kinds[0]) {
            Some(kinds[0])
        } else {
            None
        };
        mod_sections.push(ModSection {
            lines: cleaned,
            kind: section_kind,
        });
    }

    let mut implicit_mods: Vec<ParsedMod> = Vec::new();
    let mut explicit_mods: Vec<ParsedMod> = Vec::new();
    let first_section_is_implicit = kind == ItemKind::Equipment && mod_sections.len() >= 2;

    for (index, section) in mod_sections.into_iter().enumerate() {
        let is_implicit = section.kind == Some(ModKind::Implicit)
            || (section.kind.is_none() && first_section_is_implicit && index == 0);
        for (text, entry_kind) in section.lines {
            if text.is_empty() {
                continue;
            }
            let resolved_kind = entry_kind.or(section.kind).unwrap_or(if is_implicit {
                ModKind::Implicit
            } else {
                ModKind::Explicit
            });
            let mod_item = ParsedMod {
                text,
                kind: resolved_kind,
                value: None,
            };
            if resolved_kind == ModKind::Implicit || is_implicit {
                implicit_mods.push(mod_item);
            } else {
                explicit_mods.push(mod_item);
            }
        }
    }

    let waystone = if kind == ItemKind::Waystone {
        let mod_lines: Vec<&str> = explicit_mods.iter().map(|m| m.text.as_str()).collect();
        let tier_source = format!(
            "{} {} {}",
            header_info.second_line.as_deref().unwrap_or(""),
            header_info.name,
            acc.waystone_props
                .tier_label_from_prop
                .as_deref()
                .unwrap_or("")
        );
        let (tier_from_text, tier_label_from_text) = parse_tier(&tier_source);
        let tier = tier_from_text.or(acc.waystone_props.tier_from_prop);
        let danger_tags = match_danger_tags(&mod_lines);
        let danger_score = compute_danger_score(&danger_tags);
        Some(WaystoneDetail {
            tier,
            tier_label: tier_label_from_text.or_else(|| tier.map(|t| format!("T{t}"))),
            monster_level: acc.waystone_props.monster_level,
            item_quantity: acc.waystone_props.item_quantity,
            item_rarity: acc.waystone_props.item_rarity,
            pack_size: acc.waystone_props.pack_size,
            monster_effectiveness: acc.waystone_props.monster_effectiveness,
            mods: explicit_mods.clone(),
            danger_tags,
            danger_score,
        })
    } else {
        None
    };

    let gem = if kind == ItemKind::Gem {
        let tag_line = header_info.second_line.as_deref().unwrap_or("");
        let tags: Vec<String> = tag_line
            .split([',', '，', '、'])
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .collect();
        let support = header_info
            .item_class
            .as_deref()
            .is_some_and(|cls| cls.contains("辅助"));
        Some(GemDetail {
            level: acc.gem_level,
            quality: acc.gem_quality.or(acc.quality),
            tags,
            support,
        })
    } else {
        None
    };

    Ok(ParsedItem {
        realm: Realm::Cn,
        kind,
        item_class: header_info.item_class,
        name: header_info.name,
        base_type: if kind == ItemKind::Gem {
            None
        } else {
            header_info.second_line
        },
        rarity: header_info.rarity,
        item_level: acc.item_level,
        quality: acc.quality,
        requirements: parse_requirements(&acc.requirement_text),
        sockets: acc.sockets,
        runes: acc.runes,
        soul_cores: acc.soul_cores,
        corrupted: acc.corrupted,
        implicit_mods,
        explicit_mods,
        flavour_text: if flavour_lines.is_empty() {
            None
        } else {
            Some(flavour_lines.join("\n"))
        },
        waystone,
        gem,
        raw_text: Some(normalized.to_owned()),
    })
}
