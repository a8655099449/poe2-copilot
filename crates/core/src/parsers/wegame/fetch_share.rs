use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use poe2_contracts::ErrorCode;
use regex::Regex;
use serde_json::{json, Map, Value};

use crate::errors::{CoreError, CoreResult};
use crate::util::{epoch_millis_now, iso_timestamp_from_epoch_ms};

use super::parse_wegame::WEGAME_SNAPSHOT_SCHEMA;
use super::raw_fields::{as_record, read_int_i64, read_string};

pub const WEGAME_PROFILE_API: &str = "https://www.wegame.com.cn/api/v1/wegame.pallas.poe2.Profile";
const DEFAULT_TIMEOUT_MS: u64 = 12_000;

const DETAIL_ENDPOINTS: &[(&str, &str)] = &[
    ("GetPanelAttr", "panelAttr"),
    ("GetEquipments", "equipments"),
    ("GetTalentTree", "talentTree"),
    ("GetJewels", "jewels"),
    ("GetSkills", "skills"),
    ("GetSkillsDps", "skillsDps"),
];

pub type SharePostFuture<'a> =
    Pin<Box<dyn Future<Output = Result<(u16, String), String>> + Send + 'a>>;
pub type SharePostFn =
    Arc<dyn Fn(&str, &str, u64) -> SharePostFuture<'static> + Send + Sync>;

#[derive(Clone, Default)]
pub struct FetchWeGameShareOptions {
    pub post_fn: Option<SharePostFn>,
    pub timeout_ms: Option<u64>,
    pub now_ms: Option<u64>,
}

#[derive(Debug, Clone)]
pub struct WeGameShareSnapshot {
    pub share_code: String,
    pub text: String,
    pub failures: Vec<String>,
}

/// 从 WeGame 分享链接或裸 `share_code` 提取分享码。
/// 支持：
/// - `https://www.wegame.com.cn/helper/poe2/#/share/7LGhvQT3AbCd`
/// - `https://www.wegame.com.cn/helper/poe2/?share_code=7LGhvQT3AbCd`
/// - 直接传入 `7LGhvQT3AbCd`
pub fn extract_share_code(input: &str) -> CoreResult<String> {
    static PATH_RE: OnceLock<Regex> = OnceLock::new();
    static QUERY_RE: OnceLock<Regex> = OnceLock::new();
    static BARE_RE: OnceLock<Regex> = OnceLock::new();

    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err(CoreError::new(
            ErrorCode::InvalidInput,
            "WeGame 分享链接或 share_code 不能为空",
        ));
    }

    let path_re =
        PATH_RE.get_or_init(|| Regex::new(r"/share/([A-Za-z0-9_-]+)").expect("valid path re"));
    if let Some(caps) = path_re.captures(trimmed) {
        if let Some(code) = caps.get(1) {
            return Ok(code.as_str().to_owned());
        }
    }

    let query_re = QUERY_RE.get_or_init(|| {
        Regex::new(r"[?&#](?:share_code|shareCode)=([A-Za-z0-9_-]+)").expect("valid query re")
    });
    if let Some(caps) = query_re.captures(trimmed) {
        if let Some(code) = caps.get(1) {
            return Ok(code.as_str().to_owned());
        }
    }

    let bare_re =
        BARE_RE.get_or_init(|| Regex::new(r"^[A-Za-z0-9_-]{4,64}$").expect("valid bare re"));
    if !trimmed.contains("://") && bare_re.is_match(trimmed) {
        return Ok(trimmed.to_owned());
    }

    Err(CoreError::new(
        ErrorCode::InvalidInput,
        "无法识别 WeGame 分享链接或 share_code；请粘贴形如 https://www.wegame.com.cn/helper/poe2/#/share/<share_code> 的链接",
    ))
}

fn read_error_info(payload: &Map<String, Value>) -> (Option<i64>, Option<String>) {
    let result = as_record(payload.get("result"));
    (
        read_int_i64(result, "error_code"),
        read_string(result, "error_message"),
    )
}

fn sanitize_role_info(raw: &Map<String, Value>) -> Value {
    let mut clone = raw.clone();
    if clone.contains_key("nick_name") {
        clone.insert("nick_name".to_owned(), Value::String(String::new()));
    }
    clone.remove("share_code");
    if let Some(role) = clone.get_mut("role").and_then(Value::as_object_mut) {
        role.remove("openid");
        role.remove("account_name");
        role.remove("role_id");
        role.remove("last_login_time");
    }
    Value::Object(clone)
}

fn default_reqwest_post(
    url: &str,
    body_json: &str,
    timeout_ms: u64,
) -> SharePostFuture<'static> {
    let url_owned = url.to_owned();
    let body_owned = body_json.to_owned();
    Box::pin(async move {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_millis(timeout_ms))
            .build()
            .map_err(|e| e.to_string())?;
        let resp = client
            .post(&url_owned)
            .header("content-type", "application/json;charset=UTF-8")
            .header("accept", "application/json")
            .header("referer", "https://www.wegame.com.cn/helper/poe2/")
            .body(body_owned)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let status = resp.status().as_u16();
        let text = resp.text().await.map_err(|e| e.to_string())?;
        Ok((status, text))
    })
}

async fn post_wegame(
    post_fn: &SharePostFn,
    endpoint: &str,
    body: &Value,
    timeout_ms: u64,
) -> CoreResult<Map<String, Value>> {
    let url = format!("{WEGAME_PROFILE_API}/{endpoint}");
    let body_str = serde_json::to_string(body).unwrap_or_else(|_| "{}".to_owned());
    let (status, text) = post_fn(&url, &body_str, timeout_ms).await.map_err(|err| {
        CoreError::new(
            ErrorCode::InternalError,
            format!("WeGame 接口 {endpoint} 请求失败：{err}"),
        )
    })?;
    if !(200..300).contains(&status) {
        return Err(CoreError::new(
            ErrorCode::InternalError,
            format!("WeGame 接口 {endpoint} 返回 HTTP {status}"),
        ));
    }
    let parsed: Value = serde_json::from_str(&text).map_err(|_| {
        CoreError::new(
            ErrorCode::PobParseFailed,
            format!("WeGame 接口 {endpoint} 返回非 JSON 响应"),
        )
    })?;
    parsed.as_object().cloned().ok_or_else(|| {
        CoreError::new(
            ErrorCode::PobParseFailed,
            format!("WeGame 接口 {endpoint} 响应格式异常"),
        )
    })
}

pub async fn fetch_wegame_share_snapshot(
    input: &str,
    options: FetchWeGameShareOptions,
) -> CoreResult<WeGameShareSnapshot> {
    let share_code = extract_share_code(input)?;
    let timeout_ms = options.timeout_ms.unwrap_or(DEFAULT_TIMEOUT_MS);
    let post_fn: SharePostFn = options
        .post_fn
        .unwrap_or_else(|| Arc::new(default_reqwest_post));

    let role_info = post_wegame(
        &post_fn,
        "GetRoleInfo",
        &json!({
            "area": 0,
            "from_src": "poe2_helper",
            "share_code": share_code,
        }),
        timeout_ms,
    )
    .await?;

    let (code, message) = read_error_info(&role_info);
    if let Some(err_code) = code.filter(|&c| c != 0) {
        return Err(CoreError::new(
            ErrorCode::PobParseFailed,
            format!(
                "WeGame 分享码无效或已过期（code={err_code}{}）",
                message.map(|m| format!(": {m}")).unwrap_or_default()
            ),
        ));
    }

    let role = as_record(role_info.get("role"));
    let area = read_int_i64(role, "area").unwrap_or(0);
    let openid = read_string(role, "openid").unwrap_or_default();
    let role_id = read_string(role, "role_id").unwrap_or_default();

    let detail_body = json!({
        "area": area,
        "from_src": "poe2_helper",
        "openid": openid,
        "role_id": role_id,
        "share_code": share_code,
    });

    let fetch_detail = |endpoint: &'static str, key: &'static str| {
        let post_fn = Arc::clone(&post_fn);
        let body = detail_body.clone();
        async move {
            let outcome = post_wegame(&post_fn, endpoint, &body, timeout_ms).await;
            (endpoint, key, outcome)
        }
    };

    let (r0, r1, r2, r3, r4, r5) = tokio::join!(
        fetch_detail(DETAIL_ENDPOINTS[0].0, DETAIL_ENDPOINTS[0].1),
        fetch_detail(DETAIL_ENDPOINTS[1].0, DETAIL_ENDPOINTS[1].1),
        fetch_detail(DETAIL_ENDPOINTS[2].0, DETAIL_ENDPOINTS[2].1),
        fetch_detail(DETAIL_ENDPOINTS[3].0, DETAIL_ENDPOINTS[3].1),
        fetch_detail(DETAIL_ENDPOINTS[4].0, DETAIL_ENDPOINTS[4].1),
        fetch_detail(DETAIL_ENDPOINTS[5].0, DETAIL_ENDPOINTS[5].1),
    );

    let mut sections: Map<String, Value> = Map::new();
    let mut failures: Vec<String> = Vec::new();
    for (endpoint, key, result) in [r0, r1, r2, r3, r4, r5] {
        match result {
            Ok(payload) => {
                let (detail_code, detail_msg) = read_error_info(&payload);
                if let Some(dc) = detail_code.filter(|&c| c != 0) {
                    failures.push(format!(
                        "{endpoint}: code={dc}{}",
                        detail_msg.map(|m| format!(" ({m})")).unwrap_or_default()
                    ));
                    sections.insert(key.to_owned(), Value::Null);
                } else {
                    sections.insert(key.to_owned(), Value::Object(payload));
                }
            }
            Err(err) => {
                failures.push(format!("{endpoint}: {}", err.message));
                sections.insert(key.to_owned(), Value::Null);
            }
        }
    }

    let now_ms = options.now_ms.unwrap_or_else(epoch_millis_now);
    let mut snapshot = Map::new();
    snapshot.insert(
        "schema".to_owned(),
        Value::String(WEGAME_SNAPSHOT_SCHEMA.to_owned()),
    );
    snapshot.insert(
        "capturedAt".to_owned(),
        Value::String(iso_timestamp_from_epoch_ms(now_ms)),
    );
    snapshot.insert("realm".to_owned(), Value::String("cn".to_owned()));
    snapshot.insert("sanitized".to_owned(), Value::Bool(true));
    snapshot.insert(
        "source".to_owned(),
        Value::String("wegame_share".to_owned()),
    );
    snapshot.insert("roleInfo".to_owned(), sanitize_role_info(&role_info));
    for &(_, key) in DETAIL_ENDPOINTS {
        snapshot.insert(
            key.to_owned(),
            sections.remove(key).unwrap_or(Value::Null),
        );
    }

    let text = serde_json::to_string(&Value::Object(snapshot)).map_err(|err| {
        CoreError::new(
            ErrorCode::InternalError,
            format!("序列化 WeGame 快照失败: {err}"),
        )
    })?;

    Ok(WeGameShareSnapshot {
        share_code,
        text,
        failures,
    })
}
