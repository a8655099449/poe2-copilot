use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

use poe2_contracts::{
    err_result, ok_result, AssetCancelInput, AssetInstallInput, AssetPackId, AssetPackState,
    AssetPackStatus, AssetStatusOutput, BuildDeleteInput, BuildDeleteOutput, BuildExportInput,
    BuildExportOutput, BuildImportInput, BuildImportOutput, BuildInspectInput, BuildInspectOutput,
    BuildListOutput, BuildSaveInput, BuildSaveOutput, BuildSelectInput, BuildSelectOutput,
    ClipboardParseTextInput, ClipboardParseTextOutput, ClipboardPlatformStatus,
    ClipboardReadLatestInput, ClipboardReadLatestOutput, ErrorCode, ItemShareInput,
    ItemShareOutput, NinjaAnalyzeMetaInput, NinjaAnalyzeMetaOutput, NinjaImportHarInput,
    NinjaImportHarOutput, PlanApplyToBuildInput, PlanApplyToBuildOutput, PlanCreateInput,
    PlanCreateOutput, PlanDeleteInput, PlanDeleteOutput, PlanExportHtmlInput, PlanExportHtmlOutput,
    PlanGetInput, PlanGetOutput, PlanListInput, PlanListOutput, PlanUpdateItemStateInput,
    PlanUpdateItemStateOutput, Realm, SimCalcStatsInput, SimCalcStatsOutput,
    SimDiagnoseDefenseInput, SimDiagnoseDefenseOutput, SimDiffItemInput, SimDiffItemOutput,
    SimDiffTreeInput, SimDiffTreeOutput, SimStatWeightsInput, SimStatWeightsOutput,
    SystemDoctorOutput, SystemStatusOutput, ToolMetaInput, ToolMetaSource, ToolResult,
    TradeAuthSource, TradeAuthStatusOutput, TradeAuthUpdateInput, TradeBuildWeightedQueryInput,
    TradeBuildWeightedQueryOutput, TradeItemLinkInput, TradeItemLinkOutput, TradeLookupStatsInput,
    TradeLookupStatsOutput, TradeRealm, TradeSearchAndRankInput, TradeSearchAndRankOutput,
    TradeSearchItemsInput, TradeSearchItemsOutput, CN_TRADE_LOGIN_URL,
};
use poe2_pob_bridge::{create_pob_engine_from_runtime, DetectOptions};
use poe2_trade::{
    mask_poe_session_id, parse_cn_trade_cookie, read_trade_cookies, read_trade_session,
    CnTradeCookies, TradeClient, TradeClientOptions,
};

use crate::clipboard::{ClipboardProvider, WindowsClipboardProvider};
use crate::errors::{build_tool_error, failure_result, CoreResult};
use crate::parsers::poe_ninja::{fetch_poe_ninja_character, NinjaService};
use crate::parsers::wegame::{
    fetch_wegame_share_snapshot, FetchWeGameShareOptions,
};
use crate::store::{
    default_data_dir, AssetFetcher, AssetManager, AssetManagerOptions, BuildStore,
    BundledPacksProbe, ImportArchiveOptions, PlanStore, ProgressCallback, TradeAuthStore,
};
use crate::util::epoch_millis_now;

use super::build_service::{
    BuildService, BuildServiceDeps, FetchNinjaFn, FetchShareFn, LoadDefensePanelFn,
};
use super::clipboard_service::ClipboardService;
use super::item_share::share_item_with;
use super::plan_service::PlanService;
use super::sim_doctor::DetectRuntimeFn;
use super::sim_service::SimService;
use super::sim_shared::{PobEngine, SharedPobEngineSlot};
use super::trade_item_link::build_trade_item_link_with;
use super::trade_service::{ResolveTradeClientFn, TradeService};

fn default_platform_label() -> String {
    match std::env::consts::OS {
        "windows" => "win32".to_owned(),
        "macos" => "darwin".to_owned(),
        other => other.to_owned(),
    }
}

#[derive(Default)]
pub struct CoreServiceOptions {
    pub data_dir: Option<PathBuf>,
    pub clipboard: Option<Arc<dyn ClipboardProvider>>,
    pub now: Option<Arc<dyn Fn() -> u64 + Send + Sync>>,
    /// 显式注入引擎（`Some(Some(engine))` 注入 Mock，`Some(None)` 强制无引擎，`None` 按真实环境探测）。
    pub pob_engine: Option<Option<Arc<dyn PobEngine>>>,
    pub pob_engine_ready: Option<bool>,
    pub pob_version: Option<String>,
    pub platform: Option<String>,
    pub detect_runtime: Option<DetectRuntimeFn>,
    pub fetch_share: Option<FetchShareFn>,
    pub fetch_ninja: Option<FetchNinjaFn>,
    pub wegame_share_timeout_ms: Option<u64>,
    /// 显式注入市集客户端（`Some(Some(c))` 注入 Mock，`Some(None)` 强制无客户端，`None` 按环境创建）。
    pub trade_client: Option<Option<Arc<TradeClient>>>,
    pub trade_realm: Option<TradeRealm>,
    /// 国服 `POESESSID`；仅本地内存持有，绝不写入日志或返回值。
    pub trade_poe_session_id: Option<String>,
    pub asset_manifest_url: Option<Option<String>>,
    pub asset_mirror_base_url: Option<String>,
    pub asset_fetcher: Option<Arc<dyn AssetFetcher>>,
    pub probe_bundled_packs: Option<Arc<dyn Fn() -> BundledPacksProbe + Send + Sync>>,
}

pub struct Poe2CoreService {
    store: Arc<BuildStore>,
    assets_dir: PathBuf,
    clipboard: Arc<dyn ClipboardProvider>,
    platform: String,
    now: Arc<dyn Fn() -> u64 + Send + Sync>,
    engine: SharedPobEngineSlot,
    explicit_engine: bool,
    pob_engine_ready_override: Option<bool>,
    pob_version_override: Option<String>,
    asset_manager: Arc<AssetManager>,
    ninja_service: NinjaService,
    sim_service: Arc<SimService>,
    build_service: Arc<BuildService>,
    clipboard_service: ClipboardService,
    trade_auth_store: Arc<TradeAuthStore>,
    env_cn_cookies: Option<CnTradeCookies>,
    explicit_trade_client: bool,
    trade_clients: Arc<RwLock<HashMap<TradeRealm, Arc<TradeClient>>>>,
    trade_service: TradeService,
    plan_service: PlanService,
}

impl Poe2CoreService {
    pub fn new(options: CoreServiceOptions) -> CoreResult<Self> {
        let data_dir = options.data_dir.unwrap_or_else(default_data_dir);
        let store = Arc::new(BuildStore::new(&data_dir));
        let assets_dir = store.data_dir().join("assets");
        let platform = options.platform.unwrap_or_else(default_platform_label);
        let clipboard: Arc<dyn ClipboardProvider> = options.clipboard.unwrap_or_else(|| {
            Arc::new(WindowsClipboardProvider::with_platform(Some(
                platform.clone(),
            )))
        });
        let now = options.now.unwrap_or_else(|| Arc::new(epoch_millis_now));

        let explicit_engine = options.pob_engine.is_some();
        let initial_engine: Option<Arc<dyn PobEngine>> = match options.pob_engine {
            Some(injected) => injected,
            None => create_pob_engine_from_runtime(&DetectOptions {
                assets_dir: Some(assets_dir.clone()),
                ..DetectOptions::default()
            })
            .map(|adapter| Arc::new(adapter) as Arc<dyn PobEngine>),
        };
        let engine: SharedPobEngineSlot = Arc::new(RwLock::new(initial_engine));
        let pob_engine_ready_override = options.pob_engine_ready;
        let pob_version_override = options.pob_version;

        let engine_for_probe = Arc::clone(&engine);
        let custom_probe = options.probe_bundled_packs;
        let ready_override = pob_engine_ready_override;
        let mut asset_opts = AssetManagerOptions::new(store.data_dir());
        asset_opts.manifest_url = options.asset_manifest_url;
        asset_opts.mirror_base_url = options.asset_mirror_base_url;
        asset_opts.fetcher = options.asset_fetcher;
        asset_opts.now_ms = Some(Arc::clone(&now));
        asset_opts.probe_bundled = Some(Arc::new(move || {
            let engine_ready = ready_override.unwrap_or_else(|| {
                engine_for_probe
                    .read()
                    .map(|g| g.is_some())
                    .unwrap_or(false)
            });
            let mut base = custom_probe
                .as_ref()
                .map(|cb| cb())
                .unwrap_or_default();
            if engine_ready {
                base.has_bundled_pob2 = true;
            }
            base
        }));
        let asset_manager = Arc::new(AssetManager::new(asset_opts)?);

        let now_for_ninja = Arc::clone(&now);
        let ninja_service = NinjaService::with_clock(move || (now_for_ninja)());

        let sim_service = Arc::new(SimService::new(
            Arc::clone(&store),
            Arc::clone(&engine),
            Arc::clone(&now),
            options.detect_runtime,
            Some(assets_dir.clone()),
        ));

        let engine_for_build = Arc::clone(&engine);
        let has_engine: Arc<dyn Fn() -> bool + Send + Sync> = Arc::new(move || {
            engine_for_build
                .read()
                .map(|guard| guard.is_some())
                .unwrap_or(false)
        });
        let sim_for_build = Arc::clone(&sim_service);
        let load_defense_panel: LoadDefensePanelFn = Arc::new(move |build_id: String| {
            let sim = Arc::clone(&sim_for_build);
            Box::pin(async move { sim.load_defense_panel(&build_id).await })
        });

        let share_timeout = options.wegame_share_timeout_ms;
        let now_for_share = Arc::clone(&now);
        let fetch_share: FetchShareFn = options.fetch_share.unwrap_or_else(|| {
            Arc::new(move |input: String| {
                let clock = Arc::clone(&now_for_share);
                Box::pin(async move {
                    let opts = FetchWeGameShareOptions {
                        post_fn: None,
                        timeout_ms: share_timeout,
                        now_ms: Some((clock)()),
                    };
                    fetch_wegame_share_snapshot(&input, opts).await
                })
            })
        });

        let fetch_ninja: FetchNinjaFn = options.fetch_ninja.unwrap_or_else(|| {
            Arc::new(move |input: String| {
                Box::pin(
                    async move { fetch_poe_ninja_character(&input, None, share_timeout).await },
                )
            })
        });

        let build_service = Arc::new(BuildService::new(BuildServiceDeps {
            store: Arc::clone(&store),
            now: Arc::clone(&now),
            has_engine,
            load_defense_panel: Some(load_defense_panel),
            fetch_share: Some(fetch_share),
            fetch_ninja: Some(fetch_ninja),
            assets_dir: Some(assets_dir.clone()),
        }));

        let clipboard_service = ClipboardService::new(Arc::clone(&clipboard), Arc::clone(&now));
        let trade_auth_store = Arc::new(TradeAuthStore::new(store.data_dir()));
        let plan_store = Arc::new(PlanStore::new(store.data_dir()));

        let explicit_cookies = options
            .trade_poe_session_id
            .as_deref()
            .and_then(parse_cn_trade_cookie);
        let env_cn_cookies = explicit_cookies.or_else(|| read_trade_cookies(TradeRealm::Cn));
        let explicit_trade_client = options.trade_client.is_some();

        let mut initial_clients: HashMap<TradeRealm, Arc<TradeClient>> = HashMap::new();
        match options.trade_client {
            Some(Some(client)) => {
                initial_clients.insert(TradeRealm::Cn, Arc::clone(&client));
                initial_clients.insert(TradeRealm::Intl, Arc::clone(&client));
                initial_clients.insert(TradeRealm::Tw, client);
            }
            Some(None) => {}
            None => {
                if let Some(ref cn_cookies) = env_cn_cookies {
                    let cn_client = TradeClient::new(TradeClientOptions {
                        realm: TradeRealm::Cn,
                        poe_session_id: Some(cn_cookies.cookie_header_value()),
                        base_url: None,
                        limiter: None,
                    });
                    initial_clients.insert(TradeRealm::Cn, Arc::new(cn_client));
                }
                initial_clients.insert(
                    TradeRealm::Intl,
                    Arc::new(TradeClient::new(TradeClientOptions {
                        realm: TradeRealm::Intl,
                        poe_session_id: read_trade_session(TradeRealm::Intl),
                        base_url: None,
                        limiter: None,
                    })),
                );
                if let Some(tw_sid) = read_trade_session(TradeRealm::Tw) {
                    initial_clients.insert(
                        TradeRealm::Tw,
                        Arc::new(TradeClient::new(TradeClientOptions {
                            realm: TradeRealm::Tw,
                            poe_session_id: Some(tw_sid),
                            base_url: None,
                            limiter: None,
                        })),
                    );
                }
            }
        }
        let trade_clients = Arc::new(RwLock::new(initial_clients));

        let clients_for_resolve = Arc::clone(&trade_clients);
        let auth_for_resolve = Arc::clone(&trade_auth_store);
        let env_cn_for_resolve = env_cn_cookies.clone();
        let resolve_client: ResolveTradeClientFn = Arc::new(move |realm: TradeRealm| {
            let clients = Arc::clone(&clients_for_resolve);
            let auth = Arc::clone(&auth_for_resolve);
            let env_cn = env_cn_for_resolve.clone();
            Box::pin(async move {
                if realm != TradeRealm::Cn || explicit_trade_client {
                    return clients
                        .read()
                        .expect("trade clients lock poisoned")
                        .get(&realm)
                        .cloned();
                }
                let saved = auth.read_cn_cookies().await;
                let effective = saved.or(env_cn);
                apply_cn_cookies_map(&clients, explicit_trade_client, effective.as_ref());
                clients
                    .read()
                    .expect("trade clients lock poisoned")
                    .get(&TradeRealm::Cn)
                    .cloned()
            })
        });

        let trade_service = TradeService::new(
            Arc::clone(&store),
            Arc::clone(&engine),
            Arc::clone(&trade_clients),
            Some(resolve_client),
            Arc::clone(&now),
            Some(assets_dir.clone()),
        );

        let plan_service = PlanService::new(
            Arc::clone(&store),
            plan_store,
            Arc::clone(&sim_service),
            Arc::clone(&build_service),
            Arc::clone(&trade_auth_store),
            env_cn_cookies.clone(),
            Arc::clone(&now),
            Some(assets_dir.clone()),
        );

        Ok(Self {
            store,
            assets_dir,
            clipboard,
            platform,
            now,
            engine,
            explicit_engine,
            pob_engine_ready_override,
            pob_version_override,
            asset_manager,
            ninja_service,
            sim_service,
            build_service,
            clipboard_service,
            trade_auth_store,
            env_cn_cookies,
            explicit_trade_client,
            trade_clients,
            trade_service,
            plan_service,
        })
    }

    fn elapsed(&self, started_at: u64) -> f64 {
        (self.now)().saturating_sub(started_at) as f64
    }

    fn is_engine_ready(&self) -> bool {
        self.pob_engine_ready_override.unwrap_or_else(|| {
            self.engine
                .read()
                .map(|guard| guard.is_some())
                .unwrap_or(false)
        })
    }

    fn refresh_engine_if_installed(&self) {
        if self.explicit_engine {
            return;
        }
        {
            let guard = self.engine.read().expect("pob engine lock poisoned");
            if guard.is_some() {
                return;
            }
        }
        if let Some(detected) = create_pob_engine_from_runtime(&DetectOptions {
            assets_dir: Some(self.assets_dir.clone()),
            ..DetectOptions::default()
        }) {
            let mut guard = self.engine.write().expect("pob engine lock poisoned");
            if guard.is_none() {
                *guard = Some(Arc::new(detected));
            }
        }
    }

    fn auth_snapshot(
        &self,
        saved: Option<CnTradeCookies>,
        started_at: u64,
    ) -> ToolResult<TradeAuthStatusOutput> {
        let (effective, source) = match saved {
            Some(s) => (Some(s), TradeAuthSource::Saved),
            None => match &self.env_cn_cookies {
                Some(e) => (Some(e.clone()), TradeAuthSource::Env),
                None => (None, TradeAuthSource::None),
            },
        };
        let masked_hint = effective
            .as_ref()
            .map(|c| mask_poe_session_id(&c.poe_session_id));
        let has_token = effective.as_ref().map(CnTradeCookies::has_token);
        ok_result(
            TradeAuthStatusOutput {
                realm: TradeRealm::Cn,
                configured: effective.is_some(),
                source,
                masked_hint,
                has_token,
                login_url: CN_TRADE_LOGIN_URL.to_owned(),
            },
            ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
            None,
        )
    }

    pub fn data_dir(&self) -> &Path {
        self.store.data_dir()
    }

    pub fn clipboard(&self) -> &Arc<dyn ClipboardProvider> {
        &self.clipboard
    }

    pub fn assets_root(&self) -> &Path {
        self.asset_manager.assets_root()
    }

    pub fn on_asset_progress(&self, listener: ProgressCallback) {
        self.asset_manager.add_progress_listener(listener);
    }

    pub async fn system_status(&self) -> ToolResult<SystemStatusOutput> {
        let started_at = (self.now)();
        let mut build_count = 0u64;
        let mut active_build_id = None;
        if let Ok(builds) = self.store.list().await {
            build_count = builds.len() as u64;
            active_build_id = self.store.get_active_build_id().await.ok().flatten();
        }

        let pob_engine_ready = self.is_engine_ready();
        let hints = if !pob_engine_ready {
            vec![
                "Headless PoB2 引擎未就绪：sim_* 精确模拟不可用；运行 poe2 system doctor --json 查看 LuaJIT 与 PoB2 数据目录诊断。"
                    .to_owned(),
            ]
        } else {
            vec![
                "Headless PoB2 引擎已就绪：sim_* 模拟结果 source=pob_engine，可视作权威数值。"
                    .to_owned(),
            ]
        };

        let active_engine = self
            .engine
            .read()
            .expect("pob engine lock poisoned")
            .clone();
        let engine_status = match active_engine {
            Some(ref eng) => Some(eng.get_status().await),
            None => None,
        };
        let pob_version = self
            .pob_version_override
            .clone()
            .or_else(|| engine_status.and_then(|s| s.version));

        ok_result(
            SystemStatusOutput {
                realm: Realm::Cn,
                pob_engine_ready,
                pob_version,
                active_build_id,
                build_count,
                watcher_count: 0,
                trade_rate_limit_state: self.trade_service.rate_limit_state(),
                clipboard: ClipboardPlatformStatus {
                    platform: self.platform.clone(),
                    provider: Some(self.clipboard.name().to_owned()),
                    available: self.clipboard.is_available(),
                },
                data_dir: self.store.data_dir().to_string_lossy().into_owned(),
                mcp_clients: None,
                mcp_http_url: None,
                desktop_version: None,
            },
            ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
            Some(hints),
        )
    }

    pub async fn system_doctor(&self) -> ToolResult<SystemDoctorOutput> {
        self.sim_service.system_doctor().await
    }

    pub async fn ninja_import_har(
        &self,
        input: &NinjaImportHarInput,
    ) -> ToolResult<NinjaImportHarOutput> {
        self.ninja_service.ninja_import_har(input).await
    }

    pub async fn ninja_analyze_meta(
        &self,
        input: &NinjaAnalyzeMetaInput,
    ) -> ToolResult<NinjaAnalyzeMetaOutput> {
        self.ninja_service.ninja_analyze_meta(input).await
    }

    pub async fn build_import(&self, input: &BuildImportInput) -> ToolResult<BuildImportOutput> {
        self.build_service.build_import(input).await
    }

    pub async fn build_save(&self, input: &BuildSaveInput) -> ToolResult<BuildSaveOutput> {
        self.build_service.build_save(input).await
    }

    pub async fn build_export(&self, input: &BuildExportInput) -> ToolResult<BuildExportOutput> {
        self.build_service.build_export(input).await
    }

    pub async fn build_select(&self, input: &BuildSelectInput) -> ToolResult<BuildSelectOutput> {
        self.build_service.build_select(input).await
    }

    pub async fn build_delete(&self, input: &BuildDeleteInput) -> ToolResult<BuildDeleteOutput> {
        self.build_service.build_delete(input).await
    }

    pub async fn build_list(&self) -> ToolResult<BuildListOutput> {
        self.build_service.build_list().await
    }

    pub async fn build_inspect(&self, input: &BuildInspectInput) -> ToolResult<BuildInspectOutput> {
        self.build_service.build_inspect(input).await
    }

    pub async fn clipboard_parse_text(
        &self,
        input: &ClipboardParseTextInput,
    ) -> ToolResult<ClipboardParseTextOutput> {
        self.clipboard_service.clipboard_parse_text(input).await
    }

    pub async fn clipboard_read_latest(
        &self,
        input: &ClipboardReadLatestInput,
    ) -> ToolResult<ClipboardReadLatestOutput> {
        self.clipboard_service.clipboard_read_latest(input).await
    }

    pub async fn sim_calc_stats(&self, input: &SimCalcStatsInput) -> ToolResult<SimCalcStatsOutput> {
        self.sim_service.sim_calc_stats(input).await
    }

    pub async fn sim_diagnose_defense(
        &self,
        input: &SimDiagnoseDefenseInput,
    ) -> ToolResult<SimDiagnoseDefenseOutput> {
        self.sim_service.sim_diagnose_defense(input).await
    }

    pub async fn sim_stat_weights(
        &self,
        input: &SimStatWeightsInput,
    ) -> ToolResult<SimStatWeightsOutput> {
        self.sim_service.sim_stat_weights(input).await
    }

    pub async fn sim_diff_item(&self, input: &SimDiffItemInput) -> ToolResult<SimDiffItemOutput> {
        self.sim_service.sim_diff_item(input).await
    }

    pub async fn sim_diff_tree(&self, input: &SimDiffTreeInput) -> ToolResult<SimDiffTreeOutput> {
        self.sim_service.sim_diff_tree(input).await
    }

    pub async fn trade_item_link(
        &self,
        input: &TradeItemLinkInput,
    ) -> ToolResult<TradeItemLinkOutput> {
        build_trade_item_link_with(input, &*self.now, Some(&self.assets_dir))
    }

    pub async fn item_share(&self, input: &ItemShareInput) -> ToolResult<ItemShareOutput> {
        share_item_with(input, &*self.now, Some(&self.assets_dir))
    }

    pub async fn trade_build_weighted_query(
        &self,
        input: &TradeBuildWeightedQueryInput,
    ) -> ToolResult<TradeBuildWeightedQueryOutput> {
        self.trade_service.trade_build_weighted_query(input).await
    }

    pub async fn trade_search_and_rank(
        &self,
        input: &TradeSearchAndRankInput,
    ) -> ToolResult<TradeSearchAndRankOutput> {
        self.trade_service.trade_search_and_rank(input).await
    }

    pub async fn trade_lookup_stats(
        &self,
        input: &TradeLookupStatsInput,
    ) -> ToolResult<TradeLookupStatsOutput> {
        self.trade_service.trade_lookup_stats(input).await
    }

    pub async fn trade_search_items(
        &self,
        input: &TradeSearchItemsInput,
    ) -> ToolResult<TradeSearchItemsOutput> {
        self.trade_service.trade_search_items(input).await
    }

    pub async fn plan_create(&self, input: &PlanCreateInput) -> ToolResult<PlanCreateOutput> {
        self.plan_service.plan_create(input).await
    }

    pub async fn plan_list(&self, input: &PlanListInput) -> ToolResult<PlanListOutput> {
        self.plan_service.plan_list(input).await
    }

    pub async fn plan_get(&self, input: &PlanGetInput) -> ToolResult<PlanGetOutput> {
        self.plan_service.plan_get(input).await
    }

    pub async fn plan_update_item_state(
        &self,
        input: &PlanUpdateItemStateInput,
    ) -> ToolResult<PlanUpdateItemStateOutput> {
        self.plan_service.plan_update_item_state(input).await
    }

    pub async fn plan_apply_to_build(
        &self,
        input: &PlanApplyToBuildInput,
    ) -> ToolResult<PlanApplyToBuildOutput> {
        self.plan_service.plan_apply_to_build(input).await
    }

    pub async fn plan_delete(&self, input: &PlanDeleteInput) -> ToolResult<PlanDeleteOutput> {
        self.plan_service.plan_delete(input).await
    }

    pub async fn plan_export_html(
        &self,
        input: &PlanExportHtmlInput,
    ) -> ToolResult<PlanExportHtmlOutput> {
        self.plan_service.plan_export_html(input).await
    }

    pub fn allowed_export_dirs(&self) -> Vec<PathBuf> {
        self.plan_service.allowed_export_dirs()
    }

    pub async fn trade_auth_status(&self) -> ToolResult<TradeAuthStatusOutput> {
        let started_at = (self.now)();
        let saved = self.trade_auth_store.read_cn_cookies().await;
        self.auth_snapshot(saved, started_at)
    }

    pub async fn trade_auth_set(
        &self,
        input: &TradeAuthUpdateInput,
    ) -> ToolResult<TradeAuthStatusOutput> {
        let started_at = (self.now)();
        let Some(raw) = input.raw_credential() else {
            return err_result(
                build_tool_error(
                    ErrorCode::InvalidInput,
                    "Cookie 格式无效，请粘贴有效的 POESESSID、完整请求 Cookie 或 Chrome Copy as cURL。",
                ),
                ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
            );
        };
        let saved_cookies = match self.trade_auth_store.write_cn_cookies(raw).await {
            Ok(c) => c,
            Err(_) => {
                return err_result(
                    build_tool_error(
                        ErrorCode::InvalidInput,
                        "Cookie 格式无效，请粘贴有效的 POESESSID、完整请求 Cookie 或 Chrome Copy as cURL。",
                    ),
                    ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
                );
            }
        };
        apply_cn_cookies_map(
            &self.trade_clients,
            self.explicit_trade_client,
            Some(&saved_cookies),
        );
        self.auth_snapshot(Some(saved_cookies), started_at)
    }

    pub async fn trade_auth_clear(&self) -> ToolResult<TradeAuthStatusOutput> {
        let started_at = (self.now)();
        if let Err(err) = self.trade_auth_store.clear_cn_session().await {
            return failure_result(err, ToolMetaSource::LocalStore, self.elapsed(started_at));
        }
        apply_cn_cookies_map(
            &self.trade_clients,
            self.explicit_trade_client,
            self.env_cn_cookies.as_ref(),
        );
        self.auth_snapshot(None, started_at)
    }

    pub async fn asset_status(&self) -> ToolResult<AssetStatusOutput> {
        let started_at = (self.now)();
        let data = self.asset_manager.get_status().await;
        ok_result(
            data,
            ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
            None,
        )
    }

    pub async fn asset_install(&self, input: &AssetInstallInput) -> ToolResult<AssetPackStatus> {
        let started_at = (self.now)();
        match self
            .asset_manager
            .install_pack(input.pack_id, input.manifest_url.as_deref())
            .await
        {
            Ok(data) => {
                if input.pack_id == AssetPackId::PackPob2 && data.state == AssetPackState::Installed
                {
                    self.refresh_engine_if_installed();
                }
                ok_result(
                    data,
                    ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
                    None,
                )
            }
            Err(err) => failure_result(err, ToolMetaSource::LocalStore, self.elapsed(started_at)),
        }
    }

    pub async fn asset_cancel(&self, input: &AssetCancelInput) -> ToolResult<AssetPackStatus> {
        let started_at = (self.now)();
        let data = self.asset_manager.cancel_pack(input.pack_id).await;
        ok_result(
            data,
            ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
            None,
        )
    }

    pub async fn asset_import(
        &self,
        pack_id: AssetPackId,
        archive_bytes: &[u8],
        options: ImportArchiveOptions,
    ) -> ToolResult<AssetPackStatus> {
        let started_at = (self.now)();
        match self
            .asset_manager
            .import_pack_archive(pack_id, archive_bytes, options)
            .await
        {
            Ok(data) => {
                if pack_id == AssetPackId::PackPob2 && data.state == AssetPackState::Installed {
                    self.refresh_engine_if_installed();
                }
                ok_result(
                    data,
                    ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
                    None,
                )
            }
            Err(err) => failure_result(err, ToolMetaSource::LocalStore, self.elapsed(started_at)),
        }
    }

    pub async fn dispose(&self) {
        let active = self
            .engine
            .read()
            .expect("pob engine lock poisoned")
            .clone();
        if let Some(eng) = active {
            eng.dispose().await;
        }
    }
}

pub fn create_poe2_core_service(options: CoreServiceOptions) -> CoreResult<Poe2CoreService> {
    Poe2CoreService::new(options)
}

fn apply_cn_cookies_map(
    clients: &RwLock<HashMap<TradeRealm, Arc<TradeClient>>>,
    explicit_trade_client: bool,
    cookies: Option<&CnTradeCookies>,
) {
    if explicit_trade_client {
        return;
    }
    let mut guard = clients.write().expect("trade clients lock poisoned");
    match cookies {
        None => {
            guard.remove(&TradeRealm::Cn);
        }
        Some(ck) => {
            if let Some(existing) = guard.get(&TradeRealm::Cn) {
                existing.set_cookies(Some(ck.clone()));
            } else {
                guard.insert(
                    TradeRealm::Cn,
                    Arc::new(TradeClient::new(TradeClientOptions {
                        realm: TradeRealm::Cn,
                        poe_session_id: Some(ck.cookie_header_value()),
                        base_url: None,
                        limiter: None,
                    })),
                );
            }
        }
    }
}
