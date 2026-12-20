use axum::body::{to_bytes, Body};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::Response;
use poe2_contracts::{err_result, ErrorCode, ToolError, ToolMetaInput, ToolMetaSource, ToolResult};
use poe2_mcp::validation::invalid_input_result;
use serde::Serialize;
use serde_json::Value;

pub const MAX_DEFAULT_JSON_BODY_BYTES: usize = 16 * 1024 * 1024;
pub const MAX_NINJA_HAR_BODY_BYTES: usize = 68 * 1024 * 1024;
pub const MAX_OFFLINE_ARCHIVE_BYTES: usize = 64 * 1024 * 1024;
pub const MAX_AGENT_ACTIVITY_BODY_BYTES: usize = 8192;

#[derive(Debug, Clone, Copy, Default)]
pub struct OriginCheckOptions<'a> {
    pub allow_proxied: bool,
    pub host: Option<&'a str>,
    pub forwarded_host: Option<&'a str>,
}

fn parse_simple_origin(origin: &str) -> Option<(&str, &str, &str)> {
    let trimmed = origin.trim();
    if trimmed != origin || trimmed.contains(['/', '?', '#', '@', '\\']) && !trimmed.contains("://")
    {
        return None;
    }
    let (scheme, rest) = trimmed.split_once("://")?;
    if scheme != "http" && scheme != "https" {
        return None;
    }
    if rest.is_empty() || rest.contains(['/', '?', '#', '@', '\\', ' ']) {
        return None;
    }
    let host_only = if let Some(after_bracket) = rest.strip_prefix('[') {
        let end = after_bracket.find(']')?;
        let ipv6 = &rest[..=end + 1];
        let tail = &after_bracket[end + 1..];
        if !tail.is_empty() {
            let port_str = tail.strip_prefix(':')?;
            let port: u16 = port_str.parse().ok()?;
            if port == 0 {
                return None;
            }
        }
        ipv6
    } else if let Some((h, port_str)) = rest.split_once(':') {
        if h.is_empty() || port_str.contains(':') {
            return None;
        }
        let port: u16 = port_str.parse().ok()?;
        if port == 0 {
            return None;
        }
        h
    } else {
        rest
    };

    // Normalized URL.origin forbids redundant default ports (:80 for http, :443 for https)
    if (scheme == "http" && rest.ends_with(":80"))
        || (scheme == "https" && rest.ends_with(":443"))
    {
        return None;
    }
    Some((scheme, host_only, rest))
}

pub fn is_loopback_origin(origin: Option<&str>) -> bool {
    let Some(raw) = origin else {
        return true;
    };
    let Some((scheme, hostname, _host_port)) = parse_simple_origin(raw) else {
        return false;
    };
    scheme == "http"
        && (hostname == "127.0.0.1"
            || hostname.eq_ignore_ascii_case("localhost")
            || hostname == "[::1]")
}

pub fn is_allowed_origin(origin: Option<&str>, options: OriginCheckOptions<'_>) -> bool {
    if is_loopback_origin(origin) {
        return true;
    }
    if !options.allow_proxied {
        return false;
    }
    let Some(raw) = origin else {
        return false;
    };
    let Some((_scheme, _hostname, origin_host_port)) = parse_simple_origin(raw) else {
        return false;
    };
    let target = origin_host_port.to_ascii_lowercase();
    [options.forwarded_host, options.host]
        .into_iter()
        .flatten()
        .flat_map(|v| v.split(','))
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .any(|candidate| candidate == target)
}

pub fn verify_headers_origin(headers: &HeaderMap, allow_proxied: bool) -> bool {
    let origin = headers.get("origin").and_then(|v| v.to_str().ok());
    let host = headers.get("host").and_then(|v| v.to_str().ok());
    let forwarded = headers
        .get("x-forwarded-host")
        .and_then(|v| v.to_str().ok());
    is_allowed_origin(
        origin,
        OriginCheckOptions {
            allow_proxied,
            host,
            forwarded_host: forwarded,
        },
    )
}

pub fn json_response<T: Serialize>(body: &T, status: StatusCode) -> Response {
    let payload = serde_json::to_vec(body).unwrap_or_else(|_| b"{}".to_vec());
    let mut resp = Response::new(Body::from(payload));
    *resp.status_mut() = status;
    resp.headers_mut().insert(
        "content-type",
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    resp.headers_mut()
        .insert("cache-control", HeaderValue::from_static("no-store"));
    resp
}

pub fn internal_error_result(message: impl Into<String>) -> ToolResult<Value> {
    err_result(
        ToolError::from_catalog(
            ErrorCode::InternalError,
            format!("守护服务内部错误：{}", message.into()),
        ),
        ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
    )
}

/// 空 Body 视为 `{}`；超过上限返回 413；非法 JSON 返回 400 + 标准 `INVALID_INPUT` 信封。
pub async fn read_json_body(
    body: Body,
    max_bytes: usize,
    too_large_msg: &str,
) -> Result<Value, Response> {
    let bytes = to_bytes(body, max_bytes).await.map_err(|_| {
        json_response(
            &invalid_input_result::<Value>(too_large_msg),
            StatusCode::PAYLOAD_TOO_LARGE,
        )
    })?;
    let Ok(text) = std::str::from_utf8(&bytes) else {
        return Err(json_response(
            &invalid_input_result::<Value>("请求体不是合法 UTF-8 JSON"),
            StatusCode::BAD_REQUEST,
        ));
    };
    if text.trim().is_empty() {
        return Ok(Value::Object(serde_json::Map::new()));
    }
    serde_json::from_str::<Value>(text).map_err(|_| {
        json_response(
            &invalid_input_result::<Value>("请求体不是合法 JSON"),
            StatusCode::BAD_REQUEST,
        )
    })
}
