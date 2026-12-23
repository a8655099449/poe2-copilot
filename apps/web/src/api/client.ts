import type {
  PlanApplyToBuildInput,
  PlanApplyToBuildOutput,
  PlanCreateInput,
  PlanCreateOutput,
  PlanDeleteOutput,
  PlanExportHtmlInput,
  PlanExportHtmlOutput,
  PlanGetOutput,
  PlanItemStatus,
  PlanListOutput,
  PlanUpdateItemStateOutput,
  SimCalcStatsInput,
  SimCalcStatsOutput,
  ToolResult,
  TradeLookupStatsInput,
  TradeLookupStatsOutput,
  TradeSearchItemsInput,
  TradeSearchItemsOutput,
} from "@poe2-copilot/contracts";

function offlineResult<T>(): ToolResult<T> {
  return {
    ok: false,
    error: {
      code: "INTERNAL_ERROR",
      message: "无法连接本地守护服务（http://127.0.0.1:18888）",
      retryable: true,
      suggestedNextAction: "请先运行 pnpm dev:daemon（或 pnpm dev），确认 18888 端口未被占用。",
    },
    meta: { schemaVersion: "1.0", source: "local_store", durationMs: 0 },
  };
}

async function request<T>(path: string, init?: RequestInit): Promise<ToolResult<T>> {
  try {
    const response = await fetch(path, init);
    return (await response.json()) as ToolResult<T>;
  } catch {
    return offlineResult<T>();
  }
}

export const api = {
  get: <T>(path: string): Promise<ToolResult<T>> => request<T>(path),
  post: <T>(path: string, body?: unknown): Promise<ToolResult<T>> =>
    request<T>(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
    }),
  patch: <T>(path: string, body?: unknown): Promise<ToolResult<T>> =>
    request<T>(path, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
    }),
  delete: <T>(path: string): Promise<ToolResult<T>> => request<T>(path, { method: "DELETE" }),
};

export function inspectPath(buildId: string, section: string, slot?: string): string {
  const params = new URLSearchParams({ section });
  if (slot !== undefined) params.set("slot", slot);
  return `/api/v1/builds/${encodeURIComponent(buildId)}/inspect?${params.toString()}`;
}

export function errorText<T>(result: ToolResult<T>): string {
  if (result.ok) return "";
  return result.error?.message ?? "守护服务返回未知错误";
}

export function calcBuildStats(input: SimCalcStatsInput): Promise<ToolResult<SimCalcStatsOutput>> {
  return api.post<SimCalcStatsOutput>("/api/v1/sim/calc-stats", input);
}

export function lookupTradeStats(
  input: TradeLookupStatsInput,
): Promise<ToolResult<TradeLookupStatsOutput>> {
  return api.post<TradeLookupStatsOutput>("/api/v1/trade/lookup-stats", input);
}

export function searchTradeItems(
  input: TradeSearchItemsInput,
): Promise<ToolResult<TradeSearchItemsOutput>> {
  return api.post<TradeSearchItemsOutput>("/api/v1/trade/search", input);
}

export function listPlans(buildId?: string): Promise<ToolResult<PlanListOutput>> {
  const query = buildId ? `?buildId=${encodeURIComponent(buildId)}` : "";
  return api.get<PlanListOutput>(`/api/v1/plans${query}`);
}

export function getPlan(planId: string): Promise<ToolResult<PlanGetOutput>> {
  return api.get<PlanGetOutput>(`/api/v1/plans/${encodeURIComponent(planId)}`);
}

export function createPlan(input: PlanCreateInput): Promise<ToolResult<PlanCreateOutput>> {
  return api.post<PlanCreateOutput>("/api/v1/plans", input);
}

export function updatePlanItemState(
  planId: string,
  slot: string,
  status: PlanItemStatus,
): Promise<ToolResult<PlanUpdateItemStateOutput>> {
  return api.patch<PlanUpdateItemStateOutput>(
    `/api/v1/plans/${encodeURIComponent(planId)}/items/${encodeURIComponent(slot)}`,
    { status },
  );
}

export function applyPlanToBuild(
  planId: string,
  options?: Pick<PlanApplyToBuildInput, "onlyBought">,
): Promise<ToolResult<PlanApplyToBuildOutput>> {
  return api.post<PlanApplyToBuildOutput>(
    `/api/v1/plans/${encodeURIComponent(planId)}/apply`,
    options ?? {},
  );
}

export function deletePlan(planId: string): Promise<ToolResult<PlanDeleteOutput>> {
  return api.delete<PlanDeleteOutput>(`/api/v1/plans/${encodeURIComponent(planId)}`);
}

export function exportPlanHtml(
  input: PlanExportHtmlInput,
): Promise<ToolResult<PlanExportHtmlOutput>> {
  return api.post<PlanExportHtmlOutput>("/api/v1/plans/export-html", input);
}
