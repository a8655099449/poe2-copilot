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
use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, ACCEPT_LANGUAGE, CONTENT_TYPE, COOKIE, USER_AGENT};
use reqwest::{Method, redirect};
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

pub fn cn_item_search_url(league: &str, query: &TradeItemLinkQuery) -> Result<String, TradeError> {
    let json_bytes = serde_json::to_vec(query)
        .map_err(|err| TradeError::Http {
            status: 400,
            message: format!("序列化市集查询失败：{err}"),
        })?;
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(&json_bytes).map_err(|err| TradeError::Http {
        status: 500,
        message: format!("压缩市集查询失败：{err}"),
    })?;
    let compressed = encoder.finish().map_err(|err| TradeError::Http {
        status: 500,
        message: format!("完成压缩市集查询失败：{err}"),
    })?;
    let search_code = URL_SAFE_NO_PAD.encode(compressed);
    Ok(format!(
        "{}/search/poe2/{}/{}",
        trade_web_url(TradeRealm::Cn),
        urlencoding::encode(league),
        search_code
    ))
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
    pub item: Map<String, Value>,
}

#[derive(Clone, Default)]
pub struct TradeClientOptions {
    pub realm: TradeRealm,
    /// 国服可选 `POESESSID`；绝不写入日志、Debug 输出、错误消息或 `ToolResult`。
    pub poe_session_id: Option<String>,
    pub base_url: Option<String>,
    pub limiter: Option<TradeRateLimiter>,
}

impl std::fmt::Debug for TradeClientOptions {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let masked = self
            .poe_session_id
            .as_deref()
            .map(mask_poe_session_id);
        f.debug_struct("TradeClientOptions")
            .field("realm", &self.realm)
            .field("poe_session_id", &masked)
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
    poe_session_id: Mutex<Option<String>>,
}

impl std::fmt::Debug for TradeClient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let masked = self
            .poe_session_id
            .lock()
            .ok()
            .and_then(|g| g.as_deref().map(mask_poe_session_id));
        f.debug_struct("TradeClient")
            .field("realm", &self.realm)
            .field("base_url", &self.base_url)
            .field("poe_session_id", &masked)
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
        let normalized_session = options
            .poe_session_id
            .as_deref()
            .and_then(normalize_poe_session_id);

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
            poe_session_id: Mutex::new(normalized_session),
        }
    }

    pub fn has_session_id(&self) -> bool {
        self.poe_session_id
            .lock()
            .map(|guard| guard.as_ref().is_some_and(|s| !s.is_empty()))
            .unwrap_or(false)
    }

    pub fn set_session_id(&self, poe_session_id: Option<&str>) {
        let normalized = poe_session_id.and_then(normalize_poe_session_id);
        if let Ok(mut guard) = self.poe_session_id.lock() {
            *guard = normalized;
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
        let payload = json!({
            "query": sanitized_query,
            "sort": { "price": "asc" },
        });
        let path = format!("/search/{}", urlencoding::encode(league));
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
                "/fetch/{}?query={}",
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
        if payload.is_some() {
            headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        }
        let session_cookie = self
            .poe_session_id
            .lock()
            .ok()
            .and_then(|g| g.clone());
        if let Some(session_id) = session_cookie {
            if !session_id.is_empty() {
                if let Ok(cookie_val) = HeaderValue::from_str(&format!("POESESSID={session_id}")) {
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
                "国服市集 Cookie 未配置或已过期，请在「设置」中配置 POESESSID 或在本机设置 POE2_CN_POESESSID（仅本地使用，绝不外传）"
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
    let seller_online = listing
        .and_then(|l| l.get("account"))
        .and_then(Value::as_object)
        .and_then(|acc| acc.get("online"))
        .is_some_and(|online| !online.is_null());
    let item = entry
        .get("item")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();

    Some(TradeListing {
        id,
        price,
        seller_online,
        item,
    })
}

pub fn normalize_poe_session_id(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    let extracted = extract_poesessid_cookie(trimmed).unwrap_or(trimmed).trim();
    let unquoted = extracted
        .strip_prefix(['\'', '"'])
        .unwrap_or(extracted);
    let candidate = unquoted
        .strip_suffix(['\'', '"'])
        .unwrap_or(unquoted);

    if candidate.is_empty() {
        return None;
    }

    let invalid = candidate.chars().any(|ch| {
        let code = ch as u32;
        code < 0x20
            || code == 0x7f
            || ch.is_whitespace()
            || matches!(ch, ';' | '\'' | '"' | '\\' | '<' | '>')
    });
    if invalid {
        return None;
    }
    Some(candidate.to_owned())
}

fn extract_poesessid_cookie(input: &str) -> Option<&str> {
    for part in input.split(|c: char| c == ';' || c.is_whitespace()) {
        let token = part.trim();
        if token.len() > 10 && token[..10].eq_ignore_ascii_case("POESESSID=") {
            return Some(&token[10..]);
        }
    }
    None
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

pub fn read_trade_session(realm: TradeRealm) -> Option<String> {
    let env_key = match realm {
        TradeRealm::Cn => "POE2_CN_POESESSID",
        TradeRealm::Tw => "POE2_TW_POESESSID",
        TradeRealm::Intl => "POB2_POESESSID",
    };
    std::env::var(env_key)
        .ok()
        .and_then(|raw| normalize_poe_session_id(&raw))
}
