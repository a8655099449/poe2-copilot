import {
  TradeAuthUpdateInputSchema,
  TradeBuildWeightedQueryInputSchema,
  TradeItemLinkInputSchema,
  TradeSearchAndRankInputSchema,
} from "@poe2-copilot/contracts";
import type { Poe2CoreService } from "@poe2-copilot/core";
import type { Hono } from "hono";
import {
  invalidInput,
  isAllowedOrigin,
  jsonResponse,
  parseWithSchema,
  readJsonBody,
  runTool,
} from "../http.js";

export interface TradeRouteDeps {
  service: Poe2CoreService;
  allowProxiedOrigin?: boolean;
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

  app.get("/api/v1/trade/auth", () => runTool(() => deps.service.tradeAuthStatus()));

  app.post("/api/v1/trade/auth", async (c) => {
    if (
      !isAllowedOrigin(c.req.header("origin"), {
        allowProxied: deps.allowProxiedOrigin ?? false,
        host: c.req.header("host"),
        forwardedHost: c.req.header("x-forwarded-host"),
      })
    ) {
      return jsonResponse(invalidInput("市集授权配置仅接受本机来源"), 403);
    }
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(TradeAuthUpdateInputSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    return runTool(() => deps.service.tradeAuthSet(parsed.data));
  });

  app.delete("/api/v1/trade/auth", (c) => {
    if (
      !isAllowedOrigin(c.req.header("origin"), {
        allowProxied: deps.allowProxiedOrigin ?? false,
        host: c.req.header("host"),
        forwardedHost: c.req.header("x-forwarded-host"),
      })
    ) {
      return jsonResponse(invalidInput("市集授权清理仅接受本机来源"), 403);
    }
    return runTool(() => deps.service.tradeAuthClear());
  });
}
