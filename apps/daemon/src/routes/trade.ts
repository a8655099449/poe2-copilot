import {
  TradeBuildWeightedQueryInputSchema,
  TradeItemLinkInputSchema,
  TradeSearchAndRankInputSchema,
} from "@poe2-copilot/contracts";
import type { Poe2CoreService } from "@poe2-copilot/core";
import type { Hono } from "hono";
import { jsonResponse, parseWithSchema, readJsonBody, runTool } from "../http.js";

export interface TradeRouteDeps {
  service: Poe2CoreService;
}

export function registerTradeRoutes(app: Hono, deps: TradeRouteDeps): void {
  app.post("/api/v1/trade/item-link", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(TradeItemLinkInputSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    return runTool(() => deps.service.tradeItemLink(parsed.data));
  });

  app.post("/api/v1/trade/build-weighted-query", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(TradeBuildWeightedQueryInputSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    return runTool(() => deps.service.tradeBuildWeightedQuery(parsed.data));
  });

  app.post("/api/v1/trade/search-and-rank", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(TradeSearchAndRankInputSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    return runTool(() => deps.service.tradeSearchAndRank(parsed.data));
  });
}
