import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPoe2CoreService, StaticClipboardProvider } from "@poe2-copilot/core";
import type {
  CalcStatsRequest,
  CalcStatsResult,
  DiffItemRequest,
  DiffItemResult,
  PobEngineAdapter,
  PobEngineStatus,
  StatWeightsRequest,
  StatWeightsResult,
} from "@poe2-copilot/pob-bridge";
import { TradeClient } from "@poe2-copilot/trade";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const FIXTURES = new URL("../../../fixtures/", import.meta.url);

function fixturePath(name: string): string {
  return fileURLToPath(new URL(name, FIXTURES));
}

function panel(fullDps: number, ehp: number): CalcStatsResult {
  return {
    fullDps,
    ehp,
    maxHit: { phys: 3000, fire: 4000, cold: 4000, lightning: 4000, chaos: 1500 },
    resists: {
      fire: 75,
      cold: 75,
      lightning: 75,
      chaos: 10,
      maxFire: 75,
      maxCold: 75,
      maxLightning: 75,
      maxChaos: 0,
    },
    spirit: { used: 60, max: 100 },
    recovery: { lifePerSecond: 150, esPerSecond: null },
  };
}

/** 按候选物品文本返回不同 diff 面板，用于验证排序。 */
class RankingEngine implements PobEngineAdapter {
  async getStatus(): Promise<PobEngineStatus> {
    return { running: true, version: "mock-1.0", restarts: 0 };
  }
  async calcStats(_request: CalcStatsRequest): Promise<CalcStatsResult> {
    return panel(1_000_000, 6000);
  }
  async diffItem(request: DiffItemRequest): Promise<DiffItemResult> {
    const candidate = request.itemText.includes("+50 to maximum Life")
      ? panel(1_100_000, 6600)
      : panel(1_050_000, 6300);
    return {
      baseline: panel(1_000_000, 6000),
      candidate,
      requirementBroken: false,
      attributeShortfalls: [],
    };
  }
  async calcStatWeights(_request: StatWeightsRequest): Promise<StatWeightsResult> {
    return {
      baseline: { fullDps: 1_000_000, ehp: 6000 },
      weights: [
        { stat: "生命", unit: "+10 最大生命", gainPct: 5, gainValue: 50_000 },
        { stat: "敏捷", unit: "+10 敏捷", gainPct: 3, gainValue: 30_000 },
        { stat: "未知属性", unit: "%", gainPct: 2, gainValue: 20_000 },
      ],
    };
  }
  async dispose(): Promise<void> {}
}

const ITEMS = [
  {
    id: "item-weak",
    listing: {
      price: { amount: 3, currency: "divine" },
      account: { name: "seller1", online: { status: "online" } },
    },
    item: {
      name: "Ring of Enough",
      typeLine: "Gold Ring",
      baseType: "Gold Ring",
      rarity: "Rare",
      ilvl: 80,
      implicitMods: [],
      explicitMods: [{ description: "+30 to maximum Life" }],
    },
  },
  {
    id: "item-strong",
    listing: {
      price: { amount: 12, currency: "divine" },
      account: { name: "seller2", online: { status: "online" } },
    },
    item: {
      name: "Ring of Plenty",
      typeLine: "Gold Ring",
      baseType: "Gold Ring",
      rarity: "Rare",
      ilvl: 82,
      implicitMods: [],
      explicitMods: [{ description: "+50 to maximum Life" }],
    },
  },
];

let server: Server | null = null;
let baseUrl = "";
let tempDir = "";

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "poe2-trade-"));
  server = createServer((request, response) => {
    const headers = {
      "content-type": "application/json",
      "x-rate-limit-policy": "trade-search-request-limit",
      "x-rate-limit-rules": "Ip",
      "x-rate-limit-ip": "5:10:60",
      "x-rate-limit-ip-state": "1:10:0",
    };
    if (request.url?.startsWith("/search/")) {
      response.writeHead(200, headers);
      response.end(
        JSON.stringify({
          id: "search-1",
          complexity: 9,
          result: ITEMS.map((item) => item.id),
          total: 2,
        }),
      );
      return;
    }
    if (request.url?.startsWith("/fetch/")) {
      response.writeHead(200, headers);
      response.end(JSON.stringify({ result: ITEMS }));
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end("{}");
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  if (server !== null) {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = null;
  }
  await rm(tempDir, { recursive: true, force: true });
});

async function setup(): Promise<ReturnType<typeof createPoe2CoreService>> {
  const client = new TradeClient({ realm: "intl", baseUrl, poeSessionId: "mock-session" });
  const service = createPoe2CoreService({
    dataDir: tempDir,
    clipboard: new StaticClipboardProvider(null),
    now: () => 1_700_000_000_000,
    pobEngine: new RankingEngine(),
    tradeClient: client,
  });
  const imported = await service.buildImport({
    sourceType: "wegame_file",
    payload: fixturePath("wegame/sample_martial_artist_79.json"),
  });
  if (!imported.ok) throw new Error("构筑导入失败");
  return service;
}

describe("trade_build_weighted_query", () => {
  it("把已核实权重换算为 Weighted Sum Query 并生成官方链接", async () => {
    const service = await setup();
    const result = await service.tradeBuildWeightedQuery({
      buildId: "build_001",
      slot: "Ring 1",
      league: "Standard",
      realm: "intl",
      topN: 6,
    });
    if (!result.ok || result.data === undefined) throw new Error("unexpected");
    const data = result.data;
    expect(data.degraded).toBe(false);
    expect(data.searchId).toBe("search-1");
    expect(data.complexity).toBe(9);
    expect(data.query.status.option).toBe("securable");
    expect(data.weights).toHaveLength(2);
    const life = data.weights.find((entry) => entry.stat === "生命");
    expect(life?.statId).toBe("pseudo.pseudo_total_life");
    expect(life?.weightPerUnit).toBe(0.5);
    expect(data.webUrl).toBe("https://www.pathofexile.com/trade2/search/poe2/Standard/search-1");
    expect(result.hints?.some((hint) => hint.includes("已核实"))).toBe(true);
  });
});

describe("trade_search_and_rank", () => {
  it("拉取挂单逐件送入 PoB2 diff 排名并回传真实限流状态", async () => {
    const service = await setup();
    const result = await service.tradeSearchAndRank({
      buildId: "build_001",
      slot: "Ring 1",
      league: "Standard",
      realm: "intl",
      limit: 10,
      preset: "mapping",
      topN: 6,
    });
    if (!result.ok || result.data === undefined) throw new Error("unexpected");
    const data = result.data;
    expect(data.fetchedCount).toBe(2);
    expect(data.ranked).toHaveLength(2);
    expect(data.ranked[0]?.id).toBe("item-weak");
    expect(data.ranked[1]?.id).toBe("item-strong");
    expect(data.ranked[1]?.dpsDeltaPct).toBe(10);
    expect(data.ranked[1]?.price).toEqual({ amount: 12, currency: "divine" });
    expect(data.ranked[1]?.priceDiv).toBe(12);
    expect(data.rateLimit?.rules[0]?.maxHits).toBe(5);

    const status = await service.systemStatus();
    if (!status.ok || status.data === undefined) throw new Error("unexpected");
    expect(status.data.tradeRateLimitState?.policy).toBe("trade-search-request-limit");
  });

  it("按神圣石预算在本地过滤超预算候选，保留槽位类别", async () => {
    const service = await setup();
    const result = await service.tradeSearchAndRank({
      buildId: "build_001",
      slot: "Ring 1",
      league: "Standard",
      realm: "intl",
      limit: 10,
      maxPriceDiv: 8,
      currencyRates: { exaltedPerDivine: 100, chaosPerDivine: 20 },
      preset: "mapping",
      topN: 6,
    });
    expect(result.ok).toBe(true);
    expect(result.data?.ranked.map((x) => x.id)).toEqual(["item-weak"]);
    expect(result.data?.query.filters?.type_filters?.filters.category.option).toBe(
      "accessory.ring",
    );
    expect(result.data?.query.filters?.trade_filters).toBeUndefined();
  });

  it("401 未授权时降级为 L0 网页直达而不是崩溃", async () => {
    if (server !== null) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    server = createServer((_request, response) => {
      response.writeHead(401, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { code: 8, message: "Unauthorized" } }));
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const service = await setup();
    const result = await service.tradeSearchAndRank({
      buildId: "build_001",
      slot: "Ring 1",
      league: "标准",
      realm: "intl",
      limit: 10,
      preset: "mapping",
      topN: 6,
    });
    if (!result.ok || result.data === undefined) throw new Error("unexpected");
    expect(result.data.degraded).toBe(true);
    expect(result.data.ranked).toEqual([]);
    expect(result.data.webUrl).toContain("/trade2/search/poe2/");
    const payload = JSON.parse(new URL(result.data.webUrl).searchParams.get("q") ?? "{}");
    expect(payload.query).toEqual(result.data.query);
    expect(result.hints?.some((hint) => hint.includes("L0"))).toBe(true);
  });
});

describe("tradeAuth 本机 Cookie 管理", () => {
  it("支持保存、提取 POESESSID、脱敏回显与清除，且不外泄明文", async () => {
    const dir = await mkdtemp(join(tmpdir(), "poe2-trade-auth-"));
    const authService = createPoe2CoreService({
      dataDir: dir,
      clipboard: new StaticClipboardProvider(null),
      pobEngine: new RankingEngine(),
    });
    try {
      const initial = await authService.tradeAuthStatus();
      expect(initial.ok).toBe(true);
      expect(initial.data).toMatchObject({
        realm: "cn",
        configured: false,
        source: "none",
        maskedHint: null,
      });

      const saved = await authService.tradeAuthSet({
        poeSessionId: "foo=1; POESESSID=cn_secret_session_9988; path=/",
      });
      expect(saved.ok).toBe(true);
      expect(saved.data).toMatchObject({
        realm: "cn",
        configured: true,
        source: "saved",
        maskedHint: "cn****9988",
      });
      expect(JSON.stringify(saved)).not.toContain("cn_secret_session_9988");

      const bad = await authService.tradeAuthSet({ poeSessionId: "invalid cookie\nheader" });
      expect(bad.ok).toBe(false);
      expect(bad.error?.code).toBe("INVALID_INPUT");

      const cleared = await authService.tradeAuthClear();
      expect(cleared.ok).toBe(true);
      expect(cleared.data).toMatchObject({
        realm: "cn",
        configured: false,
        source: "none",
        maskedHint: null,
      });
    } finally {
      await authService.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
