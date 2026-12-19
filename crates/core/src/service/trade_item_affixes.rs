use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock, RwLock};

use poe2_contracts::{TradeItemAffixes, TradeItemStatFilter, TradeStatFilterMinValue};
use regex::Regex;

use crate::errors::CoreResult;

use super::trade_item_catalog::normalize_nfkc_compat;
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

    fn lines_from<'a>(self, affixes: &'a TradeItemAffixes) -> &'a [String] {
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
    pattern: Regex,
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

fn stat_key(group: &str, normalized: &str) -> String {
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

    for (id, cn, en) in rows {
        let Some(dot_pos) = id.find('.') else {
            continue;
        };
        let group = &id[..dot_pos];
        let mut unique_names = Vec::with_capacity(2);
        unique_names.push(cn);
        if let Some(en_str) = en {
            if !unique_names.iter().any(|existing| existing == &en_str) {
                unique_names.push(en_str);
            }
        }
        for name in unique_names {
            let normalized = normalize_affix_text(&name);
            let key_str = stat_key(group, &normalized);
            let pattern_body = normalized
                .split('#')
                .map(regex::escape)
                .collect::<Vec<_>>()
                .join(r"(-?\d+(?:\.\d+)?)");
            let Ok(pattern) = Regex::new(&format!("^{pattern_body}$")) else {
                continue;
            };
            index
                .entry(key_str)
                .or_default()
                .push(StatTemplate {
                    id: id.clone(),
                    pattern,
                });
        }
    }

    let built = Arc::new(index);
    if let Ok(mut guard) = cache.write() {
        guard.insert(key, Arc::clone(&built));
    }
    Ok(built)
}

fn match_affix(
    group: AffixGroup,
    line: &str,
    index: &TemplateIndex,
) -> Option<TradeItemStatFilter> {
    let normalized = normalize_affix_text(line);
    let category = if normalized.starts_with("grantsskill:") || normalized.starts_with("获得技能:")
    {
        "skill"
    } else {
        group.as_str()
    };
    let candidates = index.get(&stat_key(category, &normalized))?;
    let mut result: Option<TradeItemStatFilter> = None;
    for template in candidates {
        let Some(caps) = template.pattern.captures(&normalized) else {
            continue;
        };
        if let Some(ref prev) = result {
            if prev.id != template.id {
                return None;
            }
        }
        let min = if caps.len() == 2 {
            caps.get(1)
                .and_then(|m| m.as_str().parse::<f64>().ok())
                .filter(|&v| v.is_finite() && v >= 0.0)
        } else {
            None
        };
        result = Some(TradeItemStatFilter {
            id: template.id.clone(),
            value: TradeStatFilterMinValue { min },
            disabled: matches!(group, AffixGroup::Implicit | AffixGroup::Rune),
        });
    }
    result
}

pub fn match_trade_item_affixes(affixes: &TradeItemAffixes) -> CoreResult<MatchedTradeAffixes> {
    match_trade_item_affixes_with(affixes, None)
}

pub fn match_trade_item_affixes_with(
    affixes: &TradeItemAffixes,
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
            let mut filter = match_affix(group, line, &index);
            if filter.is_none() && contains_han(line) {
                if let Some(en) = translate_mod_line_with(line, assets_dir).en {
                    filter = match_affix(group, &en, &index);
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
                if previous.disabled != filter.disabled || next_min > prev_min {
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
