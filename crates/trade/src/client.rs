use std::collections::HashMap;
use std::io::Write;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use flate2::write::GzEncoder;
use flate2::Compression;
use poe2_contracts::{
    TradeItemLinkQuery, TradeOptionValue, TradePrice, TradeQuery, TradeRateLimitState, TradeRealm,
    CN_TRADE_WEB_ROOT,
};
use reqwest::header::{
    HeaderMap, HeaderName, HeaderValue, ACCEPT, ACCEPT_LANGUAGE, CONTENT_TYPE, COOKIE, REFERER,
    USER_AGENT,
};
use reqwest::{redirect, Method};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use thiserror::Error;

use crate::limiter::{retry_after_ms, TradeRateLimiter};

const FETCH_CHUNK_SIZE: usize = 10;

pub const fn trade_base_url(realm: TradeRealm) -> &'static str {
    match realm {
        TradeRealm::Cn => "https://poe.game.qq.com/api/trade2",
        TradeRealm::Tw => "https://pathofexile.tw/api/trade2",
        TradeRealm::Intl => "https://www.pathofexile.com/api/trade2",
    }
}

pub const fn trade_web_url(realm: TradeRealm) -> &'static str {
    match realm {
        TradeRealm::Cn => CN_TRADE_WEB_ROOT,
        TradeRealm::Tw => "https://pathofexile.tw/trade2",
        TradeRealm::Intl => "https://www.pathofexile.com/trade2",
    }
}

fn encode_gzip_base64url(bytes: &[u8]) -> Result<String, TradeError> {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(bytes).map_err(|err| TradeError::Http {
        status: 500,
        message: format!("压缩市集查询失败：{err}"),
    })?;
    let compressed = encoder.finish().map_err(|err| TradeError::Http {
        status: 500,
        message: format!("完成压缩市集查询失败：{err}"),
    })?;
    Ok(URL_SAFE_NO_PAD.encode(compressed))
}

pub fn cn_item_search_url(league: &str, query: &TradeItemLinkQuery) -> Result<String, TradeError> {
    let json_bytes = serde_json::to_vec(query).map_err(|err| TradeError::Http {
        status: 400,
        message: format!("序列化市集查询失败：{err}"),
    })?;
    let search_code = encode_gzip_base64url(&json_bytes)?;
    Ok(format!(
        "{}/search/poe2/{}/{}",
        trade_web_url(TradeRealm::Cn),
        urlencoding::encode(league),
        search_code
    ))
}

/// 将任意合法官方 `query` 对象（自动强制 `status=securable`）本地 gzip+base64url 压缩为国服直达检索链接（零网络请求）。
pub fn cn_raw_search_url(league: &str, query: &Value) -> Result<String, TradeError> {
    let mut sanitized = match query.as_object() {
        Some(obj) => obj.clone(),
        None => Map::new(),
    };
    sanitized.insert("status".to_owned(), json!({ "option": "securable" }));
    let json_bytes =
        serde_json::to_vec(&Value::Object(sanitized)).map_err(|err| TradeError::Http {
            status: 400,
            message: format!("序列化市集查询失败：{err}"),
        })?;
    let search_code = encode_gzip_base64url(&json_bytes)?;
    Ok(format!(
        "{}/search/poe2/{}/{}",
        trade_web_url(TradeRealm::Cn),
        urlencoding::encode(league),
        search_code
    ))
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CnTradeCookies {
    pub poe_session_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub poe_token: Option<String>,
}

impl CnTradeCookies {
    pub fn cookie_header_value(&self) -> String {
        match self.poe_token.as_deref() {
            Some(tok) if !tok.is_empty() => {
                format!("POESESSID={}; POETOKEN={tok}", self.poe_session_id)
            }
            _ => format!("POESESSID={}", self.poe_session_id),
        }
    }

    pub fn has_token(&self) -> bool {
        self.poe_token.as_ref().is_some_and(|t| !t.is_empty())
    }
}

impl std::fmt::Debug for CnTradeCookies {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let masked_sid = mask_poe_session_id(&self.poe_session_id);
        let masked_tok = self.poe_token.as_deref().map(mask_poe_session_id);
        f.debug_struct("CnTradeCookies")
            .field("poe_session_id", &masked_sid)
            .field("poe_token", &masked_tok)
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum TradeError {
    #[error("市集限流生效，需等待 {retry_after_ms}ms 后重试（严禁绕过官方限流）")]
    RateLimited { retry_after_ms: u64 },
    #[error("{0}")]
    Unauthorized(String),
    #[error("{message}")]
    Http { status: u16, message: String },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TradeSearchResult {
    pub search_id: String,
    pub ids: Vec<String>,
    pub complexity: Option<i64>,
    pub total: Option<i64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TradeListing {
    pub id: String,
    pub price: Option<TradePrice>,
    pub seller_online: bool,
    pub seller_account: Option<String>,
    pub seller_character: Option<String>,
    pub item: Map<String, Value>,
}

#[derive(Clone, Default)]
pub struct TradeClientOptions {
    pub realm: TradeRealm,
    /// 国服可选 `POESESSID`（或含 `POESESSID=...; POETOKEN=...` 的完整 Cookie / cURL 文本）；绝不写入日志、Debug 输出、错误消息或 `ToolResult`。
    pub poe_session_id: Option<String>,
    pub base_url: Option<String>,
    pub limiter: Option<TradeRateLimiter>,
}

impl std::fmt::Debug for TradeClientOptions {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let parsed = self
            .poe_session_id
            .as_deref()
            .and_then(parse_cn_trade_cookie);
        f.debug_struct("TradeClientOptions")
            .field("realm", &self.realm)
            .field("cookies", &parsed)
            .field("base_url", &self.base_url)
            .finish()
    }
}

fn shared_limiter(realm: TradeRealm) -> TradeRateLimiter {
    static SHARED: OnceLock<Mutex<HashMap<TradeRealm, TradeRateLimiter>>> = OnceLock::new();
    let map = SHARED.get_or_init(|| Mutex::new(HashMap::new()));
    let mut guard = map.lock().expect("shared limiter mutex poisoned");
    guard.entry(realm).or_default().clone()
}

/// 官方 `trade2` 合规只读客户端：
/// - 所有请求必须经 `TradeRateLimiter`，触发限流立即返回 `TradeError::RateLimited`；
/// - 授权失败（401/403）返回 `TradeError::Unauthorized`，由上层降级为 L0 网页直达；
/// - 永不实现自动密语/自动买货，唯一动作是读取公开挂单数据。
pub struct TradeClient {
    pub realm: TradeRealm,
    pub limiter: TradeRateLimiter,
    base_url: String,
    http: reqwest::Client,
    cookies: Mutex<Option<CnTradeCookies>>,
}

impl std::fmt::Debug for TradeClient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let masked = self.cookies.lock().ok().and_then(|g| g.clone());
        f.debug_struct("TradeClient")
            .field("realm", &self.realm)
            .field("base_url", &self.base_url)
            .field("cookies", &masked)
            .finish()
    }
}

impl TradeClient {
    pub fn new(options: TradeClientOptions) -> Self {
        let realm = options.realm;
        let use_shared = options.base_url.is_none() && options.limiter.is_none();
        let base_url = options
            .base_url
            .unwrap_or_else(|| trade_base_url(realm).to_owned());
        let limiter = options.limiter.unwrap_or_else(|| {
            if use_shared {
                shared_limiter(realm)
            } else {
                TradeRateLimiter::new()
            }
        });
        let parsed_cookies = options
            .poe_session_id
            .as_deref()
            .and_then(parse_cn_trade_cookie);

        let http = reqwest::Client::builder()
            .redirect(redirect::Policy::none())
            .timeout(Duration::from_secs(10))
            .build()
            .expect("failed to build reqwest client");

        Self {
            realm,
            limiter,
            base_url,
            http,
            cookies: Mutex::new(parsed_cookies),
        }
    }

    pub fn has_session_id(&self) -> bool {
        self.cookies
            .lock()
            .map(|guard| {
                guard
                    .as_ref()
                    .is_some_and(|c| !c.poe_session_id.is_empty())
            })
            .unwrap_or(false)
    }

    pub fn has_token(&self) -> bool {
        self.cookies
            .lock()
            .map(|guard| guard.as_ref().is_some_and(CnTradeCookies::has_token))
            .unwrap_or(false)
    }

    pub fn set_session_id(&self, poe_session_id: Option<&str>) {
        let parsed = poe_session_id.and_then(parse_cn_trade_cookie);
        if let Ok(mut guard) = self.cookies.lock() {
            *guard = parsed;
        }
    }

    pub fn set_cookies(&self, cookies: Option<CnTradeCookies>) {
        if let Ok(mut guard) = self.cookies.lock() {
            *guard = cookies;
        }
    }

    pub fn web_url(
        &self,
        league: &str,
        search_id: Option<&str>,
        query: Option<&TradeQuery>,
    ) -> String {
        let base = format!(
            "{}/search/poe2/{}",
            trade_web_url(self.realm),
            urlencoding::encode(league)
        );
        match search_id {
            Some(id) => format!("{base}/{id}"),
            None => match query {
                Some(q) => {
                    let wrapped = serde_json::to_string(&json!({ "query": q })).unwrap_or_default();
                    format!("{base}?q={}", urlencoding::encode(&wrapped))
                }
                None => base,
            },
        }
    }

    pub fn rate_limit_state(&self) -> Option<TradeRateLimitState> {
        self.limiter.snapshot()
    }

    pub async fn search(
        &self,
        league: &str,
        query: &TradeQuery,
    ) -> Result<TradeSearchResult, TradeError> {
        let budget: usize = if self.has_session_id() { 160 } else { 45 };
        let mut cost: usize = 2;
        if let Some(filters) = &query.filters {
            if filters.trade_filters.is_some() {
                cost += 3;
            }
            if filters.type_filters.is_some() {
                cost += 3;
            }
        }
        for group in &query.stats {
            if !group.filters.is_empty() {
                let inner: usize = group
                    .filters
                    .iter()
                    .map(|f| if f.id.starts_with("pseudo.") { 6 } else { 4 })
                    .sum();
                cost += 54 + inner;
            }
        }
        if cost > budget {
            return Err(TradeError::Http {
                status: 400,
                message: format!("预估查询复杂度 {cost} 超出 {budget}，请在官网手动执行加权查询"),
            });
        }

        let mut sanitized_query = query.clone();
        sanitized_query.status = TradeOptionValue::securable();
        let query_val = serde_json::to_value(&sanitized_query).map_err(|err| TradeError::Http {
            status: 400,
            message: format!("序列化查询失败：{err}"),
        })?;
        self.search_raw(league, &query_val, &json!({ "price": "asc" }))
            .await
    }

    /// 执行结构化只读市集检索（强制覆盖 `status = securable`，100% 经过 `TradeRateLimiter`）。
    pub async fn search_raw(
        &self,
        league: &str,
        query: &Value,
        sort: &Value,
    ) -> Result<TradeSearchResult, TradeError> {
        let mut sanitized_obj = query.as_object().cloned().unwrap_or_default();
        sanitized_obj.insert("status".to_owned(), json!({ "option": "securable" }));
        let payload = json!({
            "query": Value::Object(sanitized_obj),
            "sort": sort,
        });
        let path = format!("/search/poe2/{}", urlencoding::encode(league));
        let body = self.request(Method::POST, &path, Some(&payload)).await?;

        let record = body.as_object();
        let search_id = record
            .and_then(|m| m.get("id"))
            .and_then(Value::as_str)
            .map(str::to_owned)
            .ok_or_else(|| TradeError::Http {
                status: 200,
                message: "市集搜索响应缺少 query id".to_owned(),
            })?;

        let ids = record
            .and_then(|m| m.get("result"))
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default();

        let complexity = record.and_then(|m| m.get("complexity")).and_then(Value::as_i64);
        let total = record.and_then(|m| m.get("total")).and_then(Value::as_i64);

        Ok(TradeSearchResult {
            search_id,
            ids,
            complexity,
            total,
        })
    }

    /// 只读拉取官方静态元数据（如 `/data/stats`），同样受 `TradeRateLimiter` 保护。
    pub async fn fetch_data(&self, path: &str) -> Result<Value, TradeError> {
        let normalized_path = if path.starts_with('/') {
            path.to_owned()
        } else {
            format!("/{path}")
        };
        self.request(Method::GET, &normalized_path, None).await
    }

    pub async fn fetch_listings(
        &self,
        ids: &[String],
        search_id: &str,
    ) -> Result<Vec<TradeListing>, TradeError> {
        let mut listings = Vec::new();
        for chunk in ids.chunks(FETCH_CHUNK_SIZE) {
            if chunk.is_empty() {
                continue;
            }
            let encoded_ids: Vec<String> = chunk
                .iter()
                .map(|id| urlencoding::encode(id).into_owned())
                .collect();
            let path = format!(
                "/fetch/{}?query={}&realm=poe2",
                encoded_ids.join(","),
                urlencoding::encode(search_id)
            );
            let body = self.request(Method::GET, &path, None).await?;
            if let Some(entries) = body
                .as_object()
                .and_then(|m| m.get("result"))
                .and_then(Value::as_array)
            {
                for entry in entries {
                    if let Some(parsed) = parse_listing(entry) {
                        listings.push(parsed);
                    }
                }
            }
        }
        Ok(listings)
    }

    async fn request(
        &self,
        method: Method,
        path: &str,
        payload: Option<&Value>,
    ) -> Result<Value, TradeError> {
        let acquired = self.limiter.acquire();
        if !acquired.allowed {
            return Err(TradeError::RateLimited {
                retry_after_ms: acquired.retry_after_ms,
            });
        }

        let mut headers = HeaderMap::new();
        headers.insert(
            USER_AGENT,
            HeaderValue::from_static("poe2-copilot/0.1 (+local deterministic copilot)"),
        );
        headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
        headers.insert(
            ACCEPT_LANGUAGE,
            HeaderValue::from_static(if self.realm == TradeRealm::Cn {
                "zh-CN,zh;q=0.9"
            } else {
                "en-US,en;q=0.9"
            }),
        );
        let referer_url = format!("{}/search/poe2", trade_web_url(self.realm));
        if let Ok(referer_val) = HeaderValue::from_str(&referer_url) {
            headers.insert(REFERER, referer_val);
        }
        headers.insert(
            HeaderName::from_static("x-requested-with"),
            HeaderValue::from_static("XMLHttpRequest"),
        );
        if payload.is_some() {
            headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        }
        let active_cookies = self.cookies.lock().ok().and_then(|g| g.clone());
        if let Some(cookies) = active_cookies {
            if !cookies.poe_session_id.is_empty() {
                if let Ok(cookie_val) = HeaderValue::from_str(&cookies.cookie_header_value()) {
                    headers.insert(COOKIE, cookie_val);
                }
            }
        }

        let url = format!("{}{path}", self.base_url);
        let mut builder = self.http.request(method, url).headers(headers);
        if let Some(body) = payload {
            builder = builder.json(body);
        }

        let response = builder.send().await.map_err(|_| TradeError::Http {
            status: 0,
            message: "市集请求网络失败（未发送任何交易动作）".to_owned(),
        })?;

        let status = response.status().as_u16();
        self.limiter
            .update_from_reqwest_headers(response.headers(), status);

        if status == 429 {
            let now_ms = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            let retry_hdr = response
                .headers()
                .get("retry-after")
                .and_then(|v| v.to_str().ok());
            let snap_wait = self
                .limiter
                .snapshot()
                .map_or(0, |snap| snap.retry_after_ms);
            let wait = snap_wait.max(retry_after_ms(retry_hdr, now_ms));
            self.limiter.block_for(wait);
            return Err(TradeError::RateLimited {
                retry_after_ms: wait,
            });
        }

        if status == 401 || status == 403 {
            let msg = if self.realm == TradeRealm::Cn {
                "国服市集 Cookie 未配置或已过期，请在「设置」中粘贴 POESESSID / 完整 Cookie / Chrome Copy as cURL（仅本地提取保存 POESESSID 与 POETOKEN，绝不外传）"
            } else {
                "国际服市集拒绝请求（Cookie 可能已过期或触发校验），请检查 POB2_POESESSID"
            };
            return Err(TradeError::Unauthorized(msg.to_owned()));
        }

        if !response.status().is_success() {
            return Err(TradeError::Http {
                status,
                message: format!("市集请求失败（HTTP {status}）"),
            });
        }

        response.json::<Value>().await.map_err(|_| TradeError::Http {
            status,
            message: "市集响应不是合法 JSON".to_owned(),
        })
    }
}

fn parse_listing(value: &Value) -> Option<TradeListing> {
    let entry = value.as_object()?;
    let id = entry.get("id")?.as_str()?.to_owned();
    let listing = entry.get("listing").and_then(Value::as_object);
    let price = listing
        .and_then(|l| l.get("price"))
        .and_then(Value::as_object)
        .and_then(|p| {
            let amount = p.get("amount")?.as_f64()?;
            let currency = p.get("currency")?.as_str()?.to_owned();
            Some(TradePrice { amount, currency })
        });
    let account = listing
        .and_then(|l| l.get("account"))
        .and_then(Value::as_object);
    let seller_online = account
        .and_then(|acc| acc.get("online"))
        .is_some_and(|online| !online.is_null());
    let seller_account = account
        .and_then(|acc| acc.get("name"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let seller_character = account
        .and_then(|acc| acc.get("lastCharacterName"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let item = entry
        .get("item")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();

    Some(TradeListing {
        id,
        price,
        seller_online,
        seller_account,
        seller_character,
        item,
    })
}

fn is_valid_cookie_token(candidate: &str) -> bool {
    if candidate.is_empty() || candidate.len() > 4096 {
        return false;
    }
    !candidate.chars().any(|ch| {
        let code = ch as u32;
        code < 0x20
            || code == 0x7f
            || ch.is_whitespace()
            || matches!(ch, ';' | '\'' | '"' | '\\' | '<' | '>')
    })
}

fn unescape_curl_cmd(raw: &str) -> String {
    // 兼容 Windows Chrome `Copy as cURL (cmd)` 的 `^"`、`^;`、`^=`、`^^` 与多行续行 `^\r\n` / `\\\n`
    let step1 = raw
        .replace("^\r\n", " ")
        .replace("^\n", " ")
        .replace("\\\r\n", " ")
        .replace("\\\n", " ")
        .replace("^\"", "\"")
        .replace("^'", "'")
        .replace("^;", ";")
        .replace("^=", "=")
        .replace("^%", "%")
        .replace("^^", "^");
    step1.replace(['\r', '\n'], " ")
}

fn extract_named_cookie(normalized: &str, name: &str) -> Option<String> {
    let prefix = format!("{name}=");
    for part in normalized.split(|c: char| {
        c == ';' || c.is_whitespace() || c == '\'' || c == '"' || c == ','
    }) {
        let token = part.trim();
        if token.len() > prefix.len() && token[..prefix.len()].eq_ignore_ascii_case(&prefix) {
            let value = token[prefix.len()..]
                .trim_matches(|c: char| c == '\'' || c == '"');
            if is_valid_cookie_token(value) {
                return Some(value.to_owned());
            }
        }
    }
    None
}

/// 从裸 `POESESSID`、完整 `Cookie:` 请求头或 Chrome `Copy as cURL`（bash / cmd）中白名单提取 `POESESSID` 与 `POETOKEN`，自动剔除无关追踪 Cookie。
pub fn parse_cn_trade_cookie(raw: &str) -> Option<CnTradeCookies> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let unescaped = unescape_curl_cmd(trimmed);
    if let Some(poe_session_id) = extract_named_cookie(&unescaped, "POESESSID") {
        let poe_token = extract_named_cookie(&unescaped, "POETOKEN");
        return Some(CnTradeCookies {
            poe_session_id,
            poe_token,
        });
    }

    // 未包含 `POESESSID=` 前缀时，尝试按纯 POESESSID 字符串解析（必须不含等号与空格）
    let unquoted = trimmed
        .strip_prefix(['\'', '"'])
        .unwrap_or(trimmed);
    let candidate = unquoted
        .strip_suffix(['\'', '"'])
        .unwrap_or(unquoted)
        .trim();
    if candidate.contains('=') || !is_valid_cookie_token(candidate) {
        return None;
    }
    Some(CnTradeCookies {
        poe_session_id: candidate.to_owned(),
        poe_token: None,
    })
}

pub fn normalize_poe_session_id(raw: &str) -> Option<String> {
    parse_cn_trade_cookie(raw).map(|c| c.poe_session_id)
}

pub fn normalize_poe_token(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let unescaped = unescape_curl_cmd(trimmed);
    if let Some(tok) = extract_named_cookie(&unescaped, "POETOKEN") {
        return Some(tok);
    }
    let unquoted = trimmed
        .strip_prefix(['\'', '"'])
        .unwrap_or(trimmed);
    let candidate = unquoted
        .strip_suffix(['\'', '"'])
        .unwrap_or(unquoted)
        .trim();
    if is_valid_cookie_token(candidate) {
        Some(candidate.to_owned())
    } else {
        None
    }
}

pub fn mask_poe_session_id(session_id: &str) -> String {
    let chars: Vec<char> = session_id.chars().collect();
    if chars.len() <= 6 {
        return "****".to_owned();
    }
    let prefix: String = chars[..2].iter().collect();
    let suffix: String = chars[chars.len() - 4..].iter().collect();
    format!("{prefix}****{suffix}")
}

pub fn read_trade_cookies(realm: TradeRealm) -> Option<CnTradeCookies> {
    let env_key = match realm {
        TradeRealm::Cn => "POE2_CN_POESESSID",
        TradeRealm::Tw => "POE2_TW_POESESSID",
        TradeRealm::Intl => "POB2_POESESSID",
    };
    let mut cookies = std::env::var(env_key)
        .ok()
        .and_then(|raw| parse_cn_trade_cookie(&raw))?;
    if realm == TradeRealm::Cn && cookies.poe_token.is_none() {
        if let Ok(raw_tok) = std::env::var("POE2_CN_POETOKEN") {
            cookies.poe_token = normalize_poe_token(&raw_tok);
        }
    }
    Some(cookies)
}

pub fn read_trade_session(realm: TradeRealm) -> Option<String> {
    read_trade_cookies(realm).map(|c| c.poe_session_id)
}
