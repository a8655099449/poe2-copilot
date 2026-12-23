use std::sync::OnceLock;

use poe2_contracts::{
    err_result, normalize_cn_trade_league, AgentActivityHttpInput, AgentActivityReportInput,
    AssetPackId, BuildDeleteInput, BuildExportInput, BuildImportInput, BuildInspectInput,
    BuildListInput, BuildSaveInput, BuildSelectInput, ClipboardParseTextInput,
    ClipboardReadLatestInput, ClipboardWatchInput, ErrorCode, ItemShareInput, McpSessionInput,
    NinjaAnalyzeMetaInput, NinjaImportHarInput, PlanApplyToBuildInput, PlanCreateInput,
    PlanDeleteInput, PlanExportHtmlInput, PlanGetInput, PlanListInput, PlanUpdateItemStateInput,
    SimCalcStatsInput, SimDiagnoseDefenseInput, SimDiffItemInput, SimDiffTreeInput,
    SimStatWeightsInput, SystemDoctorInput, SystemStatusInput, ToolError, ToolMetaInput,
    ToolMetaSource, ToolResult, TradeAuthUpdateInput, TradeBuildWeightedQueryInput,
    TradeItemLinkInput, TradeLookupStatsInput, TradeSearchAndRankInput, TradeSearchItemsInput,
    UiAction, UiFocusViewInput, UiPreviewItemInput, UiPreviewPlanInput, UiPreviewTreeInput,
    CLIPBOARD_WATCH_MIN_INTERVAL_MS, ITEM_SHARE_MAX_CODE_LENGTH,
};
use regex::Regex;
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::uuid_util::is_valid_uuid;

pub fn invalid_input_result<T>(message: impl Into<String>) -> ToolResult<T> {
    err_result(
        ToolError::from_catalog(ErrorCode::InvalidInput, message.into()),
        ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
    )
}

fn normalize_object_value(raw: Option<Value>) -> Result<Value, String> {
    match raw {
        None | Some(Value::Null) => Ok(Value::Object(serde_json::Map::new())),
        Some(v @ Value::Object(_)) => Ok(v),
        Some(_) => Err("入参校验失败：(root): Expected object".to_owned()),
    }
}

fn parse_struct<T: DeserializeOwned>(raw: Option<Value>) -> Result<T, String> {
    let val = normalize_object_value(raw)?;
    serde_json::from_value::<T>(val).map_err(|err| format!("入参校验失败：{err}"))
}

fn ensure_only_keys(val: &Value, allowed: &[&str]) -> Result<(), String> {
    if let Some(obj) = val.as_object() {
        for key in obj.keys() {
            if !allowed.contains(&key.as_str()) {
                return Err(format!(
                    "入参校验失败：(root): Unrecognized key(s) in object: '{key}'"
                ));
            }
        }
    }
    Ok(())
}

fn build_id_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^build_\d+$").expect("build id regex"))
}

fn ninja_char_id_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^character_[1-9]\d*$").expect("ninja char id regex"))
}

fn ninja_search_id_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^search_[1-9]\d*$").expect("ninja search id regex"))
}

fn task_id_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[a-zA-Z0-9_-]{1,64}$").expect("task id regex"))
}

fn plan_id_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^plan_[a-zA-Z0-9_-]{1,64}$").expect("plan id regex"))
}

pub fn parse_system_status_input(raw: Option<Value>) -> Result<SystemStatusInput, String> {
    parse_struct(raw)
}

pub fn parse_system_doctor_input(raw: Option<Value>) -> Result<SystemDoctorInput, String> {
    parse_struct(raw)
}

pub fn parse_build_list_input(raw: Option<Value>) -> Result<BuildListInput, String> {
    parse_struct(raw)
}

pub fn parse_ninja_import_har_input(
    raw: Option<Value>,
    allow_har_text: bool,
) -> Result<NinjaImportHarInput, String> {
    let val = normalize_object_value(raw)?;
    if allow_har_text {
        ensure_only_keys(&val, &["filePath", "harText", "offset", "limit"])?;
    } else {
        ensure_only_keys(&val, &["filePath", "offset", "limit"])?;
    }
    let mut input: NinjaImportHarInput =
        serde_json::from_value(val).map_err(|e| format!("入参校验失败：{e}"))?;

    if let Some(ref fp) = input.file_path {
        let trimmed = fp.trim().to_owned();
        if trimmed.is_empty() || trimmed.chars().count() > 4096 {
            return Err("入参校验失败：filePath: 文件路径长度须在 1~4096 之间".to_owned());
        }
        input.file_path = Some(trimmed);
    }
    if let Some(ref ht) = input.har_text {
        if !allow_har_text {
            return Err("入参校验失败：MCP 仅接受本地 filePath 入参".to_owned());
        }
        if ht.is_empty() || ht.len() > 64 * 1024 * 1024 {
            return Err("入参校验失败：harText: 长度超出限制".to_owned());
        }
    }
    match (&input.file_path, &input.har_text) {
        (Some(_), None) => {}
        (None, Some(_)) if allow_har_text => {}
        _ => {
            return Err(if allow_har_text {
                "入参校验失败：请提供 filePath 或 harText 之一".to_owned()
            } else {
                "入参校验失败：filePath: Required".to_owned()
            });
        }
    }
    if let Some(limit) = input.limit {
        if !(1..=50).contains(&limit) {
            return Err("入参校验失败：limit: 取值范围须为 1~50".to_owned());
        }
    }
    Ok(input)
}

pub fn parse_ninja_analyze_meta_input(
    raw: Option<Value>,
    allow_har_text: bool,
) -> Result<NinjaAnalyzeMetaInput, String> {
    let val = normalize_object_value(raw)?;
    if allow_har_text {
        ensure_only_keys(
            &val,
            &["filePath", "harText", "searchId", "section", "topN", "offset"],
        )?;
    } else {
        ensure_only_keys(&val, &["filePath", "searchId", "section", "topN", "offset"])?;
    }
    let mut input: NinjaAnalyzeMetaInput =
        serde_json::from_value(val).map_err(|e| format!("入参校验失败：{e}"))?;

    if !ninja_search_id_re().is_match(&input.search_id) {
        return Err("入参校验失败：searchId: 格式须为 search_<正整数>".to_owned());
    }
    if let Some(ref fp) = input.file_path {
        let trimmed = fp.trim().to_owned();
        if trimmed.is_empty() || trimmed.chars().count() > 4096 {
            return Err("入参校验失败：filePath: 文件路径长度须在 1~4096 之间".to_owned());
        }
        input.file_path = Some(trimmed);
    }
    if let Some(ref ht) = input.har_text {
        if !allow_har_text {
            return Err("入参校验失败：MCP 仅接受本地 filePath 入参".to_owned());
        }
        if ht.is_empty() || ht.len() > 64 * 1024 * 1024 {
            return Err("入参校验失败：harText: 长度超出限制".to_owned());
        }
    }
    match (&input.file_path, &input.har_text) {
        (Some(_), None) => {}
        (None, Some(_)) if allow_har_text => {}
        _ => {
            return Err(if allow_har_text {
                "入参校验失败：请提供 filePath 或 harText 之一".to_owned()
            } else {
                "入参校验失败：filePath: Required".to_owned()
            });
        }
    }
    if let Some(top_n) = input.top_n {
        if !(1..=50).contains(&top_n) {
            return Err("入参校验失败：topN: 取值范围须为 1~50".to_owned());
        }
    }
    Ok(input)
}

pub fn parse_build_import_input(raw: Option<Value>) -> Result<BuildImportInput, String> {
    let input: BuildImportInput = parse_struct(raw)?;
    if input.payload.is_empty() {
        return Err("入参校验失败：payload: String must contain at least 1 character(s)".to_owned());
    }
    if let Some(ref cid) = input.character_id {
        if !ninja_char_id_re().is_match(cid) {
            return Err("入参校验失败：characterId: 格式须为 character_<正整数>".to_owned());
        }
    }
    if let Some(ref alias) = input.alias {
        if alias.is_empty() {
            return Err(
                "入参校验失败：alias: String must contain at least 1 character(s)".to_owned(),
            );
        }
    }
    Ok(input)
}

pub fn parse_build_save_input(raw: Option<Value>) -> Result<BuildSaveInput, String> {
    let mut input: BuildSaveInput = parse_struct(raw)?;
    if input.build_id.is_empty() {
        return Err("入参校验失败：buildId: String must contain at least 1 character(s)".to_owned());
    }
    if let Some(ref alias) = input.alias {
        let trimmed = alias.trim().to_owned();
        if trimmed.is_empty() {
            return Err(
                "入参校验失败：alias: String must contain at least 1 character(s)".to_owned(),
            );
        }
        input.alias = Some(trimmed);
    }
    Ok(input)
}

pub fn parse_build_export_input(raw: Option<Value>) -> Result<BuildExportInput, String> {
    let input: BuildExportInput = parse_struct(raw)?;
    if input.build_id.is_empty() {
        return Err("入参校验失败：buildId: String must contain at least 1 character(s)".to_owned());
    }
    Ok(input)
}

pub fn parse_build_select_input(raw: Option<Value>) -> Result<BuildSelectInput, String> {
    let val = normalize_object_value(raw)?;
    let has_build_id_key = val
        .as_object()
        .map(|m| m.contains_key("buildId"))
        .unwrap_or(false);
    if !has_build_id_key {
        return Err("入参校验失败：buildId: Required".to_owned());
    }
    let input: BuildSelectInput =
        serde_json::from_value(val).map_err(|e| format!("入参校验失败：{e}"))?;
    if let Some(ref bid) = input.build_id {
        if bid.is_empty() {
            return Err(
                "入参校验失败：buildId: String must contain at least 1 character(s)".to_owned(),
            );
        }
    }
    Ok(input)
}

pub fn parse_build_delete_input(raw: Option<Value>) -> Result<BuildDeleteInput, String> {
    let input: BuildDeleteInput = parse_struct(raw)?;
    if !build_id_re().is_match(&input.build_id) {
        return Err("入参校验失败：buildId: 格式须为 build_<数字>".to_owned());
    }
    if !input.confirm {
        return Err("入参校验失败：confirm: Invalid literal value, expected true".to_owned());
    }
    Ok(input)
}

pub fn parse_build_inspect_input(raw: Option<Value>) -> Result<BuildInspectInput, String> {
    let input: BuildInspectInput = parse_struct(raw)?;
    if input.build_id.is_empty() {
        return Err("入参校验失败：buildId: String must contain at least 1 character(s)".to_owned());
    }
    if let Some(ref slot) = input.slot {
        if slot.is_empty() {
            return Err(
                "入参校验失败：slot: String must contain at least 1 character(s)".to_owned(),
            );
        }
    }
    Ok(input)
}

pub fn parse_clipboard_parse_text_input(
    raw: Option<Value>,
) -> Result<ClipboardParseTextInput, String> {
    let input: ClipboardParseTextInput = parse_struct(raw)?;
    if input.raw_text.is_empty() {
        return Err("入参校验失败：rawText: String must contain at least 1 character(s)".to_owned());
    }
    Ok(input)
}

pub fn parse_clipboard_read_latest_input(
    raw: Option<Value>,
) -> Result<ClipboardReadLatestInput, String> {
    let input: ClipboardReadLatestInput = parse_struct(raw)?;
    if !(100..=20_000).contains(&input.max_raw_chars) {
        return Err("入参校验失败：maxRawChars: 取值范围须为 100~20000".to_owned());
    }
    Ok(input)
}

pub fn parse_clipboard_watch_input(raw: Option<Value>) -> Result<ClipboardWatchInput, String> {
    let input: ClipboardWatchInput = parse_struct(raw)?;
    if !(CLIPBOARD_WATCH_MIN_INTERVAL_MS..=60_000).contains(&input.interval_ms) {
        return Err(format!(
            "入参校验失败：intervalMs: 取值范围须为 {CLIPBOARD_WATCH_MIN_INTERVAL_MS}~60000"
        ));
    }
    Ok(input)
}

pub fn parse_sim_calc_stats_input(raw: Option<Value>) -> Result<SimCalcStatsInput, String> {
    let input: SimCalcStatsInput = parse_struct(raw)?;
    if input.build_id.is_empty() {
        return Err("入参校验失败：buildId: String must contain at least 1 character(s)".to_owned());
    }
    if let Some(ref mods) = input.map_mods {
        if mods.len() > 50 || mods.iter().any(|m| m.is_empty()) {
            return Err("入参校验失败：mapMods: 词缀列表须非空且不超过 50 条".to_owned());
        }
    }
    if let Some(ref nodes) = input.nodes_override {
        if nodes.contains(&0) {
            return Err("入参校验失败：nodesOverride: 节点 ID 须为正整数".to_owned());
        }
    }
    Ok(input)
}

pub fn parse_sim_diagnose_defense_input(
    raw: Option<Value>,
) -> Result<SimDiagnoseDefenseInput, String> {
    let input: SimDiagnoseDefenseInput = parse_struct(raw)?;
    if input.build_id.is_empty() {
        return Err("入参校验失败：buildId: String must contain at least 1 character(s)".to_owned());
    }
    if !(1..=16).contains(&input.target_tier) {
        return Err("入参校验失败：targetTier: 取值范围须为 1~16".to_owned());
    }
    if let Some(ref map) = input.map_text_or_mods {
        match map {
            poe2_contracts::MapTextOrMods::Text(s) if s.is_empty() => {
                return Err("入参校验失败：mapTextOrMods: 文本不能为空".to_owned());
            }
            poe2_contracts::MapTextOrMods::Mods(list)
                if list.is_empty() || list.iter().any(|m| m.is_empty()) =>
            {
                return Err("入参校验失败：mapTextOrMods: 词缀数组不能为空".to_owned());
            }
            _ => {}
        }
    }
    Ok(input)
}

pub fn parse_sim_stat_weights_input(raw: Option<Value>) -> Result<SimStatWeightsInput, String> {
    let input: SimStatWeightsInput = parse_struct(raw)?;
    if input.build_id.is_empty() {
        return Err("入参校验失败：buildId: String must contain at least 1 character(s)".to_owned());
    }
    if !(1..=50).contains(&input.top_n) {
        return Err("入参校验失败：topN: 取值范围须为 1~50".to_owned());
    }
    Ok(input)
}

pub fn parse_sim_diff_item_input(raw: Option<Value>) -> Result<SimDiffItemInput, String> {
    let input: SimDiffItemInput = parse_struct(raw)?;
    if input.build_id.is_empty() {
        return Err("入参校验失败：buildId: String must contain at least 1 character(s)".to_owned());
    }
    if input.slot.is_empty() {
        return Err("入参校验失败：slot: String must contain at least 1 character(s)".to_owned());
    }
    if let Some(ref text) = input.item_text {
        if text.is_empty() {
            return Err(
                "入参校验失败：itemText: String must contain at least 1 character(s)".to_owned(),
            );
        }
    }
    Ok(input)
}

pub fn parse_sim_diff_tree_input(raw: Option<Value>) -> Result<SimDiffTreeInput, String> {
    let input: SimDiffTreeInput = parse_struct(raw)?;
    if input.build_id.is_empty() {
        return Err("入参校验失败：buildId: String must contain at least 1 character(s)".to_owned());
    }
    if let Some(ref nodes) = input.nodes {
        if nodes.len() > 600 || nodes.contains(&0) {
            return Err("入参校验失败：nodes: 节点须为正整数且不超过 600 个".to_owned());
        }
    }
    if let Some(ref add) = input.add_nodes {
        if add.len() > 200 || add.contains(&0) {
            return Err("入参校验失败：addNodes: 节点须为正整数且不超过 200 个".to_owned());
        }
    }
    if let Some(ref rem) = input.remove_nodes {
        if rem.len() > 200 || rem.contains(&0) {
            return Err("入参校验失败：removeNodes: 节点须为正整数且不超过 200 个".to_owned());
        }
    }
    if let Some(ref mods) = input.map_mods {
        if mods.len() > 50 || mods.iter().any(|m| m.is_empty()) {
            return Err("入参校验失败：mapMods: 词缀列表须非空且不超过 50 条".to_owned());
        }
    }
    Ok(input)
}

pub fn parse_item_share_input(raw: Option<Value>) -> Result<ItemShareInput, String> {
    let mut input: ItemShareInput = parse_struct(raw)?;
    if let Some(ref code) = input.code {
        let trimmed = code.trim().to_owned();
        if trimmed.is_empty() || trimmed.len() > ITEM_SHARE_MAX_CODE_LENGTH {
            return Err("入参校验失败：code: 物品分享码长度非法".to_owned());
        }
        input.code = Some(trimmed);
    }
    if let Some(ref league) = input.league {
        let normalized =
            normalize_cn_trade_league(league).map_err(|e| format!("入参校验失败：league: {e}"))?;
        input.league = Some(normalized);
    }
    if let Some(pct) = input.affix_min_percent {
        if pct > 100 {
            return Err("入参校验失败：affixMinPercent: 取值范围须为 0~100".to_owned());
        }
    }
    Ok(input)
}

pub fn parse_trade_item_link_input(raw: Option<Value>) -> Result<TradeItemLinkInput, String> {
    let mut input: TradeItemLinkInput = parse_struct(raw)?;
    input.league = normalize_cn_trade_league(&input.league)
        .map_err(|e| format!("入参校验失败：league: {e}"))?;
    if input.affix_min_percent > 100 {
        return Err("入参校验失败：affixMinPercent: 取值范围须为 0~100".to_owned());
    }
    if let Some(ref name) = input.name {
        let trimmed = name.trim().to_owned();
        if trimmed.chars().count() > 160 {
            return Err("入参校验失败：name: 长度不能超过 160".to_owned());
        }
        input.name = Some(trimmed);
    }
    if let Some(ref base) = input.base_type {
        let trimmed = base.trim().to_owned();
        if trimmed.chars().count() > 160 {
            return Err("入参校验失败：baseType: 长度不能超过 160".to_owned());
        }
        input.base_type = Some(trimmed);
    }
    Ok(input)
}

pub fn parse_trade_build_weighted_query_input(
    raw: Option<Value>,
) -> Result<TradeBuildWeightedQueryInput, String> {
    let mut input: TradeBuildWeightedQueryInput = parse_struct(raw)?;
    if input.build_id.is_empty() {
        return Err("入参校验失败：buildId: String must contain at least 1 character(s)".to_owned());
    }
    if input.slot.is_empty() {
        return Err("入参校验失败：slot: String must contain at least 1 character(s)".to_owned());
    }
    input.league = normalize_cn_trade_league(&input.league)
        .map_err(|e| format!("入参校验失败：league: {e}"))?;
    if !(1..=12).contains(&input.top_n) {
        return Err("入参校验失败：topN: 取值范围须为 1~12".to_owned());
    }
    if let Some(price) = input.max_price_div {
        if !price.is_finite() || price <= 0.0 {
            return Err("入参校验失败：maxPriceDiv: 须为正数".to_owned());
        }
    }
    Ok(input)
}

pub fn parse_trade_search_and_rank_input(
    raw: Option<Value>,
) -> Result<TradeSearchAndRankInput, String> {
    let mut input: TradeSearchAndRankInput = parse_struct(raw)?;
    if input.build_id.is_empty() {
        return Err("入参校验失败：buildId: String must contain at least 1 character(s)".to_owned());
    }
    if input.slot.is_empty() {
        return Err("入参校验失败：slot: String must contain at least 1 character(s)".to_owned());
    }
    input.league = normalize_cn_trade_league(&input.league)
        .map_err(|e| format!("入参校验失败：league: {e}"))?;
    if !(1..=30).contains(&input.limit) {
        return Err("入参校验失败：limit: 取值范围须为 1~30".to_owned());
    }
    if !(1..=12).contains(&input.top_n) {
        return Err("入参校验失败：topN: 取值范围须为 1~12".to_owned());
    }
    if let Some(price) = input.max_price_div {
        if !price.is_finite() || price <= 0.0 {
            return Err("入参校验失败：maxPriceDiv: 须为正数".to_owned());
        }
    }
    if let Some(ref rates) = input.currency_rates {
        if let Some(ex) = rates.exalted_per_divine {
            if !ex.is_finite() || ex <= 0.0 {
                return Err("入参校验失败：currencyRates.exaltedPerDivine: 须为正数".to_owned());
            }
        }
        if let Some(ch) = rates.chaos_per_divine {
            if !ch.is_finite() || ch <= 0.0 {
                return Err("入参校验失败：currencyRates.chaosPerDivine: 须为正数".to_owned());
            }
        }
    }
    Ok(input)
}

pub fn parse_trade_auth_update_input(raw: Option<Value>) -> Result<TradeAuthUpdateInput, String> {
    let mut input: TradeAuthUpdateInput = parse_struct(raw)?;
    if let Some(ref sess) = input.poe_session_id {
        let trimmed = sess.trim().to_owned();
        input.poe_session_id = if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        };
    }
    if let Some(ref cookie) = input.cookie_input {
        let trimmed = cookie.trim().to_owned();
        input.cookie_input = if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        };
    }
    let Some(cred) = input.raw_credential() else {
        return Err(
            "入参校验失败：请提供非空的 poeSessionId 或 cookieInput（完整 Cookie / Copy as cURL）"
                .to_owned(),
        );
    };
    if cred.len() > 16_384 {
        return Err("入参校验失败：市集凭证长度不能超过 16384 字符".to_owned());
    }
    Ok(input)
}

pub fn parse_trade_lookup_stats_input(
    raw: Option<Value>,
) -> Result<TradeLookupStatsInput, String> {
    let mut input: TradeLookupStatsInput = parse_struct(raw)?;
    let trimmed = input.query.trim().to_owned();
    if trimmed.is_empty() || trimmed.chars().count() > 120 {
        return Err("入参校验失败：query: 长度须在 1~120 之间".to_owned());
    }
    input.query = trimmed;
    if !(1..=50).contains(&input.limit) {
        return Err("入参校验失败：limit: 取值范围须为 1~50".to_owned());
    }
    if let Some(ref slot) = input.slot {
        if slot.trim().is_empty() {
            return Err("入参校验失败：slot: 不能为空字符串".to_owned());
        }
    }
    Ok(input)
}

pub fn parse_trade_search_items_input(
    raw: Option<Value>,
) -> Result<TradeSearchItemsInput, String> {
    let mut input: TradeSearchItemsInput = parse_struct(raw)?;
    input.league = normalize_cn_trade_league(&input.league)
        .map_err(|e| format!("入参校验失败：league: {e}"))?;
    if !(1..=20).contains(&input.limit) {
        return Err("入参校验失败：limit: 取值范围须为 1~20".to_owned());
    }
    if input.stat_groups.len() > 8 {
        return Err("入参校验失败：statGroups: 最多支持 8 组词缀条件".to_owned());
    }
    if let Some(price) = input.max_price {
        if !price.is_finite() || price <= 0.0 {
            return Err("入参校验失败：maxPrice: 须为正数".to_owned());
        }
    }
    if let Some(ref bid) = input.simulate_with_build_id {
        if bid.trim().is_empty() {
            return Err("入参校验失败：simulateWithBuildId: 不能为空字符串".to_owned());
        }
    }
    Ok(input)
}

pub fn parse_plan_create_input(raw: Option<Value>) -> Result<PlanCreateInput, String> {
    let mut input: PlanCreateInput = parse_struct(raw)?;
    if let Some(ref pid) = input.plan_id {
        if !plan_id_re().is_match(pid.trim()) {
            return Err("入参校验失败：planId: 格式须匹配 ^plan_[a-zA-Z0-9_-]{1,64}$".to_owned());
        }
        input.plan_id = Some(pid.trim().to_owned());
    }
    if input.build_id.trim().is_empty() {
        return Err("入参校验失败：buildId: 不能为空".to_owned());
    }
    let title = input.title.trim().to_owned();
    if title.is_empty() || title.chars().count() > 120 {
        return Err("入参校验失败：title: 标题长度须在 1~120 之间".to_owned());
    }
    input.title = title;
    if input.slot_changes.is_empty() || input.slot_changes.len() > 20 {
        return Err("入参校验失败：slotChanges: 槽位变更数量须在 1~20 之间".to_owned());
    }
    for change in &input.slot_changes {
        if change.slot.trim().is_empty() {
            return Err("入参校验失败：slotChanges[].slot: 槽位名不能为空".to_owned());
        }
    }
    Ok(input)
}

pub fn parse_plan_list_input(raw: Option<Value>) -> Result<PlanListInput, String> {
    let mut input: PlanListInput = parse_struct(raw)?;
    if let Some(ref bid) = input.build_id {
        let trimmed = bid.trim().to_owned();
        if trimmed.is_empty() {
            return Err("入参校验失败：buildId: 不能为空字符串".to_owned());
        }
        input.build_id = Some(trimmed);
    }
    Ok(input)
}

pub fn parse_plan_get_input(raw: Option<Value>) -> Result<PlanGetInput, String> {
    let mut input: PlanGetInput = parse_struct(raw)?;
    let trimmed = input.plan_id.trim().to_owned();
    if !plan_id_re().is_match(&trimmed) {
        return Err("入参校验失败：planId: 格式须匹配 ^plan_[a-zA-Z0-9_-]{1,64}$".to_owned());
    }
    input.plan_id = trimmed;
    Ok(input)
}

pub fn parse_plan_update_item_state_input(
    raw: Option<Value>,
) -> Result<PlanUpdateItemStateInput, String> {
    let mut input: PlanUpdateItemStateInput = parse_struct(raw)?;
    let pid = input.plan_id.trim().to_owned();
    if !plan_id_re().is_match(&pid) {
        return Err("入参校验失败：planId: 格式须匹配 ^plan_[a-zA-Z0-9_-]{1,64}$".to_owned());
    }
    let slot = input.slot.trim().to_owned();
    if slot.is_empty() {
        return Err("入参校验失败：slot: 不能为空".to_owned());
    }
    input.plan_id = pid;
    input.slot = slot;
    Ok(input)
}

pub fn parse_plan_apply_to_build_input(
    raw: Option<Value>,
) -> Result<PlanApplyToBuildInput, String> {
    let mut input: PlanApplyToBuildInput = parse_struct(raw)?;
    let pid = input.plan_id.trim().to_owned();
    if !plan_id_re().is_match(&pid) {
        return Err("入参校验失败：planId: 格式须匹配 ^plan_[a-zA-Z0-9_-]{1,64}$".to_owned());
    }
    input.plan_id = pid;
    Ok(input)
}

pub fn parse_plan_delete_input(raw: Option<Value>) -> Result<PlanDeleteInput, String> {
    let mut input: PlanDeleteInput = parse_struct(raw)?;
    let pid = input.plan_id.trim().to_owned();
    if !plan_id_re().is_match(&pid) {
        return Err("入参校验失败：planId: 格式须匹配 ^plan_[a-zA-Z0-9_-]{1,64}$".to_owned());
    }
    input.plan_id = pid;
    Ok(input)
}

pub fn parse_plan_export_html_input(raw: Option<Value>) -> Result<PlanExportHtmlInput, String> {
    let mut input: PlanExportHtmlInput = parse_struct(raw)?;
    if let Some(ref pid) = input.plan_id {
        let trimmed = pid.trim().to_owned();
        if !plan_id_re().is_match(&trimmed) {
            return Err("入参校验失败：planId: 格式须匹配 ^plan_[a-zA-Z0-9_-]{1,64}$".to_owned());
        }
        input.plan_id = Some(trimmed);
    }
    if let Some(ref bid) = input.build_id {
        let trimmed = bid.trim().to_owned();
        if trimmed.is_empty() {
            return Err("入参校验失败：buildId: 不能为空字符串".to_owned());
        }
        input.build_id = Some(trimmed);
    }
    if input.plan_id.is_none() && input.build_id.is_none() {
        return Err("入参校验失败：请提供 planId 或 buildId 之一".to_owned());
    }
    if let Some(ref out) = input.output_path {
        let trimmed = out.trim().to_owned();
        if trimmed.is_empty() || trimmed.chars().count() > 4096 {
            return Err("入参校验失败：outputPath: 路径长度须在 1~4096 之间".to_owned());
        }
        input.output_path = Some(trimmed);
    }
    Ok(input)
}

pub fn parse_ui_focus_view_input(raw: Option<Value>) -> Result<UiFocusViewInput, String> {
    let input: UiFocusViewInput = parse_struct(raw)?;
    if let Some(ref bid) = input.build_id {
        if bid.is_empty() {
            return Err(
                "入参校验失败：buildId: String must contain at least 1 character(s)".to_owned(),
            );
        }
    }
    Ok(input)
}

pub fn parse_ui_preview_tree_input(raw: Option<Value>) -> Result<UiPreviewTreeInput, String> {
    let input: UiPreviewTreeInput = parse_struct(raw)?;
    if input.build_id.is_empty() {
        return Err("入参校验失败：buildId: String must contain at least 1 character(s)".to_owned());
    }
    Ok(input)
}

pub fn parse_ui_preview_item_input(raw: Option<Value>) -> Result<UiPreviewItemInput, String> {
    let input: UiPreviewItemInput = parse_struct(raw)?;
    if input.build_id.is_empty() {
        return Err("入参校验失败：buildId: String must contain at least 1 character(s)".to_owned());
    }
    if input.slot.is_empty() {
        return Err("入参校验失败：slot: String must contain at least 1 character(s)".to_owned());
    }
    Ok(input)
}

pub fn parse_ui_preview_plan_input(raw: Option<Value>) -> Result<UiPreviewPlanInput, String> {
    let mut input: UiPreviewPlanInput = parse_struct(raw)?;
    if input.build_id.trim().is_empty() {
        return Err("入参校验失败：buildId: String must contain at least 1 character(s)".to_owned());
    }
    let pid = input.plan_id.trim().to_owned();
    if !plan_id_re().is_match(&pid) {
        return Err("入参校验失败：planId: 格式须匹配 ^plan_[a-zA-Z0-9_-]{1,64}$".to_owned());
    }
    input.plan_id = pid;
    Ok(input)
}

pub fn parse_ui_action(raw: Option<Value>) -> Result<UiAction, String> {
    let action: UiAction = parse_struct(raw)?;
    match &action {
        UiAction::FocusView { build_id, .. } => {
            if let Some(bid) = build_id {
                if bid.is_empty() {
                    return Err("入参校验失败：buildId 不能为空".to_owned());
                }
            }
        }
        UiAction::PreviewTree { build_id, .. } => {
            if build_id.is_empty() {
                return Err("入参校验失败：buildId 不能为空".to_owned());
            }
        }
        UiAction::PreviewItem { build_id, slot, .. } => {
            if build_id.is_empty() || slot.is_empty() {
                return Err("入参校验失败：buildId 与 slot 不能为空".to_owned());
            }
        }
        UiAction::PreviewPlan {
            build_id, plan_id, ..
        } => {
            if build_id.trim().is_empty() || !plan_id_re().is_match(plan_id.trim()) {
                return Err(
                    "入参校验失败：buildId 不能为空且 planId 须匹配 ^plan_[a-zA-Z0-9_-]{1,64}$"
                        .to_owned(),
                );
            }
        }
        UiAction::Notify { message, .. } => {
            if message.is_empty() {
                return Err("入参校验失败：message 不能为空".to_owned());
            }
        }
    }
    Ok(action)
}

pub fn parse_agent_activity_report_input(
    raw: Option<Value>,
) -> Result<AgentActivityReportInput, String> {
    let val = normalize_object_value(raw)?;
    ensure_only_keys(&val, &["taskId", "task", "kind", "message", "eventId"])?;
    let mut input: AgentActivityReportInput =
        serde_json::from_value(val).map_err(|_| "AI 活动参数不符合契约".to_owned())?;
    validate_activity_fields(
        &input.task_id,
        &mut input.task,
        &mut input.message,
        input.event_id.as_deref(),
    )?;
    Ok(input)
}

pub fn parse_agent_activity_http_input(
    raw: Option<Value>,
) -> Result<AgentActivityHttpInput, String> {
    let val = normalize_object_value(raw)?;
    ensure_only_keys(
        &val,
        &["taskId", "task", "kind", "message", "eventId", "clientName"],
    )
    .map_err(|_| "AI 活动参数不符合契约".to_owned())?;
    let mut input: AgentActivityHttpInput =
        serde_json::from_value(val).map_err(|_| "AI 活动参数不符合契约".to_owned())?;
    validate_activity_fields(
        &input.task_id,
        &mut input.task,
        &mut input.message,
        input.event_id.as_deref(),
    )?;
    if let Some(ref cname) = input.client_name {
        let trimmed = cname.trim().to_owned();
        if trimmed.is_empty() || trimmed.chars().count() > 80 {
            return Err("AI 活动参数不符合契约".to_owned());
        }
        input.client_name = Some(trimmed);
    }
    Ok(input)
}

fn validate_activity_fields(
    task_id: &str,
    task: &mut String,
    message: &mut String,
    event_id: Option<&str>,
) -> Result<(), String> {
    if !task_id_re().is_match(task_id) {
        return Err("AI 活动参数不符合契约".to_owned());
    }
    let trimmed_task = task.trim().to_owned();
    if trimmed_task.is_empty() || trimmed_task.chars().count() > 80 {
        return Err("AI 活动参数不符合契约".to_owned());
    }
    *task = trimmed_task;

    let trimmed_msg = message.trim().to_owned();
    if trimmed_msg.is_empty() || trimmed_msg.chars().count() > 600 {
        return Err("AI 活动参数不符合契约".to_owned());
    }
    *message = trimmed_msg;

    if let Some(eid) = event_id {
        if !is_valid_uuid(eid) {
            return Err("AI 活动参数不符合契约".to_owned());
        }
    }
    Ok(())
}

pub fn parse_mcp_session_input(raw: Option<Value>) -> Result<McpSessionInput, String> {
    let val = normalize_object_value(raw)?;
    let has_version_key = val
        .as_object()
        .map(|m| m.contains_key("clientVersion"))
        .unwrap_or(false);
    if !has_version_key {
        return Err("入参校验失败：clientVersion: Required".to_owned());
    }
    let input: McpSessionInput =
        serde_json::from_value(val).map_err(|e| format!("入参校验失败：{e}"))?;
    if let Some(ref id) = input.id {
        if !is_valid_uuid(id) {
            return Err("入参校验失败：id: Invalid uuid".to_owned());
        }
    }
    if input.client_name.is_empty() || input.client_name.chars().count() > 256 {
        return Err("入参校验失败：clientName: 长度须在 1~256 之间".to_owned());
    }
    if let Some(ref ver) = input.client_version {
        if ver.chars().count() > 256 {
            return Err("入参校验失败：clientVersion: 长度不能超过 256".to_owned());
        }
    }
    Ok(input)
}

pub fn parse_asset_pack_id(raw: &str) -> Result<AssetPackId, String> {
    serde_json::from_value(Value::String(raw.to_owned()))
        .map_err(|_| format!("入参校验失败：未知资源包 ID '{raw}'"))
}
