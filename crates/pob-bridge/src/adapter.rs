use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;

use poe2_contracts::{error_catalog, ErrorCode};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::Mutex;

use crate::detect::{detect_pob_runtime, DetectOptions};
use crate::errors::PobEngineError;
use crate::protocol::{
    parse_diff_item, parse_panel, parse_stat_weights, PingResult, RpcEnvelope, RpcRequest,
    WarmupResult,
};
use crate::types::{
    CalcStatsRequest, CalcStatsResult, DiffItemRequest, DiffItemResult, PobEngineStatus,
    StatWeightsRequest, StatWeightsResult,
};

pub const DEFAULT_REQUEST_TIMEOUT_MS: u64 = 6_000;
pub const DEFAULT_STAT_WEIGHTS_TIMEOUT_MS: u64 = 15_000;
pub const WARMUP_TIMEOUT_MS: u64 = 20_000;
const MAX_LINE_BYTES: usize = 4_000_000;
const RESULT_CACHE_SIZE: usize = 64;

struct BoundedCache<T> {
    entries: VecDeque<(String, T)>,
}

impl<T: Clone> BoundedCache<T> {
    fn new() -> Self {
        Self {
            entries: VecDeque::with_capacity(RESULT_CACHE_SIZE),
        }
    }

    fn get(&mut self, key: &str) -> Option<T> {
        let pos = self.entries.iter().position(|(k, _)| k == key)?;
        let pair = self.entries.remove(pos)?;
        let value = pair.1.clone();
        self.entries.push_back(pair);
        Some(value)
    }

    fn insert(&mut self, key: String, value: T) {
        if let Some(pos) = self.entries.iter().position(|(k, _)| k == &key) {
            self.entries.remove(pos);
        }
        self.entries.push_back((key, value));
        while self.entries.len() > RESULT_CACHE_SIZE {
            self.entries.pop_front();
        }
    }

    fn clear(&mut self) {
        self.entries.clear();
    }
}

fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

fn map_known_engine_code(raw: &str) -> ErrorCode {
    match raw {
        "ENGINE_UNAVAILABLE" => ErrorCode::EngineUnavailable,
        "POB_PARSE_FAILED" => ErrorCode::PobParseFailed,
        "BUILD_NOT_FOUND" => ErrorCode::BuildNotFound,
        "INVALID_INPUT" => ErrorCode::InvalidInput,
        "UNSUPPORTED_OPERATION" => ErrorCode::UnsupportedOperation,
        "ENGINE_RESTARTED" => ErrorCode::EngineRestarted,
        _ => ErrorCode::EngineUnavailable,
    }
}

#[derive(Debug, Clone)]
pub struct PobProcessOptions {
    pub command: PathBuf,
    pub bridge_script: PathBuf,
    pub pob_dir: Option<PathBuf>,
    pub cwd: Option<PathBuf>,
    pub env: HashMap<String, String>,
    pub request_timeout_ms: u64,
    pub stat_weights_timeout_ms: u64,
}

impl PobProcessOptions {
    pub fn new(command: impl Into<PathBuf>, bridge_script: impl Into<PathBuf>) -> Self {
        Self {
            command: command.into(),
            bridge_script: bridge_script.into(),
            pob_dir: None,
            cwd: None,
            env: HashMap::new(),
            request_timeout_ms: DEFAULT_REQUEST_TIMEOUT_MS,
            stat_weights_timeout_ms: DEFAULT_STAT_WEIGHTS_TIMEOUT_MS,
        }
    }
}

struct ChildSession {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

struct EngineInner {
    session: Option<ChildSession>,
    next_id: u64,
    version: Option<String>,
    pinged: bool,
    restarts: u64,
    disposed: bool,
    stats_cache: BoundedCache<CalcStatsResult>,
    diff_cache: BoundedCache<DiffItemResult>,
}

impl EngineInner {
    fn new() -> Self {
        Self {
            session: None,
            next_id: 1,
            version: None,
            pinged: false,
            restarts: 0,
            disposed: false,
            stats_cache: BoundedCache::new(),
            diff_cache: BoundedCache::new(),
        }
    }

    fn clear_caches(&mut self) {
        self.stats_cache.clear();
        self.diff_cache.clear();
    }

    async fn kill_session(&mut self, count_restart: bool) {
        self.pinged = false;
        self.version = None;
        self.clear_caches();
        if let Some(mut session) = self.session.take() {
            let _ = session.child.kill().await;
            let _ = session.child.wait().await;
            if count_restart {
                self.restarts += 1;
            }
        } else if count_restart {
            self.restarts += 1;
        }
    }

    fn spawn_session(&mut self, options: &PobProcessOptions) -> Result<(), PobEngineError> {
        if self.disposed {
            return Err(PobEngineError::engine_unavailable("PoB2 引擎适配器已释放"));
        }
        if self.session.is_some() {
            return Ok(());
        }

        let strip_verbatim = |path: PathBuf| -> PathBuf {
            #[cfg(windows)]
            {
                let raw = path.to_string_lossy();
                if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
                    return PathBuf::from(format!(r"\\{rest}"));
                }
                if let Some(rest) = raw.strip_prefix(r"\\?\") {
                    return PathBuf::from(rest);
                }
            }
            path
        };

        let mut cmd = Command::new(&options.command);
        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        cmd.arg(&options.bridge_script)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        if let Some(cwd) = &options.cwd {
            cmd.current_dir(strip_verbatim(cwd.clone()));
        }
        for (key, value) in &options.env {
            cmd.env(key, value);
        }
        if let Some(pob_dir) = &options.pob_dir {
            let resolved = std::fs::canonicalize(pob_dir).unwrap_or_else(|_| pob_dir.clone());
            cmd.env("POE2_POB_DIR", strip_verbatim(resolved));
        }
        // 严禁把个人会话凭证暴露给 LuaJIT 子进程
        cmd.env_remove("POE2_CN_POESESSID")
            .env_remove("POB2_POESESSID")
            .env_remove("POE2_TW_POESESSID");

        let mut child = cmd.spawn().map_err(|err| {
            PobEngineError::engine_unavailable(format!("无法启动 PoB2 引擎进程：{err}"))
        })?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| PobEngineError::engine_unavailable("无法获取 PoB2 引擎 stdin"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| PobEngineError::engine_unavailable("无法获取 PoB2 引擎 stdout"))?;
        if let Some(mut stderr) = child.stderr.take() {
            // 引擎诊断日志统一静默排空，避免阻塞管道、打印本机路径或污染 stdout JSON-RPC
            tokio::spawn(async move {
                let _ = tokio::io::copy(&mut stderr, &mut tokio::io::sink()).await;
            });
        }

        self.session = Some(ChildSession {
            child,
            stdin,
            stdout: BufReader::new(stdout),
        });
        Ok(())
    }

    async fn request_raw<P: Serialize>(
        &mut self,
        options: &PobProcessOptions,
        method: &str,
        params: P,
        timeout_ms: u64,
    ) -> Result<Value, PobEngineError> {
        self.spawn_session(options)?;
        let id = self.next_id;
        self.next_id += 1;

        let mut payload = serde_json::to_vec(&RpcRequest { id, method, params })
            .map_err(|err| PobEngineError::engine_protocol(err.to_string()))?;
        payload.push(b'\n');

        let session = self
            .session
            .as_mut()
            .ok_or_else(|| PobEngineError::engine_unavailable("PoB2 引擎进程未就绪"))?;

        if let Err(err) = session.stdin.write_all(&payload).await {
            self.kill_session(true).await;
            return Err(PobEngineError::engine_restarted(format!(
                "写入引擎 stdin 失败：{err}"
            )));
        }
        if let Err(err) = session.stdin.flush().await {
            self.kill_session(true).await;
            return Err(PobEngineError::engine_restarted(format!(
                "刷新引擎 stdin 失败：{err}"
            )));
        }

        let timeout_dur = Duration::from_millis(timeout_ms);
        let read_outcome = tokio::time::timeout(timeout_dur, async {
            loop {
                let mut line = Vec::new();
                let bytes_read = session.stdout.read_until(b'\n', &mut line).await?;
                if bytes_read == 0 {
                    return Ok::<Option<Vec<u8>>, std::io::Error>(None);
                }
                if line.len() > MAX_LINE_BYTES {
                    return Ok(Some(line));
                }
                let trimmed_empty = line.iter().all(|b| b.is_ascii_whitespace());
                if !trimmed_empty {
                    return Ok(Some(line));
                }
            }
        })
        .await;

        let raw_line = match read_outcome {
            Err(_) => {
                self.kill_session(true).await;
                return Err(PobEngineError::engine_restarted(format!(
                    "引擎请求 {method} 超时（{timeout_ms}ms），已熔断并重启"
                )));
            }
            Ok(Err(io_err)) => {
                self.kill_session(true).await;
                return Err(PobEngineError::engine_restarted(format!(
                    "读取引擎输出失败：{io_err}"
                )));
            }
            Ok(Ok(None)) => {
                self.kill_session(true).await;
                return Err(PobEngineError::engine_restarted(
                    "PoB2 引擎子进程意外退出，已清理待重启",
                ));
            }
            Ok(Ok(Some(bytes))) => bytes,
        };

        if raw_line.len() > MAX_LINE_BYTES {
            self.kill_session(false).await;
            return Err(PobEngineError::engine_protocol(
                "stdout 缓冲超过上限，疑似引擎输出异常",
            ));
        }

        let line_str = std::str::from_utf8(&raw_line)
            .map_err(|_| PobEngineError::engine_protocol("引擎输出非 UTF-8 文本"))?
            .trim();

        let parsed_val: Value = match serde_json::from_str(line_str) {
            Ok(val) => val,
            Err(_) => {
                self.kill_session(false).await;
                return Err(PobEngineError::engine_protocol("引擎返回了非 JSON 行"));
            }
        };

        let envelope: RpcEnvelope = match serde_json::from_value(parsed_val) {
            Ok(env) => env,
            Err(_) => {
                self.kill_session(false).await;
                return Err(PobEngineError::engine_protocol("引擎 JSON-RPC 信封结构非法"));
            }
        };

        if envelope.id.as_u64() != Some(id) {
            self.kill_session(false).await;
            return Err(PobEngineError::engine_protocol("引擎响应 ID 与请求不匹配"));
        }

        if envelope.ok {
            if let Some(result) = envelope.result {
                return Ok(result);
            }
        } else if let Some(err_payload) = envelope.error {
            let code = map_known_engine_code(&err_payload.code);
            return Err(PobEngineError::new(
                code,
                format!("引擎错误（{}）：{}", err_payload.code, err_payload.message),
                error_catalog(code).retryable,
            ));
        }

        Err(PobEngineError::engine_protocol(
            "引擎响应缺少 result 或 error 字段",
        ))
    }

    async fn ensure_started(&mut self, options: &PobProcessOptions) -> Result<(), PobEngineError> {
        if self.disposed {
            return Err(PobEngineError::engine_unavailable("PoB2 引擎适配器已释放"));
        }
        if self.pinged && self.session.is_some() {
            return Ok(());
        }

        let ping_raw = self
            .request_raw(options, "ping", json!({}), options.request_timeout_ms)
            .await?;
        let ping: PingResult = serde_json::from_value(ping_raw)
            .map_err(|err| PobEngineError::engine_protocol(err.to_string()))?;
        self.version = ping.version;

        let warmup_raw = self
            .request_raw(options, "warmup", json!({}), WARMUP_TIMEOUT_MS)
            .await?;
        let warmup: WarmupResult = serde_json::from_value(warmup_raw)
            .map_err(|err| PobEngineError::engine_protocol(err.to_string()))?;
        if !warmup.ready {
            self.kill_session(false).await;
            return Err(PobEngineError::engine_unavailable("PoB2 引擎预热失败"));
        }
        if warmup.version.is_some() {
            self.version = warmup.version;
        }
        self.pinged = true;
        Ok(())
    }
}

/// 常驻 LuaJIT + `headless_bridge.lua` 子进程适配器。
/// - 按行分隔 JSON-RPC；内置单飞锁与 LRU 结果缓存；
/// - 超时或崩溃立即熔断、清理并返回 `ENGINE_RESTARTED`，下次请求自动拉起干净实例；
/// - 严禁把引擎 `stderr` 日志写入 `stdout` 或 `ToolResult`。
pub struct LuaJitPobAdapter {
    options: PobProcessOptions,
    inner: Mutex<EngineInner>,
}

impl LuaJitPobAdapter {
    pub fn new(options: PobProcessOptions) -> Self {
        Self {
            options,
            inner: Mutex::new(EngineInner::new()),
        }
    }

    pub async fn get_status(&self) -> PobEngineStatus {
        let mut inner = self.inner.lock().await;
        if !inner.disposed && !inner.pinged {
            let _ = inner.ensure_started(&self.options).await;
        }
        PobEngineStatus {
            running: inner.session.is_some(),
            version: inner.version.clone(),
            restarts: inner.restarts,
        }
    }

    pub async fn calc_stats(
        &self,
        request: &CalcStatsRequest,
    ) -> Result<CalcStatsResult, PobEngineError> {
        let mut inner = self.inner.lock().await;
        inner.ensure_started(&self.options).await?;

        let cache_key = serde_json::to_string(&json!([
            sha256_hex(&request.build_xml),
            request.preset,
            request.map_mods.as_deref().unwrap_or(&[]),
        ]))
        .unwrap_or_default();

        if let Some(cached) = inner.stats_cache.get(&cache_key) {
            return Ok(cached);
        }

        let params = match &request.map_mods {
            Some(mods) => json!({
                "xml": request.build_xml,
                "preset": request.preset,
                "mapMods": mods,
            }),
            None => json!({
                "xml": request.build_xml,
                "preset": request.preset,
            }),
        };

        let raw = inner
            .request_raw(
                &self.options,
                "calc_stats",
                params,
                self.options.request_timeout_ms,
            )
            .await?;
        let parsed = parse_panel(raw)?;
        inner.stats_cache.insert(cache_key, parsed.clone());
        Ok(parsed)
    }

    pub async fn diff_item(
        &self,
        request: &DiffItemRequest,
    ) -> Result<DiffItemResult, PobEngineError> {
        let mut inner = self.inner.lock().await;
        inner.ensure_started(&self.options).await?;

        let cache_key = serde_json::to_string(&json!([
            sha256_hex(&request.build_xml),
            request.preset,
            request.slot,
            request.item_text,
        ]))
        .unwrap_or_default();

        if let Some(cached) = inner.diff_cache.get(&cache_key) {
            return Ok(cached);
        }

        let params = json!({
            "xml": request.build_xml,
            "slot": request.slot,
            "itemText": request.item_text,
            "preset": request.preset,
        });

        let raw = inner
            .request_raw(
                &self.options,
                "diff_item",
                params,
                self.options.request_timeout_ms,
            )
            .await?;
        let parsed = parse_diff_item(raw)?;
        inner.diff_cache.insert(cache_key, parsed.clone());
        Ok(parsed)
    }

    pub async fn calc_stat_weights(
        &self,
        request: &StatWeightsRequest,
    ) -> Result<StatWeightsResult, PobEngineError> {
        let mut inner = self.inner.lock().await;
        inner.ensure_started(&self.options).await?;

        let params = json!({
            "xml": request.build_xml,
            "metric": request.metric,
        });

        let raw = inner
            .request_raw(
                &self.options,
                "stat_weights",
                params,
                self.options.stat_weights_timeout_ms,
            )
            .await?;
        parse_stat_weights(raw)
    }

    pub async fn dispose(&self) {
        let mut inner = self.inner.lock().await;
        inner.disposed = true;
        inner.kill_session(false).await;
    }
}

/// 生产默认工厂：仅在真实 `luajit` + PoB2 数据目录 + 桥接脚本三者齐备时创建适配器。
/// 任何缺项一律返回 `None`，由上层诚实返回 `ENGINE_UNAVAILABLE`，绝不用 Mock 冒充。
pub fn create_pob_engine_from_runtime(options: &DetectOptions) -> Option<LuaJitPobAdapter> {
    let detection = detect_pob_runtime(options);
    if !detection.engine_ready {
        return None;
    }
    let luajit = detection.luajit_path?;
    let pob_dir = detection.pob_dir?;
    let bridge_script = detection.bridge_script?;
    let mut proc_opts = PobProcessOptions::new(luajit, bridge_script);
    proc_opts.cwd = Some(pob_dir.join("src"));
    proc_opts.pob_dir = Some(pob_dir);
    Some(LuaJitPobAdapter::new(proc_opts))
}
