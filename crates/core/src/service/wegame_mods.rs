use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock, RwLock};

use regex::{Regex, RegexSet};
use serde::Deserialize;

use crate::errors::CoreResult;

use super::wegame_dict::{dict_cache_key, read_dict_json};

#[derive(Debug, Clone, Deserialize)]
struct ReverseRuleFile {
    pub cn: String,
    pub en_regex: Option<String>,
    pub en_sample: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawReverseRuleFile {
    pub cn: String,
    pub en_regex: String,
    pub en_sample: String,
}

/// 规则集未覆盖、但 PoB2 ModCache 确实存在的常用国服词缀。
const CURATED_RULES: &[(&str, &str)] = &[
    ("水银 继承", "Legacy of Quicksilver"),
    ("灰岩 继承", "Legacy of Granite"),
    ("青玉 继承", "Legacy of Jade"),
    (
        "20% 的药剂回复量立即生效",
        "20% of Flask Recovery applied Instantly",
    ),
    (
        "+$1% 的护甲同样作用于混沌伤害",
        "+15% of Armour also applies to Chaos Damage",
    ),
    (
        "每个镶嵌的插槽使所有属性 +$1",
        "+7 to all Attributes per Socket filled",
    ),
    (
        "每个镶嵌的插槽使混沌抗性 +$1%",
        "+10% to Chaos Resistance per Socket filled",
    ),
    (
        "每个镶嵌的插槽使所有元素抗性 +$1%",
        "+9% to all Elemental Resistances per Socket filled",
    ),
    ("品质上限 +$1%", "+20% to Maximum Quality"),
    (
        "后缀效果提高 $1%",
        "50% increased effect of Suffix Modifiers",
    ),
    (
        "前缀效果提高 $1%",
        "50% increased effect of Prefix Modifiers",
    ),
    ("+$1% 所有元素抗性", "+15% to all Elemental Resistances"),
    ("+$1 精魂", "+15 to Spirit"),
    (
        "+$1% 冰霜与混沌抗性",
        "+15% to Cold and Chaos Resistances",
    ),
    ("偏转值提高 $1%", "10% increased Deflection Rating"),
    (
        "获得相当于闪避值 $1% 的偏转值",
        "Gain Deflection Rating equal to 4% of Evasion Rating",
    ),
    ("免疫晕眩", "Cannot be Stunned"),
    ("可以免疫点燃", "Cannot be Ignited"),
    (
        "召唤生物伤害提高或降低，将同样作用于自身",
        "Increases and Reductions to Minion Damage also affect you",
    ),
    (
        "召唤生物技能的保留效能提高 $1%",
        "10% increased Reservation Efficiency of Minion Skills",
    ),
    (
        "召唤生物的暴击伤害加成提高 $1%",
        "Minions have 15% increased Critical Damage Bonus",
    ),
    (
        "召唤生物的最大生命提高 $1%",
        "Minions have 10% increased maximum Life",
    ),
    (
        "在场的友军的攻击速度提高 $1%",
        "Allies in your Presence have 15% increased Attack Speed",
    ),
    (
        "在场的友军的施法速度提高 $1%",
        "Allies in your Presence have 12% increased Cast Speed",
    ),
    (
        "在场的友军造成的伤害提高 $1%",
        "Allies in your Presence deal 16% increased Damage",
    ),
    (
        "在场的友军附加 $1 - $2 攻击物理伤害",
        "Allies in your Presence deal 5 to 8 added Attack Physical Damage",
    ),
    ("在场范围提高 $1%", "10% increased Presence Area of Effect"),
    (
        "奔跑时移动速度提高 $1%",
        "10% increased Movement Speed while Sprinting",
    ),
    (
        "冷却回复速度提高 $1%",
        "10% increased Cooldown Recovery Rate",
    ),
    (
        "使用时被熊灵附身，持续 $1 秒",
        "Possessed by Spirit Of The Bear for 15 seconds on use",
    ),
    (
        "装备和技能宝石的属性需求降低 $1%",
        "Equipment and Skill Gems have 13% reduced Attribute Requirements",
    ),
    ("立即回复$1% 回复量", "22% of Recovery applied Instantly"),
    (
        "召唤生物的攻击和施法速度提高 $1%",
        "Minions have 3% increased Attack and Cast Speed",
    ),
    (
        "召唤生物获得相当于物理伤害 $1% 的额外闪电伤害",
        "Minions gain 10% of their Physical Damage as Extra Lightning Damage",
    ),
    (
        "召唤生物受到物理伤害的 $1% 转化为闪电伤害",
        "Minions take 10% of Physical Damage as Lightning Damage",
    ),
    (
        "使用时被巨熊之灵附身 $1 秒",
        "Possessed by Spirit Of The Bear for 15 seconds on use",
    ),
    ("所有技能品质 +$1%", "+10% to Quality of all Skills"),
    (
        "所有驯服的伙伴技能等级 $1",
        "+3 to Level of all Tamed Companion Skills",
    ),
    (
        "配置 $1 个恶劣之珠宝插槽",
        "Allocates 2 Sinister Jewel sockets",
    ),
    ("伤害总降 $1%", "15% less Damage"),
    ("心灵升华", "Mind Over Matter"),
];

fn skip_patterns() -> &'static RegexSet {
    static SET: OnceLock<RegexSet> = OnceLock::new();
    SET.get_or_init(|| {
        RegexSet::new([
            r"^摧毁该物品上的所有增幅器插槽",
            r"^镶嵌在该物品上的雕像",
            r"^效果期间以 .+ 的护甲防御$",
            r"^你每拥有一个重复的",
            r"^该物品上的增幅器",
            r"^植物技能的效果持续时间提高",
            r"^植物首次进入在场范围时",
            r"^残片收集距离延长",
            r"^被击败的敌人掉落的金币数量提高",
            r"^变形时伤害提高",
            r"^召唤生物的复活速度加快",
            r"^在场的友军获得",
            r"^敌人身上的",
            r"^当你.*时使用$",
            r"^被点燃时自动使用$",
        ])
        .expect("valid skip patterns")
    })
}

struct CnNormalizerRegexes {
    bond_prefix: Regex,
    leading_inc_dec: Regex,
    resist_inc: Regex,
    resist_dec: Regex,
    charm_slots: Regex,
    evasion_points: Regex,
    resist_suffix: Regex,
}

fn normalizer_regexes() -> &'static CnNormalizerRegexes {
    static RE: OnceLock<CnNormalizerRegexes> = OnceLock::new();
    RE.get_or_init(|| CnNormalizerRegexes {
        bond_prefix: Regex::new(r"^羁绊：\s*").expect("valid"),
        leading_inc_dec: Regex::new(r"^(提高|降低) (\d+(?:\.\d+)?)% (.+)$").expect("valid"),
        resist_inc: Regex::new(r"^(火焰|冰霜|闪电|混沌|所有元素)抗性提高 (\d+(?:\.\d+)?)%$")
            .expect("valid"),
        resist_dec: Regex::new(r"^(火焰|冰霜|闪电|混沌|所有元素)抗性降低 (\d+(?:\.\d+)?)%$")
            .expect("valid"),
        charm_slots: Regex::new(r"具有 (\d+) 个咒符位").expect("valid"),
        evasion_points: Regex::new(r"(\d+) 点闪避值").expect("valid"),
        resist_suffix: Regex::new(r"^(火焰|冰霜|闪电|混沌|所有元素)抗性\s+([+-]?\d+(?:\.\d+)?)%$")
            .expect("valid"),
    })
}

fn normalize_cn(line: &str) -> String {
    let re = normalizer_regexes();
    let mut out = line.trim().to_owned();
    out = re.bond_prefix.replace_all(&out, "").into_owned();
    out = out.replace("增加", "提高");
    out = re
        .leading_inc_dec
        .replace_all(&out, "${3}${1} ${2}%")
        .into_owned();
    out = re
        .resist_inc
        .replace_all(&out, "${2}% ${1}抗性")
        .into_owned();
    out = re
        .resist_dec
        .replace_all(&out, "-${2}% ${1}抗性")
        .into_owned();
    out = out.replace("生命上限", "最大生命");
    out = out.replace("魔力上限", "最大魔力");
    out = out.replace("能量护盾上限", "最大能量护盾");
    out = out.replace("精魂上限", "精魂");
    out = out.replace("护甲、闪避和能量护盾", "护甲、闪避与能量护盾");
    out = out.replace("护甲和能量护盾", "护甲与能量护盾");
    out = out.replace("闪避和能量护盾", "闪避与能量护盾");
    out = out.replace("召唤物", "召唤生物");
    out = out.replace("所有召唤生物技能等级", "所有召唤物技能等级");
    out = re
        .charm_slots
        .replace_all(&out, "拥有 ${1} 个咒符栏位")
        .into_owned();
    out = out.replace("每次使用消耗的充能次数降低", "每次使用消耗充能降低");
    out = out.replace("获得的充能提高", "充能获取提高");
    out = re
        .evasion_points
        .replace_all(&out, "${1} 闪避值")
        .into_owned();

    if let Some(caps) = re.resist_suffix.captures(&out) {
        let elem = &caps[1];
        let val = &caps[2];
        let signed = if val.starts_with('+') || val.starts_with('-') {
            val.to_owned()
        } else {
            format!("+{val}")
        };
        out = format!("{signed}% {elem}抗性");
    }
    out
}

fn contains_han(s: &str) -> bool {
    s.chars().any(|ch| ('\u{4e00}'..='\u{9fff}').contains(&ch))
}

fn digits_only(value: &str) -> &str {
    value
        .strip_prefix('+')
        .or_else(|| value.strip_prefix('-'))
        .unwrap_or(value)
}

#[derive(Debug)]
struct CompiledRule {
    /// 静态文本片段，长度为 `placeholders.len() + 1`
    segments: Vec<String>,
    /// 每个占位符的数字编号（如 `$1` -> `1`, `$2` -> `2`）
    placeholders: Vec<u8>,
    en_sample: String,
    en_regex_src: Option<String>,
    en_regex: OnceLock<Option<Regex>>,
}

impl CompiledRule {
    fn from_raw(rule: ReverseRuleFile) -> Self {
        let bytes = rule.cn.as_bytes();
        let mut segments = Vec::new();
        let mut placeholders = Vec::new();
        let mut last = 0usize;
        let mut i = 0usize;
        while i < bytes.len() {
            if bytes[i] == b'$' && i + 1 < bytes.len() && bytes[i + 1].is_ascii_digit() {
                segments.push(rule.cn[last..i].to_owned());
                placeholders.push(bytes[i + 1] - b'0');
                i += 2;
                last = i;
            } else {
                i += 1;
            }
        }
        segments.push(rule.cn[last..].to_owned());
        Self {
            segments,
            placeholders,
            en_sample: rule.en_sample,
            en_regex_src: rule.en_regex,
            en_regex: OnceLock::new(),
        }
    }

    fn match_cn<'a>(&self, line: &'a str) -> Option<Vec<&'a str>> {
        if self.placeholders.is_empty() {
            return (line == self.segments[0]).then(Vec::new);
        }
        let first = &self.segments[0];
        let last = self.segments.last()?;
        if !line.starts_with(first) || !line.ends_with(last) {
            return None;
        }
        if line.len() < first.len() + last.len() {
            return None;
        }
        // 快速过滤：所有中间非空静态片段必须依序出现
        let mut scan_pos = first.len();
        let max_end = line.len() - last.len();
        for seg in &self.segments[1..self.segments.len() - 1] {
            if seg.is_empty() {
                continue;
            }
            let found = line[scan_pos..max_end].find(seg.as_str())?;
            scan_pos += found + seg.len();
        }

        let count = self.placeholders.len();
        let mut groups: Vec<Option<&'a str>> = vec![None; count + 1];
        if !self.match_step(line, first.len(), 0, &mut groups) {
            return None;
        }
        let mut values = Vec::with_capacity(count);
        for idx in 1..=count {
            values.push(groups.get(idx).copied().flatten()?);
        }
        Some(values)
    }

    fn match_step<'a>(
        &self,
        line: &'a str,
        pos: usize,
        idx: usize,
        groups: &mut [Option<&'a str>],
    ) -> bool {
        let count = self.placeholders.len();
        let candidates = valid_number_ends(line.as_bytes(), pos);
        if candidates.is_empty() {
            return false;
        }
        let next_seg = &self.segments[idx + 1];
        let slot = self.placeholders[idx] as usize;
        // 与正则贪婪量词一致：优先尝试最长数字匹配
        for &num_end in candidates.iter().rev() {
            if !line[num_end..].starts_with(next_seg.as_str()) {
                continue;
            }
            let after_seg = num_end + next_seg.len();
            if idx + 1 == count {
                if after_seg == line.len() {
                    if slot < groups.len() {
                        groups[slot] = Some(&line[pos..num_end]);
                    }
                    return true;
                }
            } else {
                let prev = groups.get(slot).copied().flatten();
                if slot < groups.len() {
                    groups[slot] = Some(&line[pos..num_end]);
                }
                if self.match_step(line, after_seg, idx + 1, groups) {
                    return true;
                }
                if slot < groups.len() {
                    groups[slot] = prev;
                }
            }
        }
        false
    }

    fn compiled_en_regex(&self) -> Option<&Regex> {
        self.en_regex
            .get_or_init(|| {
                let src = self.en_regex_src.as_deref()?;
                let cleaned = src.replace("\\ ", " ");
                Regex::new(&cleaned).ok()
            })
            .as_ref()
    }
}

/// 返回从 `pos` 开始所有合法 `[+-]?\d+(?:\.\d+)?` 匹配的结束字节下标（升序）。
fn valid_number_ends(bytes: &[u8], pos: usize) -> Vec<usize> {
    let mut i = pos;
    if i >= bytes.len() {
        return Vec::new();
    }
    if bytes[i] == b'+' || bytes[i] == b'-' {
        i += 1;
    }
    if i >= bytes.len() || !bytes[i].is_ascii_digit() {
        return Vec::new();
    }
    let mut ends = Vec::with_capacity(4);
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
        ends.push(i);
    }
    if i + 1 < bytes.len() && bytes[i] == b'.' && bytes[i + 1].is_ascii_digit() {
        i += 1;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
            ends.push(i);
        }
    }
    ends
}

fn replace_at(sample: &str, start: usize, end: usize, value: &str) -> String {
    let before = if start > 0 {
        sample.as_bytes().get(start - 1).copied().unwrap_or(0)
    } else {
        0
    };
    let replacement = if before == b'+' || before == b'-' {
        digits_only(value).to_owned()
    } else {
        let sample_slice = &sample[start..end];
        if sample_slice.starts_with('+') || sample_slice.starts_with('-') {
            let sign = &sample_slice[..1];
            if value.starts_with('+') || value.starts_with('-') {
                value.to_owned()
            } else {
                format!("{sign}{value}")
            }
        } else {
            value.to_owned()
        }
    };
    let mut out = String::with_capacity(sample.len() + replacement.len());
    out.push_str(&sample[..start]);
    out.push_str(&replacement);
    out.push_str(&sample[end..]);
    out
}

fn apply_with_capture_ranges(rule: &CompiledRule, values: &[&str]) -> Option<String> {
    let re = rule.compiled_en_regex()?;
    let caps = re.captures(&rule.en_sample)?;
    let mut edits: Vec<(usize, usize, &str)> = Vec::new();
    for index in (1..=values.len()).rev() {
        if let (Some(m), Some(&val)) = (caps.get(index), values.get(index - 1)) {
            edits.push((m.start(), m.end(), val));
        }
    }
    let mut out = rule.en_sample.clone();
    for (start, end, val) in edits {
        out = replace_at(&out, start, end, val);
    }
    Some(out)
}

fn sample_number_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\d+(?:\.\d+)?").expect("valid"))
}

fn apply_sequential_tokens(rule: &CompiledRule, values: &[&str]) -> Option<String> {
    if values.is_empty() {
        return Some(rule.en_sample.clone());
    }
    let mut cursor = 0usize;
    let mut out = String::with_capacity(rule.en_sample.len() + 8);
    let mut last_index = 0usize;
    for m in sample_number_re().find_iter(&rule.en_sample) {
        out.push_str(&rule.en_sample[last_index..m.start()]);
        if let Some(&val) = values.get(cursor) {
            out.push_str(digits_only(val));
        } else {
            out.push_str(m.as_str());
        }
        last_index = m.end();
        cursor += 1;
    }
    out.push_str(&rule.en_sample[last_index..]);
    (cursor == values.len()).then_some(out)
}

#[derive(Debug)]
pub struct ModTranslator {
    exact: HashMap<String, String>,
    rules: Vec<CompiledRule>,
}

static TRANSLATOR_CACHE: OnceLock<RwLock<HashMap<PathBuf, Arc<ModTranslator>>>> = OnceLock::new();

pub fn load_mod_translator(assets_dir: Option<&Path>) -> CoreResult<Arc<ModTranslator>> {
    let key = dict_cache_key(assets_dir, "pob-mod-rules.json");
    let cache = TRANSLATOR_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
    if let Ok(guard) = cache.read() {
        if let Some(existing) = guard.get(&key) {
            return Ok(Arc::clone(existing));
        }
    }

    let generated: Vec<RawReverseRuleFile> = read_dict_json("pob-mod-rules.json", assets_dir)?;
    let mut exact: HashMap<String, String> = HashMap::new();
    let mut rules = Vec::with_capacity(CURATED_RULES.len() + generated.len());

    for &(cn, en_sample) in CURATED_RULES {
        let compiled = CompiledRule::from_raw(ReverseRuleFile {
            cn: cn.to_owned(),
            en_regex: None,
            en_sample: en_sample.to_owned(),
        });
        if compiled.placeholders.is_empty() {
            exact
                .entry(cn.to_owned())
                .or_insert_with(|| en_sample.to_owned());
        } else {
            rules.push(compiled);
        }
    }

    for item in generated {
        let compiled = CompiledRule::from_raw(ReverseRuleFile {
            cn: item.cn.clone(),
            en_regex: Some(item.en_regex),
            en_sample: item.en_sample.clone(),
        });
        if compiled.placeholders.is_empty() {
            exact.entry(item.cn).or_insert(item.en_sample);
        } else {
            rules.push(compiled);
        }
    }

    let built = Arc::new(ModTranslator { exact, rules });
    if let Ok(mut guard) = cache.write() {
        guard.insert(key, Arc::clone(&built));
    }
    Ok(built)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModTranslation {
    pub en: Option<String>,
    pub skipped: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TranslatedMods {
    pub lines: Vec<String>,
    pub warnings: Vec<String>,
}

pub fn translate_mod_line(line: &str) -> ModTranslation {
    translate_mod_line_with(line, None)
}

pub fn translate_mod_line_with(line: &str, assets_dir: Option<&Path>) -> ModTranslation {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return ModTranslation {
            en: None,
            skipped: true,
        };
    }
    if skip_patterns().is_match(trimmed) {
        return ModTranslation {
            en: None,
            skipped: false,
        };
    }
    if !contains_han(trimmed) {
        return ModTranslation {
            en: Some(trimmed.to_owned()),
            skipped: false,
        };
    }
    let Ok(translator) = load_mod_translator(assets_dir) else {
        return ModTranslation {
            en: None,
            skipped: false,
        };
    };
    let cn = normalize_cn(trimmed);
    if let Some(exact) = translator.exact.get(&cn) {
        return ModTranslation {
            en: Some(exact.clone()),
            skipped: false,
        };
    }
    for rule in &translator.rules {
        let Some(values) = rule.match_cn(&cn) else {
            continue;
        };
        if let Some(result) =
            apply_with_capture_ranges(rule, &values).or_else(|| apply_sequential_tokens(rule, &values))
        {
            return ModTranslation {
                en: Some(result),
                skipped: false,
            };
        }
    }
    ModTranslation {
        en: None,
        skipped: false,
    }
}

pub fn translate_mods<S: AsRef<str>>(lines: &[S]) -> TranslatedMods {
    translate_mods_with(lines, None)
}

pub fn translate_mods_with<S: AsRef<str>>(
    lines: &[S],
    assets_dir: Option<&Path>,
) -> TranslatedMods {
    let mut out = Vec::new();
    let mut warnings = Vec::new();
    for raw in lines {
        let line = raw.as_ref();
        let result = translate_mod_line_with(line, assets_dir);
        if let Some(en) = result.en {
            out.push(en);
        } else if !result.skipped && contains_han(line) {
            warnings.push(line.trim().to_owned());
        }
    }
    TranslatedMods {
        lines: out,
        warnings,
    }
}
