pub mod client;
pub mod limiter;
pub mod stat_map;

pub use client::*;
pub use limiter::*;
pub use stat_map::*;

#[cfg(test)]
mod tests {
    use std::collections::{BTreeMap, HashMap};
    use std::sync::atomic::{AtomicI64, Ordering};
    use std::sync::{Arc, Mutex};

    use poe2_contracts::{
        TradeOptionValue, TradeQuery, TradeRealm, TradeWeightFilter, TradeWeightStatGroup,
        TradeWeightValue,
    };
    use serde_json::Value;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;

    fn sample_query() -> TradeQuery {
        TradeQuery {
            status: TradeOptionValue::securable(),
            stats: vec![TradeWeightStatGroup::weight(vec![TradeWeightFilter {
                id: "pseudo.pseudo_total_life".to_owned(),
                value: TradeWeightValue { weight: 1.5 },
                disabled: Some(false),
            }])],
            filters: None,
        }
    }

    fn make_headers(entries: &[(&str, &str)]) -> HashMap<String, String> {
        entries
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect()
    }

    #[test]
    fn limiter_parses_official_headers_and_throttles_when_budget_exhausted() {
        let clock = Arc::new(AtomicI64::new(1_000_000));
        let c1 = Arc::clone(&clock);
        let c2 = Arc::clone(&clock);
        let limiter = TradeRateLimiter::with_clock(
            move || c1.load(Ordering::SeqCst),
            move || format_utc_iso_millis(c2.load(Ordering::SeqCst)),
        );

        limiter.update_from_headers(
            &make_headers(&[
                ("x-rate-limit-policy", "trade-search-request-limit"),
                ("x-rate-limit-rules", "Ip"),
                ("x-rate-limit-ip", "2:10:60"),
                ("x-rate-limit-ip-state", "0:10:0"),
            ]),
            200,
        );

        assert!(limiter.acquire().allowed);
        assert!(limiter.acquire().allowed);
        let third = limiter.acquire();
        assert!(!third.allowed);
        assert!(third.retry_after_ms > 0);

        clock.fetch_add(10_001, Ordering::SeqCst);
        assert!(limiter.acquire().allowed);
    }

    #[test]
    fn limiter_respects_server_hits_429_retry_after_penalty_recovery_and_snapshot() {
        // 1. 服务端计数高于本地计数时以服务端为准
        let limiter1 = TradeRateLimiter::with_clock(|| 2_000_000, || "2026-12-18T00:00:00.000Z".into());
        limiter1.update_from_headers(
            &make_headers(&[
                ("x-rate-limit-rules", "Ip"),
                ("x-rate-limit-ip", "3:60:300"),
                ("x-rate-limit-ip-state", "3:60:0"),
            ]),
            200,
        );
        let res = limiter1.acquire();
        assert!(!res.allowed);
        assert!(res.retry_after_ms > 0);

        // 2. 429 Retry-After 强制全局退避
        let limiter2 = TradeRateLimiter::with_clock(|| 3_000_000, || "2026-12-18T00:00:00.000Z".into());
        limiter2.update_from_headers(&make_headers(&[("retry-after", "5")]), 429);
        let blocked = limiter2.acquire();
        assert!(!blocked.allowed);
        assert_eq!(blocked.retry_after_ms, 5_000);

        // 3. 服务端配额和惩罚窗口到期后自动恢复
        let clock3 = Arc::new(AtomicI64::new(10_000));
        let c3 = Arc::clone(&clock3);
        let limiter3 = TradeRateLimiter::with_clock(
            move || c3.load(Ordering::SeqCst),
            || "2026-12-18T00:00:00.000Z".into(),
        );
        limiter3.update_from_headers(
            &make_headers(&[
                ("x-rate-limit-rules", "Account"),
                ("x-rate-limit-account", "5:10:60"),
                ("x-rate-limit-account-state", "5:10:60"),
            ]),
            200,
        );
        assert!(!limiter3.acquire().allowed);
        clock3.fetch_add(60_001, Ordering::SeqCst);
        assert!(limiter3.acquire().allowed);

        // 4. 快照返回策略、规则与真实退避毫秒
        let limiter4 = TradeRateLimiter::with_clock(
            || 4_000_000,
            || format_utc_iso_millis(4_000_000),
        );
        assert!(limiter4.snapshot().is_none());
        limiter4.update_from_headers(
            &make_headers(&[
                ("x-rate-limit-policy", "trade-fetch-request-limit"),
                ("x-rate-limit-rules", "Ip"),
                ("x-rate-limit-ip", "5:10:60"),
                ("x-rate-limit-ip-state", "1:10:0"),
            ]),
            200,
        );
        let snap = limiter4.snapshot().unwrap();
        assert_eq!(snap.policy.as_deref(), Some("trade-fetch-request-limit"));
        assert_eq!(snap.rules[0].max_hits, 5);
        assert_eq!(snap.updated_at, Some(format_utc_iso_millis(4_000_000)));
    }

    #[derive(Debug, Clone)]
    struct RecordedHttpRequest {
        method: String,
        path: String,
        headers: HashMap<String, String>,
        body: String,
    }

    struct MockHttpResponse {
        status: u16,
        headers: Vec<(String, String)>,
        body: String,
    }

    async fn spawn_mock_http_server<F>(
        handler: F,
    ) -> (String, Arc<Mutex<Vec<RecordedHttpRequest>>>)
    where
        F: Fn(&RecordedHttpRequest) -> MockHttpResponse + Send + Sync + 'static,
    {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let recorded = Arc::new(Mutex::new(Vec::new()));
        let recorded_clone = Arc::clone(&recorded);
        let handler = Arc::new(handler);

        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let recorded_ref = Arc::clone(&recorded_clone);
                let handler_ref = Arc::clone(&handler);
                tokio::spawn(async move {
                    let mut buf = Vec::with_capacity(4096);
                    let mut temp = [0_u8; 2048];
                    let header_end = loop {
                        let Ok(n) = socket.read(&mut temp).await else {
                            return;
                        };
                        if n == 0 {
                            return;
                        }
                        buf.extend_from_slice(&temp[..n]);
                        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                            break pos;
                        }
                    };

                    let header_text = String::from_utf8_lossy(&buf[..header_end]).into_owned();
                    let mut lines = header_text.split("\r\n");
                    let request_line = lines.next().unwrap_or("GET / HTTP/1.1");
                    let mut req_parts = request_line.split_whitespace();
                    let method = req_parts.next().unwrap_or("GET").to_owned();
                    let path = req_parts.next().unwrap_or("/").to_owned();

                    let mut headers = HashMap::new();
                    let mut content_len = 0_usize;
                    for line in lines {
                        if let Some((k, v)) = line.split_once(':') {
                            let key = k.trim().to_ascii_lowercase();
                            let val = v.trim().to_owned();
                            if key == "content-length" {
                                content_len = val.parse::<usize>().unwrap_or(0);
                            }
                            headers.insert(key, val);
                        }
                    }

                    let body_start = header_end + 4;
                    while buf.len() < body_start + content_len {
                        let Ok(n) = socket.read(&mut temp).await else {
                            break;
                        };
                        if n == 0 {
                            break;
                        }
                        buf.extend_from_slice(&temp[..n]);
                    }
                    let body = String::from_utf8_lossy(
                        &buf[body_start..(body_start + content_len).min(buf.len())],
                    )
                    .into_owned();

                    let req = RecordedHttpRequest {
                        method,
                        path,
                        headers,
                        body,
                    };
                    recorded_ref.lock().unwrap().push(req.clone());

                    let resp = handler_ref(&req);
                    let reason = match resp.status {
                        200 => "OK",
                        401 => "Unauthorized",
                        403 => "Forbidden",
                        429 => "Too Many Requests",
                        _ => "Error",
                    };
                    let mut raw_resp = format!(
                        "HTTP/1.1 {} {reason}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n",
                        resp.status,
                        resp.body.len()
                    );
                    for (hk, hv) in resp.headers {
                        raw_resp.push_str(&format!("{hk}: {hv}\r\n"));
                    }
                    raw_resp.push_str("\r\n");
                    raw_resp.push_str(&resp.body);
                    let _ = socket.write_all(raw_resp.as_bytes()).await;
                    let _ = socket.shutdown().await;
                });
            }
        });

        (format!("http://127.0.0.1:{}", addr.port()), recorded)
    }

    #[tokio::test]
    async fn trade_client_search_guest_budget_cookie_401_429_and_chunked_fetch() {
        // 1. 搜索成功时提交 securable 加权查询并返回 searchId
        let (base_url, requests) = spawn_mock_http_server(|_req| MockHttpResponse {
            status: 200,
            headers: vec![
                (
                    "x-rate-limit-policy".into(),
                    "trade-search-request-limit".into(),
                ),
                ("x-rate-limit-rules".into(), "Ip".into()),
                ("x-rate-limit-ip".into(), "5:10:60".into()),
                ("x-rate-limit-ip-state".into(), "1:10:0".into()),
            ],
            body: r#"{"id":"abc123","complexity":7,"result":["i1","i2"],"total":2}"#.into(),
        })
        .await;

        let client = TradeClient::new(TradeClientOptions {
            realm: TradeRealm::Intl,
            poe_session_id: Some("mock-session-token".into()),
            base_url: Some(base_url),
            limiter: None,
        });
        // 确保 Debug 格式化绝不泄漏原始 POESESSID
        assert!(!format!("{client:?}").contains("mock-session-token"));

        let res = client.search("Standard", &sample_query()).await.unwrap();
        assert_eq!(res.search_id, "abc123");
        assert_eq!(res.ids, vec!["i1".to_owned(), "i2".to_owned()]);
        assert_eq!(res.complexity, Some(7));
        {
            let recorded = requests.lock().unwrap();
            assert_eq!(recorded[0].method, "POST");
            assert_eq!(recorded[0].path, "/search/poe2/Standard");
            assert_eq!(
                recorded[0].headers.get("cookie").map(String::as_str),
                Some("POESESSID=mock-session-token")
            );
            assert_eq!(
                recorded[0]
                    .headers
                    .get("x-requested-with")
                    .map(String::as_str),
                Some("XMLHttpRequest")
            );
            let body_json: Value = serde_json::from_str(&recorded[0].body).unwrap();
            assert_eq!(body_json["query"]["status"]["option"], "securable");
            assert_eq!(body_json["sort"]["price"], "asc");
        }
        assert_eq!(client.rate_limit_state().unwrap().rules[0].max_hits, 5);

        // 2. 游客超复杂度请求留在 L0，未向服务端发送任何 HTTP 请求
        let (guest_url, guest_reqs) = spawn_mock_http_server(|_req| MockHttpResponse {
            status: 200,
            headers: vec![],
            body: "{}".into(),
        })
        .await;
        let guest_client = TradeClient::new(TradeClientOptions {
            realm: TradeRealm::Intl,
            poe_session_id: None,
            base_url: Some(guest_url),
            limiter: None,
        });
        let guest_err = guest_client
            .search("Standard", &sample_query())
            .await
            .unwrap_err();
        assert!(guest_err.to_string().contains("超出 45"));
        assert!(guest_reqs.lock().unwrap().is_empty());
        let l0_url = guest_client.web_url("Standard", None, Some(&sample_query()));
        assert!(l0_url.starts_with("https://www.pathofexile.com/trade2/search/poe2/Standard?q="));

        // 3. 401 返回 TradeError::Unauthorized 且绝不回显 POESESSID
        let (unauth_url, _) = spawn_mock_http_server(|_req| MockHttpResponse {
            status: 401,
            headers: vec![],
            body: r#"{"error":{"code":8,"message":"Unauthorized"}}"#.into(),
        })
        .await;
        let unauth_client = TradeClient::new(TradeClientOptions {
            realm: TradeRealm::Cn,
            poe_session_id: Some("secret-session-value".into()),
            base_url: Some(unauth_url),
            limiter: None,
        });
        let unauth_err = unauth_client
            .search("永久", &sample_query())
            .await
            .unwrap_err();
        assert!(matches!(unauth_err, TradeError::Unauthorized(_)));
        assert!(!unauth_err.to_string().contains("secret-session-value"));

        // 4. 429 返回 TradeError::RateLimited 且第二次请求直接被本地限流拦截（不发网络请求）
        let (rl_url, rl_reqs) = spawn_mock_http_server(|_req| MockHttpResponse {
            status: 429,
            headers: vec![("retry-after".into(), "7".into())],
            body: "{}".into(),
        })
        .await;
        let rl_client = TradeClient::new(TradeClientOptions {
            realm: TradeRealm::Intl,
            poe_session_id: Some("mock-session".into()),
            base_url: Some(rl_url),
            limiter: None,
        });
        let rl_err1 = rl_client
            .search("Standard", &sample_query())
            .await
            .unwrap_err();
        assert_eq!(rl_err1, TradeError::RateLimited { retry_after_ms: 7_000 });
        let rl_err2 = rl_client
            .search("Standard", &sample_query())
            .await
            .unwrap_err();
        assert!(matches!(rl_err2, TradeError::RateLimited { .. }));
        assert_eq!(rl_reqs.lock().unwrap().len(), 1);

        // 5. fetch_listings 按 10 件分片并解析挂单价格与在线状态
        let (fetch_url, fetch_reqs) = spawn_mock_http_server(|req| {
            if req.path.starts_with("/fetch/") {
                MockHttpResponse {
                    status: 200,
                    headers: vec![],
                    body: r#"{"result":[{"id":"item-1","listing":{"price":{"amount":2,"currency":"divine"},"account":{"name":"seller","online":{"status":"online"}}},"item":{"name":"Ring","typeLine":"Gold Ring","rarity":"Rare"}}]}"#.into(),
                }
            } else {
                MockHttpResponse {
                    status: 200,
                    headers: vec![],
                    body: r#"{"id":"q1","result":[],"total":0}"#.into(),
                }
            }
        })
        .await;
        let fetch_client = TradeClient::new(TradeClientOptions {
            realm: TradeRealm::Intl,
            poe_session_id: Some("mock-session".into()),
            base_url: Some(fetch_url),
            limiter: None,
        });
        let ids: Vec<String> = (0..12).map(|i| format!("id-{i}")).collect();
        let listings = fetch_client.fetch_listings(&ids, "q1").await.unwrap();
        assert_eq!(listings.len(), 2);
        assert_eq!(listings[0].price.as_ref().unwrap().amount, 2.0);
        assert_eq!(listings[0].price.as_ref().unwrap().currency, "divine");
        assert!(listings[0].seller_online);
        assert_eq!(listings[0].seller_account.as_deref(), Some("seller"));
        {
            let recorded = fetch_reqs.lock().unwrap();
            assert_eq!(recorded.len(), 2);
            assert!(recorded[0].path.ends_with("?query=q1&realm=poe2"));
        }
    }

    #[test]
    fn normalize_and_mask_poe_session_id_and_stat_map_weights() {
        assert_eq!(
            normalize_poe_session_id(" abc123def456 ").as_deref(),
            Some("abc123def456")
        );
        assert_eq!(
            normalize_poe_session_id("foo=1; POESESSID=my_secret_9876; bar=2").as_deref(),
            Some("my_secret_9876")
        );
        assert_eq!(normalize_poe_session_id("bad value with space"), None);
        assert_eq!(mask_poe_session_id("abc123def456"), "ab****f456");
        assert_eq!(mask_poe_session_id("short"), "****");

        let built = build_weight_filters(
            &[
                WeightInput {
                    stat: "生命".into(),
                    gain_pct: 4.5,
                    strategy_bonus_pct: None,
                },
                WeightInput {
                    stat: "未收录属性".into(),
                    gain_pct: 3.0,
                    strategy_bonus_pct: None,
                },
            ],
            5,
            &BTreeMap::new(),
        );
        assert_eq!(built.used.len(), 1);
        assert_eq!(built.used[0].stat_id, "pseudo.pseudo_total_life");
        assert_eq!(built.used[0].weight_per_unit, 0.45);
        assert_eq!(built.skipped, vec!["未收录属性".to_owned()]);

        let query = build_trade_query(built.filters, Some(10.0), Some("Helmet"));
        let cat = &query
            .filters
            .as_ref()
            .unwrap()
            .type_filters
            .as_ref()
            .unwrap()
            .filters
            .category
            .option;
        assert_eq!(cat, "armour.helmet");
    }

    #[test]
    fn parse_cn_trade_cookie_supports_bare_header_bash_and_cmd_curl_and_redacts_debug() {
        use base64::engine::general_purpose::URL_SAFE_NO_PAD;
        use base64::Engine as _;
        use flate2::read::GzDecoder;
        use std::io::Read as _;

        // 1. Bash Copy as cURL with tracking cookies
        let bash_curl = "curl 'https://poe.game.qq.com/api/trade2/search/poe2/%E6%B0%B8%E4%B9%85' \\\n  -H 'accept: application/json' \\\n  -b '_ga=GA1.1.999; POESESSID=sess_secret_123456; pac_uid=0_abc; POETOKEN=eyJhbGciOiJIUzI1NiJ9.payload.sig; t_uid=xyz'";
        let parsed_bash = parse_cn_trade_cookie(bash_curl).expect("parse bash curl");
        assert_eq!(parsed_bash.poe_session_id, "sess_secret_123456");
        assert_eq!(
            parsed_bash.poe_token.as_deref(),
            Some("eyJhbGciOiJIUzI1NiJ9.payload.sig")
        );
        assert_eq!(
            parsed_bash.cookie_header_value(),
            "POESESSID=sess_secret_123456; POETOKEN=eyJhbGciOiJIUzI1NiJ9.payload.sig"
        );
        // Redacted Debug never leaks raw POESESSID or POETOKEN
        let dbg = format!("{parsed_bash:?}");
        assert!(!dbg.contains("sess_secret_123456"));
        assert!(!dbg.contains("eyJhbGciOiJIUzI1NiJ9.payload.sig"));

        // 2. Windows cmd Copy as cURL (`^"` escapes)
        let cmd_curl = "curl ^\"https://poe.game.qq.com/api/trade2/search/poe2^\" -H ^\"cookie: pgv_pvid=111^; POESESSID=win_cmd_sess_998877^; POETOKEN=win_tok_665544^\"";
        let parsed_cmd = parse_cn_trade_cookie(cmd_curl).expect("parse cmd curl");
        assert_eq!(parsed_cmd.poe_session_id, "win_cmd_sess_998877");
        assert_eq!(parsed_cmd.poe_token.as_deref(), Some("win_tok_665544"));

        // 3. Bare POESESSID backward compatibility
        let bare = parse_cn_trade_cookie("  bare_sess_abcdef  ").expect("parse bare");
        assert_eq!(bare.poe_session_id, "bare_sess_abcdef");
        assert_eq!(bare.poe_token, None);

        // 4. Invalid / missing POESESSID rejected
        assert!(parse_cn_trade_cookie("curl https://example.com -H 'cookie: _ga=123'").is_none());

        // 5. cn_raw_search_url produces valid gzip+base64url H4sI... code forcing securable
        let raw_url = cn_raw_search_url(
            "瓦尔克拉斯征服者",
            &serde_json::json!({
                "type": "金光戒指",
                "stats": [{ "type": "and", "filters": [] }]
            }),
        )
        .expect("cn_raw_search_url");
        let code = raw_url.rsplit('/').next().expect("code segment");
        assert!(code.starts_with("H4sI"));
        let compressed = URL_SAFE_NO_PAD.decode(code).expect("decode base64url");
        let mut decoder = GzDecoder::new(&compressed[..]);
        let mut json_str = String::new();
        decoder.read_to_string(&mut json_str).expect("gunzip");
        let decoded: Value = serde_json::from_str(&json_str).expect("parse json");
        assert_eq!(decoded["status"]["option"], "securable");
        assert_eq!(decoded["type"], "金光戒指");
    }
}
