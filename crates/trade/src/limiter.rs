use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use poe2_contracts::{TradeRateLimitRuleState, TradeRateLimitState};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Rule {
    max_hits: u32,
    window_seconds: u32,
    penalty_seconds: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct ServerState {
    hits: u32,
    window_seconds: u32,
    penalty_seconds: u32,
}

fn parse_rule_list(value: Option<&str>) -> Vec<Rule> {
    let Some(raw) = value else {
        return Vec::new();
    };
    let mut rules = Vec::new();
    for part in raw.split(',') {
        let mut iter = part.trim().split(':');
        let (Some(a), Some(b), Some(c)) = (iter.next(), iter.next(), iter.next()) else {
            continue;
        };
        if let (Ok(max_hits), Ok(window_seconds), Ok(penalty_seconds)) = (
            a.trim().parse::<u32>(),
            b.trim().parse::<u32>(),
            c.trim().parse::<u32>(),
        ) {
            if max_hits > 0 && window_seconds > 0 {
                rules.push(Rule {
                    max_hits,
                    window_seconds,
                    penalty_seconds,
                });
            }
        }
    }
    rules
}

fn parse_state_list(value: Option<&str>) -> Vec<ServerState> {
    let Some(raw) = value else {
        return Vec::new();
    };
    let mut states = Vec::new();
    for part in raw.split(',') {
        let mut iter = part.trim().split(':');
        let (Some(a), Some(b), Some(c)) = (iter.next(), iter.next(), iter.next()) else {
            continue;
        };
        if let (Ok(hits), Ok(window_seconds), Ok(penalty_seconds)) = (
            a.trim().parse::<u32>(),
            b.trim().parse::<u32>(),
            c.trim().parse::<u32>(),
        ) {
            states.push(ServerState {
                hits,
                window_seconds,
                penalty_seconds,
            });
        }
    }
    states
}

pub fn retry_after_ms(value: Option<&str>, _now_ms: i64) -> u64 {
    let Some(trimmed) = value.map(str::trim).filter(|s| !s.is_empty()) else {
        return 5_000;
    };
    if let Ok(seconds) = trimmed.parse::<f64>() {
        if seconds.is_finite() {
            let ms = (seconds * 1_000.0).ceil();
            return if ms <= 1_000.0 { 1_000 } else { ms as u64 };
        }
    }
    5_000
}

fn default_now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Howard Hinnant civil-from-days UTC ISO-8601 formatter (zero external chrono dependency).
pub fn format_utc_iso_millis(epoch_ms: i64) -> String {
    let total_secs = epoch_ms.div_euclid(1_000);
    let millis = epoch_ms.rem_euclid(1_000);
    let days = total_secs.div_euclid(86_400);
    let sod = total_secs.rem_euclid(86_400);

    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };

    let hour = sod / 3_600;
    let minute = (sod % 3_600) / 60;
    let second = sod % 60;

    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AcquireResult {
    pub allowed: bool,
    pub retry_after_ms: u64,
}

#[derive(Default)]
struct LimiterInner {
    rules: Vec<Rule>,
    server_states: Vec<ServerState>,
    policy: Option<String>,
    hits: Vec<i64>,
    blocked_until_ms: i64,
    updated_at_ms: Option<i64>,
}

impl LimiterInner {
    fn wait_ms(&self, now: i64) -> u64 {
        let mut wait: i64 = (self.blocked_until_ms - now).max(0);
        let updated_base = self.updated_at_ms.unwrap_or(now);
        for state in &self.server_states {
            if state.penalty_seconds > 0 {
                let penalty_wait = updated_base + i64::from(state.penalty_seconds) * 1_000 - now;
                wait = wait.max(penalty_wait);
            }
        }
        for rule in &self.rules {
            let rw = self.rule_wait_ms(*rule, now) as i64;
            wait = wait.max(rw);
        }
        wait.max(0) as u64
    }

    fn rule_wait_ms(&self, rule: Rule, now: i64) -> u64 {
        let window_ms = i64::from(rule.window_seconds) * 1_000;
        let mut in_window: Vec<i64> = self
            .hits
            .iter()
            .copied()
            .filter(|&hit| now - hit < window_ms)
            .collect();
        in_window.sort_unstable();

        let updated_base = self.updated_at_ms.unwrap_or(now);
        let server_hits = self
            .server_states
            .iter()
            .filter(|state| {
                state.window_seconds == rule.window_seconds && now - updated_base < window_ms
            })
            .map(|state| state.hits as usize)
            .max()
            .unwrap_or(0);

        let projected = in_window.len().max(server_hits) + 1;
        let safe_limit = ((f64::from(rule.max_hits) * 0.8).ceil() as usize).max(1);
        if projected <= safe_limit {
            return 0;
        }
        let excess = projected - safe_limit;
        let pivot = in_window
            .get(excess - 1)
            .copied()
            .or_else(|| in_window.first().copied())
            .or(self.updated_at_ms)
            .unwrap_or(now);
        (pivot + window_ms - now).max(0) as u64
    }

    fn prune(&mut self, now: i64) {
        let max_rule_ms = self
            .rules
            .iter()
            .map(|r| i64::from(r.window_seconds) * 1_000)
            .max()
            .unwrap_or(0);
        let max_state_ms = self
            .server_states
            .iter()
            .map(|s| i64::from(s.window_seconds) * 1_000)
            .max()
            .unwrap_or(0);
        let max_window_ms = 60_000_i64.max(max_rule_ms).max(max_state_ms);
        self.hits.retain(|&hit| now - hit < max_window_ms);
        if self.hits.len() > 500 {
            let drain_count = self.hits.len() - 500;
            self.hits.drain(0..drain_count);
        }
    }
}

type NowFn = Arc<dyn Fn() -> i64 + Send + Sync>;
type ClockFn = Arc<dyn Fn() -> String + Send + Sync>;

/// 集中式市集限流器：严格解析官方 `X-Rate-Limit-*` 响应头与 429 `Retry-After`。
/// 绝不允许调用方绕过——`TradeClient` 每次请求前必须经过 `acquire()`。
#[derive(Clone)]
pub struct TradeRateLimiter {
    inner: Arc<Mutex<LimiterInner>>,
    now: NowFn,
    clock: ClockFn,
}

impl std::fmt::Debug for TradeRateLimiter {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TradeRateLimiter")
            .field("snapshot", &self.snapshot())
            .finish()
    }
}

impl Default for TradeRateLimiter {
    fn default() -> Self {
        Self::new()
    }
}

impl TradeRateLimiter {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(LimiterInner::default())),
            now: Arc::new(default_now_ms),
            clock: Arc::new(|| format_utc_iso_millis(default_now_ms())),
        }
    }

    pub fn with_clock<N, C>(now: N, clock: C) -> Self
    where
        N: Fn() -> i64 + Send + Sync + 'static,
        C: Fn() -> String + Send + Sync + 'static,
    {
        Self {
            inner: Arc::new(Mutex::new(LimiterInner::default())),
            now: Arc::new(now),
            clock: Arc::new(clock),
        }
    }

    pub fn acquire(&self) -> AcquireResult {
        let now = (self.now)();
        let mut inner = self.inner.lock().expect("limiter mutex poisoned");
        let wait_ms = inner.wait_ms(now);
        if wait_ms > 0 {
            return AcquireResult {
                allowed: false,
                retry_after_ms: wait_ms,
            };
        }
        inner.hits.push(now);
        inner.prune(now);
        AcquireResult {
            allowed: true,
            retry_after_ms: 0,
        }
    }

    /// 每次响应后调用，吸收限流规则、服务端计数与 429 退避。`headers` 键按小写匹配。
    pub fn update_from_headers(&self, headers: &HashMap<String, String>, status: u16) {
        let now = (self.now)();
        let mut inner = self.inner.lock().expect("limiter mutex poisoned");

        let get_ci = |target: &str| -> Option<&str> {
            headers
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case(target))
                .map(|(_, v)| v.as_str())
        };

        if let Some(policy) = get_ci("x-rate-limit-policy") {
            inner.policy = Some(policy.to_owned());
        }

        let rule_names: Vec<String> = get_ci("x-rate-limit-rules")
            .unwrap_or("ip")
            .split(',')
            .map(|name| name.trim().to_ascii_lowercase())
            .filter(|name| !name.is_empty())
            .collect();

        let mut rules = Vec::new();
        let mut states = Vec::new();
        for name in &rule_names {
            let rule_hdr = format!("x-rate-limit-{name}");
            let state_hdr = format!("x-rate-limit-{name}-state");
            rules.extend(parse_rule_list(get_ci(&rule_hdr)));
            states.extend(parse_state_list(get_ci(&state_hdr)));
        }
        if !rules.is_empty() {
            inner.rules = rules;
        }
        if !states.is_empty() {
            inner.server_states = states;
        }
        if status == 429 {
            let backoff_ms = retry_after_ms(get_ci("retry-after"), now);
            inner.blocked_until_ms = inner.blocked_until_ms.max(now + backoff_ms as i64);
        }
        inner.updated_at_ms = Some(now);
        inner.prune(now);
    }

    pub fn update_from_reqwest_headers(&self, headers: &reqwest::header::HeaderMap, status: u16) {
        let mut map = HashMap::with_capacity(headers.len());
        for (name, value) in headers {
            if let Ok(text) = value.to_str() {
                map.insert(name.as_str().to_ascii_lowercase(), text.to_owned());
            }
        }
        self.update_from_headers(&map, status);
    }

    pub fn block_for(&self, milliseconds: u64) {
        let now = (self.now)();
        let mut inner = self.inner.lock().expect("limiter mutex poisoned");
        inner.blocked_until_ms = inner.blocked_until_ms.max(now + milliseconds as i64);
    }

    pub fn snapshot(&self) -> Option<TradeRateLimitState> {
        let now = (self.now)();
        let inner = self.inner.lock().expect("limiter mutex poisoned");
        inner.updated_at_ms?;

        let rules = inner
            .rules
            .iter()
            .map(|rule| {
                let window_ms = i64::from(rule.window_seconds) * 1_000;
                let hits_in_window = inner
                    .hits
                    .iter()
                    .filter(|&&hit| now - hit < window_ms)
                    .count() as u32;
                TradeRateLimitRuleState {
                    max_hits: rule.max_hits,
                    window_seconds: rule.window_seconds,
                    penalty_seconds: rule.penalty_seconds,
                    hits_in_window,
                    wait_ms: inner.rule_wait_ms(*rule, now),
                }
            })
            .collect();

        Some(TradeRateLimitState {
            policy: inner.policy.clone(),
            rules,
            retry_after_ms: inner.wait_ms(now),
            updated_at: Some((self.clock)()),
        })
    }
}
