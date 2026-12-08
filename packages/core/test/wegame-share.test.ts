import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPoe2CoreService, StaticClipboardProvider } from "@poe2-copilot/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { extractShareCode, fetchWeGameShareSnapshot } from "../src/parsers/wegame/fetch-share.js";
import { createShareMockFetch } from "./wegame-share-mock.js";

const FIXTURE = fileURLToPath(
  new URL("../../../fixtures/wegame/sample_martial_artist_79.json", import.meta.url),
);

const SHARE_URL = "https://www.wegame.com.cn/helper/poe2/#/share/7LGhvQT3AbCd";

describe("extractShareCode", () => {
  it("支持分享 URL、query 参数与纯 share_code", () => {
    expect(extractShareCode(SHARE_URL)).toBe("7LGhvQT3AbCd");
    expect(extractShareCode("https://www.wegame.com.cn/helper/poe2/?share_code=abc123_XY")).toBe(
      "abc123_XY",
    );
    expect(extractShareCode("  abc123_XY  ")).toBe("abc123_XY");
  });

  it("非法输入抛出 INVALID_INPUT", () => {
    expect(() => extractShareCode("   ")).toThrowError(/不能为空/);
    expect(() => extractShareCode("https://example.com/foo/bar")).toThrowError(/无法识别/);
  });
});

describe("fetchWeGameShareSnapshot（Mock fetch，100% 离线）", () => {
  it("两段式拉取并组装可被 parseWeGameSnapshot 消费的快照", async () => {
    const { fetch: mockFetch, calls } = createShareMockFetch(FIXTURE);
    const result = await fetchWeGameShareSnapshot(SHARE_URL, {
      fetch: mockFetch,
      now: () => 1_700_000_000_000,
    });
    expect(result.shareCode).toBe("7LGhvQT3AbCd");
    expect(result.failures).toEqual([]);
    expect(calls[0]?.url).toMatch(/GetRoleInfo$/);
    expect(calls).toHaveLength(7);

    const snapshot = JSON.parse(result.text) as Record<string, unknown>;
    expect(snapshot.schema).toBe("wegame_poe2_profile_snapshot_v1");
    expect(snapshot.source).toBe("wegame_share");
    expect(snapshot.capturedAt).toBe(new Date(1_700_000_000_000).toISOString());
    expect(snapshot.equipments).not.toBeNull();

    const roleInfo = snapshot.roleInfo as { role: Record<string, unknown> };
    expect(roleInfo.role.openid).toBeUndefined();
    expect(roleInfo.role.role_id).toBeUndefined();
    expect(roleInfo.role.account_name).toBeUndefined();
    expect(JSON.stringify(snapshot)).not.toContain("<REDACTED_OPENID>");
  });

  it("单个详情接口失败时降级为 failures，快照仍完整", async () => {
    const { fetch: mockFetch } = createShareMockFetch(FIXTURE, {
      GetJewels: { result: { error_code: 8000001, error_message: "Invalid" } },
    });
    const result = await fetchWeGameShareSnapshot("abc123_XY", { fetch: mockFetch });
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]).toContain("GetJewels");
    const snapshot = JSON.parse(result.text) as Record<string, unknown>;
    expect(snapshot.jewels).toBeNull();
    expect(snapshot.panelAttr).not.toBeNull();
  });

  it("分享码失效时抛出 POB_PARSE_FAILED", async () => {
    const { fetch: mockFetch } = createShareMockFetch(FIXTURE, {
      GetRoleInfo: { result: { error_code: 8000001, error_message: "Invalid" }, role: null },
    });
    await expect(fetchWeGameShareSnapshot(SHARE_URL, { fetch: mockFetch })).rejects.toMatchObject({
      code: "POB_PARSE_FAILED",
    });
  });

  it("网络异常映射为 INTERNAL_ERROR", async () => {
    const failing = (async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    }) as unknown as typeof fetch;
    await expect(fetchWeGameShareSnapshot(SHARE_URL, { fetch: failing })).rejects.toMatchObject({
      code: "INTERNAL_ERROR",
    });
  });
});

describe("build_import sourceType=wegame_share 端到端（离线 Mock）", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "poe2-share-"));
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it("导入后 build summary.sourceType=wegame_share，装备含富字段", async () => {
    const { fetch: mockFetch } = createShareMockFetch(FIXTURE);
    const service = createPoe2CoreService({
      dataDir: tempDir,
      clipboard: new StaticClipboardProvider(null),
      now: () => 1_700_000_000_000,
      pobEngine: null,
      fetch: mockFetch,
    });
    const imported = await service.buildImport({
      sourceType: "wegame_share",
      payload: SHARE_URL,
      alias: "分享导入",
    });
    if (!imported.ok || imported.data === undefined) throw new Error("分享导入失败");
    expect(imported.meta.source).toBe("static_parser");
    expect(imported.data.build.sourceType).toBe("wegame_share");
    expect(imported.data.gearCount).toBe(14);
    expect(imported.hints?.some((hint) => hint.includes("零 Cookie"))).toBe(true);

    const gear = await service.buildInspect({
      buildId: imported.data.build.buildId,
      section: "gear",
      slot: "BodyArmour",
    });
    if (!gear.ok || gear.data === undefined) throw new Error("读取装备失败");
    const body = gear.data.gear?.[0];
    expect(body?.icon).toContain("poecdn.game.qq.com");
    expect(body?.explicitMods?.length).toBeGreaterThan(0);
    expect(body?.properties?.some((property) => property.name === "护甲")).toBe(true);
    expect(body?.requirements?.some((requirement) => requirement.name === "等级")).toBe(true);
  });
});
