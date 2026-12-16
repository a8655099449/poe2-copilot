import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BuildDetail } from "@poe2-copilot/contracts";
import {
  createPoe2CoreService,
  extractPoeNinjaCharacterJson,
  extractPoeNinjaPageState,
  parsePoeNinjaCharacterUrl,
  StaticClipboardProvider,
} from "@poe2-copilot/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const FIXTURE = fileURLToPath(
  new URL("../../../fixtures/poe-ninja/sample_warrior_50.json", import.meta.url),
);

const NINJA_URL =
  "https://poe.ninja/poe2/builds/pl88735/character/riozio-6470/%EB%A0%88%EC%9E%84%EC%9B%8C%EB%A6%AC%EC%96%B4#i=0&search=class%3DWarrior";

const SAMPLE_HASH = "a5b08d3bff358f162840a40767722bde7f0091d43d0e6fc0e61f0db1eb32b257";

describe("parsePoeNinjaCharacterUrl", () => {
  it("解析带 hash 与 URL 编码角色名的 poe.ninja 角色链接", () => {
    const target = parsePoeNinjaCharacterUrl(NINJA_URL);
    expect(target.league).toBe("pl88735");
    expect(target.account).toBe("riozio-6470");
    expect(target.name).toBe("레임워리어");
    expect(target.pageUrl).toBe(
      "https://poe.ninja/poe2/builds/pl88735/character/riozio-6470/%EB%A0%88%EC%9E%84%EC%9B%8C%EB%A6%AC%EC%96%B4",
    );
  });

  it("非 poe.ninja 或格式错误的链接抛出 INVALID_INPUT", () => {
    expect(() => parsePoeNinjaCharacterUrl("")).toThrowError(/不能为空/);
    expect(() => parsePoeNinjaCharacterUrl("https://example.com/foo")).toThrowError(
      /非 poe\.ninja/,
    );
    expect(() => parsePoeNinjaCharacterUrl("https://poe.ninja/poe2/builds/pl88735")).toThrowError(
      /格式/,
    );
  });
});

describe("extractPoeNinjaPageState & extractPoeNinjaCharacterJson", () => {
  it("从 Astro SSR HTML 中提取 version hash 与 overview", () => {
    const html = `props="{&quot;version&quot;:[0,&quot;${SAMPLE_HASH}&quot;],&quot;overview&quot;:[0,&quot;poeasy-eve&quot;]}"`;
    const state = extractPoeNinjaPageState(html);
    expect(state.version).toBe(SAMPLE_HASH);
    expect(state.overview).toBe("poeasy-eve");
  });

  it("同时支持角色 JSON 与浏览器导出的 HAR 记录", async () => {
    const raw = await readFile(FIXTURE, "utf8");
    const direct = extractPoeNinjaCharacterJson(raw);
    expect(direct.account).toBe("riozio-6470");
    expect(direct.characterName).toBe("레임워리어");
    expect(direct.pobCode.startsWith("eNrt")).toBe(true);

    const harText = JSON.stringify({
      log: {
        entries: [
          {
            request: { url: "https://poe.ninja/poe2/builds/pl88735/character/riozio-6470/test" },
            response: { content: { text: "<html></html>" } },
          },
          {
            request: {
              url: `https://poe.ninja/api/protected/characters/poe2/builds/${SAMPLE_HASH}/character?account=riozio-6470`,
            },
            response: { content: { text: raw } },
          },
        ],
      },
    });
    const fromHar = extractPoeNinjaCharacterJson(harText);
    expect(fromHar.pobCode).toBe(direct.pobCode);
  });
});

describe("build_import poe_ninja_* 端到端（离线 Mock）", () => {
  let dataDir = "";

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "poe2-ninja-test-"));
  });

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true });
  });

  it("HAR 预览不写库，多角色必须指定编号，导入后仅选中指定角色", async () => {
    const service = createPoe2CoreService({ dataDir, pobEngine: null });
    const filePath = join(FIXTURE, "..", "leaderboard.json");
    const input = { sourceType: "poe_ninja_file", payload: filePath } as const;
    expect((await service.ninjaImportHar({ filePath })).ok).toBe(true);
    expect((await service.buildImport(input)).error?.code).toBe("INVALID_INPUT");
    expect((await service.buildImport({ ...input, characterId: "character_3" })).error?.code).toBe(
      "INVALID_INPUT",
    );
    expect((await service.buildList()).data?.builds).toHaveLength(0);
    const selected = await service.buildImport({ ...input, characterId: "character_2" });
    expect(selected.data?.build.characterName).toBe("ExampleTwo");
    expect((await service.buildList()).data?.builds).toHaveLength(1);
  });
  it("poe_ninja_file 导入黄金样本并解析为 PoB2 构筑", async () => {
    const service = createPoe2CoreService({
      dataDir,
      clipboard: new StaticClipboardProvider(""),
      pobEngine: null,
      now: () => 1_700_000_000_000,
    });
    const imported = await service.buildImport({
      sourceType: "poe_ninja_file",
      payload: FIXTURE,
      alias: "忍者网50级战士",
    });
    expect(imported.ok).toBe(true);
    if (!imported.ok || imported.data === undefined) return;
    expect(imported.data.build.sourceType).toBe("poe_ninja_file");
    expect(imported.data.build.characterName).toBe("레임워리어");
    expect(imported.data.build.alias).toBe("忍者网50级战士");
    expect(imported.data.build.className).toBe("Warrior");
    expect(imported.data.build.level).toBe(50);
    expect(imported.data.gearCount).toBeGreaterThan(0);
    expect(imported.data.skillGroupCount).toBeGreaterThan(0);
    const treeInspect = await service.buildInspect({
      buildId: imported.data.build.buildId,
      section: "tree",
    });
    expect(treeInspect.ok).toBe(true);
    expect(treeInspect.data?.tree?.hashes).toHaveLength(79);
    expect(treeInspect.data?.tree?.questStats).toContain("25% increased Stun Threshold");
    expect(treeInspect.data?.tree?.questStats).toContain("+1 Charm Slot");
    expect(treeInspect.data?.tree?.questStats).not.toContain("+40 to Spirit");
  });

  it("poe_ninja_url 两段式 Mock fetch 拉取并解码导入", async () => {
    const rawJson = await readFile(FIXTURE, "utf8");
    const calls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      calls.push(url);
      if (url.includes("/api/protected/characters/")) {
        return new Response(rawJson.replace('"name":', '"unusedName":'), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      const html = `<html><astro-island props="{&quot;version&quot;:[0,&quot;${SAMPLE_HASH}&quot;]}"></astro-island></html>`;
      return new Response(html, { status: 200, headers: { "Content-Type": "text/html" } });
    };

    const service = createPoe2CoreService({
      dataDir,
      clipboard: new StaticClipboardProvider(""),
      pobEngine: null,
      fetch: mockFetch,
      now: () => 1_700_000_000_000,
    });
    const imported = await service.buildImport({
      sourceType: "poe_ninja_url",
      payload: NINJA_URL,
    });
    expect(imported.ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain(`/api/protected/characters/poe2/builds/${SAMPLE_HASH}/character`);
    if (!imported.ok || imported.data === undefined) return;
    expect(imported.data.build.sourceType).toBe("poe_ninja_url");
    expect(imported.data.build.className).toBe("Warrior");
    expect(imported.data.build.characterName).toBe("레임워리어");
    expect((await service.buildList()).data?.builds[0]?.characterName).toBe("레임워리어");
  });

  it("从已有忍者网存档补读剧情奖励，保留手动保存的天赋", async () => {
    const service = createPoe2CoreService({ dataDir, pobEngine: null });
    const raw = await readFile(FIXTURE, "utf8");
    const result = await service.buildImport({
      sourceType: "poe_ninja_json",
      payload: JSON.stringify({ log: { entries: [{ response: { content: { text: raw } } }] } }),
    });
    const build = result.data?.build;
    expect(build?.characterName).toBe("레임워리어");
    if (!build) throw new Error("构筑导入失败");
    const path = join(dataDir, `${build.buildId}.json`);
    const stored = JSON.parse(await readFile(path, "utf8")) as BuildDetail;
    const { questStats: _questStats, ...tree } = stored.tree;
    const editedTree = { ...tree, hashes: [1234], allocatedNodeCount: 1 };
    await writeFile(path, JSON.stringify({ ...stored, userSaved: true, tree: editedTree }));
    const treeResult = await service.buildInspect({ buildId: build.buildId, section: "tree" });
    expect(treeResult.data?.tree?.questStats).toContain("25% increased Stun Threshold");
    expect(treeResult.data?.tree?.hashes).toEqual([1234]);
    expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({ tree: editedTree });
  });

  it("poe_ninja_url 遇到 Cloudflare 403 时返回 UNSUPPORTED_OPERATION 与可操作建议", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response("Attention Required! | Cloudflare", {
        status: 403,
        headers: { server: "cloudflare" },
      });

    const service = createPoe2CoreService({
      dataDir,
      clipboard: new StaticClipboardProvider(""),
      pobEngine: null,
      fetch: mockFetch,
      now: () => 1_700_000_000_000,
    });
    const imported = await service.buildImport({
      sourceType: "poe_ninja_url",
      payload: NINJA_URL,
    });
    expect(imported.ok).toBe(false);
    if (imported.ok) return;
    expect(imported.error?.code).toBe("UNSUPPORTED_OPERATION");
    expect(imported.error?.message).toContain("Cloudflare");
  });
});
