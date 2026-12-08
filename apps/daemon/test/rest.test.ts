import { readFileSync } from "node:fs";
import type {
  BuildImportOutput,
  BuildInspectOutput,
  BuildListOutput,
  ClipboardParseTextOutput,
  SystemStatusOutput,
} from "@poe2-copilot/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createShareMockFetch } from "../../../packages/core/test/wegame-share-mock.js";
import { apiGet, apiPost, fixturePath, startTestDaemon, type TestContext } from "./helpers.js";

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
});
