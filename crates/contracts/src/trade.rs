use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::models::ItemRarity;
use crate::sim::SimPreset;

pub const DEFAULT_CN_TRADE_LEAGUE: &str = "瓦尔克拉斯征服者";
pub const CN_STANDARD_TRADE_LEAGUE: &str = "永久";
pub const DEFAULT_TRADE_AFFIX_MIN_PERCENT: u32 = 80;
pub const CN_TRADE_WEB_ROOT: &str = "https://poe.game.qq.com/trade2";
pub const CN_TRADE_LOGIN_URL: &str = "https://poe.game.qq.com/trade2/search/poe2";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TradeRealm {
    #[default]
    Cn,
    Intl,
    Tw,
}

impl TradeRealm {
    pub const fn as_str(self) -> &'static str {
        match self {
            TradeRealm::Cn => "cn",
            TradeRealm::Intl => "intl",
            TradeRealm::Tw => "tw",
        }
    }
}

pub fn normalize_cn_trade_league(raw: &str) -> Result<String, &'static str> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().count() > 80 {
        return Err("无效的联赛名");
    }
    if trimmed == "." || trimmed == ".." || trimmed.contains('/') || trimmed.contains('\\') {
        return Err("无效的联赛名");
    }
    if trimmed == "标准" {
        return Ok(CN_STANDARD_TRADE_LEAGUE.to_owned());
    }
    Ok(trimmed.to_owned())
}

fn default_cn_league() -> String {
    DEFAULT_CN_TRADE_LEAGUE.to_owned()
}

fn default_affix_min_percent() -> u32 {
    DEFAULT_TRADE_AFFIX_MIN_PERCENT
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TradeItemLinkKind {
    #[default]
    Equipment,
    Jewel,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeItemAffixes {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub implicit_mods: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub explicit_mods: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub enchant_mods: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rune_mods: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mods: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeItemLinkInput {
    #[serde(default = "default_cn_league")]
    pub league: String,
    #[serde(default)]
    pub kind: TradeItemLinkKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_type: Option<String>,
    #[serde(default)]
    pub rarity: ItemRarity,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub affixes: Option<TradeItemAffixes>,
    #[serde(default = "default_affix_min_percent")]
    pub affix_min_percent: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TradeOptionValue {
    pub option: String,
}

impl TradeOptionValue {
    pub fn securable() -> Self {
        Self {
            option: "securable".to_owned(),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct TradeStatFilterMinValue {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TradeItemStatFilter {
    pub id: String,
    pub value: TradeStatFilterMinValue,
    pub disabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TradeCountMinValue {
    pub min: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum TradeItemStatGroup {
    And {
        filters: Vec<TradeItemStatFilter>,
    },
    Count {
        value: TradeCountMinValue,
        filters: Vec<TradeItemStatFilter>,
    },
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct TradeItemTypeFiltersInner {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category: Option<TradeOptionValue>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rarity: Option<TradeOptionValue>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TradeItemTypeFiltersGroup {
    pub filters: TradeItemTypeFiltersInner,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TradeItemFilters {
    pub type_filters: TradeItemTypeFiltersGroup,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TradeItemLinkQuery {
    pub status: TradeOptionValue,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none", rename = "type")]
    pub item_type: Option<String>,
    pub stats: Vec<TradeItemStatGroup>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filters: Option<TradeItemFilters>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeItemLinkOutput {
    pub realm: crate::models::Realm,
    pub league: String,
    pub query: TradeItemLinkQuery,
    pub web_url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub listing_web_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub similar_web_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_web_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TradeWeightValue {
    pub weight: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TradeWeightFilter {
    pub id: String,
    pub value: TradeWeightValue,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disabled: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TradeWeightStatGroup {
    #[serde(rename = "type")]
    pub group_type: String,
    pub filters: Vec<TradeWeightFilter>,
}

impl TradeWeightStatGroup {
    pub fn weight(filters: Vec<TradeWeightFilter>) -> Self {
        Self {
            group_type: "weight".to_owned(),
            filters,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TradePriceFilter {
    pub max: f64,
    pub option: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct TradeFiltersInner {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub price: Option<TradePriceFilter>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct TradeFiltersGroup {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filters: Option<TradeFiltersInner>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TradeCategoryFilterInner {
    pub category: TradeOptionValue,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TradeTypeFiltersGroup {
    pub filters: TradeCategoryFilterInner,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct TradeQueryFilters {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub type_filters: Option<TradeTypeFiltersGroup>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trade_filters: Option<TradeFiltersGroup>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TradeQuery {
    pub status: TradeOptionValue,
    pub stats: Vec<TradeWeightStatGroup>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filters: Option<TradeQueryFilters>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeWeightUsed {
    pub stat: String,
    pub stat_id: String,
    pub label: String,
    pub weight_per_unit: f64,
    pub gain_pct: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub strategy_bonus_pct: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeRateLimitRuleState {
    pub max_hits: u32,
    pub window_seconds: u32,
    pub penalty_seconds: u32,
    pub hits_in_window: u32,
    pub wait_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeRateLimitState {
    pub policy: Option<String>,
    pub rules: Vec<TradeRateLimitRuleState>,
    pub retry_after_ms: u64,
    pub updated_at: Option<String>,
}

fn default_trade_top_n() -> u32 {
    6
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeBuildWeightedQueryInput {
    pub build_id: String,
    pub slot: String,
    #[serde(default = "default_cn_league")]
    pub league: String,
    #[serde(default)]
    pub realm: TradeRealm,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_price_div: Option<f64>,
    #[serde(default = "default_trade_top_n")]
    pub top_n: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stat_id_overrides: Option<BTreeMap<String, String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeBuildWeightedQueryOutput {
    pub build_id: String,
    pub slot: String,
    pub realm: TradeRealm,
    pub league: String,
    pub query: TradeQuery,
    pub weights: Vec<TradeWeightUsed>,
    pub search_id: Option<String>,
    pub complexity: Option<i64>,
    pub total: Option<i64>,
    pub web_url: String,
    pub degraded: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurrencyRates {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exalted_per_divine: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chaos_per_divine: Option<f64>,
}

fn default_trade_limit() -> u32 {
    10
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeSearchAndRankInput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub currency_rates: Option<CurrencyRates>,
    pub build_id: String,
    pub slot: String,
    #[serde(default = "default_cn_league")]
    pub league: String,
    #[serde(default)]
    pub realm: TradeRealm,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_price_div: Option<f64>,
    #[serde(default = "default_trade_limit")]
    pub limit: u32,
    #[serde(default)]
    pub preset: SimPreset,
    #[serde(default = "default_trade_top_n")]
    pub top_n: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stat_id_overrides: Option<BTreeMap<String, String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradePrice {
    pub amount: f64,
    pub currency: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeRankedCandidate {
    pub id: String,
    pub name: Option<String>,
    pub base_type: Option<String>,
    pub rarity: Option<String>,
    pub price: Option<TradePrice>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub price_div: Option<f64>,
    pub seller_online: bool,
    pub dps_delta_pct: Option<f64>,
    pub ehp_delta_pct: Option<f64>,
    pub spirit_delta: Option<f64>,
    pub resist_delta_fire: Option<f64>,
    pub resist_delta_chaos: Option<f64>,
    pub requirement_broken: bool,
    pub score: Option<f64>,
    pub web_url: String,
    pub engine_warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeSearchAndRankOutput {
    pub build_id: String,
    pub slot: String,
    pub realm: TradeRealm,
    pub league: String,
    pub query: TradeQuery,
    pub weights: Vec<TradeWeightUsed>,
    pub search_id: Option<String>,
    pub total: Option<i64>,
    pub fetched_count: u64,
    pub ranked: Vec<TradeRankedCandidate>,
    pub web_url: String,
    pub degraded: bool,
    pub rate_limit: Option<TradeRateLimitState>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TradeAuthSource {
    Saved,
    Env,
    None,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeAuthStatusOutput {
    pub realm: TradeRealm,
    pub configured: bool,
    pub source: TradeAuthSource,
    pub masked_hint: Option<String>,
    pub login_url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeAuthUpdateInput {
    pub poe_session_id: String,
}
