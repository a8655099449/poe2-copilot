import type {
  BuildDeleteInput,
  BuildDeleteOutput,
  BuildExportInput,
  BuildExportOutput,
  BuildImportInput,
  BuildImportOutput,
  BuildInspectInput,
  BuildInspectOutput,
  BuildListOutput,
  BuildSaveInput,
  BuildSaveOutput,
  BuildSelectInput,
  BuildSelectOutput,
  ClipboardParseTextInput,
  ClipboardParseTextOutput,
  ClipboardReadLatestInput,
  ClipboardReadLatestOutput,
  ItemShareInput,
  ItemShareOutput,
  NinjaAnalyzeHttpInput,
  NinjaAnalyzeMetaOutput,
  NinjaImportHarOutput,
  NinjaImportHttpInput,
  SimCalcStatsInput,
  SimCalcStatsOutput,
  SimDiagnoseDefenseInput,
  SimDiagnoseDefenseOutput,
  SimDiffItemInput,
  SimDiffItemOutput,
  SimStatWeightsInput,
  SimStatWeightsOutput,
  SystemDoctorOutput,
  SystemStatusOutput,
  ToolResult,
  TradeBuildWeightedQueryInput,
  TradeBuildWeightedQueryOutput,
  TradeItemLinkInput,
  TradeItemLinkOutput,
  TradeRealm,
  TradeSearchAndRankInput,
  TradeSearchAndRankOutput,
} from "@poe2-copilot/contracts";
import { okResult } from "@poe2-copilot/contracts";
import {
  createPobEngineFromRuntime,
  type PobEngineAdapter,
  type PobRuntimeDetection,
} from "@poe2-copilot/pob-bridge";
import { readTradeSession, TradeClient } from "@poe2-copilot/trade";
import type { ClipboardProvider } from "../clipboard/provider.js";
import { WindowsClipboardProvider } from "../clipboard/windows-provider.js";
import { fetchPoeNinjaCharacter } from "../parsers/poe-ninja/fetch-ninja.js";
import { fetchWeGameShareSnapshot } from "../parsers/wegame/fetch-share.js";
import { BuildStore, defaultDataDir } from "../store/build-store.js";
import { createBuildService } from "./build-service.js";
import { createClipboardService } from "./clipboard-service.js";
import { shareItem } from "./item-share.js";
import { createNinjaService } from "./ninja-service.js";
import { failureResult } from "./result.js";
import { createSimService } from "./sim-service.js";
import { buildTradeItemLink } from "./trade-item-link.js";
import { createTradeService } from "./trade-service.js";

export interface CoreServiceOptions {
  dataDir?: string;
  clipboard?: ClipboardProvider;
  now?: () => number;
  /** 显式注入引擎（测试用 Mock）；undefined 时按真实运行环境探测。 */
  pobEngine?: PobEngineAdapter | null;
  pobEngineReady?: boolean;
  pobVersion?: string | null;
  platform?: NodeJS.Platform;
  detectRuntime?: () => PobRuntimeDetection;
  /** 显式注入 fetch（测试用 Mock，保证 wegame_share 单测 100% 离线）。 */
  fetch?: typeof fetch;
  /** WeGame 分享接口超时毫秒数（默认 15s）。 */
  wegameShareTimeoutMs?: number;
  /** 显式注入市集客户端（测试用 Mock HTTP Server）；undefined 时按环境创建。 */
  tradeClient?: TradeClient | null;
  /** 市集区服（默认国服）。 */
  tradeRealm?: TradeRealm;
  /** 国服 POESESSID；仅本地持有，绝不写入日志或返回值。 */
  tradePoeSessionId?: string | null;
}

export interface Poe2CoreService {
  systemStatus(): Promise<ToolResult<SystemStatusOutput>>;
  systemDoctor(): Promise<ToolResult<SystemDoctorOutput>>;
  buildSave(input: BuildSaveInput): Promise<ToolResult<BuildSaveOutput>>;
  buildExport(input: BuildExportInput): Promise<ToolResult<BuildExportOutput>>;
  buildSelect(input: BuildSelectInput): Promise<ToolResult<BuildSelectOutput>>;
  buildDelete(input: BuildDeleteInput): Promise<ToolResult<BuildDeleteOutput>>;
  buildImport(input: BuildImportInput): Promise<ToolResult<BuildImportOutput>>;
  buildList(): Promise<ToolResult<BuildListOutput>>;
  buildInspect(input: BuildInspectInput): Promise<ToolResult<BuildInspectOutput>>;
  ninjaImportHar(input: NinjaImportHttpInput): Promise<ToolResult<NinjaImportHarOutput>>;
  ninjaAnalyzeMeta(input: NinjaAnalyzeHttpInput): Promise<ToolResult<NinjaAnalyzeMetaOutput>>;
  clipboardParseText(input: ClipboardParseTextInput): Promise<ToolResult<ClipboardParseTextOutput>>;
  clipboardReadLatest(
    input: ClipboardReadLatestInput,
  ): Promise<ToolResult<ClipboardReadLatestOutput>>;
  simCalcStats(input: SimCalcStatsInput): Promise<ToolResult<SimCalcStatsOutput>>;
  simDiagnoseDefense(input: SimDiagnoseDefenseInput): Promise<ToolResult<SimDiagnoseDefenseOutput>>;
  simStatWeights(input: SimStatWeightsInput): Promise<ToolResult<SimStatWeightsOutput>>;
  simDiffItem(input: SimDiffItemInput): Promise<ToolResult<SimDiffItemOutput>>;
  tradeItemLink(input: TradeItemLinkInput): Promise<ToolResult<TradeItemLinkOutput>>;
  itemShare(input: ItemShareInput): Promise<ToolResult<ItemShareOutput>>;
  tradeBuildWeightedQuery(
    input: TradeBuildWeightedQueryInput,
  ): Promise<ToolResult<TradeBuildWeightedQueryOutput>>;
  tradeSearchAndRank(input: TradeSearchAndRankInput): Promise<ToolResult<TradeSearchAndRankOutput>>;
  /** 释放常驻引擎子进程（CLI 单次执行结束时必须调用，否则进程不会退出）。 */
  dispose(): Promise<void>;
}

export function createPoe2CoreService(options: CoreServiceOptions = {}): Poe2CoreService {
  const store = new BuildStore(options.dataDir ?? defaultDataDir());
  const clipboard: ClipboardProvider =
    options.clipboard ?? new WindowsClipboardProvider(options.platform);
  const now = options.now ?? Date.now;
  const engine = options.pobEngine !== undefined ? options.pobEngine : createPobEngineFromRuntime();
  const pobEngineReady = options.pobEngineReady ?? engine !== null;

  const simService = createSimService({
    store,
    engine,
    now,
    ...(options.detectRuntime !== undefined ? { detectRuntime: options.detectRuntime } : {}),
  });
  const buildService = createBuildService({
    store,
    now,
    ...(engine !== null
      ? { loadDefensePanel: (buildId) => simService.loadDefensePanel(buildId) }
      : {}),
    fetchShare: (input) =>
      fetchWeGameShareSnapshot(input, {
        now,
        ...(options.fetch !== undefined ? { fetch: options.fetch } : {}),
        ...(options.wegameShareTimeoutMs !== undefined
          ? { timeoutMs: options.wegameShareTimeoutMs }
          : {}),
      }),
    fetchNinja: (input) =>
      fetchPoeNinjaCharacter(input, {
        ...(options.fetch !== undefined ? { fetch: options.fetch } : {}),
        ...(options.wegameShareTimeoutMs !== undefined
          ? { timeoutMs: options.wegameShareTimeoutMs }
          : {}),
      }),
  });
  const clipboardService = createClipboardService({ clipboard, now });
  const ninjaService = createNinjaService({ now });
  const poeSessionId = options.tradePoeSessionId ?? null;
  const makeTradeClient = (realm: TradeRealm): TradeClient =>
    new TradeClient({
      realm,
      poeSessionId:
        realm === "cn" ? (poeSessionId ?? readTradeSession("cn")) : readTradeSession("intl"),
      ...(options.fetch !== undefined ? { fetchImpl: options.fetch } : {}),
      now,
    });
  const tradeClients: Readonly<Record<TradeRealm, TradeClient | null>> =
    options.tradeClient !== undefined
      ? { cn: options.tradeClient, intl: options.tradeClient, tw: options.tradeClient }
      : {
          cn: (poeSessionId ?? readTradeSession("cn")) ? makeTradeClient("cn") : null,
          intl: makeTradeClient("intl"),
          tw: readTradeSession("tw") ? makeTradeClient("tw") : null,
        };
  const tradeService = createTradeService({ store, engine, clients: tradeClients, now });

  return {
    async systemStatus(): Promise<ToolResult<SystemStatusOutput>> {
      const startedAt = now();
      try {
        let buildCount = 0;
        let activeBuildId: string | null = null;
        try {
          const builds = await store.list();
          buildCount = builds.length;
          activeBuildId = await store.getActiveBuildId();
        } catch {
          // 仓储损坏不影响 system_status 的可用性自检，但要在提示中暴露。
        }
        const hints: string[] = [];
        if (!pobEngineReady) {
          hints.push(
            "Headless PoB2 引擎未就绪：sim_* 精确模拟不可用；运行 poe2 system doctor --json 查看 LuaJIT 与 PoB2 数据目录诊断。",
          );
        } else {
          hints.push(
            "Headless PoB2 引擎已就绪：sim_* 模拟结果 source=pob_engine，可视作权威数值。",
          );
        }
        const engineStatus = engine === null ? null : await engine.getStatus();
        const pobVersion = options.pobVersion ?? engineStatus?.version ?? null;
        return okResult(
          {
            realm: "cn",
            pobEngineReady,
            pobVersion,
            activeBuildId,
            buildCount,
            watcherCount: 0,
            tradeRateLimitState: tradeService.rateLimitState(),
            clipboard: {
              platform: options.platform ?? process.platform,
              provider: clipboard.name,
              available: clipboard.isAvailable(),
            },
            dataDir: store.dataDir,
          },
          { source: "local_store", durationMs: now() - startedAt },
          hints,
        );
      } catch (error) {
        return failureResult(error, "local_store", now() - startedAt);
      }
    },

    systemDoctor: () => simService.systemDoctor(),
    buildSave: (input) => buildService.buildSave(input),
    buildExport: (input) => buildService.buildExport(input),
    buildSelect: (input) => buildService.buildSelect(input),
    buildDelete: (input) => buildService.buildDelete(input),
    buildImport: (input) => buildService.buildImport(input),
    buildList: () => buildService.buildList(),
    buildInspect: (input) => buildService.buildInspect(input),
    ninjaImportHar: (input) => ninjaService.ninjaImportHar(input),
    ninjaAnalyzeMeta: (input) => ninjaService.ninjaAnalyzeMeta(input),
    clipboardParseText: (input) => clipboardService.clipboardParseText(input),
    clipboardReadLatest: (input) => clipboardService.clipboardReadLatest(input),
    simCalcStats: (input) => simService.simCalcStats(input),
    simDiagnoseDefense: (input) => simService.simDiagnoseDefense(input),
    simStatWeights: (input) => simService.simStatWeights(input),
    simDiffItem: (input) => simService.simDiffItem(input),
    tradeItemLink: async (input) => buildTradeItemLink(input, now),
    itemShare: async (input) => shareItem(input, now),
    tradeBuildWeightedQuery: (input) => tradeService.tradeBuildWeightedQuery(input),
    tradeSearchAndRank: (input) => tradeService.tradeSearchAndRank(input),
    dispose: () => (engine === null ? Promise.resolve() : engine.dispose()),
  };
}
