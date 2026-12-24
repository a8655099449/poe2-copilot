import {
  AGENT_ACTIVITY_PATH,
  type AgentActivityHttpInput,
  errResult,
  McpSessionOutputSchema,
  SystemStatusOutputSchema,
  type ToolResult,
  toolResultSchema,
} from "@poe2-copilot/contracts";
import { DEFAULT_DAEMON_URL, readDaemonUrl } from "@poe2-copilot/core";
import { z } from "zod";
import type { ToolName } from "./tools.js";

const STATUS_PATH = "/api/v1/system/status";
const SESSION_PATH = "/api/v1/mcp/sessions";
const ResultSchema = toolResultSchema(z.unknown());

export function daemonUnavailable(
  message = "当前未检测到打开的客户端界面",
  durationMs = 0,
): ToolResult<never> {
  return errResult(
    {
      code: "UNSUPPORTED_OPERATION",
      message,
      retryable: true,
      suggestedNextAction: "请启动 PoE2 Copilot 客户端后重新连接 MCP。",
    },
    { source: "local_store", durationMs },
  );
}

type BusinessTool = Exclude<ToolName, `ui_${string}` | "agent_activity_report">;
const ROUTES: Record<BusinessTool, string> = {
  system_status: STATUS_PATH,
  system_doctor: "/api/v1/system/doctor",
  ninja_import_har: "/api/v1/ninja/import-har",
  ninja_analyze_meta: "/api/v1/ninja/analyze-meta",
  build_save: "/api/v1/builds",
  build_export: "/api/v1/builds/export",
  build_select: "/api/v1/builds/select",
  build_delete: "/api/v1/builds/delete",
  build_list: "/api/v1/builds",
  build_import: "/api/v1/builds/import",
  build_inspect: "/api/v1/builds",
  clipboard_parse_text: "/api/v1/clipboard/parse",
  clipboard_read_latest: "/api/v1/clipboard/read",
  sim_calc_stats: "/api/v1/sim/calc-stats",
  sim_diagnose_defense: "/api/v1/sim/diagnose-defense",
  sim_stat_weights: "/api/v1/sim/stat-weights",
  sim_diff_item: "/api/v1/sim/diff-item",
  sim_diff_tree: "/api/v1/sim/diff-tree",
  trade_item_link: "/api/v1/trade/item-link",
  item_share: "/api/v1/items/share",
  trade_build_weighted_query: "/api/v1/trade/build-weighted-query",
  trade_search_and_rank: "/api/v1/trade/search-and-rank",
  trade_lookup_stats: "/api/v1/trade/lookup-stats",
  trade_search_items: "/api/v1/trade/search",
  plan_create: "/api/v1/plans",
  plan_list: "/api/v1/plans",
  plan_get: "/api/v1/plans",
  plan_export_html: "/api/v1/plans/export-html",
};

export class DaemonClient {
  constructor(readonly url: string) {}

  reportActivity(input: AgentActivityHttpInput, timeoutMs = 4000): Promise<ToolResult<unknown>> {
    return this.request(AGENT_ACTIVITY_PATH, "POST", input, timeoutMs);
  }

  async request(
    path: string,
    method = "GET",
    body?: unknown,
    timeoutMs = 180_000,
  ): Promise<ToolResult<unknown>> {
    const started = Date.now();
    try {
      const response = await fetch(this.url + path, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        ...(body === undefined
          ? {}
          : {
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body),
            }),
      });
      const parsed = ResultSchema.safeParse(await response.json());
      if (
        parsed.success &&
        (parsed.data.ok ? parsed.data.data !== undefined : parsed.data.error !== undefined)
      ) {
        const { ok, data, error, meta, hints } = parsed.data;
        return {
          ok,
          meta,
          ...(data === undefined ? {} : { data }),
          ...(error ? { error } : {}),
          ...(hints ? { hints } : {}),
        };
      }
    } catch {
      // Do not retry proxied mutations or expose request payloads in errors.
    }
    return daemonUnavailable(
      "本地 Daemon 未响应，请检查客户端是否仍在运行。",
      Date.now() - started,
    );
  }

  invoke(name: BusinessTool, args: Record<string, unknown>): Promise<ToolResult<unknown>> {
    const route = ROUTES[name];
    if (name === "build_save")
      return this.request(
        `${route}/${encodeURIComponent(String(args.buildId))}/save`,
        "POST",
        args,
      );
    if (name === "build_inspect") {
      const query = new URLSearchParams();
      if (typeof args.section === "string") query.set("section", args.section);
      if (typeof args.slot === "string") query.set("slot", args.slot);
      return this.request(`${route}/${encodeURIComponent(String(args.buildId))}/inspect?${query}`);
    }
    if (name === "plan_list") {
      const query = new URLSearchParams();
      if (typeof args.buildId === "string" && args.buildId.length > 0) {
        query.set("buildId", args.buildId);
      }
      const suffix = query.size > 0 ? `?${query}` : "";
      return this.request(`${route}${suffix}`);
    }
    if (name === "plan_get") {
      return this.request(`${route}/${encodeURIComponent(String(args.planId))}`);
    }
    if (name === "system_status" || name === "system_doctor" || name === "build_list") {
      return this.request(route);
    }
    return this.request(route, "POST", args);
  }
}

export async function discoverDaemon(runtimeFile?: string): Promise<DaemonClient | undefined> {
  const candidates = new Set([await readDaemonUrl(runtimeFile), DEFAULT_DAEMON_URL]);
  for (const url of candidates) {
    if (!url) continue;
    const client = new DaemonClient(url);
    const result = await client.request(STATUS_PATH, "GET", undefined, 5000);
    if (result.ok && SystemStatusOutputSchema.safeParse(result.data).success) return client;
  }
  return undefined;
}

export class SessionHeartbeat {
  private id: string | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private pending: Promise<void> | undefined;

  constructor(private readonly daemon: DaemonClient) {}

  start(clientName: string, clientVersion: string | null): void {
    if (this.timer) return;
    const renew = () => {
      if (this.pending) return;
      this.pending = this.daemon
        .request(
          SESSION_PATH,
          "POST",
          {
            id: this.id,
            clientName,
            clientVersion,
          },
          4000,
        )
        .then((result) => {
          const parsed = McpSessionOutputSchema.safeParse(result.data);
          if (result.ok && parsed.success) this.id = parsed.data.id;
        })
        .finally(() => {
          this.pending = undefined;
        });
    };
    renew();
    this.timer = setInterval(renew, 5000);
    this.timer.unref();
  }

  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.pending;
    if (this.id) {
      const id = this.id;
      this.id = undefined;
      await this.daemon.request(
        `${SESSION_PATH}/${encodeURIComponent(id)}`,
        "DELETE",
        undefined,
        2000,
      );
    }
  }
}
