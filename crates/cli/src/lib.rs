pub mod setup;

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use clap::{Args, Parser, Subcommand};
use poe2_contracts::{
    err_result, ok_result, AgentActivityHttpInput, AgentActivityReceipt, ErrorCode, ToolError,
    ToolMetaInput, ToolMetaSource, ToolResult, AGENT_ACTIVITY_PATH,
};
use poe2_core::util::epoch_millis_now;
use poe2_core::{
    create_poe2_core_service, default_data_dir, read_daemon_location, CoreServiceOptions,
    Poe2CoreService, DEFAULT_RELEASE_REPOSITORY,
};
use poe2_daemon::{
    start_daemon, DaemonOptions, DesktopUpdateConfig, DEFAULT_DAEMON_PORT, LOOPBACK_HOST,
};
use poe2_mcp::validation::{
    invalid_input_result, parse_agent_activity_http_input, parse_build_delete_input,
    parse_build_export_input, parse_build_import_input, parse_build_inspect_input,
    parse_build_save_input, parse_build_select_input, parse_clipboard_parse_text_input,
    parse_clipboard_read_latest_input, parse_item_share_input, parse_ninja_analyze_meta_input,
    parse_ninja_import_har_input, parse_plan_create_input, parse_plan_export_html_input,
    parse_plan_get_input, parse_plan_list_input, parse_sim_calc_stats_input,
    parse_sim_diagnose_defense_input, parse_sim_diff_item_input, parse_sim_diff_tree_input,
    parse_sim_stat_weights_input, parse_trade_build_weighted_query_input,
    parse_trade_item_link_input, parse_trade_lookup_stats_input,
    parse_trade_search_and_rank_input, parse_trade_search_items_input,
};
use poe2_mcp::{start_stdio_server, StdioServerOptions, DEFAULT_DAEMON_URL};
use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::setup::setup_skills;

pub trait CliIo {
    fn out(&mut self, text: &str);
    fn err(&mut self, text: &str);
}

pub struct StdIo;

impl CliIo for StdIo {
    fn out(&mut self, text: &str) {
        println!("{text}");
    }

    fn err(&mut self, text: &str) {
        eprintln!("{text}");
    }
}

#[derive(Default)]
pub struct RunCliOptions {
    pub service: Option<Arc<Poe2CoreService>>,
    pub data_dir: Option<PathBuf>,
    pub home_dir: Option<PathBuf>,
    pub skill_source_dir: Option<PathBuf>,
}

#[derive(Debug)]
struct UsageError(String);

#[derive(Debug, Parser)]
#[command(
    name = "poe2",
    version,
    about = "PoE2 Copilot Agent-First 单二进制入口 (realm: cn | CLI / Daemon / MCP)"
)]
struct CliRoot {
    /// 输出纯 ToolResult<T> JSON 到 stdout（不混入任何人类可读日志）
    #[arg(long, global = true)]
    json: bool,

    /// 覆盖本地数据目录（默认平台标准 userData 目录）
    #[arg(long, global = true)]
    data_dir: Option<PathBuf>,

    #[command(subcommand)]
    command: Option<TopCommand>,
}

#[derive(Debug, Subcommand)]
enum TopCommand {
    /// 安装全局 Agent Skill 到 ~/.agents / ~/.claude / ~/.codex / ~/.gemini
    Setup {
        #[arg(long)]
        global: bool,
    },
    /// 系统状态与运行环境体检
    System {
        #[command(subcommand)]
        action: SystemAction,
    },
    /// poe.ninja HAR 离线天梯解析与生态统计
    Ninja {
        #[command(subcommand)]
        action: NinjaAction,
    },
    /// AI 活动上报（推送至本机守护进程）
    Agent {
        #[command(subcommand)]
        action: AgentAction,
    },
    /// 构筑导入、保存、导出、切换、删除与分区检视
    Build {
        #[command(subcommand)]
        action: BuildAction,
    },
    /// 国服剪贴板读取与物品解析
    Clipboard {
        #[command(subcommand)]
        action: ClipboardAction,
    },
    /// Headless PoB2 数值计算、防御诊断、词缀权重与对比模拟
    Sim {
        #[command(subcommand)]
        action: SimAction,
    },
    /// 单件物品分享码（POE2I1-）编码与解码
    Item {
        #[command(subcommand)]
        action: ItemAction,
    },
    /// 国服市集直达链接生成、词缀查表、低价淘漏与候选离线模拟重排
    Trade {
        #[command(subcommand)]
        action: TradeAction,
    },
    /// 持久化换装方案（创建、列表、详情与 1:1 离线 HTML 工作台导出）
    Plan {
        #[command(subcommand)]
        action: PlanAction,
    },
    /// 启动本地 HTTP + WebSocket + Streamable HTTP /mcp 守护服务
    Daemon {
        #[arg(long)]
        port: Option<u16>,
        #[arg(long)]
        host: Option<String>,
        #[arg(long)]
        web_dist: Option<PathBuf>,
        #[arg(long)]
        cloud_web: bool,
    },
    /// 启动 stdio MCP Server（stdout 仅输出纯 JSON-RPC 2.0 帧）
    Mcp,
}

#[derive(Debug, Subcommand)]
enum SystemAction {
    Status,
    Doctor,
}

#[derive(Debug, Subcommand)]
enum NinjaAction {
    ImportHar {
        #[arg(long)]
        file: String,
        #[arg(long)]
        offset: Option<usize>,
        #[arg(long)]
        limit: Option<usize>,
    },
    AnalyzeMeta {
        #[arg(long)]
        file: String,
        #[arg(long)]
        search: String,
        #[arg(long)]
        section: Option<String>,
        #[arg(long)]
        top: Option<usize>,
        #[arg(long)]
        offset: Option<usize>,
    },
}

#[derive(Debug, Subcommand)]
enum AgentAction {
    ActivityReport {
        #[arg(long)]
        file: String,
    },
}

#[derive(Debug, Args)]
struct BuildImportArgs {
    #[arg(long)]
    code: Option<String>,
    #[arg(long)]
    file: Option<String>,
    #[arg(long)]
    wegame_file: Option<String>,
    #[arg(long)]
    wegame_json: Option<String>,
    #[arg(long)]
    wegame_share: Option<String>,
    #[arg(long)]
    poe_ninja_url: Option<String>,
    #[arg(long)]
    poe_ninja_file: Option<String>,
    #[arg(long)]
    poe_ninja_json: Option<String>,
    #[arg(long)]
    bundle_file: Option<String>,
    #[arg(long)]
    share_code: Option<String>,
    #[arg(long)]
    share_code_file: Option<String>,
    #[arg(long)]
    character: Option<String>,
    #[arg(long)]
    alias: Option<String>,
}

#[derive(Debug, Subcommand)]
enum BuildAction {
    Import(Box<BuildImportArgs>),
    Save {
        #[arg(long)]
        file: String,
    },
    Export {
        #[arg(long)]
        build: String,
        #[arg(long)]
        full: bool,
        #[arg(long)]
        share: bool,
    },
    Player {
        #[arg(long)]
        build: Option<String>,
        #[arg(long)]
        clear: bool,
    },
    Select {
        #[arg(long)]
        build: Option<String>,
        #[arg(long)]
        clear: bool,
    },
    Delete {
        #[arg(long)]
        build: String,
        #[arg(long)]
        confirm: bool,
    },
    List,
    Inspect {
        #[arg(long)]
        build: String,
        #[arg(long)]
        section: Option<String>,
        #[arg(long)]
        slot: Option<String>,
    },
}

#[derive(Debug, Subcommand)]
enum ClipboardAction {
    Parse {
        #[arg(long)]
        text: Option<String>,
        #[arg(long)]
        file: Option<String>,
    },
    Read {
        #[arg(long)]
        raw: bool,
    },
}

#[derive(Debug, Subcommand)]
enum SimAction {
    Calc {
        #[arg(long)]
        build: String,
        #[arg(long)]
        preset: Option<String>,
        #[arg(long)]
        draft_file: Option<String>,
    },
    DiagnoseDefense {
        #[arg(long)]
        build: String,
        #[arg(long)]
        map_file: Option<String>,
        #[arg(long)]
        tier: Option<u32>,
    },
    StatWeights {
        #[arg(long)]
        build: String,
        #[arg(long)]
        metric: Option<String>,
        #[arg(long)]
        top: Option<usize>,
    },
    DiffItem {
        #[arg(long)]
        build: String,
        #[arg(long)]
        slot: String,
        #[arg(long)]
        text: Option<String>,
        #[arg(long)]
        file: Option<String>,
    },
    DiffTree {
        #[arg(long)]
        build: String,
        #[arg(long)]
        nodes: Option<String>,
        #[arg(long)]
        add: Option<String>,
        #[arg(long)]
        remove: Option<String>,
        #[arg(long)]
        preset: Option<String>,
    },
}

#[derive(Debug, Subcommand)]
enum ItemAction {
    Share {
        #[arg(long)]
        code: Option<String>,
        #[arg(long)]
        file: Option<String>,
        #[arg(long)]
        league: Option<String>,
        #[arg(long)]
        affix_min_percent: Option<u32>,
    },
}

#[derive(Debug, Subcommand)]
enum TradeAction {
    ItemLink {
        #[arg(long)]
        name: Option<String>,
        #[arg(long)]
        base: Option<String>,
        #[arg(long)]
        kind: Option<String>,
        #[arg(long)]
        rarity: Option<String>,
        #[arg(long)]
        league: Option<String>,
        #[arg(long)]
        affixes_file: Option<String>,
        #[arg(long)]
        affix_min_percent: Option<u32>,
    },
    Query {
        #[arg(long)]
        build: String,
        #[arg(long)]
        slot: String,
        #[arg(long)]
        league: Option<String>,
        #[arg(long)]
        realm: Option<String>,
        #[arg(long)]
        max_price: Option<f64>,
        #[arg(long)]
        top: Option<usize>,
    },
    Rank {
        #[arg(long)]
        build: String,
        #[arg(long)]
        slot: String,
        #[arg(long)]
        league: Option<String>,
        #[arg(long)]
        realm: Option<String>,
        #[arg(long)]
        max_price: Option<f64>,
        #[arg(long)]
        top: Option<usize>,
        #[arg(long)]
        limit: Option<usize>,
        #[arg(long)]
        preset: Option<String>,
        #[arg(long)]
        exalted_per_divine: Option<f64>,
        #[arg(long)]
        chaos_per_divine: Option<f64>,
    },
    /// 毫秒级查询国服 PoE2 官方市集词缀 statId
    LookupStats {
        #[arg(long)]
        query: String,
        #[arg(long)]
        group: Option<String>,
        #[arg(long)]
        slot: Option<String>,
        #[arg(long)]
        limit: Option<u32>,
    },
    /// 结构化低价淘漏搜索 + Headless PoB2 试穿 + 单品直达链接
    Search(Box<TradeSearchCliArgs>),
}

#[derive(Debug, Args)]
struct TradeSearchCliArgs {
    /// 可选：直接从 JSON 文件加载完整 TradeSearchItemsInput（适合携带复杂 statGroups）
    #[arg(long)]
    file: Option<String>,
    #[arg(long)]
    league: Option<String>,
    #[arg(long)]
    realm: Option<String>,
    #[arg(long)]
    slot: Option<String>,
    #[arg(long)]
    category: Option<String>,
    #[arg(long)]
    name: Option<String>,
    #[arg(long)]
    base: Option<String>,
    #[arg(long)]
    rarity: Option<String>,
    #[arg(long)]
    max_price: Option<f64>,
    #[arg(long)]
    currency: Option<String>,
    #[arg(long)]
    sort: Option<String>,
    #[arg(long)]
    limit: Option<u32>,
    #[arg(long)]
    build: Option<String>,
    #[arg(long)]
    verify_links: bool,
}

#[derive(Debug, Subcommand)]
enum PlanAction {
    /// 从 JSON 文件创建或更新换装方案并自动执行 PoB2 前后整套模拟
    Create {
        #[arg(long)]
        file: String,
    },
    /// 列出已保存的换装方案摘要
    List {
        #[arg(long)]
        build: Option<String>,
    },
    /// 读取指定换装方案完整详情
    Get {
        #[arg(long)]
        plan: String,
    },
    /// 导出 1:1 独立离线单文件 HTML 工作台（支持 --plan 或仅 --build 导出角色快照）
    ExportHtml {
        #[arg(long)]
        plan: Option<String>,
        #[arg(long)]
        build: Option<String>,
        #[arg(long)]
        output: Option<String>,
        #[arg(long)]
        no_tree: bool,
    },
}

fn to_value_result<T: Serialize>(res: ToolResult<T>) -> ToolResult<Value> {
    ToolResult {
        ok: res.ok,
        data: res.data.and_then(|d| serde_json::to_value(d).ok()),
        error: res.error,
        meta: res.meta,
        hints: res.hints,
    }
}

fn read_text_file(path: &str) -> Result<String, UsageError> {
    std::fs::read_to_string(path)
        .map_err(|e| UsageError(format!("无法读取文件 {path}: {e}")))
}

fn parse_node_csv(raw: Option<String>, flag: &str) -> Result<Option<Vec<i64>>, UsageError> {
    let Some(s) = raw else {
        return Ok(None);
    };
    if s.trim().is_empty() {
        return Ok(Some(Vec::new()));
    }
    let mut out = Vec::new();
    for part in s.split(',') {
        let val: i64 = part.trim().parse().map_err(|_| {
            UsageError(format!(
                "--{flag} 需要逗号分隔的正整数节点 ID，收到：{s}"
            ))
        })?;
        if val <= 0 {
            return Err(UsageError(format!(
                "--{flag} 需要逗号分隔的正整数节点 ID，收到：{s}"
            )));
        }
        out.push(val);
    }
    Ok(Some(out))
}

async fn send_agent_activity_to_daemon(
    mut input: AgentActivityHttpInput,
    data_dir: Option<&Path>,
) -> ToolResult<AgentActivityReceipt> {
    let started = epoch_millis_now();
    let dir = data_dir
        .map(Path::to_path_buf)
        .unwrap_or_else(default_data_dir);
    let base_url = read_daemon_location(&dir)
        .await
        .map(|info| info.url)
        .unwrap_or_else(|| DEFAULT_DAEMON_URL.to_owned());
    if input.client_name.is_none() {
        input.client_name = Some("CLI".to_owned());
    }

    if let Ok(client) = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_millis(4_000))
        .build()
    {
        if let Ok(resp) = client
            .post(format!("{}{AGENT_ACTIVITY_PATH}", base_url.trim_end_matches('/')))
            .header("content-type", "application/json")
            .json(&input)
            .send()
            .await
        {
            if let Ok(parsed) = resp.json::<ToolResult<AgentActivityReceipt>>().await {
                if (parsed.ok && parsed.data.is_some()) || (!parsed.ok && parsed.error.is_some()) {
                    return parsed;
                }
            }
        }
    }

    err_result(
        ToolError {
            code: ErrorCode::UnsupportedOperation,
            message: "本地守护服务未返回 AI 活动上报结果。".to_owned(),
            retryable: true,
            retry_after_ms: None,
            suggested_next_action: Some(
                "请确认已启动支持 AI 活动的 PoE2 Copilot 客户端。".to_owned(),
            ),
        },
        ToolMetaInput::new(
            ToolMetaSource::LocalStore,
            epoch_millis_now().saturating_sub(started) as f64,
        ),
    )
}

fn read_desktop_update_manifest() -> Option<DesktopUpdateConfig> {
    let mut candidates = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("apps/tauri/src-tauri/tauri.conf.json"));
        candidates.push(cwd.join("apps/desktop/package.json"));
    }
    candidates.push(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/tauri/src-tauri/tauri.conf.json"),
    );
    candidates.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/desktop/package.json"));
    for path in candidates {
        if let Ok(raw) = std::fs::read_to_string(&path) {
            if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                let ver = val.get("version").and_then(Value::as_str);
                let repo = val
                    .get("poe2ReleaseRepository")
                    .and_then(Value::as_str)
                    .unwrap_or(DEFAULT_RELEASE_REPOSITORY);
                if let Some(v) = ver {
                    return Some(DesktopUpdateConfig {
                        version: v.to_owned(),
                        repository: repo.to_owned(),
                    });
                }
            }
        }
    }
    Some(DesktopUpdateConfig {
        version: env!("CARGO_PKG_VERSION").to_owned(),
        repository: DEFAULT_RELEASE_REPOSITORY.to_owned(),
    })
}

async fn run_daemon_subcommand(
    port_opt: Option<u16>,
    host_opt: Option<String>,
    web_dist_opt: Option<PathBuf>,
    cloud_web: bool,
    data_dir: Option<PathBuf>,
    io: &mut dyn CliIo,
) -> u8 {
    let resolved_port = match port_opt {
        Some(p) => p,
        None => match std::env::var("POE2_DAEMON_PORT") {
            Ok(raw) if !raw.trim().is_empty() => match raw.trim().parse::<u16>() {
                Ok(p) if p > 0 => p,
                _ => {
                    io.err(&format!("守护服务启动失败：POE2_DAEMON_PORT 非法 '{raw}'"));
                    return 1;
                }
            },
            _ => DEFAULT_DAEMON_PORT,
        },
    };
    if resolved_port == 0 {
        io.err("守护服务启动失败：端口需为 1~65535 的整数");
        return 1;
    }
    if let Some(ref dist) = web_dist_opt {
        if !dist.exists() {
            io.err(&format!(
                "守护服务启动失败：--web-dist 目录不存在：{}",
                dist.display()
            ));
            return 1;
        }
    }

    let core_options = CoreServiceOptions {
        data_dir,
        ..CoreServiceOptions::default()
    };
    let listen_display = host_opt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(LOOPBACK_HOST)
        .to_owned();

    let mut daemon = match start_daemon(DaemonOptions {
        core_options: Some(core_options),
        port: Some(resolved_port),
        host: host_opt,
        allow_proxied_origin: cloud_web,
        web_dist_dir: web_dist_opt.clone().map(Some),
        desktop_update: read_desktop_update_manifest(),
        ..DaemonOptions::default()
    })
    .await
    {
        Ok(handle) => handle,
        Err(err) => {
            io.err(&format!("守护服务启动失败：{err}"));
            return 1;
        }
    };

    io.out(
        if cloud_web {
            format!("PoE2 Copilot Daemon 已启动（云端同源代理模式 · {listen_display}）")
        } else {
            "PoE2 Copilot Daemon 已启动（仅本机回环可访问）".to_owned()
        }
        .as_str(),
    );
    io.out(&format!(
        "  REST  http://{listen_display}:{}/api/v1/system/status",
        daemon.port
    ));
    io.out(&format!("  WS    ws://{listen_display}:{}/ws", daemon.port));
    io.out(&format!(
        "  MCP   http://{listen_display}:{}/mcp",
        daemon.port
    ));
    match web_dist_opt {
        None => io.out("  静态  自动探测 apps/web/dist（未构建时仅提供 API）"),
        Some(ref dir) => io.out(&format!("  静态  {}", dir.display())),
    }
    io.out("按 Ctrl+C 退出。");

    let _ = tokio::signal::ctrl_c().await;
    daemon.close().await;
    0
}

fn format_human(result: &ToolResult<Value>) -> String {
    if !result.ok {
        let code = result
            .error
            .as_ref()
            .map(|e| e.code.as_str())
            .unwrap_or("ERROR");
        let msg = result
            .error
            .as_ref()
            .map(|e| e.message.as_str())
            .unwrap_or("未知错误");
        let mut lines = vec![format!("✗ {code}: {msg}")];
        if let Some(next) = result
            .error
            .as_ref()
            .and_then(|e| e.suggested_next_action.as_deref())
        {
            lines.push(format!("  建议: {next}"));
        }
        return lines.join("\n");
    }

    let mut lines = Vec::new();
    if let Some(ref hints) = result.hints {
        for h in hints {
            lines.push(format!("ℹ {h}"));
        }
    }
    let body = serde_json::to_string_pretty(&result.data).unwrap_or_else(|_| "null".to_owned());
    lines.push(body);
    lines.join("\n")
}

async fn dispatch_tool_command(
    cmd: TopCommand,
    service: &Poe2CoreService,
    options: &RunCliOptions,
) -> Result<ToolResult<Value>, UsageError> {
    match cmd {
        TopCommand::Setup { global } => {
            if !global {
                return Err(UsageError("setup 命令需显式传入 --global".to_owned()));
            }
            let started = epoch_millis_now();
            let out = setup_skills(
                options.home_dir.as_deref(),
                options.skill_source_dir.as_deref(),
            )
            .map_err(UsageError)?;
            Ok(to_value_result(ok_result(
                out,
                ToolMetaInput::new(
                    ToolMetaSource::LocalStore,
                    epoch_millis_now().saturating_sub(started) as f64,
                ),
                None,
            )))
        }
        TopCommand::System { action } => match action {
            SystemAction::Status => Ok(to_value_result(service.system_status().await)),
            SystemAction::Doctor => Ok(to_value_result(service.system_doctor().await)),
        },
        TopCommand::Ninja { action } => match action {
            NinjaAction::ImportHar {
                file,
                offset,
                limit,
            } => {
                let mut map = Map::new();
                map.insert("filePath".to_owned(), Value::String(file));
                if let Some(o) = offset {
                    map.insert("offset".to_owned(), json!(o));
                }
                if let Some(l) = limit {
                    map.insert("limit".to_owned(), json!(l));
                }
                match parse_ninja_import_har_input(Some(Value::Object(map)), false) {
                    Ok(input) => Ok(to_value_result(service.ninja_import_har(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            NinjaAction::AnalyzeMeta {
                file,
                search,
                section,
                top,
                offset,
            } => {
                let mut map = Map::new();
                map.insert("filePath".to_owned(), Value::String(file));
                map.insert("searchId".to_owned(), Value::String(search));
                if let Some(sec) = section {
                    map.insert("section".to_owned(), Value::String(sec));
                }
                if let Some(t) = top {
                    map.insert("topN".to_owned(), json!(t));
                }
                if let Some(o) = offset {
                    map.insert("offset".to_owned(), json!(o));
                }
                match parse_ninja_analyze_meta_input(Some(Value::Object(map)), false) {
                    Ok(input) => Ok(to_value_result(service.ninja_analyze_meta(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
        },
        TopCommand::Agent { action } => match action {
            AgentAction::ActivityReport { file } => {
                let text = read_text_file(&file)?;
                let raw_val: Value = serde_json::from_str(&text)
                    .map_err(|_| UsageError("AI 活动文件须包含合法 JSON".to_owned()))?;
                match parse_agent_activity_http_input(Some(raw_val)) {
                    Ok(input) => Ok(to_value_result(
                        send_agent_activity_to_daemon(input, options.data_dir.as_deref()).await,
                    )),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
        },
        TopCommand::Build { action } => match action {
            BuildAction::Import(import_args) => {
                let BuildImportArgs {
                    code,
                    file,
                    wegame_file,
                    wegame_json,
                    wegame_share,
                    poe_ninja_url,
                    poe_ninja_file,
                    poe_ninja_json,
                    bundle_file,
                    share_code,
                    share_code_file,
                    character,
                    alias,
                } = *import_args;
                let candidates: Vec<(&str, &str, Option<String>)> = vec![
                    ("code", "pob_code", code),
                    ("file", "xml_file", file),
                    ("wegame-file", "wegame_file", wegame_file),
                    ("wegame-json", "wegame_json", wegame_json),
                    ("wegame-share", "wegame_share", wegame_share),
                    ("poe-ninja-url", "poe_ninja_url", poe_ninja_url),
                    ("poe-ninja-file", "poe_ninja_file", poe_ninja_file),
                    ("poe-ninja-json", "poe_ninja_json", poe_ninja_json),
                    ("bundle-file", "character_bundle", bundle_file),
                    ("share-code", "character_code", share_code),
                    ("share-code-file", "character_code", share_code_file),
                ];
                let provided: Vec<(&str, &str, String)> = candidates
                    .into_iter()
                    .filter_map(|(flag, st, val)| val.map(|v| (flag, st, v)))
                    .collect();
                if provided.len() != 1 {
                    return Err(UsageError(
                        "请提供且仅提供 --code / --file / --wegame-file / --wegame-json / --wegame-share / --poe-ninja-url / --poe-ninja-file / --poe-ninja-json / --bundle-file / --share-code / --share-code-file 之一"
                            .to_owned(),
                    ));
                }
                let (flag, source_type, val) = provided.into_iter().next().unwrap();
                let payload = if flag == "bundle-file" || flag == "share-code-file" {
                    read_text_file(&val)?
                } else {
                    val
                };
                let mut map = Map::new();
                map.insert("sourceType".to_owned(), Value::String(source_type.to_owned()));
                map.insert("payload".to_owned(), Value::String(payload));
                if let Some(c) = character {
                    map.insert("characterId".to_owned(), Value::String(c));
                }
                if let Some(a) = alias {
                    map.insert("alias".to_owned(), Value::String(a));
                }
                match parse_build_import_input(Some(Value::Object(map))) {
                    Ok(input) => Ok(to_value_result(service.build_import(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            BuildAction::Save { file } => {
                let text = read_text_file(&file)?;
                let raw_val: Value = serde_json::from_str(&text)
                    .map_err(|_| UsageError("--file 须包含合法的保存参数 JSON".to_owned()))?;
                match parse_build_save_input(Some(raw_val)) {
                    Ok(input) => Ok(to_value_result(service.build_save(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            BuildAction::Export { build, full, share } => {
                if full && share {
                    return Err(UsageError(
                        "请在 --full 与 --share 中选择一种导出方式".to_owned(),
                    ));
                }
                let detail = if share {
                    "share"
                } else if full {
                    "full"
                } else {
                    "summary"
                };
                match parse_build_export_input(Some(json!({
                    "buildId": build,
                    "detail": detail,
                }))) {
                    Ok(input) => Ok(to_value_result(service.build_export(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            BuildAction::Player { build, clear } => {
                if clear == build.is_some() {
                    return Err(UsageError(
                        "请提供 --build <buildId> 或 --clear".to_owned(),
                    ));
                }
                let bid_val = if clear {
                    Value::Null
                } else {
                    Value::String(build.unwrap_or_default())
                };
                match parse_build_select_input(Some(json!({
                    "selection": "player",
                    "buildId": bid_val,
                }))) {
                    Ok(input) => Ok(to_value_result(service.build_select(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            BuildAction::Select { build, clear } => {
                if clear == build.is_some() {
                    return Err(UsageError(
                        "请提供 --build <buildId> 或 --clear".to_owned(),
                    ));
                }
                let bid_val = if clear {
                    Value::Null
                } else {
                    Value::String(build.unwrap_or_default())
                };
                match parse_build_select_input(Some(json!({
                    "selection": "active",
                    "buildId": bid_val,
                }))) {
                    Ok(input) => Ok(to_value_result(service.build_select(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            BuildAction::Delete { build, confirm } => {
                if !confirm {
                    return Err(UsageError("请确认删除角色后传入 --confirm".to_owned()));
                }
                match parse_build_delete_input(Some(json!({
                    "buildId": build,
                    "confirm": true,
                }))) {
                    Ok(input) => Ok(to_value_result(service.build_delete(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            BuildAction::List => Ok(to_value_result(service.build_list().await)),
            BuildAction::Inspect {
                build,
                section,
                slot,
            } => {
                let mut map = Map::new();
                map.insert("buildId".to_owned(), Value::String(build));
                if let Some(sec) = section {
                    map.insert("section".to_owned(), Value::String(sec));
                }
                if let Some(sl) = slot {
                    map.insert("slot".to_owned(), Value::String(sl));
                }
                match parse_build_inspect_input(Some(Value::Object(map))) {
                    Ok(input) => Ok(to_value_result(service.build_inspect(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
        },
        TopCommand::Clipboard { action } => match action {
            ClipboardAction::Parse { text, file } => {
                if text.is_some() == file.is_some() {
                    return Err(UsageError("请提供且仅提供 --text 或 --file 之一".to_owned()));
                }
                let raw_text = match text {
                    Some(t) => t,
                    None => read_text_file(&file.unwrap_or_default())?,
                };
                match parse_clipboard_parse_text_input(Some(json!({ "rawText": raw_text }))) {
                    Ok(input) => Ok(to_value_result(
                        service.clipboard_parse_text(&input).await,
                    )),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            ClipboardAction::Read { raw } => {
                match parse_clipboard_read_latest_input(Some(json!({ "autoParse": !raw }))) {
                    Ok(input) => Ok(to_value_result(
                        service.clipboard_read_latest(&input).await,
                    )),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
        },
        TopCommand::Sim { action } => match action {
            SimAction::Calc {
                build,
                preset,
                draft_file,
            } => {
                let mut map = Map::new();
                if let Some(df) = draft_file {
                    let draft_text = read_text_file(&df)?;
                    let draft_val: Value = serde_json::from_str(&draft_text)
                        .map_err(|_| UsageError("构筑草稿文件须包含合法 JSON".to_owned()))?;
                    let Some(draft_obj) = draft_val.as_object() else {
                        return Ok(invalid_input_result(
                            "入参校验失败：(root): Expected object",
                        ));
                    };
                    const ALLOWED_DRAFT_KEYS: &[&str] = &[
                        "nodesOverride",
                        "gearOverride",
                        "jewelsOverride",
                        "skillsOverride",
                        "weaponSetOverride",
                    ];
                    for (k, v) in draft_obj {
                        if !ALLOWED_DRAFT_KEYS.contains(&k.as_str()) {
                            return Ok(invalid_input_result(format!(
                                "入参校验失败：(root): Unrecognized key(s) in object: '{k}'"
                            )));
                        }
                        map.insert(k.clone(), v.clone());
                    }
                }
                map.insert("buildId".to_owned(), Value::String(build));
                if let Some(p) = preset {
                    map.insert("preset".to_owned(), Value::String(p));
                }
                match parse_sim_calc_stats_input(Some(Value::Object(map))) {
                    Ok(input) => Ok(to_value_result(service.sim_calc_stats(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            SimAction::DiagnoseDefense {
                build,
                map_file,
                tier,
            } => {
                let mut map = Map::new();
                map.insert("buildId".to_owned(), Value::String(build));
                if let Some(mf) = map_file {
                    map.insert(
                        "mapTextOrMods".to_owned(),
                        Value::String(read_text_file(&mf)?),
                    );
                }
                if let Some(t) = tier {
                    map.insert("targetTier".to_owned(), json!(t));
                }
                match parse_sim_diagnose_defense_input(Some(Value::Object(map))) {
                    Ok(input) => Ok(to_value_result(
                        service.sim_diagnose_defense(&input).await,
                    )),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            SimAction::StatWeights { build, metric, top } => {
                let mut map = Map::new();
                map.insert("buildId".to_owned(), Value::String(build));
                if let Some(m) = metric {
                    map.insert("metric".to_owned(), Value::String(m));
                }
                if let Some(t) = top {
                    map.insert("topN".to_owned(), json!(t));
                }
                match parse_sim_stat_weights_input(Some(Value::Object(map))) {
                    Ok(input) => Ok(to_value_result(service.sim_stat_weights(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            SimAction::DiffItem {
                build,
                slot,
                text,
                file,
            } => {
                if text.is_some() == file.is_some() {
                    return Err(UsageError("请提供且仅提供 --text 或 --file 之一".to_owned()));
                }
                let item_text = match text {
                    Some(t) => t,
                    None => read_text_file(&file.unwrap_or_default())?,
                };
                match parse_sim_diff_item_input(Some(json!({
                    "buildId": build,
                    "slot": slot,
                    "itemText": item_text,
                }))) {
                    Ok(input) => Ok(to_value_result(service.sim_diff_item(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            SimAction::DiffTree {
                build,
                nodes,
                add,
                remove,
                preset,
            } => {
                let mut map = Map::new();
                map.insert("buildId".to_owned(), Value::String(build));
                if let Some(n) = parse_node_csv(nodes, "nodes")? {
                    map.insert("nodes".to_owned(), json!(n));
                }
                if let Some(a) = parse_node_csv(add, "add")? {
                    map.insert("addNodes".to_owned(), json!(a));
                }
                if let Some(r) = parse_node_csv(remove, "remove")? {
                    map.insert("removeNodes".to_owned(), json!(r));
                }
                if let Some(p) = preset {
                    map.insert("preset".to_owned(), Value::String(p));
                }
                match parse_sim_diff_tree_input(Some(Value::Object(map))) {
                    Ok(input) => Ok(to_value_result(service.sim_diff_tree(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
        },
        TopCommand::Item { action } => match action {
            ItemAction::Share {
                code,
                file,
                league,
                affix_min_percent,
            } => {
                let mut map = Map::new();
                if let Some(c) = code {
                    map.insert("code".to_owned(), Value::String(c));
                }
                if let Some(f) = file {
                    let content = read_text_file(&f)?;
                    let item_val: Value = serde_json::from_str(&content)
                        .map_err(|_| UsageError("--file 需要合法的物品 JSON".to_owned()))?;
                    map.insert("item".to_owned(), item_val);
                }
                if let Some(l) = league {
                    map.insert("league".to_owned(), Value::String(l));
                }
                if let Some(pct) = affix_min_percent {
                    map.insert("affixMinPercent".to_owned(), json!(pct));
                }
                match parse_item_share_input(Some(Value::Object(map))) {
                    Ok(input) => Ok(to_value_result(service.item_share(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
        },
        TopCommand::Trade { action } => match action {
            TradeAction::ItemLink {
                name,
                base,
                kind,
                rarity,
                league,
                affixes_file,
                affix_min_percent,
            } => {
                let mut map = Map::new();
                if let Some(n) = name {
                    map.insert("name".to_owned(), Value::String(n));
                }
                if let Some(b) = base {
                    map.insert("baseType".to_owned(), Value::String(b));
                }
                if let Some(k) = kind {
                    map.insert("kind".to_owned(), Value::String(k));
                }
                if let Some(r) = rarity {
                    map.insert("rarity".to_owned(), Value::String(r));
                }
                if let Some(l) = league {
                    map.insert("league".to_owned(), Value::String(l));
                }
                if let Some(af) = affixes_file {
                    let content = read_text_file(&af)?;
                    let aff_val: Value = serde_json::from_str(&content)
                        .map_err(|_| UsageError("--affixes-file 需要合法的词缀 JSON".to_owned()))?;
                    map.insert("affixes".to_owned(), aff_val);
                }
                if let Some(pct) = affix_min_percent {
                    map.insert("affixMinPercent".to_owned(), json!(pct));
                }
                match parse_trade_item_link_input(Some(Value::Object(map))) {
                    Ok(input) => Ok(to_value_result(service.trade_item_link(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            TradeAction::Query {
                build,
                slot,
                league,
                realm,
                max_price,
                top,
            } => {
                let mut map = Map::new();
                map.insert("buildId".to_owned(), Value::String(build));
                map.insert("slot".to_owned(), Value::String(slot));
                if let Some(l) = league {
                    map.insert("league".to_owned(), Value::String(l));
                }
                if let Some(r) = realm {
                    map.insert("realm".to_owned(), Value::String(r));
                }
                if let Some(mp) = max_price {
                    map.insert("maxPriceDiv".to_owned(), json!(mp));
                }
                if let Some(t) = top {
                    map.insert("topN".to_owned(), json!(t));
                }
                match parse_trade_build_weighted_query_input(Some(Value::Object(map))) {
                    Ok(input) => Ok(to_value_result(
                        service.trade_build_weighted_query(&input).await,
                    )),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            TradeAction::Rank {
                build,
                slot,
                league,
                realm,
                max_price,
                top,
                limit,
                preset,
                exalted_per_divine,
                chaos_per_divine,
            } => {
                let mut map = Map::new();
                map.insert("buildId".to_owned(), Value::String(build));
                map.insert("slot".to_owned(), Value::String(slot));
                if let Some(l) = league {
                    map.insert("league".to_owned(), Value::String(l));
                }
                if let Some(r) = realm {
                    map.insert("realm".to_owned(), Value::String(r));
                }
                if let Some(mp) = max_price {
                    map.insert("maxPriceDiv".to_owned(), json!(mp));
                }
                if let Some(t) = top {
                    map.insert("topN".to_owned(), json!(t));
                }
                if let Some(lim) = limit {
                    map.insert("limit".to_owned(), json!(lim));
                }
                if let Some(p) = preset {
                    map.insert("preset".to_owned(), Value::String(p));
                }
                if exalted_per_divine.is_some() || chaos_per_divine.is_some() {
                    let mut rates = Map::new();
                    if let Some(ex) = exalted_per_divine {
                        rates.insert("exaltedPerDivine".to_owned(), json!(ex));
                    }
                    if let Some(ch) = chaos_per_divine {
                        rates.insert("chaosPerDivine".to_owned(), json!(ch));
                    }
                    map.insert("currencyRates".to_owned(), Value::Object(rates));
                }
                match parse_trade_search_and_rank_input(Some(Value::Object(map))) {
                    Ok(input) => Ok(to_value_result(service.trade_search_and_rank(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            TradeAction::LookupStats {
                query,
                group,
                slot,
                limit,
            } => {
                let mut map = Map::new();
                map.insert("query".to_owned(), Value::String(query));
                if let Some(g) = group {
                    map.insert("group".to_owned(), Value::String(g));
                }
                if let Some(s) = slot {
                    map.insert("slot".to_owned(), Value::String(s));
                }
                if let Some(lim) = limit {
                    map.insert("limit".to_owned(), json!(lim));
                }
                match parse_trade_lookup_stats_input(Some(Value::Object(map))) {
                    Ok(input) => Ok(to_value_result(service.trade_lookup_stats(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            TradeAction::Search(search_args) => {
                let TradeSearchCliArgs {
                    file,
                    league,
                    realm,
                    slot,
                    category,
                    name,
                    base,
                    rarity,
                    max_price,
                    currency,
                    sort,
                    limit,
                    build,
                    verify_links,
                } = *search_args;
                let mut map = if let Some(path) = file {
                    let raw = read_text_file(&path)?;
                    let val: Value = serde_json::from_str(&raw).map_err(|_| {
                        UsageError("--file 需要合法的市集搜索参数 JSON".to_owned())
                    })?;
                    match val {
                        Value::Object(obj) => obj,
                        _ => {
                            return Ok(invalid_input_result(
                                "入参校验失败：(root): Expected object",
                            ))
                        }
                    }
                } else {
                    Map::new()
                };
                if let Some(l) = league {
                    map.insert("league".to_owned(), Value::String(l));
                }
                if let Some(r) = realm {
                    map.insert("realm".to_owned(), Value::String(r));
                }
                if let Some(s) = slot {
                    map.insert("slot".to_owned(), Value::String(s));
                }
                if let Some(c) = category {
                    map.insert("category".to_owned(), Value::String(c));
                }
                if let Some(n) = name {
                    map.insert("name".to_owned(), Value::String(n));
                }
                if let Some(b) = base {
                    map.insert("baseType".to_owned(), Value::String(b));
                }
                if let Some(rar) = rarity {
                    map.insert("rarity".to_owned(), Value::String(rar));
                }
                if let Some(mp) = max_price {
                    map.insert("maxPrice".to_owned(), json!(mp));
                }
                if let Some(cur) = currency {
                    map.insert("priceCurrency".to_owned(), Value::String(cur));
                }
                if let Some(srt) = sort {
                    map.insert("sort".to_owned(), Value::String(srt));
                }
                if let Some(lim) = limit {
                    map.insert("limit".to_owned(), json!(lim));
                }
                if let Some(bid) = build {
                    map.insert("simulateWithBuildId".to_owned(), Value::String(bid));
                }
                if verify_links {
                    map.insert("verifyDirectLinks".to_owned(), Value::Bool(true));
                }
                match parse_trade_search_items_input(Some(Value::Object(map))) {
                    Ok(input) => Ok(to_value_result(service.trade_search_items(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
        },
        TopCommand::Plan { action } => match action {
            PlanAction::Create { file } => {
                let raw = read_text_file(&file)?;
                let val: Value = serde_json::from_str(&raw)
                    .map_err(|_| UsageError("--file 需要合法的换装方案 JSON".to_owned()))?;
                match parse_plan_create_input(Some(val)) {
                    Ok(input) => Ok(to_value_result(service.plan_create(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            PlanAction::List { build } => {
                let mut map = Map::new();
                if let Some(bid) = build {
                    map.insert("buildId".to_owned(), Value::String(bid));
                }
                match parse_plan_list_input(Some(Value::Object(map))) {
                    Ok(input) => Ok(to_value_result(service.plan_list(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            PlanAction::Get { plan } => {
                match parse_plan_get_input(Some(json!({ "planId": plan }))) {
                    Ok(input) => Ok(to_value_result(service.plan_get(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
            PlanAction::ExportHtml {
                plan,
                build,
                output,
                no_tree,
            } => {
                if plan.is_none() && build.is_none() {
                    return Err(UsageError(
                        "请至少提供 --plan <planId> 或 --build <buildId> 之一".to_owned(),
                    ));
                }
                let mut map = Map::new();
                if let Some(pid) = plan {
                    map.insert("planId".to_owned(), Value::String(pid));
                }
                if let Some(bid) = build {
                    map.insert("buildId".to_owned(), Value::String(bid));
                }
                if let Some(out) = output {
                    map.insert("outputPath".to_owned(), Value::String(out));
                }
                if no_tree {
                    map.insert("embedTree".to_owned(), Value::Bool(false));
                }
                match parse_plan_export_html_input(Some(Value::Object(map))) {
                    Ok(input) => Ok(to_value_result(service.plan_export_html(&input).await)),
                    Err(msg) => Ok(invalid_input_result(msg)),
                }
            }
        },
        TopCommand::Daemon { .. } | TopCommand::Mcp => {
            unreachable!("long-running modes are handled before service dispatch")
        }
    }
}

pub async fn run_cli(
    argv: &[String],
    mut options: RunCliOptions,
    io: &mut dyn CliIo,
) -> u8 {
    // 先行探测 --json：即使命令行参数解析失败，也严格输出纯 ToolResult JSON 并返回退出码 1。
    let json_requested = argv
        .iter()
        .any(|tok| tok == "--json" || tok.starts_with("--json="));

    let mut full_args = Vec::with_capacity(argv.len() + 1);
    full_args.push("poe2".to_owned());
    full_args.extend(argv.iter().cloned());

    let parsed = match CliRoot::try_parse_from(&full_args) {
        Ok(root) => root,
        Err(clap_err) => {
            use clap::error::ErrorKind;
            if matches!(
                clap_err.kind(),
                ErrorKind::DisplayHelp | ErrorKind::DisplayVersion
            ) {
                io.out(clap_err.to_string().trim_end());
                return 0;
            }
            if json_requested {
                let err_env: ToolResult<Value> =
                    invalid_input_result(format!("参数错误: {}", clap_err.to_string().trim()));
                io.out(&serde_json::to_string_pretty(&err_env).unwrap_or_default());
                return 1;
            }
            io.err(clap_err.to_string().trim_end());
            return 2;
        }
    };

    if let Some(dir) = parsed.data_dir {
        options.data_dir = Some(dir);
    }

    let Some(command) = parsed.command else {
        if parsed.json || json_requested {
            let err_env: ToolResult<Value> = invalid_input_result(
                "缺少命令，请指定 system/build/clipboard/sim/trade/agent/daemon/mcp",
            );
            io.out(&serde_json::to_string_pretty(&err_env).unwrap_or_default());
            return 1;
        }
        use clap::CommandFactory;
        let mut cmd = CliRoot::command();
        let help = cmd.render_help().to_string();
        io.out(help.trim_end());
        return 2;
    };

    // 长驻模式 1：poe2 daemon
    if let TopCommand::Daemon {
        port,
        host,
        web_dist,
        cloud_web,
    } = command
    {
        return run_daemon_subcommand(port, host, web_dist, cloud_web, options.data_dir, io).await;
    }

    // 长驻模式 2：poe2 mcp（stdio MCP 模式严禁向 stdout 打印任何非 JSON-RPC 文本！）
    if matches!(command, TopCommand::Mcp) {
        let stdio_opts = StdioServerOptions {
            service: options.service,
            data_dir: options.data_dir,
        };
        if let Err(err) = start_stdio_server(stdio_opts).await {
            eprintln!("MCP stdio 服务异常退出：{err}");
            return 1;
        }
        return 0;
    }

    let json_mode = parsed.json || json_requested;

    // agent activity-report 仅与本机 daemon 通信，无需冷启动 PoB2 引擎
    if let TopCommand::Agent {
        action: AgentAction::ActivityReport { file },
    } = command
    {
        let res: ToolResult<Value> = match read_text_file(&file) {
            Err(UsageError(msg)) => {
                if !json_mode {
                    io.err(&format!("命令错误: {msg}"));
                    return 2;
                }
                invalid_input_result(format!("命令错误: {msg}"))
            }
            Ok(text) => match serde_json::from_str::<Value>(&text) {
                Err(_) => {
                    if !json_mode {
                        io.err("命令错误: AI 活动文件须包含合法 JSON");
                        return 2;
                    }
                    invalid_input_result("命令错误: AI 活动文件须包含合法 JSON")
                }
                Ok(val) => match parse_agent_activity_http_input(Some(val)) {
                    Ok(input) => to_value_result(
                        send_agent_activity_to_daemon(input, options.data_dir.as_deref()).await,
                    ),
                    Err(msg) => invalid_input_result(msg),
                },
            },
        };
        if json_mode {
            io.out(&serde_json::to_string_pretty(&res).unwrap_or_default());
        } else {
            io.out(&format_human(&res));
        }
        return if res.ok { 0 } else { 1 };
    }

    let owns_service = options.service.is_none();
    let service = match options.service.clone() {
        Some(svc) => svc,
        None => {
            let core_opts = CoreServiceOptions {
                data_dir: options.data_dir.clone(),
                ..CoreServiceOptions::default()
            };
            match create_poe2_core_service(core_opts) {
                Ok(svc) => Arc::new(svc),
                Err(err) => {
                    let fail: ToolResult<Value> = err_result(
                        ToolError::from_catalog(ErrorCode::InternalError, err.to_string()),
                        ToolMetaInput::new(ToolMetaSource::LocalStore, 0.0),
                    );
                    if json_mode {
                        io.out(&serde_json::to_string_pretty(&fail).unwrap_or_default());
                    } else {
                        io.out(&format_human(&fail));
                    }
                    return 1;
                }
            }
        }
    };

    let dispatched = dispatch_tool_command(command, &service, &options).await;
    if owns_service {
        service.dispose().await;
    }

    let result = match dispatched {
        Ok(r) => r,
        Err(UsageError(msg)) => {
            if !json_mode {
                io.err(&format!("命令错误: {msg}"));
                return 2;
            }
            invalid_input_result(format!("命令错误: {msg}"))
        }
    };

    if json_mode {
        io.out(&serde_json::to_string_pretty(&result).unwrap_or_default());
    } else {
        io.out(&format_human(&result));
    }

    if result.ok {
        0
    } else {
        1
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Arc;

    use poe2_contracts::{ErrorCode, ToolResult};
    use poe2_core::{create_poe2_core_service, CoreServiceOptions, StaticClipboardProvider};
    use serde_json::Value;

    use super::*;

    struct TempTestDir {
        path: PathBuf,
    }

    impl TempTestDir {
        fn new(label: &str) -> Self {
            static SEQ: AtomicU64 = AtomicU64::new(1);
            let id = SEQ.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "poe2-cli-test-{label}-{}-{id}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).expect("create temp dir");
            Self { path }
        }
    }

    impl Drop for TempTestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }

    #[derive(Default)]
    struct BufferIo {
        stdout: Vec<String>,
        stderr: Vec<String>,
    }

    impl CliIo for BufferIo {
        fn out(&mut self, text: &str) {
            self.stdout.push(text.to_owned());
        }

        fn err(&mut self, text: &str) {
            self.stderr.push(text.to_owned());
        }
    }

    impl BufferIo {
        fn joined_stdout(&self) -> String {
            self.stdout.join("\n")
        }
    }

    fn make_service(dir: &TempTestDir) -> Arc<Poe2CoreService> {
        Arc::new(
            create_poe2_core_service(CoreServiceOptions {
                data_dir: Some(dir.path.clone()),
                pob_engine: Some(None),
                clipboard: Some(Arc::new(StaticClipboardProvider::new(Some(
                    "稀 有 度: 传奇\n星界旋律\n专家级 信徒长袍\n--------\n物品等级: 72\n--------\n+25% 火焰抗性"
                        .to_owned(),
                )))),
                ..CoreServiceOptions::default()
            })
            .expect("create service"),
        )
    }

    fn args(slice: &[&str]) -> Vec<String> {
        slice.iter().map(|s| (*s).to_owned()).collect()
    }

    #[tokio::test]
    async fn cli_json_output_and_exit_codes_follow_tool_result_contract() {
        let tmp = TempTestDir::new("json-contract");
        let svc = make_service(&tmp);

        // 1. poe2 system status --json -> exit 0 + pure ToolResult JSON
        let mut io = BufferIo::default();
        let code = run_cli(
            &args(&["system", "status", "--json"]),
            RunCliOptions {
                service: Some(Arc::clone(&svc)),
                ..RunCliOptions::default()
            },
            &mut io,
        )
        .await;
        assert_eq!(code, 0);
        assert!(io.stderr.is_empty());
        let status_env: ToolResult<Value> =
            serde_json::from_str(&io.joined_stdout()).expect("pure ToolResult JSON");
        assert!(status_env.ok);
        assert_eq!(status_env.data.unwrap()["realm"], "cn");

        // 2. poe2 clipboard parse --text ... --json -> exit 0
        let mut clip_io = BufferIo::default();
        let clip_code = run_cli(
            &args(&[
                "clipboard",
                "parse",
                "--text",
                "稀 有 度: 稀有\n烈焰指环\n红玉戒指\n--------\n物品等级: 80\n--------\n+25% 火焰抗性",
                "--json",
            ]),
            RunCliOptions {
                service: Some(Arc::clone(&svc)),
                ..RunCliOptions::default()
            },
            &mut clip_io,
        )
        .await;
        assert_eq!(clip_code, 0);
        let clip_env: ToolResult<Value> = serde_json::from_str(&clip_io.joined_stdout()).unwrap();
        assert!(clip_env.ok);
        assert_eq!(clip_env.data.unwrap()["item"]["name"], "烈焰指环");

        // 3. Business failure under --json -> exit 1 + ToolResult { ok: false, error.code }
        let mut miss_io = BufferIo::default();
        let miss_code = run_cli(
            &args(&["build", "inspect", "--build", "build_999", "--json"]),
            RunCliOptions {
                service: Some(Arc::clone(&svc)),
                ..RunCliOptions::default()
            },
            &mut miss_io,
        )
        .await;
        assert_eq!(miss_code, 1);
        let miss_env: ToolResult<Value> = serde_json::from_str(&miss_io.joined_stdout()).unwrap();
        assert!(!miss_env.ok);
        assert_eq!(miss_env.error.unwrap().code, ErrorCode::BuildNotFound);

        // 4. Invalid CLI flag WITH --json -> still pure ToolResult JSON on stdout and exit 1
        let mut bad_json_io = BufferIo::default();
        let bad_json_code = run_cli(
            &args(&["--unknown-flag", "--json"]),
            RunCliOptions {
                service: Some(Arc::clone(&svc)),
                ..RunCliOptions::default()
            },
            &mut bad_json_io,
        )
        .await;
        assert_eq!(bad_json_code, 1);
        assert!(bad_json_io.stderr.is_empty());
        let bad_env: ToolResult<Value> =
            serde_json::from_str(&bad_json_io.joined_stdout()).expect("valid JSON on flag error");
        assert!(!bad_env.ok);
        assert_eq!(bad_env.error.unwrap().code, ErrorCode::InvalidInput);

        // 5. Invalid CLI flag WITHOUT --json -> exit 2 + stderr diagnostic
        let mut bad_human_io = BufferIo::default();
        let bad_human_code = run_cli(
            &args(&["--unknown-flag"]),
            RunCliOptions {
                service: Some(Arc::clone(&svc)),
                ..RunCliOptions::default()
            },
            &mut bad_human_io,
        )
        .await;
        assert_eq!(bad_human_code, 2);
        assert!(!bad_human_io.stderr.is_empty());
    }

    #[tokio::test]
    async fn cli_build_lifecycle_trade_link_and_setup_global_work() {
        let tmp = TempTestDir::new("lifecycle");
        let svc = make_service(&tmp);

        // Write a minimal XML file and import it via `poe2 build import --file ... --json`
        let xml_file = tmp.path.join("sample.xml");
        std::fs::write(
            &xml_file,
            r#"<PathOfBuilding><Build level="91" className="Ranger" ascendClassName="Pathfinder" mainSocketGroup="1"/><Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1"><Gem nameSpec="Lightning Arrow" level="20" quality="20" enabled="true"/></Skill></SkillSet></Skills><Tree activeSpec="1"><Spec id="1" nodes="11,22,33"/></Tree><Items activeItemSet="1"><ItemSet id="1"/></Items></PathOfBuilding>"#,
        )
        .unwrap();

        let mut imp_io = BufferIo::default();
        let imp_code = run_cli(
            &args(&[
                "build",
                "import",
                "--file",
                xml_file.to_str().unwrap(),
                "--alias",
                "CLI游侠",
                "--json",
            ]),
            RunCliOptions {
                service: Some(Arc::clone(&svc)),
                ..RunCliOptions::default()
            },
            &mut imp_io,
        )
        .await;
        assert_eq!(imp_code, 0);
        let imp_env: ToolResult<Value> = serde_json::from_str(&imp_io.joined_stdout()).unwrap();
        assert_eq!(imp_env.data.unwrap()["build"]["buildId"], "build_001");

        // Export character share code via `poe2 build export --build build_001 --share --json`
        let mut exp_io = BufferIo::default();
        let exp_code = run_cli(
            &args(&["build", "export", "--build", "build_001", "--share", "--json"]),
            RunCliOptions {
                service: Some(Arc::clone(&svc)),
                ..RunCliOptions::default()
            },
            &mut exp_io,
        )
        .await;
        assert_eq!(exp_code, 0);
        let exp_env: ToolResult<Value> = serde_json::from_str(&exp_io.joined_stdout()).unwrap();
        assert!(exp_env.data.unwrap()["shareCode"]
            .as_str()
            .unwrap()
            .starts_with("POE2C1-"));

        // Trade item-link via CLI
        let mut trade_io = BufferIo::default();
        let trade_code = run_cli(
            &args(&["trade", "item-link", "--base", "红玉戒指", "--json"]),
            RunCliOptions {
                service: Some(Arc::clone(&svc)),
                ..RunCliOptions::default()
            },
            &mut trade_io,
        )
        .await;
        assert_eq!(trade_code, 0);
        let trade_env: ToolResult<Value> =
            serde_json::from_str(&trade_io.joined_stdout()).unwrap();
        assert!(trade_env.data.unwrap()["webUrl"]
            .as_str()
            .unwrap()
            .contains("poe.game.qq.com"));

        // Setup --global into isolated fake HOME
        let fake_home = tmp.path.join("fake_home");
        let fake_skill_src = tmp.path.join("skill_src");
        std::fs::create_dir_all(&fake_skill_src).unwrap();
        std::fs::write(fake_skill_src.join("SKILL.md"), "# poe2-copilot").unwrap();

        let mut setup_io = BufferIo::default();
        let setup_code = run_cli(
            &args(&["setup", "--global", "--json"]),
            RunCliOptions {
                service: Some(Arc::clone(&svc)),
                home_dir: Some(fake_home.clone()),
                skill_source_dir: Some(fake_skill_src),
                ..RunCliOptions::default()
            },
            &mut setup_io,
        )
        .await;
        assert_eq!(setup_code, 0);
        let setup_env: ToolResult<Value> =
            serde_json::from_str(&setup_io.joined_stdout()).unwrap();
        assert_eq!(
            setup_env.data.unwrap()["installed"]
                .as_array()
                .unwrap()
                .len(),
            4
        );
        assert!(fake_home
            .join(".codex/skills/poe2-copilot/SKILL.md")
            .is_file());

        // Trade lookup-stats + Plan export-html via CLI --json
        let mut lookup_io = BufferIo::default();
        let lookup_code = run_cli(
            &args(&["trade", "lookup-stats", "--query", "火焰抗性", "--json"]),
            RunCliOptions {
                service: Some(Arc::clone(&svc)),
                ..RunCliOptions::default()
            },
            &mut lookup_io,
        )
        .await;
        assert_eq!(lookup_code, 0);
        let lookup_env: ToolResult<Value> =
            serde_json::from_str(&lookup_io.joined_stdout()).unwrap();
        assert!(lookup_env.ok);
        assert!(
            !lookup_env.data.unwrap()["entries"]
                .as_array()
                .unwrap()
                .is_empty()
        );

        let html_out = tmp.path.join("snapshot.html");
        let mut export_io = BufferIo::default();
        let export_code = run_cli(
            &args(&[
                "plan",
                "export-html",
                "--build",
                "build_001",
                "--output",
                html_out.to_str().unwrap(),
                "--json",
            ]),
            RunCliOptions {
                service: Some(Arc::clone(&svc)),
                ..RunCliOptions::default()
            },
            &mut export_io,
        )
        .await;
        assert_eq!(export_code, 0);
        assert!(html_out.is_file());
    }
}
