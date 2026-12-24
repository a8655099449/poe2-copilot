use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock, RwLock};

use poe2_contracts::{
    normalize_cn_trade_league, ItemRarity, ResistDelta, TradeCandidateSimDiff, TradeItemAffixes,
    TradeLookupStatsInput, TradeLookupStatsOutput, TradeRealm, TradeResolvedStatFilter,
    TradeSearchCandidate, TradeSearchItemsInput, TradeSearchItemsOutput, TradeSearchSort,
    TradeSellerInfo, TradeStatCatalogEntry, TradeStatGroupInput, TradeStatGroupType,
    CN_TRADE_WEB_ROOT,
};
use poe2_pob_bridge::DiffItemRequest;
use poe2_trade::{
    cn_raw_search_url, slot_to_trade_category, TradeClient, TradeError, TradeListing,
};
use serde_json::{json, Map, Value};

use crate::errors::{CoreError, CoreResult};
use crate::store::BuildStore;

use super::sim_shared::{
    dedup_strings, diff_or_null, load_build_xml, pct_delta, SharedPobEngineSlot,
};
use super::trade_item::{
    extract_trade_listing_item, mod_descriptions, trade_listing_to_pob_text_with,
};
use super::trade_item_affixes::match_trade_item_affixes_with_scope;
use super::trade_item_catalog::{
    normalize_nfkc_compat, resolve_cn_trade_item_scope_with, resolve_cn_trade_item_with,
    TradeItemScope,
};
use super::wegame_dict::{dict_cache_key, read_dict_json};

type RawStatRow = (String, String, Option<String>);

#[derive(Debug, Clone)]
struct CatalogRow {
    stat_id: String,
    group: String,
    text: String,
    en_text: Option<String>,
    norm_cn: String,
    core_cn: String,
    norm_en: String,
    is_local: bool,
    order: usize,
}

static STAT_CATALOG_CACHE: OnceLock<RwLock<HashMap<PathBuf, Arc<Vec<CatalogRow>>>>> =
    OnceLock::new();

fn normalize_lookup_text(raw: &str) -> String {
    let compat = normalize_nfkc_compat(raw);
    let mut out = String::with_capacity(compat.len());
    for ch in compat.chars() {
        if ch.is_whitespace() {
            continue;
        }
        for lower in ch.to_lowercase() {
            out.push(lower);
        }
    }
    out
}

fn core_stat_text(norm: &str) -> String {
    let stripped = norm
        .replace("(区域)", "")
        .replace("(local)", "")
        .replace("#-#", "")
        .replace("#to#", "")
        .replace(['#', '+', '%', '点'], "")
        .replace('：', ":");
    stripped.trim_matches(|c| c == '-' || c == ':').to_owned()
}

fn expand_query_synonyms(norm_query: &str) -> Vec<String> {
    let core_q = core_stat_text(norm_query);
    let mut terms = Vec::new();
    for candidate in [norm_query, core_q.as_str()] {
        if !candidate.is_empty() && !terms.iter().any(|t| t == candidate) {
            terms.push(candidate.to_owned());
        }
    }

    const SYNONYMS: &[(&str, &[&str])] = &[
        ("最大生命", &["生命上限"]),
        ("生命上限", &["最大生命"]),
        ("生命", &["生命上限"]),
        ("最大魔力", &["魔力上限"]),
        ("魔力上限", &["最大魔力"]),
        ("最大能量护盾", &["能量护盾上限"]),
        ("能量护盾", &["能量护盾上限"]),
        ("护盾", &["能量护盾上限"]),
        ("智力", &["智慧"]),
        ("火抗", &["火焰抗性"]),
        ("冰抗", &["冰霜抗性"]),
        ("电抗", &["闪电抗性"]),
        ("混抗", &["混沌抗性"]),
        ("三抗", &["所有元素抗性"]),
        ("全抗", &["所有元素抗性"]),
        ("元素抗性", &["所有元素抗性"]),
        ("移速", &["移动速度"]),
        ("跑速", &["移动速度"]),
        ("攻速", &["攻击速度"]),
        ("施速", &["施法速度"]),
        ("暴率", &["暴击率"]),
        ("暴伤", &["暴击伤害加成"]),
        ("物理点伤", &["附加物理伤害"]),
        ("闪电点伤", &["附加闪电伤害"]),
        ("冰霜点伤", &["附加冰霜伤害"]),
        ("火焰点伤", &["附加火焰伤害"]),
    ];

    for (key, aliases) in SYNONYMS {
        if core_q == *key || norm_query == *key {
            for alias in *aliases {
                if !terms.iter().any(|t| t == alias) {
                    terms.push((*alias).to_owned());
                }
            }
        }
    }
    terms
}

fn slot_scope(slot: Option<&str>, base_type: Option<&str>, assets_dir: Option<&Path>) -> TradeItemScope {
    if let Ok(scope) = resolve_cn_trade_item_scope_with(base_type, assets_dir) {
        if scope != TradeItemScope::Global {
            return scope;
        }
    }
    let Some(raw) = slot.map(str::trim).filter(|s| !s.is_empty()) else {
        return TradeItemScope::Global;
    };
    let lower = raw.to_ascii_lowercase();
    if lower.contains("shield") || raw.contains("盾") {
        TradeItemScope::Shield
    } else if lower.contains("weapon") || raw.contains("武器") || raw.contains("主手") {
        TradeItemScope::Weapon
    } else if lower.contains("armour")
        || lower.contains("helmet")
        || lower.contains("gloves")
        || lower.contains("boots")
        || lower.contains("focus")
        || raw.contains("胸")
        || raw.contains("头")
        || raw.contains("手")
        || raw.contains("鞋")
        || raw.contains("法器")
    {
        TradeItemScope::Armour
    } else {
        TradeItemScope::Global
    }
}

fn build_catalog_rows(rows: Vec<RawStatRow>) -> Vec<CatalogRow> {
    let mut out = Vec::with_capacity(rows.len());
    for (order, (stat_id, text, en_text)) in rows.into_iter().enumerate() {
        let Some(dot) = stat_id.find('.') else {
            continue;
        };
        let group = stat_id[..dot].to_owned();
        let is_local = text.contains("(区域)")
            || en_text
                .as_deref()
                .is_some_and(|e| e.contains("(Local)") || e.contains("(local)"));
        let norm_cn = normalize_lookup_text(&text);
        let core_cn = core_stat_text(&norm_cn);
        let norm_en = en_text
            .as_deref()
            .map(normalize_lookup_text)
            .unwrap_or_default();
        out.push(CatalogRow {
            stat_id,
            group,
            text,
            en_text,
            norm_cn,
            core_cn,
            norm_en,
            is_local,
            order,
        });
    }
    out
}

async fn load_stat_catalog(
    assets_dir: Option<&Path>,
    data_dir: Option<&Path>,
    client: Option<&TradeClient>,
) -> CoreResult<(Arc<Vec<CatalogRow>>, &'static str)> {
    let key = dict_cache_key(assets_dir, "cn-trade-stats.json");
    let cache = STAT_CATALOG_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
    if let Ok(guard) = cache.read() {
        if let Some(existing) = guard.get(&key) {
            return Ok((Arc::clone(existing), "bundled_dict"));
        }
    }

    if let Ok(rows) = read_dict_json::<Vec<RawStatRow>>("cn-trade-stats.json", assets_dir) {
        if !rows.is_empty() {
            let built = Arc::new(build_catalog_rows(rows));
            if let Ok(mut guard) = cache.write() {
                guard.insert(key, Arc::clone(&built));
            }
            return Ok((built, "bundled_dict"));
        }
    }

    let cache_path = data_dir.map(|dir| dir.join("cache").join("cn-trade-stats.json"));
    if let Some(ref path) = cache_path {
        if let Ok(raw) = tokio::fs::read_to_string(path).await {
            if let Ok(rows) = serde_json::from_str::<Vec<RawStatRow>>(&raw) {
                if !rows.is_empty() {
                    return Ok((Arc::new(build_catalog_rows(rows)), "cached_remote"));
                }
            }
        }
    }

    if let Some(active_client) = client {
        let payload = active_client
            .fetch_data("/data/stats")
            .await
            .map_err(|err| CoreError::internal(format!("拉取官方词缀目录失败：{err}")))?;
        let mut parsed_rows: Vec<RawStatRow> = Vec::new();
        if let Some(groups) = payload.get("result").and_then(Value::as_array) {
            for grp in groups {
                let Some(entries) = grp.get("entries").and_then(Value::as_array) else {
                    continue;
                };
                for entry in entries {
                    let Some(id) = entry.get("id").and_then(Value::as_str) else {
                        continue;
                    };
                    let Some(text) = entry.get("text").and_then(Value::as_str) else {
                        continue;
                    };
                    parsed_rows.push((id.to_owned(), text.to_owned(), None));
                }
            }
        }
        if !parsed_rows.is_empty() {
            if let Some(ref path) = cache_path {
                if let Some(parent) = path.parent() {
                    let _ = tokio::fs::create_dir_all(parent).await;
                }
                if let Ok(json_bytes) = serde_json::to_vec(&parsed_rows) {
                    let _ = tokio::fs::write(path, json_bytes).await;
                }
            }
            return Ok((Arc::new(build_catalog_rows(parsed_rows)), "remote_api"));
        }
    }

    Err(CoreError::store_io(
        "未能加载国服市集词缀字典 cn-trade-stats.json，且无可用远端回退。",
    ))
}

fn recommended_group_type(group: &str) -> &'static str {
    match group {
        "pseudo" => "weight",
        _ => "and",
    }
}

fn score_catalog_row(
    row: &CatalogRow,
    raw_query_norm: &str,
    terms: &[String],
    scope: TradeItemScope,
) -> Option<i64> {
    if raw_query_norm == row.stat_id.to_ascii_lowercase() {
        return Some(100_000);
    }

    let mut best_term_score: Option<i64> = None;
    for (idx, term) in terms.iter().enumerate() {
        let synonym_penalty = (idx as i64) * 40;
        let term_score = if row.core_cn == *term || row.norm_cn == *term {
            Some(10_000 - synonym_penalty)
        } else if !row.norm_en.is_empty() && row.norm_en == *term {
            Some(9_500 - synonym_penalty)
        } else if row.core_cn.starts_with(term) || row.core_cn.ends_with(term) {
            Some(7_500 - synonym_penalty)
        } else if row.norm_cn.contains(term) {
            Some(5_500 - synonym_penalty)
        } else if !row.norm_en.is_empty() && row.norm_en.contains(term) {
            Some(4_500 - synonym_penalty)
        } else {
            None
        };
        if let Some(s) = term_score {
            best_term_score = Some(best_term_score.map_or(s, |cur| cur.max(s)));
        }
    }

    let mut score = best_term_score?;

    // Group preference when caller did not lock group
    score += match row.group.as_str() {
        "explicit" => 600,
        "pseudo" => 450,
        "implicit" => 350,
        "fractured" => 250,
        "rune" => 200,
        "enchant" => 150,
        "desecrated" => 120,
        _ => 0,
    };

    // Prefer concise primary stats (e.g. "+#% 火焰抗性" over "召唤生物有 +#% 火焰抗性")
    let char_len = row.core_cn.chars().count() as i64;
    score -= char_len * 45;
    if row.core_cn.contains("召唤生物")
        && !terms.iter().any(|t| t.contains("召唤"))
    {
        score -= 2_500;
    }
    if row.core_cn.contains("图腾") && !terms.iter().any(|t| t.contains("图腾")) {
        score -= 2_000;
    }

    // Local vs global preference based on slot scope
    let explicit_wants_local = raw_query_norm.contains("区域") || raw_query_norm.contains("local");
    let scope_prefers_local = matches!(
        scope,
        TradeItemScope::Weapon | TradeItemScope::Armour | TradeItemScope::Shield
    ) && (row.core_cn.contains("护甲")
        || row.core_cn.contains("闪避")
        || row.core_cn.contains("能量护盾")
        || row.core_cn.contains("攻击速度")
        || row.core_cn.contains("命中值")
        || row.core_cn.contains("物理伤害")
        || row.core_cn.contains("格挡"));

    if explicit_wants_local || scope_prefers_local {
        if row.is_local {
            score += 320;
        }
    } else if row.is_local {
        score -= 280;
    }

    // Deterministic tie-breaker preserving dictionary priority
    score -= (row.order.min(5_000) as i64) / 25;
    Some(score)
}

pub async fn lookup_trade_stats(
    input: &TradeLookupStatsInput,
    assets_dir: Option<&Path>,
    data_dir: Option<&Path>,
    client: Option<&TradeClient>,
) -> CoreResult<TradeLookupStatsOutput> {
    let trimmed = input.query.trim();
    if trimmed.is_empty() {
        return Err(CoreError::invalid_input("词缀检索关键词 query 不能为空"));
    }
    let limit = input.limit.clamp(1, 50) as usize;
    let group_filter = input
        .group
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_ascii_lowercase);
    let scope = slot_scope(input.slot.as_deref(), None, assets_dir);

    let (catalog, source) = load_stat_catalog(assets_dir, data_dir, client).await?;
    let norm_q = normalize_lookup_text(trimmed);
    let terms = expand_query_synonyms(&norm_q);

    let mut scored: Vec<(i64, &CatalogRow)> = Vec::new();
    for row in catalog.iter() {
        if let Some(ref grp) = group_filter {
            if row.group != *grp {
                continue;
            }
        }
        if let Some(score) = score_catalog_row(row, &norm_q, &terms, scope) {
            scored.push((score, row));
        }
    }

    scored.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| a.1.order.cmp(&b.1.order))
    });

    let total_matched = scored.len();
    let entries = scored
        .into_iter()
        .take(limit)
        .map(|(_, row)| TradeStatCatalogEntry {
            stat_id: row.stat_id.clone(),
            group: row.group.clone(),
            text: row.text.clone(),
            en_text: row.en_text.clone(),
            is_local: row.is_local,
            recommended_group_type: recommended_group_type(&row.group).to_owned(),
        })
        .collect();

    Ok(TradeLookupStatsOutput {
        query: trimmed.to_owned(),
        total_matched,
        entries,
        source: source.to_owned(),
    })
}

fn normalize_rarity_option(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "normal" | "普通" => Some("normal"),
        "magic" | "魔法" => Some("magic"),
        "rare" | "稀有" => Some("rare"),
        "unique" | "传奇" | "暗金" => Some("unique"),
        "nonunique" | "非传奇" | "非暗金" => Some("nonunique"),
        _ => None,
    }
}

/// 生成零额外 API 请求的单品唯一直达链接（`H4sI...` gzip + base64url）。
pub fn build_single_listing_direct_query(
    listing: &TradeListing,
    extracted_gear: &poe2_contracts::GearSlot,
    scope: TradeItemScope,
    assets_dir: Option<&Path>,
) -> Value {
    let mut query = Map::new();
    query.insert("status".to_owned(), json!({ "option": "securable" }));

    let base_type = extracted_gear
        .base_type
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if let Some(bt) = base_type {
        query.insert("type".to_owned(), Value::String(bt.to_owned()));
    }
    if extracted_gear.rarity == ItemRarity::Unique
        && !extracted_gear.name.is_empty()
        && Some(extracted_gear.name.as_str()) != base_type
    {
        query.insert(
            "name".to_owned(),
            Value::String(extracted_gear.name.clone()),
        );
    }

    let mut filters = Map::new();

    if let Some(ref seller_acc) = listing
        .seller_account
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        filters.insert(
            "trade_filters".to_owned(),
            json!({
                "filters": {
                    "account": { "input": seller_acc }
                }
            }),
        );
    }

    let mut misc_inner = Map::new();
    if let Some(ilvl) = extracted_gear.item_level {
        misc_inner.insert("ilvl".to_owned(), json!({ "min": ilvl, "max": ilvl }));
    }
    misc_inner.insert(
        "corrupted".to_owned(),
        json!({ "option": if extracted_gear.corrupted { "true" } else { "false" } }),
    );
    filters.insert(
        "misc_filters".to_owned(),
        json!({ "filters": Value::Object(misc_inner) }),
    );

    if !filters.is_empty() {
        query.insert("filters".to_owned(), Value::Object(filters));
    }

    let mut stat_filters: Vec<Value> = Vec::new();
    if let Some(ref explicits) = extracted_gear.explicit_mods {
        if let Ok(matched) = match_trade_item_affixes_with_scope(
            &TradeItemAffixes {
                implicit_mods: None,
                explicit_mods: Some(explicits.clone()),
                enchant_mods: None,
                rune_mods: None,
                mods: None,
            },
            scope,
            assets_dir,
        ) {
            for f in matched.filters.into_iter().filter(|f| !f.disabled).take(4) {
                let mut val_obj = Map::new();
                if let Some(min_v) = f.value.min.filter(|v| v.is_finite()) {
                    val_obj.insert("min".to_owned(), json!(min_v.floor()));
                    val_obj.insert("max".to_owned(), json!(min_v.ceil()));
                } else if let Some(max_v) = f.value.max.filter(|v| v.is_finite()) {
                    val_obj.insert("min".to_owned(), json!(max_v.floor()));
                    val_obj.insert("max".to_owned(), json!(max_v.ceil()));
                }
                let mut entry = Map::new();
                entry.insert("id".to_owned(), Value::String(f.id));
                entry.insert("disabled".to_owned(), Value::Bool(false));
                if !val_obj.is_empty() {
                    entry.insert("value".to_owned(), Value::Object(val_obj));
                }
                stat_filters.push(Value::Object(entry));
            }
        }
    }

    if stat_filters.is_empty() {
        query.insert(
            "stats".to_owned(),
            json!([{ "type": "and", "filters": [] }]),
        );
    } else {
        query.insert(
            "stats".to_owned(),
            json!([{ "type": "and", "filters": stat_filters }]),
        );
    }

    Value::Object(query)
}

pub fn build_single_listing_direct_url(
    realm: TradeRealm,
    league: &str,
    listing: &TradeListing,
    extracted_gear: &poe2_contracts::GearSlot,
    scope: TradeItemScope,
    assets_dir: Option<&Path>,
) -> String {
    let direct_query = build_single_listing_direct_query(listing, extracted_gear, scope, assets_dir);
    if realm == TradeRealm::Cn {
        cn_raw_search_url(league, &direct_query).unwrap_or_else(|_| {
            format!("{CN_TRADE_WEB_ROOT}/search/poe2/{}", urlencoding::encode(league))
        })
    } else {
        let web_root = match realm {
            TradeRealm::Cn => CN_TRADE_WEB_ROOT,
            TradeRealm::Intl => "https://www.pathofexile.com/trade2",
            TradeRealm::Tw => "https://pathofexile.tw/trade2",
        };
        let wrapped = serde_json::to_string(&json!({ "query": direct_query })).unwrap_or_default();
        format!(
            "{web_root}/search/poe2/{}?q={}",
            urlencoding::encode(league),
            urlencoding::encode(&wrapped)
        )
    }
}

fn web_search_url_for_raw_query(
    realm: TradeRealm,
    league: &str,
    search_id: Option<&str>,
    query: &Value,
    client: Option<&TradeClient>,
) -> String {
    if let Some(id) = search_id {
        if let Some(c) = client {
            return c.web_url(league, Some(id), None);
        }
        return format!(
            "{CN_TRADE_WEB_ROOT}/search/poe2/{}/{id}",
            urlencoding::encode(league)
        );
    }
    if realm == TradeRealm::Cn {
        return cn_raw_search_url(league, query).unwrap_or_else(|_| {
            format!("{CN_TRADE_WEB_ROOT}/search/poe2/{}", urlencoding::encode(league))
        });
    }
    let root = match realm {
        TradeRealm::Cn => CN_TRADE_WEB_ROOT,
        TradeRealm::Intl => "https://www.pathofexile.com/trade2",
        TradeRealm::Tw => "https://pathofexile.tw/trade2",
    };
    let wrapped = serde_json::to_string(&json!({ "query": query })).unwrap_or_default();
    format!(
        "{root}/search/poe2/{}?q={}",
        urlencoding::encode(league),
        urlencoding::encode(&wrapped)
    )
}

async fn resolve_stat_groups(
    groups: &[TradeStatGroupInput],
    scope: TradeItemScope,
    assets_dir: Option<&Path>,
    data_dir: Option<&Path>,
    client: Option<&TradeClient>,
) -> CoreResult<(Vec<Value>, Vec<TradeResolvedStatFilter>, Vec<String>)> {
    if groups.is_empty() {
        return Ok((
            vec![json!({ "type": "and", "filters": [] })],
            Vec::new(),
            Vec::new(),
        ));
    }

    let (catalog, _) = load_stat_catalog(assets_dir, data_dir, client).await?;
    let by_id: HashMap<&str, &CatalogRow> =
        catalog.iter().map(|r| (r.stat_id.as_str(), r)).collect();

    let mut out_groups: Vec<Value> = Vec::new();
    let mut resolved_list: Vec<TradeResolvedStatFilter> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();

    for grp in groups {
        let mut built_filters: Vec<Value> = Vec::new();
        for f in &grp.filters {
            let resolved_row: Option<(&str, &str, Option<String>)> = if let Some(ref sid) = f
                .stat_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                let text = by_id.get(sid).map(|r| r.text.as_str()).unwrap_or(sid);
                Some((sid, text, f.query.clone()))
            } else if let Some(ref q) =
                f.query.as_deref().map(str::trim).filter(|s| !s.is_empty())
            {
                let norm_q = normalize_lookup_text(q);
                let terms = expand_query_synonyms(&norm_q);
                let group_pref = f
                    .group
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_ascii_lowercase)
                    .or_else(|| Some("explicit".to_owned()));

                let mut best: Option<(i64, &CatalogRow)> = None;
                for row in catalog.iter() {
                    if let Some(ref gp) = group_pref {
                        if row.group != *gp {
                            continue;
                        }
                    }
                    if let Some(score) = score_catalog_row(row, &norm_q, &terms, scope) {
                        if best.as_ref().is_none_or(|(bs, _)| score > *bs) {
                            best = Some((score, row));
                        }
                    }
                }
                // Fallback across all groups if `explicit` had no hit
                if best.is_none() {
                    for row in catalog.iter() {
                        if let Some(score) = score_catalog_row(row, &norm_q, &terms, scope) {
                            if best.as_ref().is_none_or(|(bs, _)| score > *bs) {
                                best = Some((score, row));
                            }
                        }
                    }
                }

                match best {
                    Some((_, row)) => {
                        Some((row.stat_id.as_str(), row.text.as_str(), Some((*q).to_owned())))
                    }
                    None => {
                        warnings.push(format!("未能识别词缀关键词「{q}」，已跳过该过滤项。"));
                        None
                    }
                }
            } else {
                None
            };

            let Some((stat_id, stat_text, query_used)) = resolved_row else {
                continue;
            };
            resolved_list.push(TradeResolvedStatFilter {
                query: query_used,
                stat_id: stat_id.to_owned(),
                text: stat_text.to_owned(),
            });

            let mut val_map = Map::new();
            if let Some(min_v) = f.min.filter(|v| v.is_finite()) {
                val_map.insert("min".to_owned(), json!(min_v));
            }
            if let Some(max_v) = f.max.filter(|v| v.is_finite()) {
                val_map.insert("max".to_owned(), json!(max_v));
            }
            if grp.group_type == TradeStatGroupType::Weight {
                if let Some(w) = f.weight.filter(|v| v.is_finite()) {
                    val_map.insert("weight".to_owned(), json!(w));
                }
            }

            let mut filter_obj = Map::new();
            filter_obj.insert("id".to_owned(), Value::String(stat_id.to_owned()));
            filter_obj.insert(
                "disabled".to_owned(),
                Value::Bool(f.disabled.unwrap_or(false)),
            );
            if !val_map.is_empty() {
                filter_obj.insert("value".to_owned(), Value::Object(val_map));
            }
            built_filters.push(Value::Object(filter_obj));
        }

        let mut grp_obj = Map::new();
        grp_obj.insert(
            "type".to_owned(),
            Value::String(grp.group_type.as_str().to_owned()),
        );
        grp_obj.insert("filters".to_owned(), Value::Array(built_filters));
        if grp.group_type == TradeStatGroupType::Count {
            if let Some(min_count) = grp.min {
                grp_obj.insert("value".to_owned(), json!({ "min": min_count }));
            }
        } else if grp.group_type == TradeStatGroupType::Weight {
            if let Some(min_weight) = grp.min_weight.filter(|v| v.is_finite()) {
                grp_obj.insert("value".to_owned(), json!({ "min": min_weight }));
            }
        }
        out_groups.push(Value::Object(grp_obj));
    }

    if out_groups.is_empty() {
        out_groups.push(json!({ "type": "and", "filters": [] }));
    }

    Ok((out_groups, resolved_list, warnings))
}

fn trade_degrade_hint(error: &TradeError) -> String {
    match error {
        TradeError::Unauthorized(msg) => {
            format!("{msg}；可在「设置」粘贴完整 Cookie 或 Chrome Copy as cURL（提取 POESESSID + POETOKEN）。已返回 L0 网页直达链接。")
        }
        TradeError::RateLimited { retry_after_ms } => format!(
            "触发官方市集限流（需等待 {retry_after_ms}ms）；已降级为 L0 网页直达链接，严禁绕过限流。"
        ),
        TradeError::Http { status, message } => {
            if *status == 400 {
                format!("{message}；请检查过滤条件复杂度或在「设置」配置国服 Cookie（POESESSID + POETOKEN）。已返回 L0 网页直达链接。")
            } else {
                format!("{message}；已返回 L0 网页直达链接。")
            }
        }
    }
}

pub struct TradeSearchContext<'a> {
    pub store: &'a BuildStore,
    pub engine: &'a SharedPobEngineSlot,
    pub assets_dir: Option<&'a Path>,
    pub data_dir: Option<&'a Path>,
    pub client: Option<&'a TradeClient>,
}

pub async fn search_trade_items(
    ctx: TradeSearchContext<'_>,
    input: &TradeSearchItemsInput,
) -> CoreResult<(TradeSearchItemsOutput, Vec<String>)> {
    let league = if input.realm == TradeRealm::Cn {
        normalize_cn_trade_league(&input.league).map_err(CoreError::invalid_input)?
    } else {
        let trimmed = input.league.trim();
        if trimmed.is_empty() {
            return Err(CoreError::invalid_input("无效的联赛名"));
        }
        trimmed.to_owned()
    };

    let limit = input.limit.clamp(1, 20) as usize;
    let effective_slot = input
        .simulate_slot
        .as_deref()
        .or(input.slot.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Body Armour");
    let scope = slot_scope(
        input.slot.as_deref().or(input.simulate_slot.as_deref()),
        input.base_type.as_deref(),
        ctx.assets_dir,
    );

    let (stats_json, resolved_stats, mut hints) = resolve_stat_groups(
        &input.stat_groups,
        scope,
        ctx.assets_dir,
        ctx.data_dir,
        ctx.client,
    )
    .await?;

    let mut query_obj = Map::new();
    query_obj.insert("status".to_owned(), json!({ "option": "securable" }));

    // Resolve CN unique/base names when catalog recognizes aliases, otherwise pass trimmed user input
    let raw_name = input.name.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let raw_base = input
        .base_type
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if input.realm == TradeRealm::Cn && (raw_name.is_some() || raw_base.is_some()) {
        if let Ok(resolved) = resolve_cn_trade_item_with(
            raw_name.unwrap_or(""),
            raw_base.unwrap_or(""),
            ctx.assets_dir,
        ) {
            if let Some(n) = resolved.name.or_else(|| raw_name.map(str::to_owned)) {
                query_obj.insert("name".to_owned(), Value::String(n));
            }
            if let Some(bt) = resolved.item_type.or_else(|| raw_base.map(str::to_owned)) {
                query_obj.insert("type".to_owned(), Value::String(bt));
            }
        } else {
            if let Some(n) = raw_name {
                query_obj.insert("name".to_owned(), Value::String(n.to_owned()));
            }
            if let Some(bt) = raw_base {
                query_obj.insert("type".to_owned(), Value::String(bt.to_owned()));
            }
        }
    } else {
        if let Some(n) = raw_name {
            query_obj.insert("name".to_owned(), Value::String(n.to_owned()));
        }
        if let Some(bt) = raw_base {
            query_obj.insert("type".to_owned(), Value::String(bt.to_owned()));
        }
    }

    query_obj.insert("stats".to_owned(), Value::Array(stats_json));

    let mut filters_obj = Map::new();

    // type_filters (category + rarity)
    let mut type_inner = Map::new();
    let category_opt = input
        .category
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .or_else(|| {
            input
                .slot
                .as_deref()
                .and_then(slot_to_trade_category)
                .map(str::to_owned)
        });
    if let Some(cat) = category_opt {
        type_inner.insert("category".to_owned(), json!({ "option": cat }));
    }
    if let Some(rarity_opt) = input.rarity.as_deref().and_then(normalize_rarity_option) {
        type_inner.insert("rarity".to_owned(), json!({ "option": rarity_opt }));
    }
    if !type_inner.is_empty() {
        filters_obj.insert(
            "type_filters".to_owned(),
            json!({ "filters": Value::Object(type_inner) }),
        );
    }

    // misc_filters (ilvl + corrupted)
    let mut misc_inner = Map::new();
    if let Some(min_ilvl) = input.min_ilvl.filter(|&v| v > 0) {
        misc_inner.insert("ilvl".to_owned(), json!({ "min": min_ilvl }));
    }
    if let Some(corrupted) = input.corrupted {
        misc_inner.insert(
            "corrupted".to_owned(),
            json!({ "option": if corrupted { "true" } else { "false" } }),
        );
    }
    if !misc_inner.is_empty() {
        filters_obj.insert(
            "misc_filters".to_owned(),
            json!({ "filters": Value::Object(misc_inner) }),
        );
    }

    // req_filters (max_level)
    if let Some(max_lvl) = input.max_level.filter(|&v| v > 0) {
        filters_obj.insert(
            "req_filters".to_owned(),
            json!({ "filters": { "lvl": { "max": max_lvl } } }),
        );
    }

    // equipment_filters (rune_sockets)
    if let Some(min_sockets) = input.min_sockets.filter(|&v| v > 0) {
        filters_obj.insert(
            "equipment_filters".to_owned(),
            json!({ "filters": { "rune_sockets": { "min": min_sockets } } }),
        );
    }

    // trade_filters (price)
    if let Some(max_price) = input.max_price.filter(|v| v.is_finite() && *v > 0.0) {
        let mut price_inner = Map::new();
        price_inner.insert("max".to_owned(), json!(max_price));
        if let Some(opt) = input.price_currency.as_trade_option() {
            price_inner.insert("option".to_owned(), Value::String(opt.to_owned()));
        }
        filters_obj.insert(
            "trade_filters".to_owned(),
            json!({ "filters": { "price": Value::Object(price_inner) } }),
        );
    }

    if !filters_obj.is_empty() {
        query_obj.insert("filters".to_owned(), Value::Object(filters_obj));
    }

    let first_is_weight = input
        .stat_groups
        .first()
        .is_some_and(|g| g.group_type == TradeStatGroupType::Weight);
    let sort_json = match input.sort {
        TradeSearchSort::PriceAsc => json!({ "price": "asc" }),
        TradeSearchSort::PriceDesc => json!({ "price": "desc" }),
        TradeSearchSort::WeightDesc if first_is_weight => json!({ "statgroup.0": "desc" }),
        TradeSearchSort::WeightDesc => json!({ "price": "asc" }),
    };

    let query_value = Value::Object(query_obj);

    hints.push(format!(
        "已构建结构化市集检索（status=securable 一口价，排序={}，上限={}件）。",
        match input.sort {
            TradeSearchSort::PriceAsc => "price:asc 低价升序",
            TradeSearchSort::PriceDesc => "price:desc",
            TradeSearchSort::WeightDesc => "weight:desc",
        },
        limit
    ));

    let Some(client) = ctx.client else {
        hints.push(
            "国服市集 Cookie 未配置；已返回 L0 网页直达链接（在「设置」粘贴 Cookie 或 cURL 后可拉取候选并送入 PoB2 试穿）。"
                .to_owned(),
        );
        let web_url = web_search_url_for_raw_query(input.realm, &league, None, &query_value, None);
        return Ok((
            TradeSearchItemsOutput {
                realm: input.realm,
                league,
                query: query_value,
                sort: sort_json,
                resolved_stats,
                search_id: None,
                total: None,
                fetched_count: 0,
                web_url,
                degraded: true,
                candidates: Vec::new(),
                rate_limit: None,
            },
            hints,
        ));
    };

    let search = match client.search_raw(&league, &query_value, &sort_json).await {
        Ok(s) => s,
        Err(err) => {
            hints.push(trade_degrade_hint(&err));
            let web_url =
                web_search_url_for_raw_query(input.realm, &league, None, &query_value, Some(client));
            return Ok((
                TradeSearchItemsOutput {
                    realm: input.realm,
                    league,
                    query: query_value,
                    sort: sort_json,
                    resolved_stats,
                    search_id: None,
                    total: None,
                    fetched_count: 0,
                    web_url,
                    degraded: true,
                    candidates: Vec::new(),
                    rate_limit: client.rate_limit_state(),
                },
                hints,
            ));
        }
    };

    let web_url = web_search_url_for_raw_query(
        input.realm,
        &league,
        Some(&search.search_id),
        &query_value,
        Some(client),
    );
    let take_count = limit.min(search.ids.len());
    let wanted = &search.ids[..take_count];
    let listings = if wanted.is_empty() {
        Vec::new()
    } else {
        match client.fetch_listings(wanted, &search.search_id).await {
            Ok(list) => list,
            Err(err) => {
                hints.push(trade_degrade_hint(&err));
                Vec::new()
            }
        }
    };

    // Optional PoB2 simulation prep
    let sim_build_xml = if let Some(ref build_id) = input
        .simulate_with_build_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        match load_build_xml(ctx.store, build_id, ctx.assets_dir).await {
            Ok(loaded) => {
                hints.extend(loaded.hints);
                Some(loaded.xml)
            }
            Err(err) => {
                hints.push(format!("加载试穿角色 {build_id} 失败，已跳过 PoB2 对比：{}", err.message));
                None
            }
        }
    } else {
        None
    };

    let active_engine = ctx
        .engine
        .read()
        .ok()
        .and_then(|guard| guard.clone());

    let mut candidates: Vec<TradeSearchCandidate> = Vec::with_capacity(listings.len());

    for (idx, listing) in listings.iter().enumerate() {
        let Some(extracted) = extract_trade_listing_item(listing, effective_slot) else {
            continue;
        };

        let direct_url = if input.build_direct_links {
            build_single_listing_direct_url(
                input.realm,
                &league,
                listing,
                &extracted.gear,
                scope,
                ctx.assets_dir,
            )
        } else {
            web_url.clone()
        };

        let verified_direct = if input.verify_direct_links && input.build_direct_links && idx < 3 {
            let direct_q =
                build_single_listing_direct_query(listing, &extracted.gear, scope, ctx.assets_dir);
            let asc_sort = json!({ "price": "asc" });
            match client.search_raw(&league, &direct_q, &asc_sort).await {
                Ok(res) => Some(res.ids.iter().any(|id| id == &listing.id)),
                Err(_) => Some(false),
            }
        } else {
            None
        };

        let sim_diff = match (&sim_build_xml, &active_engine) {
            (Some(xml), Some(eng)) => {
                let converted = trade_listing_to_pob_text_with(
                    listing,
                    input.realm,
                    effective_slot,
                    ctx.assets_dir,
                );
                if converted.text.is_empty() {
                    None
                } else {
                    match eng
                        .diff_item(&DiffItemRequest {
                            build_xml: xml.clone(),
                            slot: effective_slot.to_owned(),
                            item_text: converted.text,
                            preset: input.preset,
                        })
                        .await
                    {
                        Ok(diff) => {
                            let cand_warnings =
                                diff.candidate.engine_warnings.unwrap_or_default();
                            let engine_warnings =
                                dedup_strings(&[&converted.warnings, &cand_warnings]);
                            let spirit_delta =
                                match (diff.baseline.spirit.used, diff.candidate.spirit.used) {
                                    (Some(b), Some(c)) => Some((c - b) as f64),
                                    _ => None,
                                };
                            let life_delta = diff_or_null(
                                diff.baseline.character_stats.as_ref().and_then(|s| s.life),
                                diff.candidate.character_stats.as_ref().and_then(|s| s.life),
                            );
                            let energy_shield_delta = diff_or_null(
                                diff.baseline
                                    .character_stats
                                    .as_ref()
                                    .and_then(|s| s.energy_shield),
                                diff.candidate
                                    .character_stats
                                    .as_ref()
                                    .and_then(|s| s.energy_shield),
                            );
                            let mana_delta = diff_or_null(
                                diff.baseline.character_stats.as_ref().and_then(|s| s.mana),
                                diff.candidate.character_stats.as_ref().and_then(|s| s.mana),
                            );
                            Some(TradeCandidateSimDiff {
                                slot: effective_slot.to_owned(),
                                dps_delta_pct: pct_delta(
                                    diff.baseline.full_dps,
                                    diff.candidate.full_dps,
                                ),
                                ehp_delta_pct: pct_delta(diff.baseline.ehp, diff.candidate.ehp),
                                life_delta,
                                energy_shield_delta,
                                mana_delta,
                                spirit_delta,
                                resist_delta: ResistDelta {
                                    fire: diff_or_null(
                                        diff.baseline.resists.fire,
                                        diff.candidate.resists.fire,
                                    ),
                                    cold: diff_or_null(
                                        diff.baseline.resists.cold,
                                        diff.candidate.resists.cold,
                                    ),
                                    lightning: diff_or_null(
                                        diff.baseline.resists.lightning,
                                        diff.candidate.resists.lightning,
                                    ),
                                    chaos: diff_or_null(
                                        diff.baseline.resists.chaos,
                                        diff.candidate.resists.chaos,
                                    ),
                                },
                                requirement_broken: diff.requirement_broken,
                                engine_warnings,
                            })
                        }
                        Err(err) => {
                            let short_id: String = listing.id.chars().take(8).collect();
                            hints.push(format!("候选 {short_id} PoB2 试穿失败：{}", err.message));
                            None
                        }
                    }
                }
            }
            _ => None,
        };

        let item_map = &listing.item;
        let implicit_mods = mod_descriptions(item_map.get("implicitMods"));
        let explicit_mods = mod_descriptions(item_map.get("explicitMods"));
        let fractured_mods = mod_descriptions(item_map.get("fracturedMods"));
        let desecrated_mods = mod_descriptions(item_map.get("desecratedMods"));
        let rune_mods = mod_descriptions(item_map.get("runeMods"));
        let enchant_mods = mod_descriptions(item_map.get("enchantMods"));

        let base_type = extracted.gear.base_type.clone();
        let name = if Some(extracted.gear.name.as_str()) == base_type.as_deref() {
            None
        } else {
            Some(extracted.gear.name.clone())
        };

        candidates.push(TradeSearchCandidate {
            id: listing.id.clone(),
            name,
            base_type,
            rarity: extracted.gear.rarity,
            item_level: extracted.gear.item_level,
            corrupted: extracted.gear.corrupted,
            icon: extracted.gear.icon.clone(),
            price: listing.price.clone(),
            seller: TradeSellerInfo {
                account_name: listing.seller_account.clone(),
                character_name: listing.seller_character.clone(),
                online: listing.seller_online,
            },
            implicit_mods,
            explicit_mods,
            fractured_mods,
            desecrated_mods,
            rune_mods,
            enchant_mods,
            direct_url,
            verified_direct,
            gear_item: extracted.gear,
            sim_diff,
        });
    }

    let fetched_count = candidates.len();
    let total = Some(search.total.unwrap_or(search.ids.len() as i64));
    let degraded = !search.ids.is_empty() && candidates.is_empty();

    Ok((
        TradeSearchItemsOutput {
            realm: input.realm,
            league,
            query: query_value,
            sort: sort_json,
            resolved_stats,
            search_id: Some(search.search_id),
            total,
            fetched_count,
            web_url,
            degraded,
            candidates,
            rate_limit: client.rate_limit_state(),
        },
        hints,
    ))
}

#[cfg(test)]
mod tests {
    use std::io::Read;

    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use base64::Engine as _;
    use flate2::read::GzDecoder;
    use poe2_contracts::TradePrice;

    use super::*;

    #[tokio::test]
    async fn lookup_trade_stats_expands_cn_synonyms_and_respects_group() {
        let life = lookup_trade_stats(
            &TradeLookupStatsInput {
                query: "最大生命".to_owned(),
                group: Some("explicit".to_owned()),
                slot: Some("Ring 1".to_owned()),
                limit: 5,
            },
            None,
            None,
            None,
        )
        .await
        .expect("life lookup");
        assert_eq!(life.source, "bundled_dict");
        assert!(!life.entries.is_empty());
        assert_eq!(life.entries[0].stat_id, "explicit.stat_3299347043");

        let fire = lookup_trade_stats(
            &TradeLookupStatsInput {
                query: "火抗".to_owned(),
                group: Some("explicit".to_owned()),
                slot: Some("Boots".to_owned()),
                limit: 5,
            },
            None,
            None,
            None,
        )
        .await
        .expect("fire resist lookup");
        assert_eq!(fire.entries[0].stat_id, "explicit.stat_3372524247");
    }

    #[test]
    fn build_single_listing_direct_url_encodes_seller_ilvl_and_affixes_into_h4si_code() {
        let mut item = Map::new();
        item.insert("name".to_owned(), json!("石之誓约"));
        item.insert("typeLine".to_owned(), json!("金光戒指"));
        item.insert("rarity".to_owned(), json!("Rare"));
        item.insert("ilvl".to_owned(), json!(79));
        item.insert("corrupted".to_owned(), json!(false));
        item.insert(
            "explicitMods".to_owned(),
            json!(["+102 最大生命", "+34% 火焰抗性"]),
        );
        let listing = TradeListing {
            id: "item_ring_01".to_owned(),
            item,
            price: Some(TradePrice {
                amount: 60.0,
                currency: "exalted".to_owned(),
            }),
            seller_online: true,
            seller_account: Some("BargainHunter#8888".to_owned()),
            seller_character: Some("追猎者".to_owned()),
        };
        let extracted = extract_trade_listing_item(&listing, "Ring 1").expect("extracted");
        let url = build_single_listing_direct_url(
            TradeRealm::Cn,
            "瓦尔克拉斯征服者",
            &listing,
            &extracted.gear,
            TradeItemScope::Global,
            None,
        );
        let code = url.rsplit('/').next().expect("code segment");
        assert!(code.starts_with("H4sI"), "unexpected code: {code}");

        let gz_bytes = URL_SAFE_NO_PAD.decode(code).expect("base64url");
        let mut decoded_json = String::new();
        GzDecoder::new(&gz_bytes[..])
            .read_to_string(&mut decoded_json)
            .expect("gunzip");
        let parsed: Value = serde_json::from_str(&decoded_json).expect("json");
        assert_eq!(parsed["status"]["option"], "securable");
        assert_eq!(parsed["type"], "金光戒指");
        assert_eq!(
            parsed["filters"]["trade_filters"]["filters"]["account"]["input"],
            "BargainHunter#8888"
        );
        assert_eq!(
            parsed["filters"]["misc_filters"]["filters"]["ilvl"]["min"],
            79
        );
        let filters = parsed["stats"][0]["filters"]
            .as_array()
            .expect("stat filters");
        assert!(filters.len() >= 2);
        assert_eq!(filters[0]["id"], "explicit.stat_3299347043");
        assert_eq!(filters[0]["value"]["min"], 102.0);
        assert_eq!(filters[1]["id"], "explicit.stat_3372524247");
        assert_eq!(filters[1]["value"]["min"], 34.0);
    }
}
