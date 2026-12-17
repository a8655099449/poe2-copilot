import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type {
  BuildDeleteOutput,
  BuildImportOutput,
  BuildInspectOutput,
  BuildListOutput,
  ClipboardParseTextOutput,
  ItemShareOutput,
  McpClientSession,
  SimCalcStatsOutput,
  SimDiffItemOutput,
  SystemStatusOutput,
  TradeItemLinkOutput,
  UiActionOutput,
} from "@poe2-copilot/contracts";
import { StaticClipboardProvider } from "@poe2-copilot/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createShareMockFetch } from "../../../packages/core/test/wegame-share-mock.js";
import { MockPobEngineAdapter } from "../../../packages/pob-bridge/test/mock-adapter.js";
import { startDaemon } from "../src/server.js";
import {
  apiGet,
  apiPost,
  connectWs,
  fixturePath,
  startTestDaemon,
  type TestContext,
  waitForEvent,
} from "./helpers.js";

it("删除当前玩家角色时同步列表和 WS，保留其他存档且不复用 ID", async () => {
  const ctx = await startTestDaemon();
  const ws = await connectWs(`${ctx.daemon.url.replace("http://", "ws://")}/ws`);
  try {
    const source = {
      sourceType: "raw_xml",
      payload: readFileSync(fixturePath("pob2/sample_build.xml"), "utf8"),
    };
    const importOne = async () => {
      const result = await apiPost<BuildImportOutput>(
        ctx.daemon.url,
        "/api/v1/builds/import",
        source,
      );
      if (!result.data) throw new Error("导入测试角色失败");
      return result.data.build.buildId;
    };
    const first = await importOne();
    const second = await importOne();
    expect(
      (
        await apiPost(ctx.daemon.url, "/api/v1/builds/select", {
          selection: "player",
          buildId: second,
        })
      ).ok,
    ).toBe(true);
    const path = "/api/v1/builds/delete";
    const unconfirmed = await apiPost(ctx.daemon.url, path, { buildId: second });
    expect(unconfirmed.error?.code).toBe("INVALID_INPUT");
    const event = waitForEvent(ws, (candidate) => candidate.type === "build_deleted");
    const result = await apiPost<BuildDeleteOutput>(ctx.daemon.url, path, {
      buildId: second,
      confirm: true,
    });
    const expected = { buildId: second, activeBuildId: first, playerBuildId: null };
    expect(result.data).toEqual(expected);
    expect((await event).payload).toEqual(expected);
    const list = await apiGet<BuildListOutput>(ctx.daemon.url, "/api/v1/builds");
    expect(list.data?.builds.map((build) => build.buildId)).toEqual([first]);
    expect(
      (await apiGet(ctx.daemon.url, `/api/v1/builds/${second}/inspect?section=gear`)).error?.code,
    ).toBe("BUILD_NOT_FOUND");
    expect(
      (await apiPost(ctx.daemon.url, path, { buildId: second, confirm: true })).error?.code,
    ).toBe("BUILD_NOT_FOUND");
    expect(await importOne()).toBe("build_003");
  } finally {
    ws.close();
    await ctx.dispose();
  }
});

describe("daemon REST API", () => {
  let ctx: TestContext;
  let buildId = "";

  beforeAll(async () => {
    ctx = await startTestDaemon();
  });

  afterAll(async () => {
    await ctx.dispose();
  });

  it("GET /api/v1/system/status 返回国服状态与静态模式（未注入引擎）", async () => {
    const result = await apiGet<SystemStatusOutput>(ctx.daemon.url, "/api/v1/system/status");
    expect(result.ok).toBe(true);
    expect(result.data?.realm).toBe("cn");
    expect(result.data?.pobEngineReady).toBe(false);
    expect(result.data?.buildCount).toBe(0);
    expect(result.data?.clipboard.provider).toBe("static");
    expect(result.meta.source).toBe("local_store");
  });

  it("GET /api/v1/system/mcp-config 给出可一键复制的 mcpServers 配置", async () => {
    const response = await fetch(`${ctx.daemon.url}/api/v1/system/mcp-config`);
    const result = (await response.json()) as {
      ok: boolean;
      data?: { mcpServers?: Record<string, { command: string; args: string[] }> };
    };
    expect(result.ok).toBe(true);
    const entry = result.data?.mcpServers?.["poe2-copilot"];
    expect(entry?.command).toBe("node");
    expect(entry?.args[0]).toMatch(/mcp-server[\\/]dist[\\/]index\.js$/);
  });

  it("POST /api/v1/builds/import 导入 WeGame 快照并成为 activeBuild", async () => {
    const payload = readFileSync(fixturePath("wegame/sample_martial_artist_79.json"), "utf8");
    const result = await apiPost<BuildImportOutput>(ctx.daemon.url, "/api/v1/builds/import", {
      sourceType: "wegame_json",
      payload,
      alias: "测试武僧",
    });
    expect(result.ok).toBe(true);
    expect(result.data?.gearCount).toBe(14);
    expect(result.data?.skillGroupCount).toBeGreaterThan(0);
    buildId = result.data?.build.buildId ?? "";
    expect(buildId.length).toBeGreaterThan(0);

    const list = await apiGet<BuildListOutput>(ctx.daemon.url, "/api/v1/builds");
    expect(list.ok).toBe(true);
    expect(list.data?.totalCount).toBe(1);
    expect(list.data?.activeBuildId).toBe(buildId);
  });

  it("GET inspect 五个 section 均返回统一信封与真实数据", async () => {
    const summary = await apiGet<BuildInspectOutput>(
      ctx.daemon.url,
      `/api/v1/builds/${buildId}/inspect?section=summary`,
    );
    expect(summary.ok).toBe(true);
    expect(summary.data?.cnLeague).toBe("奥杜尔秘符");
    expect(summary.data?.officialPanel?.fireResist).toBe(58);

    const gear = await apiGet<BuildInspectOutput>(
      ctx.daemon.url,
      `/api/v1/builds/${buildId}/inspect?section=gear`,
    );
    expect(gear.data?.gear).toHaveLength(14);
    expect(gear.data?.gear?.[0]?.mods).toBeUndefined();

    const slot = await apiGet<BuildInspectOutput>(
      ctx.daemon.url,
      `/api/v1/builds/${buildId}/inspect?section=gear&slot=Weapon`,
    );
    expect(slot.data?.gear?.[0]?.runeMods).toContain("物理伤害提高 36%");

    const tree = await apiGet<BuildInspectOutput>(
      ctx.daemon.url,
      `/api/v1/builds/${buildId}/inspect?section=tree`,
    );
    expect(tree.data?.tree?.hashes).toHaveLength(107);
    expect(tree.data?.tree?.skillOverrides).toHaveLength(22);

    const defense = await apiGet<BuildInspectOutput>(
      ctx.daemon.url,
      `/api/v1/builds/${buildId}/inspect?section=defense`,
    );
    expect(defense.ok).toBe(true);
    expect(defense.meta.source).toBe("local_store");
    expect(defense.data?.vulnerabilities?.length).toBeGreaterThan(0);
  });

  it("POST save validates request, saves a backpack, and handles unknown builds", async () => {
    const invalid = await apiPost(ctx.daemon.url, `/api/v1/builds/${buildId}/save`, {
      mode: "invalid",
    });
    expect(invalid.error?.code).toBe("INVALID_INPUT");
    const mismatch = await apiPost(ctx.daemon.url, `/api/v1/builds/${buildId}/save`, {
      buildId: "build_9999",
      mode: "overwrite",
    });
    expect(mismatch.error?.code).toBe("INVALID_INPUT");
    const missing = await apiPost(ctx.daemon.url, "/api/v1/builds/build_9999/save", {
      mode: "overwrite",
    });
    expect(missing.error?.code).toBe("BUILD_NOT_FOUND");
    const saved = await apiPost(ctx.daemon.url, `/api/v1/builds/${buildId}/save`, {
      mode: "overwrite",
      backpack: [],
    });
    expect(saved.ok).toBe(true);
    const backpack = await apiGet<BuildInspectOutput>(
      ctx.daemon.url,
      `/api/v1/builds/${buildId}/inspect?section=backpack`,
    );
    expect(backpack.data?.backpack).toEqual([]);
  });

  it("POST /api/v1/clipboard/parse 解析换界石并透出 dangerScore", async () => {
    const rawText = readFileSync(fixturePath("clipboard/04_waystone_t15.txt"), "utf8");
    const result = await apiPost<ClipboardParseTextOutput>(
      ctx.daemon.url,
      "/api/v1/clipboard/parse",
      { rawText },
    );
    expect(result.ok).toBe(true);
    expect(result.data?.item.kind).toBe("waystone");
    expect(result.data?.item.waystone?.tier).toBe(15);
    expect(result.data?.item.waystone?.dangerScore).toBeGreaterThan(0);
  });

  it("POST /api/v1/items/share 可将装备分享码还原为原属性", async () => {
    const item = {
      kind: "equipment",
      gear: {
        slot: "Boots",
        name: "测试便鞋",
        baseType: "Sekhema Sandals",
        itemLevel: 81,
        rarity: "rare",
        corrupted: false,
      },
    };
    const route = "/api/v1/items/share";
    const encoded = await apiPost<ItemShareOutput>(ctx.daemon.url, route, { item });
    expect(encoded.data?.action).toBe("encoded");
    const code = encoded.data?.action === "encoded" ? encoded.data.code : undefined;
    const decoded = await apiPost<ItemShareOutput>(ctx.daemon.url, route, { code });
    expect(decoded.data).toMatchObject({
      action: "decoded",
      item,
      market: { query: { type: "丝克玛便鞋" } },
    });
  });

  it("POST /api/v1/trade/item-link 在国服网址中带上装备基底和稀有度", async () => {
    const result = await apiPost<TradeItemLinkOutput>(ctx.daemon.url, "/api/v1/trade/item-link", {
      league: "周年庆巅峰挑战",
      name: "Dire Hold",
      baseType: "海妖鳞手套",
      rarity: "rare",
      affixes: { explicitMods: ["+39 最大生命"] },
    });
    expect(result.ok).toBe(true);
    const url = new URL(result.data?.webUrl ?? "");
    expect(url.origin).toBe("https://poe.game.qq.com");
    expect(decodeURIComponent(url.pathname)).toMatch(/^\/trade2\/search\/poe2\/周年庆巅峰挑战\//);
    const code = url.pathname.split("/").at(-1) ?? "";
    const query: unknown = JSON.parse(gunzipSync(Buffer.from(code, "base64url")).toString("utf8"));
    expect(query).toEqual({
      status: { option: "securable" },
      type: "海妖之鳞手套",
      filters: { type_filters: { filters: { rarity: { option: "rare" } } } },
      stats: [
        {
          type: "and",
          filters: [{ id: "explicit.stat_3299347043", value: { min: 31 }, disabled: false }],
        },
      ],
    });
  });

  it("非法入参 / 非法 JSON / 未知接口均返回 INVALID_INPUT 而非堆栈", async () => {
    const badSource = await apiPost<BuildImportOutput>(ctx.daemon.url, "/api/v1/builds/import", {
      sourceType: "bogus",
      payload: "x",
    });
    expect(badSource.ok).toBe(false);
    expect(badSource.error?.code).toBe("INVALID_INPUT");

    const badJson = await fetch(`${ctx.daemon.url}/api/v1/builds/import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not-json",
    });
    expect(badJson.status).toBe(400);
    const badJsonResult = (await badJson.json()) as { ok: boolean; error?: { code: string } };
    expect(badJsonResult.error?.code).toBe("INVALID_INPUT");

    const missing = await fetch(`${ctx.daemon.url}/api/v1/builds/does-not-exist/inspect`);
    const missingResult = (await missing.json()) as { ok: boolean; error?: { code: string } };
    expect(missingResult.ok).toBe(false);
    expect(missingResult.error?.code).toBe("BUILD_NOT_FOUND");

    const unknown = await fetch(`${ctx.daemon.url}/api/v1/nope`);
    expect(unknown.status).toBe(404);
    const unknownResult = (await unknown.json()) as { error?: { code: string } };
    expect(unknownResult.error?.code).toBe("INVALID_INPUT");
  });

  it("POST /api/v1/builds/import wegame_share（Mock fetch，零 Cookie）导入", async () => {
    const { fetch: mockFetch } = createShareMockFetch(
      fixturePath("wegame/sample_martial_artist_79.json"),
    );
    const shareCtx = await startTestDaemon({ fetchImpl: mockFetch });
    try {
      const result = await apiPost<BuildImportOutput>(
        shareCtx.daemon.url,
        "/api/v1/builds/import",
        {
          sourceType: "wegame_share",
          payload: "https://www.wegame.com.cn/helper/poe2/#/share/7LGhvQT3AbCd",
        },
      );
      expect(result.ok).toBe(true);
      expect(result.data?.build.sourceType).toBe("wegame_share");
      expect(result.data?.gearCount).toBe(14);
    } finally {
      await shareCtx.dispose();
    }
  });

  it("剪贴板 watch 启停接口返回真实监听状态", async () => {
    const started = await apiPost<{ watching: boolean; intervalMs: number | null }>(
      ctx.daemon.url,
      "/api/v1/clipboard/watch",
      { enabled: true, intervalMs: 800 },
    );
    expect(started.data).toEqual({ watching: true, intervalMs: 800 });

    const stopped = await apiPost<{ watching: boolean; intervalMs: number | null }>(
      ctx.daemon.url,
      "/api/v1/clipboard/watch",
      { enabled: false },
    );
    expect(stopped.data).toEqual({ watching: false, intervalMs: null });

    const tooFast = await apiPost<unknown>(ctx.daemon.url, "/api/v1/clipboard/watch", {
      enabled: true,
      intervalMs: 100,
    });
    expect(tooFast.error?.code).toBe("INVALID_INPUT");
  });

  it("trade 路由校验入参，且缺引擎时诚实返回 ENGINE_UNAVAILABLE", async () => {
    const invalid = await apiPost<unknown>(ctx.daemon.url, "/api/v1/trade/search-and-rank", {
      buildId,
      slot: "Ring 1",
      league: "标准",
      limit: 99,
    });
    expect(invalid.error?.code).toBe("INVALID_INPUT");

    const noEngine = await apiPost<unknown>(ctx.daemon.url, "/api/v1/trade/build-weighted-query", {
      buildId,
      slot: "Ring 1",
      league: "标准",
    });
    expect(noEngine.ok).toBe(false);
    expect(noEngine.error?.code).toBe("ENGINE_UNAVAILABLE");

    const status = await apiGet<SystemStatusOutput>(ctx.daemon.url, "/api/v1/system/status");
    expect(status.data?.tradeRateLimitState).toBeNull();
  });
});

it("后台预热不阻塞监听，模拟路由接受临时节点及珠宝插槽", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "poe2-daemon-sim-"));
  const engine = new MockPobEngineAdapter();
  const status = await engine.getStatus();
  let releaseWarmup = () => {};
  const warmup = new Promise<void>((resolve) => {
    releaseWarmup = resolve;
  });
  const getStatus = vi.spyOn(engine, "getStatus").mockImplementation(async () => {
    await warmup;
    return status;
  });
  const daemon = await startDaemon({
    coreOptions: { dataDir, pobEngine: engine, clipboard: new StaticClipboardProvider(null) },
    port: 0,
    runtimeFile: null,
    heartbeatMs: 0,
    webDistDir: null,
  });
  try {
    await vi.waitFor(() => expect(getStatus).toHaveBeenCalled());
    const imported = await apiPost<BuildImportOutput>(daemon.url, "/api/v1/builds/import", {
      sourceType: "xml_file",
      payload: fixturePath("pob2/sample_build.xml"),
    });
    expect(imported.ok).toBe(true);
    const buildId = imported.data?.build.buildId;
    const bad = await apiPost<SimCalcStatsOutput>(daemon.url, "/api/v1/sim/calc-stats", {
      buildId,
      nodesOverride: [-1],
    });
    expect(bad.error?.code).toBe("INVALID_INPUT");
    releaseWarmup();
    const calc = await apiPost<SimCalcStatsOutput>(daemon.url, "/api/v1/sim/calc-stats", {
      buildId,
      nodesOverride: [32763],
    });
    expect(calc.ok).toBe(true);
    expect(engine.calls[0]?.request.buildXml).toContain('nodes="32763"');
    const diff = await apiPost<SimDiffItemOutput>(daemon.url, "/api/v1/sim/diff-item", {
      buildId,
      slot: "插槽 32763",
      itemText: "Rarity: RARE\nTest\nRuby",
    });
    expect(diff.ok).toBe(true);
    expect(engine.calls[1]?.request).toMatchObject({ slot: "Jewel 32763" });

    const treeDiff = await apiPost<{ addedNodes: number[]; netNodeDelta: number }>(
      daemon.url,
      "/api/v1/sim/diff-tree",
      { buildId, addNodes: [99901] },
    );
    expect(treeDiff.ok).toBe(true);
    expect(treeDiff.data?.addedNodes).toEqual([99901]);
    expect(treeDiff.data?.netNodeDelta).toBe(1);

    const savedAuth = await apiPost<{ configured: boolean; source: string; maskedHint: string }>(
      daemon.url,
      "/api/v1/trade/auth",
      { poeSessionId: "POESESSID=daemon_test_cookie_4321; Path=/" },
    );
    expect(savedAuth.ok).toBe(true);
    expect(savedAuth.data).toMatchObject({
      configured: true,
      source: "saved",
      maskedHint: "da****4321",
    });
    const clearedAuth = await fetch(`${daemon.url}/api/v1/trade/auth`, { method: "DELETE" }).then(
      (res) =>
        res.json() as Promise<{ ok: boolean; data?: { configured: boolean; source: string } }>,
    );
    expect(clearedAuth.ok).toBe(true);
    expect(clearedAuth.data).toMatchObject({ configured: false, source: "none" });
  } finally {
    releaseWarmup();
    await daemon.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

it("MCP 注册/续期/注销与 UI action 广播通过 REST 和 WS 同步", async () => {
  const ctx = await startTestDaemon();
  const ws = await connectWs(`${ctx.daemon.url.replace("http://", "ws://")}/ws`);
  try {
    const registerEvent = waitForEvent(
      ws,
      (event) =>
        event.type === "mcp_clients_changed" &&
        Array.isArray((event.payload as { clients: unknown }).clients) &&
        (event.payload as { clients: unknown[] }).clients.length === 1,
    );
    const input = { clientName: "Codex", clientVersion: "1.0" };
    const registered = await apiPost<{ id: string; clients: McpClientSession[] }>(
      ctx.daemon.url,
      "/api/v1/mcp/sessions",
      input,
    );
    expect(registered.data?.clients).toHaveLength(1);
    expect((await registerEvent).payload).toEqual({ clients: registered.data?.clients });
    const id = registered.data?.id;
    const renewed = await apiPost<{ id: string; clients: McpClientSession[] }>(
      ctx.daemon.url,
      "/api/v1/mcp/sessions",
      { ...input, id },
    );
    expect(renewed.data?.id).toBe(id);
    expect(renewed.data?.clients[0]?.connectedAt).toBe(registered.data?.clients[0]?.connectedAt);
    const status = await apiGet<SystemStatusOutput>(ctx.daemon.url, "/api/v1/system/status");
    expect(status.data?.mcpClients).toEqual(renewed.data?.clients);
    const action = { type: "focus_view", view: "talent", message: "AI" };
    const actionEvent = waitForEvent(ws, (event) => event.type === "ui_action");
    const response = await apiPost<UiActionOutput>(ctx.daemon.url, "/api/v1/ui/action", action);
    expect(response.data).toEqual({ deliveredClients: 1, action });
    expect((await actionEvent).payload).toEqual(action);
    const invalid = await apiPost(ctx.daemon.url, "/api/v1/ui/action", {
      type: "preview_tree",
      nodes: [-1],
    });
    expect(invalid.error?.code).toBe("INVALID_INPUT");
    const missing = await apiPost(ctx.daemon.url, "/api/v1/ui/action", {
      type: "focus_view",
      buildId: "missing",
    });
    expect(missing.error?.code).toBe("BUILD_NOT_FOUND");
    const removedEvent = waitForEvent(
      ws,
      (event) =>
        event.type === "mcp_clients_changed" &&
        (event.payload as { clients: unknown[] }).clients.length === 0,
    );
    await fetch(`${ctx.daemon.url}/api/v1/mcp/sessions/${id}`, { method: "DELETE" });
    expect((await removedEvent).payload).toEqual({ clients: [] });
  } finally {
    ws.close();
    await ctx.dispose();
  }
});

it("运行态发现文件与桌面端 MCP 配置相符，退出后清理", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "poe2-runtime-"));
  const runtimeFile = join(dataDir, "runtime.json");
  const mcpCommand = { command: "PoE2 Copilot.exe", args: ["--mcp"] };
  vi.stubEnv("POE2_RUNTIME_FILE", runtimeFile);
  const daemon = await startDaemon({
    port: 0,
    webDistDir: null,
    heartbeatMs: 0,
    mcpCommand,
    coreOptions: { dataDir, pobEngine: null, clipboard: new StaticClipboardProvider(null) },
  });
  try {
    expect(JSON.parse(await readFile(runtimeFile, "utf8"))).toMatchObject({
      url: daemon.url,
      port: daemon.port,
      pid: process.pid,
      dataDir,
      mcpCommand,
    });
    expect(await apiGet(daemon.url, "/api/v1/system/mcp-config")).toMatchObject({
      data: { mcpServers: { "poe2-copilot": mcpCommand } },
    });
  } finally {
    await daemon.close();
    vi.unstubAllEnvs();
  }
  try {
    await expect(readFile(runtimeFile, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
