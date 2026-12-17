import type {
  ToolResult,
  TradeBuildWeightedQueryInput,
  TradeBuildWeightedQueryOutput,
  TradeRankedCandidate,
  TradeRateLimitState,
  TradeRealm,
  TradeSearchAndRankInput,
  TradeSearchAndRankOutput,
} from "@poe2-copilot/contracts";
import { errResult, okResult } from "@poe2-copilot/contracts";
import type { PobEngineAdapter } from "@poe2-copilot/pob-bridge";
import {
  buildTradeQuery,
  buildWeightFilters,
  type TradeClient,
  TradeHttpError,
  TradeRateLimitedError,
  TradeUnauthorizedError,
} from "@poe2-copilot/trade";
import { CoreError } from "../errors.js";
import type { BuildStore } from "../store/build-store.js";
import { buildToolError } from "./result.js";
import { callEngine, loadBuildXml, pctDelta } from "./sim-shared.js";
import { currencyRatesFromEnv, priceInDivines } from "./trade-currency.js";
import { tradeListingToPobText } from "./trade-item.js";

export interface TradeServiceDeps {
  store: BuildStore;
  engine: PobEngineAdapter | null;
  /** 按区服分别持有客户端（各自独立限流状态）；null 表示该区服未启用网络检索。 */
  clients: Readonly<Record<TradeRealm, TradeClient | null>>;
  resolveClient?: (realm: TradeRealm) => Promise<TradeClient | null>;
  now: () => number;
}

export interface TradeService {
  tradeBuildWeightedQuery(
    input: TradeBuildWeightedQueryInput,
  ): Promise<ToolResult<TradeBuildWeightedQueryOutput>>;
  tradeSearchAndRank(input: TradeSearchAndRankInput): Promise<ToolResult<TradeSearchAndRankOutput>>;
  rateLimitState(): TradeRateLimitState | null;
}

const WEB_FALLBACK: Readonly<Record<TradeRealm, string>> = {
  cn: "https://poe.game.qq.com/trade2/search/poe2",
  intl: "https://www.pathofexile.com/trade2/search/poe2",
  tw: "https://pathofexile.tw/trade2/search/poe2",
};

interface PreparedQuery {
  xml: string;
  hints: string[];
  query: ReturnType<typeof buildTradeQuery>;
  weights: ReturnType<typeof buildWeightFilters>["used"];
}

export function createTradeService(deps: TradeServiceDeps): TradeService {
  const { store, engine, clients, now } = deps;

  const fail = (error: unknown, startedAt: number): ToolResult<never> => {
    const code = error instanceof CoreError ? error.code : "INTERNAL_ERROR";
    return errResult(buildToolError(code, error instanceof Error ? error.message : String(error)), {
      source: "trade_api",
      durationMs: now() - startedAt,
    });
  };

  const prepare = async (
    buildId: string,
    slot: string,
    topN: number,
    maxPriceDiv: number | undefined,
    overrides: Readonly<Record<string, string>>,
  ): Promise<PreparedQuery> => {
    const { xml, hints } = await loadBuildXml(store, buildId);
    const weights = await callEngine(engine, (active) =>
      active.calcStatWeights({ buildXml: xml, metric: "balanced" }),
    );
    const panel = await callEngine(engine, (active) =>
      active.calcStats({ buildXml: xml, preset: "mapping" }),
    );
    const resistNames = {
      火焰抗性: "fire",
      冰霜抗性: "cold",
      闪电抗性: "lightning",
      混沌抗性: "chaos",
    } as const;
    const adjusted = weights.weights.map((entry) => {
      const key = resistNames[entry.stat as keyof typeof resistNames];
      if (!key || panel.resists[key] === null) return entry;
      // Give capped resistances a modest preference for spare capacity, not a simulated DPS gain.
      const value = panel.resists[key];
      const deficit = value === null ? 0 : Math.max(0, 75 - value);
      const canRollResist = /Ring|Amulet|Belt|Armour|Helmet|Gloves|Boots/.test(slot);
      return canRollResist
        ? { ...entry, strategyBonusPct: 0.1 + Math.min(1, deficit / 75) }
        : entry;
    });
    const built = buildWeightFilters(adjusted, topN, overrides);
    if (built.used.length === 0) {
      throw new CoreError(
        "UNSUPPORTED_OPERATION",
        "当前构筑的词缀权重均无已核实的官方 statId，无法组装加权查询；可用 statIdOverrides 手动指定。",
      );
    }
    return {
      xml,
      hints: [
        ...hints,
        ...(weights.engineWarnings ?? []),
        "抗性策略额外偏好用于保留换装余量（strategyBonusPct，不是 PoB2 模拟增幅）；逐件复核抗性。",
      ],
      query: buildTradeQuery(built.filters, maxPriceDiv, slot),
      weights: built.used,
    };
  };

  const webUrlOf = (
    realm: TradeRealm,
    league: string,
    searchId: string | null,
    query: PreparedQuery["query"],
  ): string => {
    const client = clients[realm];
    if (client !== null) return client.webUrl(league, searchId, query);
    const base = `${WEB_FALLBACK[realm]}/${encodeURIComponent(league)}`;
    return searchId === null
      ? `${base}?q=${encodeURIComponent(JSON.stringify({ query }))}`
      : `${base}/${searchId}`;
  };

  const degradeHint = (error: unknown): string => {
    if (error instanceof TradeUnauthorizedError) {
      return `${error.message}；已降级为 L0 网页直达链接（零交易动作，不会自动密语/买货）。`;
    }
    if (error instanceof TradeRateLimitedError) {
      return `触发官方市集限流（需等待 ${error.retryAfterMs}ms）；已降级为 L0 网页直达链接，严禁绕过限流。`;
    }
    if (error instanceof TradeHttpError) {
      if (error.status === 400) {
        return `${error.message}；官方对匿名查询有复杂度上限（加权条件过多会触发），在「设置」中配置国服 POESESSID 或环境变量 POE2_CN_POESESSID 登录后可提高额度；已降级为 L0 网页直达链接（零交易动作）。`;
      }
      return `${error.message}；已降级为 L0 网页直达链接（零交易动作）。`;
    }
    return "市集请求失败，已降级为 L0 网页直达链接（零交易动作）。";
  };

  return {
    async tradeBuildWeightedQuery(
      input: TradeBuildWeightedQueryInput,
    ): Promise<ToolResult<TradeBuildWeightedQueryOutput>> {
      const startedAt = now();
      try {
        const prepared = await prepare(
          input.buildId,
          input.slot,
          input.topN,
          input.maxPriceDiv,
          input.statIdOverrides ?? {},
        );
        let searchId: string | null = null;
        let complexity: number | null = null;
        let total: number | null = null;
        const client = deps.resolveClient
          ? await deps.resolveClient(input.realm)
          : clients[input.realm];
        const hints: string[] = [
          `按 ${prepared.weights.length} 条已核实词缀权重组装 Weighted Sum Query，查询强制 status=securable 一口价。`,
          ...prepared.hints,
        ];
        if (client === null) {
          hints.push("市集客户端未配置；已生成查询条件与 L0 网页直达链接。");
        } else {
          try {
            const search = await client.search(input.league, prepared.query);
            searchId = search.searchId;
            complexity = search.complexity;
            total = search.total ?? search.ids.length;
            hints.push(`官方市集搜索已生成 queryId，共 ${search.ids.length} 条候选挂单。`);
          } catch (error) {
            hints.push(degradeHint(error));
          }
        }
        return okResult(
          {
            buildId: input.buildId,
            slot: input.slot,
            realm: input.realm,
            league: input.league,
            query: prepared.query,
            weights: prepared.weights,
            searchId,
            complexity,
            total,
            webUrl: webUrlOf(input.realm, input.league, searchId, prepared.query),
            degraded: searchId === null,
          },
          { source: "trade_api", durationMs: now() - startedAt },
          hints,
        );
      } catch (error) {
        return fail(error, startedAt);
      }
    },

    async tradeSearchAndRank(
      input: TradeSearchAndRankInput,
    ): Promise<ToolResult<TradeSearchAndRankOutput>> {
      const startedAt = now();
      try {
        const prepared = await prepare(
          input.buildId,
          input.slot,
          input.topN,
          input.maxPriceDiv,
          input.statIdOverrides ?? {},
        );
        const hints: string[] = [
          `按 ${prepared.weights.length} 条已核实词缀权重检索，逐件送入内置 PoB2 计算真实增幅。`,
          ...prepared.hints,
        ];
        const client = deps.resolveClient
          ? await deps.resolveClient(input.realm)
          : clients[input.realm];
        if (client === null) {
          hints.push("市集客户端未配置；仅返回查询条件与 L0 网页直达链接。");
          return okResult(
            {
              buildId: input.buildId,
              slot: input.slot,
              realm: input.realm,
              league: input.league,
              query: prepared.query,
              weights: prepared.weights,
              searchId: null,
              total: null,
              fetchedCount: 0,
              ranked: [],
              webUrl: webUrlOf(input.realm, input.league, null, prepared.query),
              degraded: true,
              rateLimit: null,
            },
            { source: "trade_api", durationMs: now() - startedAt },
            hints,
          );
        }

        let search: Awaited<ReturnType<TradeClient["search"]>>;
        const rates = { ...currencyRatesFromEnv(), ...input.currencyRates };
        let searchQuery = prepared.query;
        if (input.maxPriceDiv !== undefined && (rates.exaltedPerDivine || rates.chaosPerDivine)) {
          searchQuery = buildTradeQuery(
            prepared.query.stats[0]?.filters.map((f) => ({
              ...f,
              disabled: f.disabled ?? false,
            })) ?? [],
            undefined,
            input.slot,
          );
          hints.push("已启用跨通货本机汇率，服务器不限制单一通货；候选按神圣石预算本地过滤。");
        }
        try {
          // With local cross-currency rates, retrieve mixed-currency listings and enforce budget locally.
          search = await client.search(input.league, searchQuery);
        } catch (error) {
          hints.push(degradeHint(error));
          return okResult(
            {
              buildId: input.buildId,
              slot: input.slot,
              realm: input.realm,
              league: input.league,
              query: prepared.query,
              weights: prepared.weights,
              searchId: null,
              total: null,
              fetchedCount: 0,
              ranked: [],
              webUrl: webUrlOf(input.realm, input.league, null, prepared.query),
              degraded: true,
              rateLimit: client.rateLimitState(),
            },
            { source: "trade_api", durationMs: now() - startedAt },
            hints,
          );
        }

        const webUrl = webUrlOf(input.realm, input.league, search.searchId, prepared.query);
        const wanted = search.ids.slice(0, input.limit);
        let listings: Awaited<ReturnType<TradeClient["fetchListings"]>> = [];
        try {
          listings = await client.fetchListings(wanted, search.searchId);
        } catch (error) {
          hints.push(degradeHint(error));
        }
        hints.push(`已拉取 ${listings.length} 件挂单，正在逐件模拟。`);

        const ranked: TradeRankedCandidate[] = [];
        let skippedPrice = 0;
        for (const listing of listings) {
          const priceDiv = priceInDivines(listing.price, rates);
          if (
            input.maxPriceDiv !== undefined &&
            (priceDiv === null || priceDiv > input.maxPriceDiv)
          ) {
            skippedPrice++;
            continue;
          }
          const converted = tradeListingToPobText(listing, input.realm, input.slot);
          if (converted.warnings.length > 0) hints.push(...converted.warnings);
          if (converted.text.length === 0) continue;
          try {
            const diff = await callEngine(engine, (active) =>
              active.diffItem({
                buildXml: prepared.xml,
                slot: input.slot,
                itemText: converted.text,
                preset: input.preset,
              }),
            );
            const dpsDeltaPct = pctDelta(diff.baseline.fullDps, diff.candidate.fullDps);
            const ehpDeltaPct = pctDelta(diff.baseline.ehp, diff.candidate.ehp);
            const resistBroken = (["fire", "cold", "lightning", "chaos"] as const).some((key) => {
              const before = diff.baseline.resists[key],
                after = diff.candidate.resists[key];
              return before !== null && after !== null && after < 75 && after < before;
            });
            const score =
              resistBroken || diff.requirementBroken || dpsDeltaPct === null || ehpDeltaPct === null
                ? null
                : priceDiv === null || priceDiv <= 0
                  ? null
                  : Math.round(((dpsDeltaPct + ehpDeltaPct * 0.5) / priceDiv) * 100) / 100;
            ranked.push({
              id: listing.id,
              name: typeof listing.item.name === "string" ? listing.item.name : null,
              baseType:
                typeof listing.item.baseType === "string"
                  ? listing.item.baseType
                  : typeof listing.item.typeLine === "string"
                    ? listing.item.typeLine
                    : null,
              rarity: typeof listing.item.rarity === "string" ? listing.item.rarity : null,
              price: listing.price,
              priceDiv,
              sellerOnline: listing.sellerOnline,
              dpsDeltaPct,
              ehpDeltaPct,
              spiritDelta:
                diff.baseline.spirit.used === null || diff.candidate.spirit.used === null
                  ? null
                  : diff.candidate.spirit.used - diff.baseline.spirit.used,
              resistDeltaFire:
                diff.baseline.resists.fire === null || diff.candidate.resists.fire === null
                  ? null
                  : Math.round((diff.candidate.resists.fire - diff.baseline.resists.fire) * 100) /
                    100,
              resistDeltaChaos:
                diff.baseline.resists.chaos === null || diff.candidate.resists.chaos === null
                  ? null
                  : Math.round((diff.candidate.resists.chaos - diff.baseline.resists.chaos) * 100) /
                    100,
              requirementBroken: diff.requirementBroken,
              score,
              webUrl,
              engineWarnings: [
                ...new Set([...converted.warnings, ...(diff.candidate.engineWarnings ?? [])]),
              ],
            });
          } catch (error) {
            hints.push(
              `挂单 ${listing.id.slice(0, 8)} 模拟失败：${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }

        if (skippedPrice)
          hints.push(`已按神圣石预算过滤 ${skippedPrice} 件（超预算或缺少可靠汇率）。`);
        ranked.sort((a, b) => {
          if (a.score === null && b.score === null) return 0;
          if (a.score === null) return 1;
          if (b.score === null) return -1;
          return b.score - a.score;
        });
        if (ranked.some((candidate) => candidate.requirementBroken)) {
          hints.push("部分候选换装后属性/精魂不达标，已降序并禁止仅凭 DPS 涨幅推荐。");
        }
        return okResult(
          {
            buildId: input.buildId,
            slot: input.slot,
            realm: input.realm,
            league: input.league,
            query: searchQuery,
            weights: prepared.weights,
            searchId: search.searchId,
            total: search.total ?? search.ids.length,
            fetchedCount: listings.length,
            ranked,
            webUrl,
            degraded: listings.length === 0,
            rateLimit: client.rateLimitState(),
          },
          { source: "trade_api", durationMs: now() - startedAt },
          hints,
        );
      } catch (error) {
        return fail(error, startedAt);
      }
    },

    rateLimitState(): TradeRateLimitState | null {
      return (
        clients.cn?.rateLimitState() ??
        clients.intl?.rateLimitState() ??
        clients.tw?.rateLimitState() ??
        null
      );
    },
  };
}
