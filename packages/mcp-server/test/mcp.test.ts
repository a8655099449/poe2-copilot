import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { TextContentSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  MCP_GUIDE_PATH,
  okResult,
  SystemStatusOutputSchema,
  TradeItemLinkOutputSchema,
  toolResultSchema,
  UiActionOutputSchema,
} from "@poe2-copilot/contracts";
import { createPoe2CoreService, StaticClipboardProvider } from "@poe2-copilot/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startDaemon } from "../../../apps/daemon/src/server.js";
import { connectWs, waitForEvent } from "../../../apps/daemon/test/helpers.js";
import { createShareMockFetch } from "../../core/test/wegame-share-mock.js";
import { MockPobEngineAdapter } from "../../pob-bridge/test/mock-adapter.js";
import { DaemonClient, discoverDaemon, SessionHeartbeat } from "../src/daemon-client.js";
import { createMcpServer, createToolDefinitions, TOOL_NAMES } from "../src/index.js";

let tempDir: string;
let service: ReturnType<typeof createPoe2CoreService>;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "poe2-mcp-"));
  service = createPoe2CoreService({
    dataDir: tempDir,
    clipboard: new StaticClipboardProvider(null),
    pobEngine: null,
    detectRuntime: () => ({
      luajitPath: null,
      pobDir: null,
      bridgeScript: null,
      engineReady: false,
      envFlags: { POE2_LUAJIT_PATH: false, POE2_POB_DIR: false },
      checked: [],
    }),
  });
});

afterEach(async () => {
  await service.dispose();
  await rm(tempDir, { recursive: true, force: true });
});

describe("MCP Server 工具注册清单", () => {
  it("HAR 离线研究在 MCP 和 daemon 代理返回同一统计", async () => {
    const filePath = fileURLToPath(
      new URL("../../../fixtures/poe-ninja/leaderboard.json", import.meta.url),
    );
    const daemon = await startDaemon({ port: 0, service });
    try {
      for (const definitions of [
        createToolDefinitions(service),
        createToolDefinitions(undefined, new DaemonClient(daemon.url)),
      ]) {
        expect(
          await definitions.find((t) => t.name === "ninja_import_har")?.handler({ filePath }),
        ).toMatchObject({ data: { characterCount: 2 } });
        expect(
          await definitions
            .find((t) => t.name === "ninja_analyze_meta")
            ?.handler({ filePath, searchId: "search_1" }),
        ).toMatchObject({ data: { search: { matched: 10, rows: 2 } } });
      }
    } finally {
      await daemon.close();
    }
  });
  it("使用指南覆盖当前所有 MCP 工具", () => {
    const guide = readFileSync(
      new URL(`../../../apps/web/public${MCP_GUIDE_PATH}`, import.meta.url),
      "utf8",
    );
    const names = [...guide.matchAll(/^\|[ \t]*`([a-z0-9_]+)`[ \t]*\|/gm)].map((match) => match[1]);
    expect(names.sort()).toEqual([...TOOL_NAMES].sort());
  });

  it("工具注册清单与同源实现一致", () => {
    expect([...TOOL_NAMES].sort()).toEqual(
      [
        "agent_activity_report",
        "build_delete",
        "build_export",
        "build_import",
        "ninja_import_har",
        "ninja_analyze_meta",
        "build_inspect",
        "build_save",
        "build_select",
        "build_list",
        "clipboard_parse_text",
        "clipboard_read_latest",
        "item_share",
        "plan_create",
        "plan_export_html",
        "plan_get",
        "plan_list",
        "sim_calc_stats",
        "sim_diagnose_defense",
        "sim_diff_item",
        "sim_diff_tree",
        "sim_stat_weights",
        "system_doctor",
        "system_status",
        "trade_build_weighted_query",
        "trade_item_link",
        "trade_lookup_stats",
        "trade_search_and_rank",
        "trade_search_items",
        "ui_focus_view",
        "ui_preview_tree",
        "ui_preview_item",
        "ui_preview_plan",
      ].sort(),
    );
    const definitions = createToolDefinitions(service);
    expect(definitions.map((tool) => tool.name)).toEqual([...TOOL_NAMES]);
    for (const tool of definitions) {
      expect(tool.description.length).toBeGreaterThan(0);
      expect(tool.inputSchema).toBeDefined();
    }
  });

  it("createMcpServer 可基于 core service 构建 McpServer 实例", () => {
    const server = createMcpServer(service);
    expect(server).toBeDefined();
    expect(typeof server.connect).toBe("function");
  });
});

describe("MCP Tool handlers（直接调用，无需传输层）", () => {
  function handlerOf(name: string) {
    const definitions = createToolDefinitions(service);
    const tool = definitions.find((entry) => entry.name === name);
    if (tool === undefined) throw new Error(`未找到工具 ${name}`);
    return tool.handler;
  }

  it("system_status 返回引擎未就绪状态", async () => {
    const result = (await handlerOf("system_status")({})) as {
      ok: boolean;
      data: { pobEngineReady: boolean };
    };
    expect(result.ok).toBe(true);
    expect(result.data.pobEngineReady).toBe(false);
  });

  it("build_inspect 缺少 buildId 时返回 INVALID_INPUT", async () => {
    const result = (await handlerOf("build_inspect")({})) as {
      ok: boolean;
      error: { code: string };
    };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("INVALID_INPUT");
  });

  it("clipboard_parse_text 解析换界石样本", async () => {
    const rawText = readFileSync(
      fileURLToPath(new URL("../../../fixtures/clipboard/04_waystone_t15.txt", import.meta.url)),
      "utf8",
    );
    const result = (await handlerOf("clipboard_parse_text")({ rawText })) as {
      ok: boolean;
      data: { item: { waystone: { tier: number } } };
    };
    expect(result.ok).toBe(true);
    expect(result.data.item.waystone.tier).toBe(15);
  });

  it("system_doctor 在引擎未就绪时诚实报告", async () => {
    const result = (await handlerOf("system_doctor")({})) as {
      ok: boolean;
      data: { engineReady: boolean; hints: string[] };
    };
    expect(result.ok).toBe(true);
    expect(result.data.engineReady).toBe(false);
    expect(result.data.hints.length).toBeGreaterThan(0);
  });

  it("sim_calc_stats 在引擎未就绪时返回 ENGINE_UNAVAILABLE", async () => {
    const xmlPath = fileURLToPath(
      new URL("../../../fixtures/pob2/sample_build.xml", import.meta.url),
    );
    const imported = (await handlerOf("build_import")({
      sourceType: "xml_file",
      payload: xmlPath,
    })) as { ok: boolean; data: { build: { buildId: string } } };
    expect(imported.ok).toBe(true);

    const result = (await handlerOf("sim_calc_stats")({
      buildId: imported.data.build.buildId,
    })) as {
      ok: boolean;
      error: { code: string; retryable: boolean };
    };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("ENGINE_UNAVAILABLE");
    expect(result.error.retryable).toBe(true);
  });

  it("sim_calc_stats 在注入引擎后透传 pob_engine 面板", async () => {
    const mockService = createPoe2CoreService({
      dataDir: tempDir,
      clipboard: new StaticClipboardProvider(null),
      pobEngine: new MockPobEngineAdapter(),
    });
    const xmlPath = fileURLToPath(
      new URL("../../../fixtures/pob2/sample_build.xml", import.meta.url),
    );
    const imported = await mockService.buildImport({ sourceType: "xml_file", payload: xmlPath });
    if (!imported.ok || imported.data === undefined) throw new Error("导入失败");

    const tool = createToolDefinitions(mockService).find(
      (entry) => entry.name === "sim_calc_stats",
    );
    if (tool === undefined) throw new Error("未找到 sim_calc_stats");
    const result = (await tool.handler({
      buildId: imported.data.build.buildId,
    })) as { ok: boolean; meta: { source: string }; data: { fullDps: number } };
    expect(result.ok).toBe(true);
    expect(result.meta.source).toBe("pob_engine");
    expect(result.data.fullDps).toBe(1_000_000);
  });

  it("build_import wegame_file 后 build_inspect defense 返回官方面板体检", async () => {
    const wegamePath = fileURLToPath(
      new URL("../../../fixtures/wegame/sample_martial_artist_79.json", import.meta.url),
    );
    const imported = (await handlerOf("build_import")({
      sourceType: "wegame_file",
      payload: wegamePath,
    })) as { ok: boolean; data: { build: { buildId: string; sourceType: string } } };
    expect(imported.ok).toBe(true);
    expect(imported.data.build.sourceType).toBe("wegame_file");

    const inspected = (await handlerOf("build_inspect")({
      buildId: imported.data.build.buildId,
      section: "defense",
    })) as {
      ok: boolean;
      meta: { source: string };
      data: { officialPanel?: { fireResist: number }; vulnerabilities?: unknown[] };
    };
    expect(inspected.ok).toBe(true);
    expect(inspected.meta.source).toBe("local_store");
    expect(inspected.data.officialPanel?.fireResist).toBe(58);
    expect(inspected.data.vulnerabilities?.length).toBeGreaterThan(0);
  });

  it("build_import wegame_share 通过 Mock fetch 匿名拉取并导入", async () => {
    const { fetch: mockFetch } = createShareMockFetch(
      fileURLToPath(
        new URL("../../../fixtures/wegame/sample_martial_artist_79.json", import.meta.url),
      ),
    );
    const shareService = createPoe2CoreService({
      dataDir: tempDir,
      clipboard: new StaticClipboardProvider(null),
      pobEngine: null,
      fetch: mockFetch,
    });
    const tool = createToolDefinitions(shareService).find((entry) => entry.name === "build_import");
    if (tool === undefined) throw new Error("未找到 build_import");
    const imported = (await tool.handler({
      sourceType: "wegame_share",
      payload: "https://www.wegame.com.cn/helper/poe2/#/share/7LGhvQT3AbCd",
    })) as {
      ok: boolean;
      data: { build: { sourceType: string }; gearCount: number };
      hints?: string[];
    };
    expect(imported.ok).toBe(true);
    expect(imported.data.build.sourceType).toBe("wegame_share");
    expect(imported.data.gearCount).toBe(14);
    expect(imported.hints?.some((hint) => hint.includes("零 Cookie"))).toBe(true);
  });

  it("build_import xml_file 后 build_list 可见 activeBuild", async () => {
    const xmlPath = fileURLToPath(
      new URL("../../../fixtures/pob2/sample_build.xml", import.meta.url),
    );
    const imported = (await handlerOf("build_import")({
      sourceType: "xml_file",
      payload: xmlPath,
    })) as { ok: boolean; data: { build: { buildId: string } } };
    expect(imported.ok).toBe(true);
    expect(imported.data.build.buildId).toBe("build_001");

    const list = (await handlerOf("build_list")({})) as {
      ok: boolean;
      data: { activeBuildId: string; totalCount: number };
    };
    expect(list.data.activeBuildId).toBe("build_001");
    expect(list.data.totalCount).toBe(1);
  });
});

it("离线视图工具返回清晰提示，且参数仍经过校验", async () => {
  const tool = createToolDefinitions(service).find((entry) => entry.name === "ui_preview_tree");
  expect(await tool?.handler({ buildId: "x", nodes: [-1] })).toMatchObject({
    ok: false,
    error: { code: "INVALID_INPUT" },
  });
  expect(await tool?.handler({ buildId: "x", nodes: [123] })).toMatchObject({
    ok: false,
    error: { message: "当前未检测到打开的客户端界面" },
  });
});

it("运行态发现、真实 MCP 握手、代理共享角色与注销", async () => {
  const runtimeFile = join(tempDir, "runtime.json");
  const daemon = await startDaemon({
    service,
    port: 0,
    runtimeFile,
    webDistDir: null,
    heartbeatMs: 0,
  });
  const client = new Client({ name: "test-agent", version: "1.2.3" });
  let server: ReturnType<typeof createMcpServer> | undefined;
  try {
    const proxy = await discoverDaemon(runtimeFile);
    expect(proxy?.url).toBe(daemon.url);
    if (!proxy) throw new Error("daemon discovery failed");
    server = createMcpServer(undefined, proxy);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const status = async () => {
      const result = await proxy.request("/api/v1/system/status");
      return toolResultSchema(SystemStatusOutputSchema).parse(result).data;
    };
    await vi.waitFor(async () =>
      expect((await status())?.mcpClients).toEqual([
        expect.objectContaining({ clientName: "test-agent", clientVersion: "1.2.3" }),
      ]),
    );
    expect((await client.listTools()).tools).toHaveLength(TOOL_NAMES.length);
    expect((await client.callTool({ name: "system_status", arguments: {} })).isError).toBe(false);
    const tradeLink = await client.callTool({
      name: "trade_item_link",
      arguments: {
        baseType: "红宝石",
        kind: "jewel",
        rarity: "rare",
        affixMinPercent: 0,
        affixes: { explicitMods: ["15% increased Spell Damage"] },
      },
    });
    expect(tradeLink.isError).toBe(false);
    expect(tradeLink.content).toEqual([
      expect.objectContaining({ type: "text", text: expect.stringContaining("poe.game.qq.com") }),
    ]);
    const tradeContent = TextContentSchema.array().parse(tradeLink.content);
    const parsedTrade = toolResultSchema(TradeItemLinkOutputSchema).parse(
      JSON.parse(tradeContent[0]?.text ?? "{}"),
    );
    expect(parsedTrade).toMatchObject({
      data: { query: { stats: [{ filters: [{ value: {}, disabled: false }] }] } },
    });
    const shared = await client.callTool({
      name: "item_share",
      arguments: {
        item: {
          kind: "jewel",
          gear: {
            slot: "插槽 42",
            name: "测试蓝玉",
            baseType: "Sapphire",
            rarity: "rare",
            itemLevel: 80,
            corrupted: false,
          },
        },
      },
    });
    expect(shared.isError).toBe(false);
    expect(shared.content).toEqual([
      expect.objectContaining({ type: "text", text: expect.stringContaining("POE2I1-") }),
    ]);
    const definitions = createToolDefinitions(undefined, proxy);
    const call = (name: string, args: unknown) => {
      const tool = definitions.find((entry) => entry.name === name);
      if (!tool) throw new Error("tool missing");
      return tool.handler(args);
    };
    const imported = await call("build_import", {
      sourceType: "xml_file",
      payload: fileURLToPath(new URL("../../../fixtures/pob2/sample_build.xml", import.meta.url)),
    });
    expect(imported.ok).toBe(true);
    expect((await service.buildList()).data?.totalCount).toBe(1);
    expect(
      await call("build_inspect", { buildId: "build_001", section: "gear", slot: "Weapon" }),
    ).toMatchObject({ ok: true });
    expect(await call("build_list", {})).toMatchObject({ ok: true, data: { totalCount: 1 } });
    const preview = await call("ui_preview_tree", { buildId: "build_001", nodes: [123] });
    expect(UiActionOutputSchema.parse(preview.data)).toEqual({
      deliveredClients: 0,
      action: { type: "preview_tree", buildId: "build_001", nodes: [123] },
    });
    const ws = await connectWs(`${daemon.url.replace("http://", "ws://")}/ws`);
    const waiting = waitForEvent(ws, ({ type }) => type === "agent_activity_reported");
    const report = await client.callTool({
      name: "agent_activity_report",
      arguments: {
        taskId: "test-build",
        task: "构筑检查",
        kind: "result",
        message: "已导入并读取构筑防御段。",
      },
    });
    expect(report.isError).toBe(false);
    expect((await waiting).payload).toMatchObject({
      entry: {
        clientName: "test-agent",
        taskId: "test-build",
        kind: "result",
        message: "已导入并读取构筑防御段。",
      },
    });
    ws.close();
    await server.close();
    expect((await status())?.mcpClients).toEqual([]);
  } finally {
    await client.close();
    await server?.close();
    await daemon.close();
  }
});

it("MCP session sends heartbeat every five seconds and deletes the same ID", async () => {
  const daemon = new DaemonClient("http://127.0.0.1:18888");
  const id = "a1234567-abcd-4abc-8abc-0123456789ab";
  const request = vi
    .spyOn(daemon, "request")
    .mockResolvedValue(okResult({ id, clients: [] }, { source: "local_store", durationMs: 0 }));
  const session = new SessionHeartbeat(daemon);
  vi.useFakeTimers();
  try {
    session.start("Codex", "1");
    await vi.advanceTimersByTimeAsync(4999);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(request).toHaveBeenLastCalledWith(
      "/api/v1/mcp/sessions",
      "POST",
      { id, clientName: "Codex", clientVersion: "1" },
      4000,
    );
    await session.close();
    expect(request).toHaveBeenLastCalledWith(
      `/api/v1/mcp/sessions/${id}`,
      "DELETE",
      undefined,
      2000,
    );
    await vi.advanceTimersByTimeAsync(5000);
    expect(request).toHaveBeenCalledTimes(3);
  } finally {
    await session.close();
    vi.useRealTimers();
  }
});
