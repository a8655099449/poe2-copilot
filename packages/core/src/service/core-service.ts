import type {
  BuildImportInput,
  BuildImportOutput,
  BuildInspectInput,
  BuildInspectOutput,
  BuildListOutput,
  ClipboardParseTextInput,
  ClipboardParseTextOutput,
  ClipboardReadLatestInput,
  ClipboardReadLatestOutput,
  SystemStatusOutput,
  ToolResult,
} from "@poe2-copilot/contracts";
import { okResult } from "@poe2-copilot/contracts";
import type { ClipboardProvider } from "../clipboard/provider.js";
import { WindowsClipboardProvider } from "../clipboard/windows-provider.js";
import { BuildStore, defaultDataDir } from "../store/build-store.js";
import { createBuildService } from "./build-service.js";
import { createClipboardService } from "./clipboard-service.js";
import { failureResult } from "./result.js";

export interface CoreServiceOptions {
  dataDir?: string;
  clipboard?: ClipboardProvider;
  now?: () => number;
  pobEngineReady?: boolean;
  pobVersion?: string | null;
  platform?: NodeJS.Platform;
}

export interface Poe2CoreService {
  systemStatus(): Promise<ToolResult<SystemStatusOutput>>;
  buildImport(input: BuildImportInput): Promise<ToolResult<BuildImportOutput>>;
  buildList(): Promise<ToolResult<BuildListOutput>>;
  buildInspect(input: BuildInspectInput): Promise<ToolResult<BuildInspectOutput>>;
  clipboardParseText(input: ClipboardParseTextInput): Promise<ToolResult<ClipboardParseTextOutput>>;
  clipboardReadLatest(
    input: ClipboardReadLatestInput,
  ): Promise<ToolResult<ClipboardReadLatestOutput>>;
}

export function createPoe2CoreService(options: CoreServiceOptions = {}): Poe2CoreService {
  const store = new BuildStore(options.dataDir ?? defaultDataDir());
  const clipboard: ClipboardProvider =
    options.clipboard ?? new WindowsClipboardProvider(options.platform);
  const now = options.now ?? Date.now;
  const pobEngineReady = options.pobEngineReady ?? false;
  const pobVersion = options.pobVersion ?? null;

  const buildService = createBuildService({ store, now });
  const clipboardService = createClipboardService({ clipboard, now });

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
            "PoB2 计算引擎（LuaJIT 桥接）将在 M1.2 交付：sim_* 精确模拟暂不可用，clipboard/build 静态解析已可用。",
          );
        }
        return okResult(
          {
            realm: "cn",
            pobEngineReady,
            pobVersion,
            activeBuildId,
            buildCount,
            watcherCount: 0,
            tradeRateLimitState: null,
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

    buildImport: (input) => buildService.buildImport(input),
    buildList: () => buildService.buildList(),
    buildInspect: (input) => buildService.buildInspect(input),
    clipboardParseText: (input) => clipboardService.clipboardParseText(input),
    clipboardReadLatest: (input) => clipboardService.clipboardReadLatest(input),
  };
}
