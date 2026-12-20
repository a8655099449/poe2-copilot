use std::collections::HashMap;
use std::convert::Infallible;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use axum::body::{to_bytes, Body};
use axum::http::{header, HeaderMap, Method, StatusCode};
use axum::response::Response;
use serde_json::{json, Value};
use tokio::sync::RwLock;

use crate::backend::McpBackend;
use crate::protocol::{JsonRpcResponse, McpServerSession, SUPPORTED_PROTOCOL_VERSIONS};
use crate::uuid_util::generate_uuid_v4;

const MAX_SESSIONS: usize = 32;
const IDLE_TIMEOUT_MS: u64 = 30 * 60_000;
const MAX_BODY_BYTES: usize = 16 * 1024 * 1024;

struct HttpSessionEntry {
    session: Arc<McpServerSession>,
    last_active_ms: AtomicU64,
    active_requests: AtomicU64,
}

pub struct McpHttpHub {
    backend_factory: Arc<dyn Fn() -> Arc<dyn McpBackend> + Send + Sync>,
    sessions: RwLock<HashMap<String, Arc<HttpSessionEntry>>>,
    closing: AtomicBool,
}

impl McpHttpHub {
    pub fn new(backend_factory: Arc<dyn Fn() -> Arc<dyn McpBackend> + Send + Sync>) -> Arc<Self> {
        Arc::new(Self {
            backend_factory,
            sessions: RwLock::new(HashMap::new()),
            closing: AtomicBool::new(false),
        })
    }

    pub fn with_shared_backend(backend: Arc<dyn McpBackend>) -> Arc<Self> {
        Self::new(Arc::new(move || Arc::clone(&backend)))
    }

    fn now_ms() -> u64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    pub async fn expire_idle_sessions(&self) {
        let cutoff = Self::now_ms().saturating_sub(IDLE_TIMEOUT_MS);
        let mut expired = Vec::new();
        {
            let mut guard = self.sessions.write().await;
            guard.retain(|_, entry| {
                let is_idle = entry.active_requests.load(Ordering::Relaxed) == 0
                    && entry.last_active_ms.load(Ordering::Relaxed) < cutoff;
                if is_idle {
                    expired.push(Arc::clone(&entry.session));
                    false
                } else {
                    true
                }
            });
        }
        for s in expired {
            s.close().await;
        }
    }

    pub async fn close(&self) {
        self.closing.store(true, Ordering::SeqCst);
        let drained: Vec<Arc<HttpSessionEntry>> = {
            let mut guard = self.sessions.write().await;
            guard.drain().map(|(_, v)| v).collect()
        };
        for entry in drained {
            entry.session.close().await;
        }
    }

    pub async fn handle_request(
        &self,
        method: Method,
        headers: HeaderMap,
        body: Body,
        expected_port: u16,
        allow_proxied_origin: bool,
    ) -> Response {
        if !accepts_local_mcp_request(&headers, expected_port, allow_proxied_origin) {
            return rpc_error_response(StatusCode::FORBIDDEN, -32000, "Invalid MCP Host or Origin");
        }
        if self.closing.load(Ordering::SeqCst) {
            return rpc_error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                -32000,
                "MCP server is shutting down",
            );
        }
        if let Some(proto_ver) = header_str(&headers, "mcp-protocol-version") {
            if !SUPPORTED_PROTOCOL_VERSIONS.contains(&proto_ver) {
                return rpc_error_response(
                    StatusCode::BAD_REQUEST,
                    -32000,
                    &format!("Unsupported MCP-Protocol-Version: {proto_ver}"),
                );
            }
        }

        self.expire_idle_sessions().await;

        let session_id_hdr = header_str(&headers, "mcp-session-id").map(ToOwned::to_owned);
        let existing = if let Some(ref sid) = session_id_hdr {
            let guard = self.sessions.read().await;
            guard.get(sid).cloned()
        } else {
            None
        };

        if session_id_hdr.is_some() && existing.is_none() {
            return rpc_error_response(StatusCode::NOT_FOUND, -32001, "MCP session not found");
        }

        match method {
            Method::POST => self.handle_post(&headers, body, session_id_hdr, existing).await,
            Method::GET => self.handle_get(&headers, session_id_hdr, existing).await,
            Method::DELETE => self.handle_delete(session_id_hdr, existing).await,
            _ => Response::builder()
                .status(StatusCode::METHOD_NOT_ALLOWED)
                .header(header::ALLOW, "GET, POST, DELETE")
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::CACHE_CONTROL, "no-store")
                .body(Body::from(
                    serde_json::to_vec(&json!({
                        "jsonrpc": "2.0",
                        "error": { "code": -32000, "message": "Method not allowed." },
                        "id": null
                    }))
                    .unwrap_or_default(),
                ))
                .expect("build 405 response"),
        }
    }

    async fn handle_post(
        &self,
        headers: &HeaderMap,
        body: Body,
        session_id_hdr: Option<String>,
        existing: Option<Arc<HttpSessionEntry>>,
    ) -> Response {
        if let Some(accept) = header_str(headers, "accept") {
            let trimmed = accept.trim();
            if !trimmed.is_empty()
                && !trimmed.contains("*/*")
                && !trimmed.contains("application/json")
            {
                return rpc_error_response(
                    StatusCode::NOT_ACCEPTABLE,
                    -32000,
                    "Not Acceptable: Client must accept application/json",
                );
            }
        }

        let is_json_ct = header_str(headers, "content-type")
            .and_then(|ct| ct.split(';').next())
            .map(|ct| ct.trim().eq_ignore_ascii_case("application/json"))
            .unwrap_or(false);
        if !is_json_ct {
            return rpc_error_response(
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                -32000,
                "Unsupported Media Type: Content-Type must be application/json",
            );
        }

        let bytes = match to_bytes(body, MAX_BODY_BYTES).await {
            Ok(b) => b,
            Err(_) => {
                return rpc_error_response(
                    StatusCode::PAYLOAD_TOO_LARGE,
                    -32000,
                    "MCP request body too large",
                );
            }
        };

        let payload: Value = match serde_json::from_slice(&bytes) {
            Ok(v) => v,
            Err(_) => {
                return rpc_error_response(StatusCode::BAD_REQUEST, -32700, "Invalid MCP JSON");
            }
        };

        let (active_sid, entry) = if let Some(entry) = existing {
            if McpServerSession::is_initialize_message(&payload) {
                return rpc_error_response(
                    StatusCode::BAD_REQUEST,
                    -32600,
                    "Invalid Request: Server already initialized",
                );
            }
            (session_id_hdr.expect("checked Some"), entry)
        } else {
            if !McpServerSession::is_initialize_message(&payload) {
                return rpc_error_response(
                    StatusCode::BAD_REQUEST,
                    -32000,
                    "Initialize an MCP session first",
                );
            }
            let sid = generate_uuid_v4();
            let entry = Arc::new(HttpSessionEntry {
                session: Arc::new(McpServerSession::new((self.backend_factory)())),
                last_active_ms: AtomicU64::new(Self::now_ms()),
                active_requests: AtomicU64::new(0),
            });
            let mut guard = self.sessions.write().await;
            if guard.len() >= MAX_SESSIONS {
                return rpc_error_response(
                    StatusCode::SERVICE_UNAVAILABLE,
                    -32000,
                    "Too many open MCP sessions",
                );
            }
            guard.insert(sid.clone(), Arc::clone(&entry));
            (sid, entry)
        };

        entry.active_requests.fetch_add(1, Ordering::Relaxed);
        entry
            .last_active_ms
            .store(Self::now_ms(), Ordering::Relaxed);
        let result = entry.session.handle_payload(payload).await;
        entry.active_requests.fetch_sub(1, Ordering::Relaxed);
        entry
            .last_active_ms
            .store(Self::now_ms(), Ordering::Relaxed);

        match result {
            Ok((is_batch, responses)) => {
                if responses.is_empty() {
                    return Response::builder()
                        .status(StatusCode::ACCEPTED)
                        .header("mcp-session-id", &active_sid)
                        .header(header::CACHE_CONTROL, "no-store")
                        .body(Body::empty())
                        .expect("build 202 response");
                }
                let json_bytes = if is_batch {
                    serde_json::to_vec(&responses).unwrap_or_default()
                } else {
                    serde_json::to_vec(&responses[0]).unwrap_or_default()
                };
                Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "application/json")
                    .header(header::CACHE_CONTROL, "no-store")
                    .header("mcp-session-id", &active_sid)
                    .body(Body::from(json_bytes))
                    .expect("build 200 json response")
            }
            Err(err_resp) => {
                let bytes = serde_json::to_vec(&err_resp).unwrap_or_default();
                Response::builder()
                    .status(StatusCode::BAD_REQUEST)
                    .header(header::CONTENT_TYPE, "application/json")
                    .header(header::CACHE_CONTROL, "no-store")
                    .header("mcp-session-id", &active_sid)
                    .body(Body::from(bytes))
                    .expect("build 400 jsonrpc response")
            }
        }
    }

    async fn handle_get(
        &self,
        headers: &HeaderMap,
        session_id_hdr: Option<String>,
        existing: Option<Arc<HttpSessionEntry>>,
    ) -> Response {
        let Some(accept) = header_str(headers, "accept") else {
            return rpc_error_response(
                StatusCode::NOT_ACCEPTABLE,
                -32000,
                "Not Acceptable: Client must accept text/event-stream",
            );
        };
        if !accept.contains("text/event-stream") {
            return rpc_error_response(
                StatusCode::NOT_ACCEPTABLE,
                -32000,
                "Not Acceptable: Client must accept text/event-stream",
            );
        }
        let (Some(sid), Some(entry)) = (session_id_hdr, existing) else {
            return rpc_error_response(
                StatusCode::BAD_REQUEST,
                -32000,
                "Bad Request: Mcp-Session-Id header is required",
            );
        };
        entry
            .last_active_ms
            .store(Self::now_ms(), Ordering::Relaxed);

        let (tx, rx) = tokio::sync::mpsc::channel::<Result<axum::body::Bytes, Infallible>>(4);
        tokio::spawn(async move {
            let _ = tx
                .send(Ok(axum::body::Bytes::from_static(b": connected\n\n")))
                .await;
            let mut ticker = tokio::time::interval(Duration::from_secs(25));
            ticker.tick().await;
            loop {
                ticker.tick().await;
                if tx
                    .send(Ok(axum::body::Bytes::from_static(b": keepalive\n\n")))
                    .await
                    .is_err()
                {
                    break;
                }
            }
        });

        let stream = MpscBytesStream { rx };
        Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "text/event-stream")
            .header(header::CACHE_CONTROL, "no-cache, no-transform")
            .header(header::CONNECTION, "keep-alive")
            .header("x-accel-buffering", "no")
            .header("mcp-session-id", &sid)
            .body(Body::from_stream(stream))
            .expect("build sse response")
    }

    async fn handle_delete(
        &self,
        session_id_hdr: Option<String>,
        existing: Option<Arc<HttpSessionEntry>>,
    ) -> Response {
        let (Some(sid), Some(entry)) = (session_id_hdr, existing) else {
            return rpc_error_response(
                StatusCode::BAD_REQUEST,
                -32000,
                "Bad Request: Mcp-Session-Id header is required",
            );
        };
        {
            let mut guard = self.sessions.write().await;
            guard.remove(&sid);
        }
        entry.session.close().await;
        Response::builder()
            .status(StatusCode::OK)
            .header(header::CACHE_CONTROL, "no-store")
            .body(Body::empty())
            .expect("build 200 delete response")
    }
}

struct MpscBytesStream {
    rx: tokio::sync::mpsc::Receiver<Result<axum::body::Bytes, Infallible>>,
}

impl futures_core::Stream for MpscBytesStream {
    type Item = Result<axum::body::Bytes, Infallible>;

    fn poll_next(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Option<Self::Item>> {
        self.rx.poll_recv(cx)
    }
}

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}

pub fn accepts_local_mcp_request(
    headers: &HeaderMap,
    expected_port: u16,
    allow_proxied_origin: bool,
) -> bool {
    let allowed_hosts = [
        format!("127.0.0.1:{expected_port}"),
        format!("localhost:{expected_port}"),
        format!("[::1]:{expected_port}"),
    ];
    let Some(host) = header_str(headers, "host") else {
        return false;
    };
    let host_trimmed = host.trim();
    let is_local_host = allowed_hosts
        .iter()
        .any(|candidate| candidate.eq_ignore_ascii_case(host_trimmed));

    if !is_local_host && !allow_proxied_origin {
        return false;
    }

    if let Some(origin) = header_str(headers, "origin") {
        let local_origin_ok = allowed_hosts
            .iter()
            .any(|candidate| origin.eq_ignore_ascii_case(&format!("http://{candidate}")));
        if local_origin_ok {
            return true;
        }
        if allow_proxied_origin {
            let expected_http = format!("http://{host_trimmed}");
            let expected_https = format!("https://{host_trimmed}");
            return origin.eq_ignore_ascii_case(&expected_http)
                || origin.eq_ignore_ascii_case(&expected_https);
        }
        return false;
    }
    true
}

pub fn rpc_error_response(status: StatusCode, code: i32, message: &str) -> Response {
    let payload = JsonRpcResponse::err(Value::Null, code, message);
    let bytes = serde_json::to_vec(&payload).unwrap_or_default();
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from(bytes))
        .expect("build jsonrpc error response")
}
