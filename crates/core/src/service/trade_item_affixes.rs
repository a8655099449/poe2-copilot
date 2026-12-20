use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock, RwLock};

use poe2_contracts::{TradeItemAffixes, TradeItemStatFilter, TradeStatFilterMinValue};
use regex::Regex;

use crate::errors::CoreResult;

use super::trade_item_catalog::{normalize_nfkc_compat, TradeItemScope};
use super::wegame_dict::{dict_cache_key, read_dict_json};
use super::wegame_mods::translate_mod_line_with;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AffixGroup {
    Explicit,
    Implicit,
    Enchant,
    Rune,
}

impl AffixGroup {
    const ALL: [AffixGroup; 4] = [
        AffixGroup::Explicit,
        AffixGroup::Implicit,
        AffixGroup::Enchant,
        AffixGroup::Rune,
    ];

    const fn as_str(self) -> &'static str {
        match self {
            AffixGroup::Explicit => "explicit",
            AffixGroup::Implicit => "implicit",
            AffixGroup::Enchant => "enchant",
            AffixGroup::Rune => "rune",
        }
    }

    fn lines_from(self, affixes: &TradeItemAffixes) -> &[String] {
        match self {
            AffixGroup::Explicit => affixes.explicit_mods.as_deref().unwrap_or(&[]),
            AffixGroup::Implicit => affixes.implicit_mods.as_deref().unwrap_or(&[]),
            AffixGroup::Enchant => affixes.enchant_mods.as_deref().unwrap_or(&[]),
            AffixGroup::Rune => affixes.rune_mods.as_deref().unwrap_or(&[]),
        }
    }
}

struct StatTemplate {
    id: String,
    stat_key: String,
    pattern: Regex,
    is_local: bool,
    is_range: bool,
    is_cn: bool,
    order: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct MatchedTradeAffixes {
    pub filters: Vec<TradeItemStatFilter>,
    pub unmatched: usize,
}

fn number_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\d+(?:\.\d+)?").expect("valid number regex"))
}

fn normalize_affix_text(text: &str) -> String {
    let compat = normalize_nfkc_compat(text);
    let mut compact = String::with_capacity(compat.len());
    for ch in compat.chars() {
        if ch.is_whitespace() {
            continue;
        }
        if ch == '−' || ch == '–' {
            compact.push('-');
            continue;
        }
        for lower in ch.to_lowercase() {
            compact.push(lower);
        }
    }
    let replaced = if let Some(rest) = compact.strip_prefix("赋予技能:") {
        format!("获得技能:{rest}")
    } else {
        compact
    };

    // Strip '+' immediately preceding '#' or ASCII digit (linear equivalent of `/\+(?=[#\d])/g`).
    let chars: Vec<char> = replaced.chars().collect();
    let mut out = String::with_capacity(replaced.len());
    for (idx, &ch) in chars.iter().enumerate() {
        if ch == '+' {
            if let Some(&next) = chars.get(idx + 1) {
                if next == '#' || next.is_ascii_digit() {
                    continue;
                }
            }
        }
        out.push(ch);
    }
    out
}

fn strip_local_suffix(normalized: &str) -> (&str, bool) {
    if let Some(rest) = normalized.strip_suffix("(区域)") {
        (rest, true)
    } else if let Some(rest) = normalized.strip_suffix("(local)") {
        (rest, true)
    } else {
        (normalized, false)
    }
}

fn prefers_local(stat_suffix: &str, scope: TradeItemScope) -> bool {
    match stat_suffix {
        "stat_210067635" | "stat_691932474" => scope == TradeItemScope::Weapon,
        "stat_2481353198" => scope == TradeItemScope::Shield,
        "stat_1062208444" | "stat_124859000" | "stat_3484657501" | "stat_53045048"
        | "stat_4052037485" => matches!(scope, TradeItemScope::Armour | TradeItemScope::Shield),
        _ => false,
    }
}

fn flip_polarity(normalized: &str) -> Option<String> {
    let flipped = normalized
        .replace("降低", "提高")
        .replace("总降", "总增")
        .replace("reduced", "increased")
        .replace("less", "more");
    (flipped != normalized).then_some(flipped)
}

fn stat_bucket_key(group: &str, normalized: &str) -> String {
    let sig = number_re().replace_all(normalized, "#").replace("-#", "#");
    format!("{group}:{sig}")
}

fn contains_han(text: &str) -> bool {
    text.chars().any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c))
}

type TemplateIndex = HashMap<String, Vec<StatTemplate>>;

static TEMPLATES_CACHE: OnceLock<RwLock<HashMap<PathBuf, Arc<TemplateIndex>>>> = OnceLock::new();

fn load_templates(assets_dir: Option<&Path>) -> CoreResult<Arc<TemplateIndex>> {
    let key = dict_cache_key(assets_dir, "cn-trade-stats.json");
    let cache = TEMPLATES_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
    if let Ok(guard) = cache.read() {
        if let Some(existing) = guard.get(&key) {
            return Ok(Arc::clone(existing));
        }
    }

    let rows: Vec<(String, String, Option<String>)> =
        read_dict_json("cn-trade-stats.json", assets_dir)?;
    let mut index: TemplateIndex = HashMap::new();

    for (order, (id, cn, en)) in rows.into_iter().enumerate() {
        let Some(dot_pos) = id.find('.') else {
            continue;
        };
        let group = &id[..dot_pos];
        let stat_suffix = id[dot_pos + 1..].to_owned();
        let mut variants: Vec<(String, bool)> = Vec::with_capacity(2);
        let cn_clone = cn.clone();
        variants.push((cn, true));
        if let Some(en_str) = en {
            if en_str != cn_clone {
                variants.push((en_str, false));
            }
        }
        for (name, is_cn) in variants {
            let normalized = normalize_affix_text(&name);
            let (base_text, is_local) = strip_local_suffix(&normalized);
            let is_range = base_text.contains("#-#") || base_text.contains("#to#");
            let key_str = stat_bucket_key(group, base_text);
            let pattern_body = base_text
                .split('#')
                .map(regex::escape)
                .collect::<Vec<_>>()
                .join(r"(-?\d+(?:\.\d+)?)");
            let Ok(pattern) = Regex::new(&format!("^{pattern_body}$")) else {
                continue;
            };
            index.entry(key_str).or_default().push(StatTemplate {
                id: id.clone(),
                stat_key: stat_suffix.clone(),
                pattern,
                is_local,
                is_range,
                is_cn,
                order,
            });
        }
    }

    let built = Arc::new(index);
    if let Ok(mut guard) = cache.write() {
        guard.insert(key, Arc::clone(&built));
    }
    Ok(built)
}

fn resolve_candidate(
    group: AffixGroup,
    normalized: &str,
    index: &TemplateIndex,
    scope: TradeItemScope,
    negate: bool,
    explicit_local: bool,
    input_is_cn: bool,
) -> Option<TradeItemStatFilter> {
    let category = if normalized.starts_with("grantsskill:") || normalized.starts_with("获得技能:")
    {
        "skill"
    } else {
        group.as_str()
    };
    let candidates = index.get(&stat_bucket_key(category, normalized))?;
    let mut matched: Vec<(&StatTemplate, regex::Captures<'_>)> = Vec::new();
    for template in candidates {
        if let Some(caps) = template.pattern.captures(normalized) {
            matched.push((template, caps));
        }
    }
    if matched.is_empty() {
        return None;
    }

    let has_local = matched.iter().any(|(t, _)| t.is_local);
    let has_global = matched.iter().any(|(t, _)| !t.is_local);
    if has_local && has_global {
        let want_local = explicit_local
            || matched
                .iter()
                .any(|(t, _)| t.is_local && prefers_local(&t.stat_key, scope));
        matched.retain(|(t, _)| t.is_local == want_local);
    }

    let has_exact_script = matched.iter().any(|(t, _)| t.is_cn == input_is_cn);
    if has_exact_script {
        matched.retain(|(t, _)| t.is_cn == input_is_cn);
    }

    matched.sort_by_key(|(t, _)| t.order);
    let (template, caps) = matched.into_iter().next()?;

    let mut value = TradeStatFilterMinValue::default();
    if caps.len() == 2 {
        if let Some(num) = caps
            .get(1)
            .and_then(|m| m.as_str().parse::<f64>().ok())
            .filter(|&v| v.is_finite() && v >= 0.0)
        {
            if negate {
                value.max = Some(if num > 0.0 { -num } else { 0.0 });
            } else {
                value.min = Some(num);
            }
        }
    } else if caps.len() == 3 && template.is_range && !negate {
        let low = caps
            .get(1)
            .and_then(|m| m.as_str().parse::<f64>().ok())
            .filter(|&v| v.is_finite() && v >= 0.0);
        let high = caps
            .get(2)
            .and_then(|m| m.as_str().parse::<f64>().ok())
            .filter(|&v| v.is_finite() && v >= 0.0);
        if let (Some(l), Some(h)) = (low, high) {
            value.min = Some((l + h) / 2.0);
        }
    }

    Some(TradeItemStatFilter {
        id: template.id.clone(),
        value,
        disabled: matches!(group, AffixGroup::Implicit | AffixGroup::Rune),
    })
}

fn match_affix(
    group: AffixGroup,
    line: &str,
    index: &TemplateIndex,
    scope: TradeItemScope,
) -> Option<TradeItemStatFilter> {
    let input_is_cn = contains_han(line);
    let normalized = normalize_affix_text(line);
    let (base_text, explicit_local) = strip_local_suffix(&normalized);
    if let Some(direct) = resolve_candidate(
        group,
        base_text,
        index,
        scope,
        false,
        explicit_local,
        input_is_cn,
    ) {
        return Some(direct);
    }
    if let Some(flipped) = flip_polarity(base_text) {
        return resolve_candidate(
            group,
            &flipped,
            index,
            scope,
            true,
            explicit_local,
            input_is_cn,
        );
    }
    None
}

pub fn match_trade_item_affixes(affixes: &TradeItemAffixes) -> CoreResult<MatchedTradeAffixes> {
    match_trade_item_affixes_with_scope(affixes, TradeItemScope::Global, None)
}

pub fn match_trade_item_affixes_with(
    affixes: &TradeItemAffixes,
    assets_dir: Option<&Path>,
) -> CoreResult<MatchedTradeAffixes> {
    match_trade_item_affixes_with_scope(affixes, TradeItemScope::Global, assets_dir)
}

pub fn match_trade_item_affixes_with_scope(
    affixes: &TradeItemAffixes,
    scope: TradeItemScope,
    assets_dir: Option<&Path>,
) -> CoreResult<MatchedTradeAffixes> {
    let index = load_templates(assets_dir)?;
    let use_classified = AffixGroup::ALL
        .iter()
        .any(|g| !g.lines_from(affixes).is_empty());

    let mut stats_order: Vec<String> = Vec::new();
    let mut stats_map: HashMap<String, TradeItemStatFilter> = HashMap::new();
    let mut unmatched = 0usize;

    for group in AffixGroup::ALL {
        let lines: &[String] = if use_classified {
            group.lines_from(affixes)
        } else if group == AffixGroup::Explicit {
            affixes.mods.as_deref().unwrap_or(&[])
        } else {
            &[]
        };

        let mut seen_lines = HashSet::new();
        for line in lines {
            if !seen_lines.insert(line.as_str()) {
                continue;
            }
            let mut filter = match_affix(group, line, &index, scope);
            if filter.is_none() && contains_han(line) {
                if let Some(en) = translate_mod_line_with(line, assets_dir).en {
                    filter = match_affix(group, &en, &index, scope);
                }
            }
            let Some(filter) = filter else {
                unmatched += 1;
                continue;
            };

            if let Some(previous) = stats_map.get(&filter.id) {
                if !previous.disabled && filter.disabled {
                    continue;
                }
                let next_min = filter.value.min.unwrap_or(f64::NEG_INFINITY);
                let prev_min = previous.value.min.unwrap_or(f64::NEG_INFINITY);
                let next_max = filter.value.max.unwrap_or(f64::INFINITY);
                let prev_max = previous.value.max.unwrap_or(f64::INFINITY);
                if previous.disabled != filter.disabled || next_min > prev_min || next_max < prev_max
                {
                    stats_map.insert(filter.id.clone(), filter);
                }
            } else {
                stats_order.push(filter.id.clone());
                stats_map.insert(filter.id.clone(), filter);
            }
        }
    }

    let filters = stats_order
        .into_iter()
        .filter_map(|id| stats_map.remove(&id))
        .collect();

    Ok(MatchedTradeAffixes { filters, unmatched })
}
