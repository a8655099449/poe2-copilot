use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock, RwLock};

use serde::Deserialize;

use crate::errors::CoreResult;

use super::wegame_dict::{dict_cache_key, read_dict_json};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum TradeItemScope {
    Weapon,
    Armour,
    Shield,
    #[default]
    Global,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CnTradeItemsSnapshot {
    pub bases: Vec<(String, Vec<String>)>,
    pub uniques: Vec<(String, String, Vec<String>, Vec<String>)>,
    #[serde(default)]
    pub base_scopes: HashMap<String, String>,
}

type UniqueRow = (String, String, Vec<String>, Vec<String>);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedCnTradeItem {
    pub name: Option<String>,
    pub item_type: Option<String>,
}

struct TradeItemCatalog {
    canonical_bases: HashMap<String, String>,
    base_aliases: HashMap<String, HashSet<String>>,
    unique_names: HashMap<String, Vec<UniqueRow>>,
    unique_aliases: HashMap<String, Vec<UniqueRow>>,
    base_scopes: HashMap<String, TradeItemScope>,
}

/// 轻量全角 ASCII / 空白 NFKC 兼容折叠，保持与 JS `name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase()` 一致。
pub fn normalize_nfkc_compat(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        let code = ch as u32;
        if (0xff01..=0xff5e).contains(&code) {
            if let Some(ascii) = char::from_u32(code - 0xfee0) {
                out.push(ascii);
                continue;
            }
        }
        if ch == '\u{3000}' {
            out.push(' ');
            continue;
        }
        out.push(ch);
    }
    out
}

pub fn normalize_trade_name(name: &str) -> String {
    let compat = normalize_nfkc_compat(name);
    let mut collapsed = String::with_capacity(compat.len());
    let mut prev_ws = false;
    for ch in compat.trim().chars() {
        if ch.is_whitespace() {
            if !prev_ws {
                collapsed.push(' ');
                prev_ws = true;
            }
        } else {
            prev_ws = false;
            for lower in ch.to_lowercase() {
                collapsed.push(lower);
            }
        }
    }
    collapsed
}

static CATALOG_CACHE: OnceLock<RwLock<HashMap<PathBuf, Arc<TradeItemCatalog>>>> = OnceLock::new();

fn load_catalog(assets_dir: Option<&Path>) -> CoreResult<Arc<TradeItemCatalog>> {
    let key = dict_cache_key(assets_dir, "cn-trade-items.json");
    let cache = CATALOG_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
    if let Ok(guard) = cache.read() {
        if let Some(existing) = guard.get(&key) {
            return Ok(Arc::clone(existing));
        }
    }

    let snapshot: CnTradeItemsSnapshot = read_dict_json("cn-trade-items.json", assets_dir)?;
    let mut canonical_bases = HashMap::new();
    let mut base_aliases: HashMap<String, HashSet<String>> = HashMap::new();
    let mut unique_names: HashMap<String, Vec<UniqueRow>> = HashMap::new();
    let mut unique_aliases: HashMap<String, Vec<UniqueRow>> = HashMap::new();

    for (item_type, aliases) in snapshot.bases {
        canonical_bases.insert(normalize_trade_name(&item_type), item_type.clone());
        for alias in aliases {
            base_aliases
                .entry(normalize_trade_name(&alias))
                .or_default()
                .insert(item_type.clone());
        }
    }

    for row in snapshot.uniques {
        let name_key = normalize_trade_name(&row.0);
        unique_names
            .entry(name_key)
            .or_default()
            .push(row.clone());

        let mut seen_aliases = HashSet::new();
        for alias in &row.2 {
            let alias_key = normalize_trade_name(alias);
            if seen_aliases.insert(alias_key.clone()) {
                unique_aliases
                    .entry(alias_key)
                    .or_default()
                    .push(row.clone());
            }
        }
    }

    let mut base_scopes = HashMap::with_capacity(snapshot.base_scopes.len());
    for (base, scope_str) in snapshot.base_scopes {
        let scope = match scope_str.as_str() {
            "weapon" => TradeItemScope::Weapon,
            "armour" => TradeItemScope::Armour,
            "shield" => TradeItemScope::Shield,
            _ => continue,
        };
        base_scopes.insert(normalize_trade_name(&base), scope);
    }

    let built = Arc::new(TradeItemCatalog {
        canonical_bases,
        base_aliases,
        unique_names,
        unique_aliases,
        base_scopes,
    });
    if let Ok(mut guard) = cache.write() {
        guard.insert(key, Arc::clone(&built));
    }
    Ok(built)
}

pub fn resolve_cn_trade_item(unique_name: &str, base_name: &str) -> CoreResult<ResolvedCnTradeItem> {
    resolve_cn_trade_item_with(unique_name, base_name, None)
}

pub fn resolve_cn_trade_item_with(
    unique_name: &str,
    base_name: &str,
    assets_dir: Option<&Path>,
) -> CoreResult<ResolvedCnTradeItem> {
    let catalog = load_catalog(assets_dir)?;
    let base_key = normalize_trade_name(base_name);
    let aliases = catalog.base_aliases.get(&base_key);
    let canonical = catalog.canonical_bases.get(&base_key).cloned();
    let base = canonical.or_else(|| {
        aliases
            .filter(|set| set.len() == 1)
            .and_then(|set| set.iter().next().cloned())
    });

    let name_key = normalize_trade_name(unique_name);
    let uniques: &[UniqueRow] = catalog
        .unique_names
        .get(&name_key)
        .or_else(|| catalog.unique_aliases.get(&name_key))
        .map(Vec::as_slice)
        .unwrap_or(&[]);

    let exact: Vec<&UniqueRow> = uniques
        .iter()
        .filter(|row| normalize_trade_name(&row.1) == base_key)
        .collect();
    let matching: Vec<&UniqueRow> = if !exact.is_empty() {
        exact
    } else {
        uniques
            .iter()
            .filter(|row| {
                aliases.is_some_and(|set| set.contains(&row.1))
                    || row
                        .3
                        .iter()
                        .any(|old_alias| normalize_trade_name(old_alias) == base_key)
            })
            .collect()
    };

    let candidates: Vec<&UniqueRow> = if !matching.is_empty() {
        matching.clone()
    } else {
        uniques.iter().collect()
    };

    if candidates.is_empty() {
        return Ok(ResolvedCnTradeItem {
            name: None,
            item_type: base,
        });
    }

    let names: HashSet<&str> = candidates.iter().map(|row| row.0.as_str()).collect();
    let types: HashSet<&str> = matching.iter().map(|row| row.1.as_str()).collect();
    if names.len() != 1 {
        return Ok(ResolvedCnTradeItem {
            name: None,
            item_type: base,
        });
    }

    Ok(ResolvedCnTradeItem {
        name: names.into_iter().next().map(str::to_owned),
        item_type: (types.len() == 1)
            .then(|| types.into_iter().next().map(str::to_owned))
            .flatten(),
    })
}

pub fn resolve_cn_trade_item_scope(base_type: Option<&str>) -> CoreResult<TradeItemScope> {
    resolve_cn_trade_item_scope_with(base_type, None)
}

pub fn resolve_cn_trade_item_scope_with(
    base_type: Option<&str>,
    assets_dir: Option<&Path>,
) -> CoreResult<TradeItemScope> {
    let Some(raw) = base_type.filter(|s| !s.trim().is_empty()) else {
        return Ok(TradeItemScope::Global);
    };
    let catalog = load_catalog(assets_dir)?;
    let key = normalize_trade_name(raw);
    if let Some(&scope) = catalog.base_scopes.get(&key) {
        return Ok(scope);
    }
    let resolved = resolve_cn_trade_item_with("", raw, assets_dir)?;
    if let Some(ref item_type) = resolved.item_type {
        if let Some(&scope) = catalog.base_scopes.get(&normalize_trade_name(item_type)) {
            return Ok(scope);
        }
    }
    Ok(TradeItemScope::Global)
}
