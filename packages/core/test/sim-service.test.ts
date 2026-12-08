import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type CoreServiceOptions,
  createPoe2CoreService,
  StaticClipboardProvider,
} from "@poe2-copilot/core";
import type { PobRuntimeDetection } from "@poe2-copilot/pob-bridge";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockPobEngineAdapter, mockPanel } from "../../pob-bridge/test/mock-adapter.js";

const FIXTURES = new URL("../../../fixtures/", import.meta.url);

function fixturePath(relative: string): string {
  return fileURLToPath(new URL(relative, FIXTURES));
}

const NOT_READY: PobRuntimeDetection = {
  luajitPath: null,
  pobDir: null,
  bridgeScript: null,
  engineReady: false,
  envFlags: { POE2_LUAJIT_PATH: false, POE2_POB_DIR: false },
  checked: [],
};

const READY: PobRuntimeDetection = {
  luajitPath: "C:/fake/luajit.exe",
  pobDir: "C:/fake/pob2",
  bridgeScript: "C:/fake/headless_bridge.lua",
  engineReady: true,
  envFlags: { POE2_LUAJIT_PATH: false, POE2_POB_DIR: false },
  checked: [],
};

let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "poe2-sim-"));
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

function makeService(
  engine: MockPobEngineAdapter | null,
  overrides: Partial<CoreServiceOptions> = {},
): ReturnType<typeof createPoe2CoreService> {
  return createPoe2CoreService({
    dataDir: tempDir,
    clipboard: new StaticClipboardProvider(null),
    now: () => 1_700_000_000_000,
    pobEngine: engine,
    ...overrides,
  });
}

async function importBuild(service: ReturnType<typeof createPoe2CoreService>): Promise<string> {
  const imported = await service.buildImport({
    sourceType: "xml_file",
    payload: fixturePath("pob2/sample_build.xml"),
  });
  if (!imported.ok || imported.data === undefined) throw new Error("导入失败");
  return imported.data.build.buildId;
}

describe("sim_calc_stats", () => {
  it("返回 pob_engine 面板并附带引擎版本", async () => {
    const engine = new MockPobEngineAdapter();
    const service = makeService(engine);
    const buildId = await importBuild(service);

    const result = await service.simCalcStats({ buildId, preset: "mapping" });
    expect(result.ok).toBe(true);
    if (!result.ok || result.data === undefined) throw new Error("unexpected");
    expect(result.data.fullDps).toBe(1_000_000);
    expect(result.data.ehp).toBe(6000);
    expect(result.data.resists.fire).toBe(75);
    expect(result.meta.source).toBe("pob_engine");
    expect(result.meta.engineVersion).toBe("mock-pob-2.0.0");
    expect(result.hints ?? []).toHaveLength(0);
  });

  it("叠加假设 mapMods 不污染已保存的基准 Build", async () => {
    const engine = new MockPobEngineAdapter();
    const service = makeService(engine);
    const buildId = await importBuild(service);
    const rawXmlBefore = readFileSync(join(tempDir, `${buildId}.xml`), "utf8");

    const result = await service.simCalcStats({
      buildId,
      preset: "mapping",
      mapMods: ["降低15%最大元素抗性", "怪物获得额外混沌伤害"],
    });
    expect(result.ok).toBe(true);
    if (!result.ok || result.data === undefined) throw new Error("unexpected");
    expect(result.data.ehp).toBe(3000);
    expect(result.hints?.[0]).toContain("未污染");

    const rawXmlAfter = readFileSync(join(tempDir, `${buildId}.xml`), "utf8");
    expect(rawXmlAfter).toBe(rawXmlBefore);
    expect(engine.calls[0]?.method).toBe("calc_stats");
    const request = engine.calls[0]?.request as { mapMods?: string[] };
    expect(request.mapMods).toHaveLength(2);
  });

  it("引擎未就绪时诚实返回 ENGINE_UNAVAILABLE", async () => {
    const service = makeService(null);
    const buildId = await importBuild(service);
    const result = await service.simCalcStats({ buildId, preset: "mapping" });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("ENGINE_UNAVAILABLE");
    expect(result.error?.retryable).toBe(true);
    expect(result.meta.source).toBe("pob_engine");
  });

  it("未知 buildId 返回 BUILD_NOT_FOUND", async () => {
    const service = makeService(new MockPobEngineAdapter());
    const result = await service.simCalcStats({ buildId: "build_999", preset: "mapping" });
    expect(result.error?.code).toBe("BUILD_NOT_FOUND");
  });
});

describe("sim_diagnose_defense", () => {
  it("T15 识别抗性、混沌、一击线与地图词缀复合漏洞", async () => {
    const engine = new MockPobEngineAdapter({
      panel: mockPanel({
        ehp: 6000,
        maxHit: { phys: 2000, fire: 4000, cold: 4000, lightning: 4000, chaos: 1500 },
        resists: {
          fire: 70,
          cold: 75,
          lightning: 75,
          chaos: -20,
          maxFire: 75,
          maxCold: 75,
          maxLightning: 75,
          maxChaos: 0,
        },
        recovery: { lifePerSecond: 0, esPerSecond: null },
      }),
    });
    const service = makeService(engine);
    const buildId = await importBuild(service);

    const result = await service.simDiagnoseDefense({
      buildId,
      targetTier: 15,
      mapTextOrMods: ["降低15%最大元素抗性", "玩家无法回复生命、魔力、能量护盾"],
    });
    expect(result.ok).toBe(true);
    if (!result.ok || result.data === undefined) throw new Error("unexpected");

    const codes = result.data.vulnerabilities.map((entry) => entry.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        "uncapped_fire_resist",
        "negative_chaos_resist",
        "low_phys_max_hit",
        "map_mods_ehp_drop",
        "map_mods_phys_max_hit_below_line",
        "no_recovery_with_no_regen",
        "lethal_map_mod_minus_max_resist",
        "lethal_map_mod_no_regen",
      ]),
    );
    expect(result.data.riskLevel).toBe("critical");
    expect(result.data.targetTier).toBe(15);
    expect(result.data.withMapMods?.ehp).toBe(3000);
    expect(result.data.waystoneDangerScore).toBe(6);
    expect(result.hints?.[0]).toContain("风险等级 critical");
    expect(result.meta.source).toBe("pob_engine");
  });

  it("无地图词缀时只做基线体检且 withMapMods=null", async () => {
    const engine = new MockPobEngineAdapter();
    const service = makeService(engine);
    const buildId = await importBuild(service);
    const result = await service.simDiagnoseDefense({ buildId, targetTier: 15 });
    if (!result.ok || result.data === undefined) throw new Error("unexpected");
    expect(result.data.withMapMods).toBeNull();
    expect(result.data.mapMods).toHaveLength(0);
    expect(engine.calls).toHaveLength(1);
  });
});

describe("sim_stat_weights", () => {
  it("按 topN 裁剪并标记 truncated", async () => {
    const service = makeService(new MockPobEngineAdapter());
    const buildId = await importBuild(service);
    const result = await service.simStatWeights({ buildId, metric: "dps", topN: 3 });
    if (!result.ok || result.data === undefined) throw new Error("unexpected");
    expect(result.data.weights).toHaveLength(3);
    expect(result.data.totalCount).toBe(12);
    expect(result.meta.truncated).toBe(true);
    expect(result.meta.totalCount).toBe(12);
    expect(result.data.baseline.fullDps).toBe(1_000_000);
  });
});

describe("sim_diff_item", () => {
  it("计算 DPS/精神值增量并提示属性缺口", async () => {
    const baseline = mockPanel();
    const engine = new MockPobEngineAdapter({
      panel: baseline,
      diffResult: {
        baseline,
        candidate: {
          ...baseline,
          fullDps: 1_100_000,
          ehp: 6300,
          spirit: { used: 55, max: 100 },
        },
        requirementBroken: true,
        attributeShortfalls: [{ attribute: "strength", required: 100, actual: 90 }],
      },
    });
    const service = makeService(engine);
    const buildId = await importBuild(service);

    const result = await service.simDiffItem({
      buildId,
      slot: "Weapon 1",
      itemText: "候选武器文本",
      preset: "mapping",
    });
    if (!result.ok || result.data === undefined) throw new Error("unexpected");
    expect(result.data.dpsDeltaPct).toBe(10);
    expect(result.data.ehpDeltaPct).toBe(5);
    expect(result.data.spiritDelta).toBe(-5);
    expect(result.data.requirementBroken).toBe(true);
    expect(result.data.attributeShortfalls[0]?.attribute).toBe("strength");
    expect(result.hints?.some((hint) => hint.includes("禁止只看 DPS"))).toBe(true);
    expect(engine.calls[0]?.method).toBe("diff_item");
  });
});

describe("build_inspect(section=defense)", () => {
  it("引擎就绪时返回精确防御面板", async () => {
    const service = makeService(new MockPobEngineAdapter());
    const buildId = await importBuild(service);
    const result = await service.buildInspect({ buildId, section: "defense" });
    if (!result.ok || result.data === undefined) throw new Error("unexpected");
    expect(result.data.defense?.ehp).toBe(6000);
    expect(result.data.defense?.maxHit.phys).toBe(3000);
    expect(result.meta.source).toBe("pob_engine");
  });
});

describe("system_doctor", () => {
  it("环境缺失时给出三条修复提示且不假装就绪", async () => {
    const service = makeService(null, { detectRuntime: () => NOT_READY });
    const result = await service.systemDoctor();
    if (!result.ok || result.data === undefined) throw new Error("unexpected");
    expect(result.data.engineReady).toBe(false);
    expect(result.data.runtime.luajit.available).toBe(false);
    expect(result.data.hints.length).toBe(3);
    expect(result.data.engine.running).toBe(false);
    expect(result.meta.source).toBe("local_store");
  });

  it("环境齐备时报告引擎运行态与版本", async () => {
    const engine = new MockPobEngineAdapter();
    const service = makeService(engine, { detectRuntime: () => READY });
    const result = await service.systemDoctor();
    if (!result.ok || result.data === undefined) throw new Error("unexpected");
    expect(result.data.engineReady).toBe(true);
    expect(result.data.engine.version).toBe("mock-pob-2.0.0");
    expect(result.data.hints.some((hint) => hint.includes("运行环境齐备"))).toBe(true);
  });
});
