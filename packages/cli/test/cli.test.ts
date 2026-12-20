import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPoe2CoreService, StaticClipboardProvider } from "@poe2-copilot/core";
import type { PobEngineAdapter } from "@poe2-copilot/pob-bridge";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createShareMockFetch } from "../../core/test/wegame-share-mock.js";
import { MockPobEngineAdapter, mockPanel } from "../../pob-bridge/test/mock-adapter.js";
import { type CliIo, runCli } from "../src/index.js";

interface Captured {
  io: CliIo;
  out: string[];
  err: string[];
}

let tempDir: string;
let clipboard: StaticClipboardProvider;
let captured: Captured;

function fixturePath(relative: string): string {
  return fileURLToPath(new URL(`../../../fixtures/${relative}`, import.meta.url));
}

async function fixtureText(relative: string): Promise<string> {
  return readFile(fixturePath(relative), "utf8");
}

function makeIo(): Captured {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (text) => out.push(text), err: (text) => err.push(text) } };
}

async function run(argv: string[], engine: PobEngineAdapter | null = null): Promise<number> {
  const service = createPoe2CoreService({ dataDir: tempDir, clipboard, pobEngine: engine });
  return runCli(argv, { service, io: captured.io });
}

function lastJson(): unknown {
  const text = captured.out.at(-1) ?? "";
  return JSON.parse(text);
}

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "poe2-cli-"));
  clipboard = new StaticClipboardProvider(null);
  captured = makeIo();
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

describe("poe2 CLI --json", () => {
  it("HAR 摘要、指定榜单和编号导入使用同一份文件", async () => {
    const path = fixturePath("poe-ninja/leaderboard.json");
    expect(await run(["ninja", "import-har", "--file", path, "--json"])).toBe(0);
    expect(lastJson()).toMatchObject({ data: { searchCount: 1, characterCount: 2 } });
    expect(
      await run([
        "ninja",
        "analyze-meta",
        "--file",
        path,
        "--search",
        "search_1",
        "--section",
        "skills",
        "--top",
        "1",
        "--json",
      ]),
    ).toBe(0);
    expect(lastJson()).toMatchObject({
      data: { groups: { skills: { entries: [{ percent: 70 }] } } },
    });
    expect(
      await run([
        "build",
        "import",
        "--poe-ninja-file",
        path,
        "--character",
        "character_2",
        "--json",
      ]),
    ).toBe(0);
    expect(lastJson()).toMatchObject({ data: { build: { characterName: "ExampleTwo" } } });
  });
  it("system status --json 输出纯净 ToolResult JSON", async () => {
    const exitCode = await run(["system", "status", "--json"]);
    expect(exitCode).toBe(0);
    expect(captured.out).toHaveLength(1);
    const result = lastJson() as {
      ok: boolean;
      meta: { schemaVersion: string; source: string; durationMs: number };
      data: { pobEngineReady: boolean; realm: string };
    };
    expect(result.ok).toBe(true);
    expect(result.meta.schemaVersion).toBe("1.0");
    expect(result.meta.source).toBe("local_store");
    expect(typeof result.meta.durationMs).toBe("number");
    expect(result.data.pobEngineReady).toBe(false);
    expect(result.data.realm).toBe("cn");
  });

  it("build import → list → inspect 全链路 JSON 输出", async () => {
    expect(
      await run(["build", "import", "--file", fixturePath("pob2/sample_build.xml"), "--json"]),
    ).toBe(0);
    const imported = lastJson() as { ok: boolean; data: { build: { buildId: string } } };
    expect(imported.ok).toBe(true);
    const buildId = imported.data.build.buildId;
    expect(buildId).toBe("build_001");

    expect(await run(["build", "list", "--json"])).toBe(0);
    const listed = lastJson() as { data: { totalCount: number; activeBuildId: string } };
    expect(listed.data.totalCount).toBe(1);
    expect(listed.data.activeBuildId).toBe(buildId);

    expect(await run(["build", "inspect", "--build", buildId, "--section", "gear", "--json"])).toBe(
      0,
    );
    const inspected = lastJson() as { ok: boolean; data: { gear: unknown[]; section: string } };
    expect(inspected.ok).toBe(true);
    expect(inspected.data.section).toBe("gear");
    expect(inspected.data.gear).toHaveLength(3);
  });

  it("build import --wegame-file → inspect defense 走官方面板体检", async () => {
    expect(
      await run([
        "build",
        "import",
        "--wegame-file",
        fixturePath("wegame/sample_martial_artist_79.json"),
        "--json",
      ]),
    ).toBe(0);
    const imported = lastJson() as {
      ok: boolean;
      data: { build: { buildId: string; sourceType: string }; gearCount: number };
    };
    expect(imported.ok).toBe(true);
    expect(imported.data.build.sourceType).toBe("wegame_file");
    expect(imported.data.gearCount).toBe(14);

    expect(
      await run([
        "build",
        "inspect",
        "--build",
        imported.data.build.buildId,
        "--section",
        "defense",
        "--json",
      ]),
    ).toBe(0);
    const inspected = lastJson() as {
      ok: boolean;
      meta: { source: string };
      data: { officialPanel?: { lightningResist: number }; vulnerabilities?: unknown[] };
    };
    expect(inspected.ok).toBe(true);
    expect(inspected.meta.source).toBe("local_store");
    expect(inspected.data.officialPanel?.lightningResist).toBe(51);
    expect(inspected.data.vulnerabilities?.length).toBeGreaterThan(0);
  });

  it("build import --wegame-share → Mock fetch 匿名拉取并导入", async () => {
    const { fetch: mockFetch } = createShareMockFetch(
      fixturePath("wegame/sample_martial_artist_79.json"),
    );
    const shareService = createPoe2CoreService({
      dataDir: tempDir,
      clipboard,
      pobEngine: null,
      fetch: mockFetch,
    });
    const exitCode = await runCli(
      [
        "build",
        "import",
        "--wegame-share",
        "https://www.wegame.com.cn/helper/poe2/#/share/7LGhvQT3AbCd",
        "--alias",
        "分享链接导入",
        "--json",
      ],
      { service: shareService, io: captured.io },
    );
    expect(exitCode).toBe(0);
    const imported = lastJson() as {
      ok: boolean;
      data: { build: { sourceType: string }; gearCount: number };
      hints: string[];
    };
    expect(imported.ok).toBe(true);
    expect(imported.data.build.sourceType).toBe("wegame_share");
    expect(imported.data.gearCount).toBe(14);
    expect(imported.hints.some((hint) => hint.includes("零 Cookie"))).toBe(true);
  });

  it("build import --wegame-share 非法链接 → INVALID_INPUT（不发起网络请求）", async () => {
    expect(
      await run(["build", "import", "--wegame-share", "https://example.com/nope", "--json"]),
    ).toBe(1);
    const result = lastJson() as { ok: boolean; error: { code: string } };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("INVALID_INPUT");
  });

  it("clipboard parse --file 解析 T15 换界石", async () => {
    expect(
      await run([
        "clipboard",
        "parse",
        "--file",
        fixturePath("clipboard/04_waystone_t15.txt"),
        "--json",
      ]),
    ).toBe(0);
    const result = lastJson() as {
      ok: boolean;
      data: { item: { kind: string; waystone: { tier: number; dangerTags: unknown[] } } };
      hints: string[];
    };
    expect(result.ok).toBe(true);
    expect(result.data.item.kind).toBe("waystone");
    expect(result.data.item.waystone.tier).toBe(15);
    expect(result.data.item.waystone.dangerTags).toHaveLength(8);
    expect(result.hints[0]).toContain("dangerScore");
  });

  it("clipboard read --raw 返回裁剪标记", async () => {
    clipboard.setText(await fixtureText("clipboard/04_waystone_t15.txt"));
    expect(await run(["clipboard", "read", "--raw", "--json"])).toBe(0);
    const result = lastJson() as { ok: boolean; data: { parsed: boolean; rawText: string } };
    expect(result.ok).toBe(true);
    expect(result.data.parsed).toBe(false);
    expect(result.data.rawText.length).toBeGreaterThan(0);
  });

  it("业务失败返回标准错误码且退出码为 1", async () => {
    expect(
      await run(["clipboard", "parse", "--text", "随便一段不是物品的中文文本内容", "--json"]),
    ).toBe(1);
    const result = lastJson() as {
      ok: boolean;
      error: { code: string; suggestedNextAction: string };
    };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("CLIPBOARD_NOT_POE2_ITEM");
    expect(result.error.suggestedNextAction.length).toBeGreaterThan(0);
  });

  it("入参校验失败返回 INVALID_INPUT", async () => {
    expect(
      await run(["build", "inspect", "--build", "build_001", "--section", "bogus", "--json"]),
    ).toBe(1);
    const result = lastJson() as { ok: boolean; error: { code: string } };
    expect(result.error.code).toBe("INVALID_INPUT");
  });

  it("--json 下文件不存在：stdout 仍为合法 ToolResult JSON", async () => {
    expect(await run(["clipboard", "parse", "--file", "not_exist_fixture.txt", "--json"])).toBe(1);
    expect(captured.err).toHaveLength(0);
    const result = lastJson() as { ok: boolean; error: { code: string; message: string } };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("INVALID_INPUT");
    expect(result.error.message).toContain("not_exist_fixture.txt");
  });

  it("--json 下缺少必要参数：stdout 输出 INVALID_INPUT", async () => {
    expect(await run(["build", "inspect", "--json"])).toBe(1);
    expect(captured.err).toHaveLength(0);
    const result = lastJson() as { ok: boolean; error: { code: string } };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("INVALID_INPUT");
  });

  it("--json 下未知命令：stdout 输出 INVALID_INPUT", async () => {
    expect(await run(["frobnicate", "now", "--json"])).toBe(1);
    expect(captured.err).toHaveLength(0);
    const result = lastJson() as { ok: boolean; error: { code: string; message: string } };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("INVALID_INPUT");
    expect(result.error.message).toContain("未知命令");
  });

  it("--json 下参数语法错误：stdout 输出 INVALID_INPUT", async () => {
    expect(await run(["build", "import", "--code", "--json"])).toBe(1);
    expect(captured.err).toHaveLength(0);
    const result = lastJson() as { ok: boolean; error: { code: string } };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("INVALID_INPUT");
  });
});

describe("poe2 CLI 人类输出与用法", () => {
  it("缺少必要参数且无 --json 时退出码 2 且写 stderr", async () => {
    expect(await run(["build", "import"])).toBe(2);
    expect(captured.err.join("\n")).toContain("命令错误");
    expect(captured.out).toHaveLength(0);
  });

  it("无 --json 时输出人类可读文本", async () => {
    expect(await run(["system", "status"])).toBe(0);
    expect(captured.out.join("\n")).toContain("pobEngineReady");
  });
});

describe("poe2 CLI sim / doctor --json", () => {
  async function importBuild(): Promise<string> {
    expect(
      await run(["build", "import", "--file", fixturePath("pob2/sample_build.xml"), "--json"]),
    ).toBe(0);
    const imported = lastJson() as { data: { build: { buildId: string } } };
    return imported.data.build.buildId;
  }

  it("system doctor --json 输出环境诊断", async () => {
    expect(await run(["system", "doctor", "--json"])).toBe(0);
    const result = lastJson() as {
      ok: boolean;
      meta: { source: string };
      data: {
        engineReady: boolean;
        runtime: { bridgeScript: { available: boolean } };
        hints: string[];
      };
    };
    expect(result.ok).toBe(true);
    expect(result.meta.source).toBe("local_store");
    expect(typeof result.data.engineReady).toBe("boolean");
    expect(result.data.runtime.bridgeScript).toBeDefined();
    expect(Array.isArray(result.data.hints)).toBe(true);
  });

  it("sim calc --json 返回 pob_engine 面板与 coverage，并支持 --main-skill 覆盖主技能", async () => {
    const buildId = await importBuild();
    const engine = new MockPobEngineAdapter({
      panel: mockPanel({
        patchVersion: "1.0-pob2-compat.1",
        combatDetails: {
          dps: 1_000_000,
          dpsScope: "main_skill",
          mainSkill: "Whirling Blades",
          averageHit: 12000,
          hitChance: 100,
          effectiveCritChance: 35,
          ailments: {
            ignite: { dps: null, damagePerApplication: null },
            bleed: { dps: null, damagePerApplication: null },
            poison: { dps: null, damagePerApplication: null },
          },
          contributions: [],
          contributionCount: 0,
          mana: {
            costPerUse: 15,
            percentCostPerUse: null,
            sustainedCost: 30,
            percentSustainedCost: null,
            regenPerSecond: 35,
            leechPerSecond: null,
            onHitPerSecond: null,
            estimatedNetPerSecond: 5,
          },
        },
      }),
    });
    expect(
      await run(["sim", "calc", "--build", buildId, "--main-skill", "回旋之刃", "--json"], engine),
    ).toBe(0);
    const result = lastJson() as {
      ok: boolean;
      meta: { source: string; engineVersion?: string };
      data: {
        fullDps: number;
        ehp: number;
        coverage?: {
          dpsReliable: boolean;
          activeMainSkill: string | null;
          patchVersion: string | null;
        };
      };
    };
    expect(result.ok).toBe(true);
    expect(result.meta.source).toBe("pob_engine");
    expect(result.meta.engineVersion).toBe("mock-pob-2.0.0");
    expect(result.data.fullDps).toBe(1_000_000);
    expect(engine.calls[0]?.request).toMatchObject({ mainSkillOverride: "Whirling Blades" });
    expect(result.data.coverage).toMatchObject({
      dpsReliable: true,
      activeMainSkill: "回旋之刃",
      patchVersion: "1.0-pob2-compat.1",
    });
  });

  it("sim diagnose-defense --map-file 解析换界石并叠加词缀", async () => {
    const buildId = await importBuild();
    const engine = new MockPobEngineAdapter();
    expect(
      await run(
        [
          "sim",
          "diagnose-defense",
          "--build",
          buildId,
          "--map-file",
          fixturePath("clipboard/04_waystone_t15.txt"),
          "--tier",
          "15",
          "--json",
        ],
        engine,
      ),
    ).toBe(0);
    const result = lastJson() as {
      ok: boolean;
      data: {
        riskLevel: string;
        targetTier: number;
        baseline: { ehp: number };
        withMapMods: { ehp: number } | null;
        waystoneDangerTags: unknown[];
        vulnerabilities: { code: string }[];
      };
    };
    expect(result.ok).toBe(true);
    expect(result.data.targetTier).toBe(15);
    expect(result.data.waystoneDangerTags).toHaveLength(8);
    expect(result.data.withMapMods?.ehp).toBe(3000);
    expect(result.data.vulnerabilities.length).toBeGreaterThan(0);
  });

  it("sim stat-weights --top 裁剪并标记 truncated", async () => {
    const buildId = await importBuild();
    const engine = new MockPobEngineAdapter({ panel: mockPanel() });
    expect(
      await run(["sim", "stat-weights", "--build", buildId, "--top", "4", "--json"], engine),
    ).toBe(0);
    const result = lastJson() as {
      ok: boolean;
      meta: { truncated?: boolean; totalCount?: number };
      data: { weights: unknown[]; totalCount: number };
    };
    expect(result.data.weights).toHaveLength(4);
    expect(result.data.totalCount).toBe(12);
    expect(result.meta.truncated).toBe(true);
  });

  it("sim diff-item --text 计算换装增量", async () => {
    const buildId = await importBuild();
    const engine = new MockPobEngineAdapter();
    expect(
      await run(
        [
          "sim",
          "diff-item",
          "--build",
          buildId,
          "--slot",
          "Weapon 1",
          "--text",
          "候选武器",
          "--json",
        ],
        engine,
      ),
    ).toBe(0);
    const result = lastJson() as { ok: boolean; data: { dpsDeltaPct: number } };
    expect(result.ok).toBe(true);
    expect(result.data.dpsDeltaPct).toBe(10);
  });

  it("sim 在引擎未就绪时返回 ENGINE_UNAVAILABLE 且退出码 1", async () => {
    const buildId = await importBuild();
    expect(await run(["sim", "calc", "--build", buildId, "--json"])).toBe(1);
    expect(captured.err).toHaveLength(0);
    const result = lastJson() as { ok: boolean; error: { code: string; retryable: boolean } };
    expect(result.error.code).toBe("ENGINE_UNAVAILABLE");
    expect(result.error.retryable).toBe(true);
  });

  it("sim diff-item 缺少 --slot 时输出 INVALID_INPUT", async () => {
    const buildId = await importBuild();
    expect(await run(["sim", "diff-item", "--build", buildId, "--text", "物品", "--json"])).toBe(1);
    expect(captured.err).toHaveLength(0);
    const result = lastJson() as { ok: boolean; error: { code: string } };
    expect(result.error.code).toBe("INVALID_INPUT");
  });

  it("sim diff-tree --add 计算点天赋增减量", async () => {
    const buildId = await importBuild();
    const engine = new MockPobEngineAdapter();
    expect(
      await run(["sim", "diff-tree", "--build", buildId, "--add", "99901,99902", "--json"], engine),
    ).toBe(0);
    const result = lastJson() as {
      ok: boolean;
      data: { addedNodes: number[]; netNodeDelta: number };
    };
    expect(result.ok).toBe(true);
    expect(result.data.addedNodes).toEqual([99901, 99902]);
    expect(result.data.netNodeDelta).toBe(2);
  });
});
