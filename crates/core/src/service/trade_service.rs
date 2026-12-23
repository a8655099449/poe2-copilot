use std::collections::{BTreeMap, HashMap};
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::{Arc, RwLock};

use poe2_contracts::{
    ok_result, SimMetric, SimPreset, ToolMetaInput, ToolMetaSource, ToolResult,
    TradeBuildWeightedQueryInput, TradeBuildWeightedQueryOutput, TradeLookupStatsInput,
    TradeLookupStatsOutput, TradeQuery, TradeRankedCandidate, TradeRateLimitState, TradeRealm,
    TradeSearchAndRankInput, TradeSearchAndRankOutput, TradeSearchItemsInput,
    TradeSearchItemsOutput, TradeWeightFilter, TradeWeightUsed,
};
use poe2_pob_bridge::{CalcStatsRequest, DiffItemRequest, StatWeightsRequest};
use poe2_trade::{
    build_trade_query, build_weight_filters, TradeClient, TradeError, WeightInput,
};
use serde_json::{json, Value};

use crate::errors::{failure_result, CoreError, CoreResult};
use crate::store::BuildStore;

use super::sim_shared::{
    dedup_strings, diff_or_null, load_build_xml, map_engine_error, pct_delta, require_engine,
    SharedPobEngineSlot,
};
use super::trade_currency::{currency_rates_from_env, merge_currency_rates, price_in_divines};
use super::trade_item::trade_listing_to_pob_text_with;
use super::trade_search::{lookup_trade_stats, search_trade_items, TradeSearchContext};

pub type ResolveTradeClientFuture<'a> =
    Pin<Box<dyn Future<Output = Option<Arc<TradeClient>>> + Send + 'a>>;
pub type ResolveTradeClientFn =
    Arc<dyn Fn(TradeRealm) -> ResolveTradeClientFuture<'static> + Send + Sync>;

const fn web_fallback(realm: TradeRealm) -> &'static str {
    match realm {
        TradeRealm::Cn => "https://poe.game.qq.com/trade2/search/poe2",
        TradeRealm::Intl => "https://www.pathofexile.com/trade2/search/poe2",
        TradeRealm::Tw => "https://pathofexile.tw/trade2/search/poe2",
    }
}

fn can_roll_resist_slot(slot: &str) -> bool {
    ["Ring", "Amulet", "Belt", "Armour", "Helmet", "Gloves", "Boots"]
        .iter()
        .any(|needle| slot.contains(needle))
}

fn degrade_hint(error: &TradeError) -> String {
    match error {
        TradeError::Unauthorized(msg) => {
            format!("{msg}；已降级为 L0 网页直达链接（零交易动作，不会自动密语/买货）。")
        }
        TradeError::RateLimited { retry_after_ms } => format!(
            "触发官方市集限流（需等待 {retry_after_ms}ms）；已降级为 L0 网页直达链接，严禁绕过限流。"
        ),
        TradeError::Http { status, message } => {
            if *status == 400 {
                format!(
                    "{message}；官方对匿名查询有复杂度上限（加权条件过多会触发），在「设置」中配置国服 POESESSID 或环境变量 POE2_CN_POESESSID 登录后可提高额度；已降级为 L0 网页直达链接（零交易动作）。"
                )
            } else {
                format!("{message}；已降级为 L0 网页直达链接（零交易动作）。")
            }
        }
    }
}

struct PreparedQuery {
    xml: String,
    hints: Vec<String>,
    query: TradeQuery,
    weights: Vec<TradeWeightUsed>,
}

pub struct TradeService {
    store: Arc<BuildStore>,
    engine: SharedPobEngineSlot,
    clients: Arc<RwLock<HashMap<TradeRealm, Arc<TradeClient>>>>,
    resolve_client: Option<ResolveTradeClientFn>,
    now: Arc<dyn Fn() -> u64 + Send + Sync>,
    assets_dir: Option<PathBuf>,
}

impl TradeService {
    pub fn new(
        store: Arc<BuildStore>,
        engine: SharedPobEngineSlot,
        clients: Arc<RwLock<HashMap<TradeRealm, Arc<TradeClient>>>>,
        resolve_client: Option<ResolveTradeClientFn>,
        now: Arc<dyn Fn() -> u64 + Send + Sync>,
        assets_dir: Option<PathBuf>,
    ) -> Self {
        Self {
            store,
            engine,
            clients,
            resolve_client,
            now,
            assets_dir,
        }
    }

    fn elapsed(&self, started_at: u64) -> f64 {
        (self.now)().saturating_sub(started_at) as f64
    }

    fn client_for(&self, realm: TradeRealm) -> Option<Arc<TradeClient>> {
        self.clients
            .read()
            .expect("trade clients lock poisoned")
            .get(&realm)
            .cloned()
    }

    async fn resolve_active_client(&self, realm: TradeRealm) -> Option<Arc<TradeClient>> {
        match &self.resolve_client {
            Some(resolver) => resolver(realm).await,
            None => self.client_for(realm),
        }
    }

    fn web_url_of(
        &self,
        realm: TradeRealm,
        league: &str,
        search_id: Option<&str>,
        query: &TradeQuery,
    ) -> String {
        if let Some(client) = self.client_for(realm) {
            return client.web_url(league, search_id, Some(query));
        }
        let base = format!("{}/{}", web_fallback(realm), urlencoding::encode(league));
        match search_id {
            Some(id) => format!("{base}/{id}"),
            None => {
                let wrapped = serde_json::to_string(&json!({ "query": query })).unwrap_or_default();
                format!("{base}?q={}", urlencoding::encode(&wrapped))
            }
        }
    }

    async fn prepare(
        &self,
        build_id: &str,
        slot: &str,
        top_n: u32,
        max_price_div: Option<f64>,
        overrides: &BTreeMap<String, String>,
    ) -> CoreResult<PreparedQuery> {
        let loaded = load_build_xml(&self.store, build_id, self.assets_dir.as_deref()).await?;
        let active = require_engine(&self.engine)?;
        let weights_res = active
            .calc_stat_weights(&StatWeightsRequest {
                build_xml: loaded.xml.clone(),
                metric: SimMetric::Balanced,
            })
            .await
            .map_err(map_engine_error)?;
        let panel = active
            .calc_stats(&CalcStatsRequest {
                build_xml: loaded.xml.clone(),
                preset: SimPreset::Mapping,
                map_mods: None,
            })
            .await
            .map_err(map_engine_error)?;

        let can_roll_resist = can_roll_resist_slot(slot);
        let adjusted: Vec<WeightInput> = weights_res
            .weights
            .iter()
            .map(|entry| {
                let resist_val = match entry.stat.as_str() {
                    "火焰抗性" => panel.resists.fire,
                    "冰霜抗性" => panel.resists.cold,
                    "闪电抗性" => panel.resists.lightning,
                    "混沌抗性" => panel.resists.chaos,
                    _ => None,
                };
                let strategy_bonus_pct = match resist_val {
                    Some(v) if can_roll_resist => {
                        let deficit = (75.0 - v).max(0.0);
                        Some(0.1 + (deficit / 75.0).min(1.0))
                    }
                    _ => None,
                };
                WeightInput {
                    stat: entry.stat.clone(),
                    gain_pct: entry.gain_pct,
                    strategy_bonus_pct,
                }
            })
            .collect();

        let built = build_weight_filters(&adjusted, top_n as usize, overrides);
        if built.used.is_empty() {
            return Err(CoreError::unsupported(
                "当前构筑的词缀权重均无已核实的官方 statId，无法组装加权查询；可用 statIdOverrides 手动指定。",
            ));
        }

        let mut hints = loaded.hints;
        if let Some(ew) = weights_res.engine_warnings {
            hints.extend(ew);
        }
        hints.push(
            "抗性策略额外偏好用于保留换装余量（strategyBonusPct，不是 PoB2 模拟增幅）；逐件复核抗性。"
                .to_owned(),
        );

        Ok(PreparedQuery {
            xml: loaded.xml,
            hints,
            query: build_trade_query(built.filters, max_price_div, Some(slot)),
            weights: built.used,
        })
    }

    pub async fn trade_build_weighted_query(
        &self,
        input: &TradeBuildWeightedQueryInput,
    ) -> ToolResult<TradeBuildWeightedQueryOutput> {
        let started_at = (self.now)();
        let empty_overrides = BTreeMap::new();
        let overrides = input.stat_id_overrides.as_ref().unwrap_or(&empty_overrides);

        let prepared = match self
            .prepare(
                &input.build_id,
                &input.slot,
                input.top_n,
                input.max_price_div,
                overrides,
            )
            .await
        {
            Ok(p) => p,
            Err(err) => {
                return failure_result(err, ToolMetaSource::TradeApi, self.elapsed(started_at));
            }
        };

        let mut search_id: Option<String> = None;
        let mut complexity: Option<i64> = None;
        let mut total: Option<i64> = None;
        let client = self.resolve_active_client(input.realm).await;

        let mut hints = vec![format!(
            "按 {} 条已核实词缀权重组装 Weighted Sum Query，查询强制 status=securable 一口价。",
            prepared.weights.len()
        )];
        hints.extend(prepared.hints);

        match client {
            None => {
                hints.push("市集客户端未配置；已生成查询条件与 L0 网页直达链接。".to_owned());
            }
            Some(ref active_client) => match active_client.search(&input.league, &prepared.query).await {
                Ok(search) => {
                    hints.push(format!(
                        "官方市集搜索已生成 queryId，共 {} 条候选挂单。",
                        search.ids.len()
                    ));
                    total = Some(search.total.unwrap_or(search.ids.len() as i64));
                    complexity = search.complexity;
                    search_id = Some(search.search_id);
                }
                Err(err) => {
                    hints.push(degrade_hint(&err));
                }
            },
        }

        let web_url = self.web_url_of(
            input.realm,
            &input.league,
            search_id.as_deref(),
            &prepared.query,
        );
        let degraded = search_id.is_none();

        ok_result(
            TradeBuildWeightedQueryOutput {
                build_id: input.build_id.clone(),
                slot: input.slot.clone(),
                realm: input.realm,
                league: input.league.clone(),
                query: prepared.query,
                weights: prepared.weights,
                search_id,
                complexity,
                total,
                web_url,
                degraded,
            },
            ToolMetaInput::new(ToolMetaSource::TradeApi, self.elapsed(started_at)),
            Some(hints),
        )
    }

    pub async fn trade_search_and_rank(
        &self,
        input: &TradeSearchAndRankInput,
    ) -> ToolResult<TradeSearchAndRankOutput> {
        let started_at = (self.now)();
        let empty_overrides = BTreeMap::new();
        let overrides = input.stat_id_overrides.as_ref().unwrap_or(&empty_overrides);

        let prepared = match self
            .prepare(
                &input.build_id,
                &input.slot,
                input.top_n,
                input.max_price_div,
                overrides,
            )
            .await
        {
            Ok(p) => p,
            Err(err) => {
                return failure_result(err, ToolMetaSource::TradeApi, self.elapsed(started_at));
            }
        };

        let mut hints = vec![format!(
            "按 {} 条已核实词缀权重检索，逐件送入内置 PoB2 计算真实增幅。",
            prepared.weights.len()
        )];
        hints.extend(prepared.hints);

        let Some(client) = self.resolve_active_client(input.realm).await else {
            hints.push("市集客户端未配置；仅返回查询条件与 L0 网页直达链接。".to_owned());
            let web_url = self.web_url_of(input.realm, &input.league, None, &prepared.query);
            return ok_result(
                TradeSearchAndRankOutput {
                    build_id: input.build_id.clone(),
                    slot: input.slot.clone(),
                    realm: input.realm,
                    league: input.league.clone(),
                    query: prepared.query,
                    weights: prepared.weights,
                    search_id: None,
                    total: None,
                    fetched_count: 0,
                    ranked: Vec::new(),
                    web_url,
                    degraded: true,
                    rate_limit: None,
                },
                ToolMetaInput::new(ToolMetaSource::TradeApi, self.elapsed(started_at)),
                Some(hints),
            );
        };

        let env_rates = currency_rates_from_env();
        let rates = merge_currency_rates(&env_rates, input.currency_rates.as_ref());
        let has_cross_currency = rates
            .exalted_per_divine
            .is_some_and(|v| v > 0.0)
            || rates.chaos_per_divine.is_some_and(|v| v > 0.0);

        let search_query = if input.max_price_div.is_some() && has_cross_currency {
            let filters: Vec<TradeWeightFilter> = prepared
                .query
                .stats
                .first()
                .map(|group| {
                    group
                        .filters
                        .iter()
                        .map(|f| TradeWeightFilter {
                            id: f.id.clone(),
                            value: f.value.clone(),
                            disabled: Some(f.disabled.unwrap_or(false)),
                        })
                        .collect()
                })
                .unwrap_or_default();
            hints.push(
                "已启用跨通货本机汇率，服务器不限制单一通货；候选按神圣石预算本地过滤。"
                    .to_owned(),
            );
            build_trade_query(filters, None, Some(&input.slot))
        } else {
            prepared.query.clone()
        };

        let search = match client.search(&input.league, &search_query).await {
            Ok(s) => s,
            Err(err) => {
                hints.push(degrade_hint(&err));
                let web_url = client.web_url(&input.league, None, Some(&prepared.query));
                return ok_result(
                    TradeSearchAndRankOutput {
                        build_id: input.build_id.clone(),
                        slot: input.slot.clone(),
                        realm: input.realm,
                        league: input.league.clone(),
                        query: prepared.query,
                        weights: prepared.weights,
                        search_id: None,
                        total: None,
                        fetched_count: 0,
                        ranked: Vec::new(),
                        web_url,
                        degraded: true,
                        rate_limit: client.rate_limit_state(),
                    },
                    ToolMetaInput::new(ToolMetaSource::TradeApi, self.elapsed(started_at)),
                    Some(hints),
                );
            }
        };

        let web_url = client.web_url(
            &input.league,
            Some(&search.search_id),
            Some(&prepared.query),
        );
        let take_limit = (input.limit as usize).min(search.ids.len());
        let wanted = &search.ids[..take_limit];
        let listings = match client.fetch_listings(wanted, &search.search_id).await {
            Ok(list) => list,
            Err(err) => {
                hints.push(degrade_hint(&err));
                Vec::new()
            }
        };
        hints.push(format!(
            "已拉取 {} 件挂单，正在逐件模拟。",
            listings.len()
        ));

        let active_engine = match require_engine(&self.engine) {
            Ok(e) => e,
            Err(err) => {
                return failure_result(err, ToolMetaSource::TradeApi, self.elapsed(started_at));
            }
        };

        let mut ranked: Vec<TradeRankedCandidate> = Vec::new();
        let mut skipped_price = 0usize;

        for listing in &listings {
            let price_div = price_in_divines(listing.price.as_ref(), &rates);
            if let Some(max_div) = input.max_price_div {
                if price_div.is_none_or(|p| p > max_div) {
                    skipped_price += 1;
                    continue;
                }
            }

            let converted = trade_listing_to_pob_text_with(
                listing,
                input.realm,
                &input.slot,
                self.assets_dir.as_deref(),
            );
            if !converted.warnings.is_empty() {
                hints.extend(converted.warnings.iter().cloned());
            }
            if converted.text.is_empty() {
                continue;
            }

            match active_engine
                .diff_item(&DiffItemRequest {
                    build_xml: prepared.xml.clone(),
                    slot: input.slot.clone(),
                    item_text: converted.text,
                    preset: input.preset,
                })
                .await
            {
                Ok(diff) => {
                    let dps_delta_pct =
                        pct_delta(diff.baseline.full_dps, diff.candidate.full_dps);
                    let ehp_delta_pct = pct_delta(diff.baseline.ehp, diff.candidate.ehp);

                    let resist_broken = [
                        (diff.baseline.resists.fire, diff.candidate.resists.fire),
                        (diff.baseline.resists.cold, diff.candidate.resists.cold),
                        (
                            diff.baseline.resists.lightning,
                            diff.candidate.resists.lightning,
                        ),
                        (diff.baseline.resists.chaos, diff.candidate.resists.chaos),
                    ]
                    .iter()
                    .any(|(before_opt, after_opt)| match (before_opt, after_opt) {
                        (Some(before), Some(after)) => *after < 75.0 && *after < *before,
                        _ => false,
                    });

                    let score = if resist_broken || diff.requirement_broken {
                        None
                    } else {
                        match (dps_delta_pct, ehp_delta_pct, price_div) {
                            (Some(dps), Some(ehp), Some(p)) if p > 0.0 => {
                                Some((((dps + ehp * 0.5) / p) * 100.0).round() / 100.0)
                            }
                            _ => None,
                        }
                    };

                    let spirit_delta = match (
                        diff.baseline.spirit.used,
                        diff.candidate.spirit.used,
                    ) {
                        (Some(b), Some(c)) => Some((c - b) as f64),
                        _ => None,
                    };
                    let cand_warnings = diff.candidate.engine_warnings.unwrap_or_default();
                    let engine_warnings =
                        dedup_strings(&[&converted.warnings, &cand_warnings]);

                    ranked.push(TradeRankedCandidate {
                        id: listing.id.clone(),
                        name: listing
                            .item
                            .get("name")
                            .and_then(Value::as_str)
                            .map(str::to_owned),
                        base_type: listing
                            .item
                            .get("baseType")
                            .and_then(Value::as_str)
                            .or_else(|| listing.item.get("typeLine").and_then(Value::as_str))
                            .map(str::to_owned),
                        rarity: listing
                            .item
                            .get("rarity")
                            .and_then(Value::as_str)
                            .map(str::to_owned),
                        price: listing.price.clone(),
                        price_div,
                        seller_online: listing.seller_online,
                        dps_delta_pct,
                        ehp_delta_pct,
                        spirit_delta,
                        resist_delta_fire: diff_or_null(
                            diff.baseline.resists.fire,
                            diff.candidate.resists.fire,
                        ),
                        resist_delta_chaos: diff_or_null(
                            diff.baseline.resists.chaos,
                            diff.candidate.resists.chaos,
                        ),
                        requirement_broken: diff.requirement_broken,
                        score,
                        web_url: web_url.clone(),
                        engine_warnings,
                    });
                }
                Err(err) => {
                    let short: String = listing.id.chars().take(8).collect();
                    hints.push(format!("挂单 {short} 模拟失败：{}", err.message));
                }
            }
        }

        if skipped_price > 0 {
            hints.push(format!(
                "已按神圣石预算过滤 {skipped_price} 件（超预算或缺少可靠汇率）。"
            ));
        }

        ranked.sort_by(|a, b| match (a.score, b.score) {
            (None, None) => std::cmp::Ordering::Equal,
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (Some(_), None) => std::cmp::Ordering::Less,
            (Some(sa), Some(sb)) => sb.partial_cmp(&sa).unwrap_or(std::cmp::Ordering::Equal),
        });

        if ranked.iter().any(|c| c.requirement_broken) {
            hints.push(
                "部分候选换装后属性/精魂不达标，已降序并禁止仅凭 DPS 涨幅推荐。".to_owned(),
            );
        }

        ok_result(
            TradeSearchAndRankOutput {
                build_id: input.build_id.clone(),
                slot: input.slot.clone(),
                realm: input.realm,
                league: input.league.clone(),
                query: search_query,
                weights: prepared.weights,
                search_id: Some(search.search_id),
                total: Some(search.total.unwrap_or(search.ids.len() as i64)),
                fetched_count: listings.len() as u64,
                degraded: listings.is_empty(),
                ranked,
                web_url,
                rate_limit: client.rate_limit_state(),
            },
            ToolMetaInput::new(ToolMetaSource::TradeApi, self.elapsed(started_at)),
            Some(hints),
        )
    }

    pub async fn trade_lookup_stats(
        &self,
        input: &TradeLookupStatsInput,
    ) -> ToolResult<TradeLookupStatsOutput> {
        let started_at = (self.now)();
        let client = self.resolve_active_client(TradeRealm::Cn).await;
        match lookup_trade_stats(
            input,
            self.assets_dir.as_deref(),
            Some(self.store.data_dir()),
            client.as_deref(),
        )
        .await
        {
            Ok(out) => {
                let meta_source = if out.source == "remote_api" {
                    ToolMetaSource::TradeApi
                } else {
                    ToolMetaSource::LocalStore
                };
                ok_result(
                    out,
                    ToolMetaInput::new(meta_source, self.elapsed(started_at)),
                    None,
                )
            }
            Err(err) => failure_result(err, ToolMetaSource::LocalStore, self.elapsed(started_at)),
        }
    }

    pub async fn trade_search_items(
        &self,
        input: &TradeSearchItemsInput,
    ) -> ToolResult<TradeSearchItemsOutput> {
        let started_at = (self.now)();
        let client = self.resolve_active_client(input.realm).await;
        let ctx = TradeSearchContext {
            store: &self.store,
            engine: &self.engine,
            assets_dir: self.assets_dir.as_deref(),
            data_dir: Some(self.store.data_dir()),
            client: client.as_deref(),
        };
        match search_trade_items(ctx, input).await {
            Ok((out, hints)) => ok_result(
                out,
                ToolMetaInput::new(ToolMetaSource::TradeApi, self.elapsed(started_at)),
                Some(hints),
            ),
            Err(err) => failure_result(err, ToolMetaSource::TradeApi, self.elapsed(started_at)),
        }
    }

    pub fn rate_limit_state(&self) -> Option<TradeRateLimitState> {
        let guard = self.clients.read().expect("trade clients lock poisoned");
        for realm in [TradeRealm::Cn, TradeRealm::Intl, TradeRealm::Tw] {
            if let Some(state) = guard.get(&realm).and_then(|c| c.rate_limit_state()) {
                return Some(state);
            }
        }
        None
    }
}
