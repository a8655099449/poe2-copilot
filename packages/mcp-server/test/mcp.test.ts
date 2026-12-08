import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPoe2CoreService, StaticClipboardProvider } from "@poe2-copilot/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createShareMockFetch } from "../../core/test/wegame-share-mock.js";
import { MockPobEngineAdapter } from "../../pob-bridge/test/mock-adapter.js";
import { createMcpServer, createToolDefinitions, TOOL_NAMES } from "../src/index.js";

let tempDir: string;
let service: ReturnType<typeof createPoe2CoreService>;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "poe2-mcp-"));
  service = createPoe2CoreService({
    dataDir: tempDir,
    clipboard: new StaticClipboardProvider(null),
    pobEngine: null,
  });
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

describe("MCP Server 工具注册清单", () => {
  it("恰好注册 11 个同源工具且命名符合规范", () => {
    expect([...TOOL_NAMES].sort()).toEqual(
      [
        "build_import",
        "build_inspect",
        "build_list",
        "clipboard_parse_text",
        "clipboard_read_latest",
        "sim_calc_stats",
        "sim_diagnose_defense",
        "sim_diff_item",
        "sim_stat_weights",
        "system_doctor",
        "system_status",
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
