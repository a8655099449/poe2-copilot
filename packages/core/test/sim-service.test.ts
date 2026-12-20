import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BuildStore,
  type CoreServiceOptions,
  createPoe2CoreService,
  encodePobCode,
  parsePobXml,
  StaticClipboardProvider,
} from "@poe2-copilot/core";
import {
  createPobEngineFromRuntime,
  detectPobRuntime,
  type PobRuntimeDetection,
} from "@poe2-copilot/pob-bridge";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockPobEngineAdapter, mockPanel } from "../../pob-bridge/test/mock-adapter.js";
import { overrideTreeNodes } from "../src/service/sim-shared.js";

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
  it("读取活动武器组，草稿切换时只改活动装备方案，保存后保留选择", async () => {
    const engine = new MockPobEngineAdapter({ panel: mockPanel({ weaponSetUsed: 2 }) });
    const service = makeService(engine);
    const imported = await service.buildImport({
      sourceType: "xml_file",
      payload: fixturePath("pob2/weapon_sets_and_charm_mods.xml"),
    });
    const buildId = imported.data?.build.buildId ?? "";
    expect(imported.ok).toBe(true);
    const store = new BuildStore(tempDir);
    const detail = await store.getDetail(buildId);
    if (!detail) throw new Error("缺少构筑详情");
    await store.updateDetail({ ...detail, activeWeaponSet: undefined });
    expect(
      (await service.buildInspect({ buildId, section: "summary" })).data?.activeWeaponSet,
    ).toBe(2);
    const gear = detail.gear.filter((item) => item.slot !== "Weapon 1");
    const draft = await service.simCalcStats({
      buildId,
      preset: "mapping",
      weaponSetOverride: 1,
      gearOverride: gear,
    });
    expect(draft.data?.weaponSetUsed).toBe(2);
    const xml = engine.calls[0]?.request.buildXml ?? "";
    expect(parsePobXml(xml).activeWeaponSet).toBe(1);
    expect(parsePobXml(xml).gear.map((item) => item.slot)).toEqual(["Belt", "Charm 2"]);
    expect(xml).toContain('<ItemSet id="4" useSecondWeaponSet="true"');
    expect(parsePobXml((await store.readRawXml(buildId)) ?? "").activeWeaponSet).toBe(2);
    expect((await service.buildSave({ buildId, mode: "overwrite", activeWeaponSet: 1 })).ok).toBe(
      true,
    );
    expect(parsePobXml((await store.readRawXml(buildId)) ?? "").activeWeaponSet).toBe(1);
    expect(
      (await service.buildInspect({ buildId, section: "summary" })).data?.activeWeaponSet,
    ).toBe(1);
  });

  it("旧忍者网存档按原始技能组读取，与模拟和保存使用同一组索引", async () => {
    const engine = new MockPobEngineAdapter();
    const service = makeService(engine);
    const xml = readFileSync(fixturePath("pob2/ninja_skill_groups.xml"), "utf8");
    const imported = await service.buildImport({
      sourceType: "poe_ninja_json",
      payload: JSON.stringify({ pathOfBuildingExport: encodePobCode(xml) }),
    });
    const buildId = imported.data?.build.buildId ?? "";
    expect(imported.ok, JSON.stringify(imported.error)).toBe(true);
    const store = new BuildStore(tempDir);
    const detail = await store.getDetail(buildId);
    if (!detail) throw new Error("缺少构筑详情");
    await store.updateDetail({
      ...detail,
      userSaved: true,
      mainSkill: null,
      skills: detail.skills.map(({ label, enabled, mainSkill, gems }) => ({
        label,
        enabled,
        mainSkill,
        gems,
      })),
    });
    const read = await service.buildInspect({ buildId, section: "skills", slot: "*" });
    const skills = read.data?.skills;
    const main = skills?.find((group) => group.isMain);
    if (!skills || !main) throw new Error("缺少主技能");
    expect(main).toMatchObject({ mainSkill: "Twister", pobIndex: 4 });
    expect(
      (await service.buildInspect({ buildId, section: "summary" })).data?.summary?.mainSkill,
    ).toBe("Twister");
    const updated = skills.map((group) =>
      group !== main ? group : { ...group, gems: group.gems.filter((gem) => !gem.support) },
    );
    const simulation = await service.simCalcStats({
      buildId,
      preset: "mapping",
      skillsOverride: updated,
    });
    expect(simulation.ok, JSON.stringify(simulation.error)).toBe(true);
    const draftXml = engine.calls[0]?.request.buildXml ?? "";
    expect(parsePobXml(draftXml).skills.find((group) => group.isMain)?.mainSkill).toBe("Twister");
    expect(draftXml).toContain('label="Thorns"');
    expect(draftXml).toContain('label="Legacy inactive set"');
    expect(readFileSync(join(tempDir, `${buildId}.xml`), "utf8")).toBe(xml);
    const saved = await service.buildSave({ buildId, mode: "overwrite", skills: updated });
    expect(saved.data?.build.mainSkill).toBe("Twister");
    const savedGroups = (await store.getDetail(buildId))?.skills;
    expect(savedGroups?.map((group) => group.pobIndex)).toEqual([1, 2, 3, 4]);
    expect(savedGroups?.find((group) => group.isMain)?.gems).toHaveLength(2);
  });

  it("覆盖指定活动方案和空节点集合，保留其他方案及原始存档", async () => {
    const engine = new MockPobEngineAdapter();
    const service = makeService(engine);
    const buildId = await importBuild(service);
    const original = readFileSync(join(tempDir, `${buildId}.xml`), "utf8");
    const result = await service.simCalcStats({
      buildId,
      preset: "mapping",
      nodesOverride: [32763, 101],
    });
    expect(result.ok).toBe(true);
    expect(engine.calls[0]?.request.buildXml).toContain('nodes="32763,101"');
    await service.simCalcStats({ buildId, preset: "mapping", nodesOverride: [] });
    expect(engine.calls[1]?.request.buildXml).toContain('nodes=""');
    expect(readFileSync(join(tempDir, `${buildId}.xml`), "utf8")).toBe(original);
    expect(
      overrideTreeNodes('<Tree activeSpec="2"><Spec nodes="1"/><Spec nodes="2"/></Tree>', [3]),
    ).toBe('<Tree activeSpec="2"><Spec nodes="1"/><Spec nodes="3"/></Tree>');
  });
  it("临时卸下装备和珠宝并改天赋，保留存档和非活动方案", async () => {
    const engine = new MockPobEngineAdapter();
    const service = makeService(engine);
    const xml = readFileSync(fixturePath("pob2/sample_build.xml"), "utf8")
      .replace(
        'nodes="101,202,303,404,505" />',
        'id="1" nodes="101,202,303,404,505"><Sockets><Socket nodeId="101" itemId="4"/></Sockets></Spec><Spec id="2" nodes="404"/>',
      )
      .replace(
        '<Items activeItemSet="1">',
        '<Items activeItemSet="1"><Item id="4">Rarity: RARE\nTest Jewel\nRuby\nImplicits: 0\n10% increased Fire Damage</Item>',
      )
      .replace(
        "</ItemSet>",
        '</ItemSet><ItemSet id="2"><Slot name="Weapon 1" itemId="1"/></ItemSet>',
      )
      .replace("+65 最大能量护盾", '<ModRange id="1" range="0.75"/>\n+65 最大能量护盾');
    const imported = await service.buildImport({ sourceType: "raw_xml", payload: xml });
    const buildId = imported.data?.build.buildId ?? "";
    expect(imported.ok).toBe(true);
    const path = join(tempDir, `${buildId}.xml`);
    const savedXml = readFileSync(path, "utf8");
    const saved = parsePobXml(savedXml);
    expect(saved.tree.jewels?.map((jewel) => jewel.jewelName)).toEqual(["Test Jewel"]);
    const result = await service.simCalcStats({
      buildId,
      preset: "mapping",
      gearOverride: saved.gear.filter((item) => item.slot !== "Weapon 1"),
      jewelsOverride: [],
      nodesOverride: [101, 202],
    });
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    const previewXml = engine.calls[0]?.request.buildXml ?? "";
    const preview = parsePobXml(previewXml);
    expect(preview.gear).toEqual(saved.gear.filter((item) => item.slot !== "Weapon 1"));
    expect(preview.tree.hashes).toEqual([101, 202]);
    expect(preview.tree.jewels ?? []).toEqual([]);
    expect(previewXml).toContain('物品等级: 72\n--------\n<ModRange id="1" range="0.75"/>\n+65');
    expect(previewXml).toContain('<Spec id="2" nodes="404"/>');
    expect(previewXml).toContain('<ItemSet id="2"><Slot name="Weapon 1" itemId="1"/></ItemSet>');
    expect(readFileSync(path, "utf8")).toBe(savedXml);
  });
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

  it("临时移除辅助宝石，保留其他技能及原始 XML", async () => {
    const engine = new MockPobEngineAdapter();
    const service = makeService(engine);
    const buildId = await importBuild(service);
    const path = join(tempDir, `${buildId}.xml`);
    const xml = readFileSync(path, "utf8");
    const saved = parsePobXml(xml);
    const groups = saved.skills.map((group, index) =>
      index === 0 ? { ...group, gems: group.gems.filter((gem) => !gem.support) } : group,
    );
    expect(groups[0]?.gems.length).toBeLessThan(saved.skills[0]?.gems.length ?? 0);
    const result = await service.simCalcStats({
      buildId,
      preset: "mapping",
      skillsOverride: groups,
    });
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    const previewXml = engine.calls[0]?.request.buildXml ?? "";
    expect(parsePobXml(previewXml).skills).toEqual(groups);
    expect(previewXml).toContain('gemId="Metadata/Items/Gems/SkillGemLightningArrow"');
    expect(readFileSync(path, "utf8")).toBe(xml);
    const stored = await service.buildSave({ buildId, mode: "overwrite", skills: groups });
    expect(stored.ok, JSON.stringify(stored.error)).toBe(true);
    expect(parsePobXml(readFileSync(path, "utf8")).skills).toEqual(groups);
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

  it("1.0 构筑返回 coverage 覆盖率报告，如实标记未建模爆发机制并支持 mainSkillOverride", async () => {
    const engine = new MockPobEngineAdapter({
      panel: mockPanel({
        patchVersion: "1.0-pob2-compat.1",
        combatDetails: {
          dps: 1_000_000,
          dpsScope: "main_skill",
          mainSkill: "Whirling Blades",
          averageHit: 24500,
          hitChance: 100,
          effectiveCritChance: 48.5,
          ailments: {
            ignite: { dps: null, damagePerApplication: null },
            bleed: { dps: null, damagePerApplication: null },
            poison: { dps: null, damagePerApplication: null },
          },
          contributions: [],
          contributionCount: 0,
          mana: {
            costPerUse: 18,
            percentCostPerUse: null,
            sustainedCost: 42,
            percentSustainedCost: null,
            regenPerSecond: 35,
            leechPerSecond: null,
            onHitPerSecond: null,
            estimatedNetPerSecond: -7,
          },
        },
      }),
    });
    const service = makeService(engine);
    const raw = readFileSync(fixturePath("wegame/sample_martial_artist_79.json"), "utf8");
    const imported = await service.buildImport({
      sourceType: "wegame_json",
      payload: raw,
    });
    if (!imported.ok || imported.data === undefined) throw new Error("导入失败");
    const buildId = imported.data.build.buildId;

    const result = await service.simCalcStats({
      buildId,
      preset: "pinnacle_boss",
      mainSkillOverride: "回旋之刃",
      gearOverride: [
        {
          slot: "Weapon 1",
          name: "贝尔蒙德之厄",
          baseType: "翼形匕首",
          rarity: "unique",
          itemLevel: 82,
          corrupted: false,
          explicitMods: ["物理伤害提高 175%", "赋予技能：等级 20 蝙翼迷雾"],
        },
        {
          slot: "Helmet",
          name: "圣洁君临",
          baseType: "奢华之冠",
          rarity: "unique",
          itemLevel: 82,
          corrupted: false,
          explicitMods: ["+95 最大生命"],
        },
      ],
      jewelsOverride: [
        {
          socketName: "珠宝插槽 0",
          jewelName: "苍白王谕",
          rarity: 3,
          mods: ["暴击率提高 18%"],
        },
        {
          socketName: "珠宝插槽 1",
          jewelName: "泉井之心",
          rarity: 3,
          mods: ["获得等同于 11% 伤害的额外混沌伤害"],
        },
      ],
      skillsOverride: [
        {
          label: "卡古兰残片",
          enabled: true,
          mainSkill: "卡古兰残片",
          gems: [{ name: "卡古兰残片", level: 20, quality: 20, support: false, enabled: true }],
        },
        {
          label: "回旋之刃",
          enabled: true,
          mainSkill: "回旋之刃",
          gems: [
            { name: "回旋之刃", level: 20, quality: 20, support: false, enabled: true },
            { name: "灵体穿刺", level: 1, quality: 0, support: true, enabled: true },
          ],
        },
      ],
    });

    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    if (!result.ok || result.data === undefined) throw new Error("unexpected");
    expect(engine.calls[0]?.request).toMatchObject({ mainSkillOverride: "Whirling Blades" });
    const coverage = result.data.coverage;
    expect(coverage).toBeDefined();
    expect(coverage?.dpsReliable).toBe(false);
    expect(coverage?.activeMainSkill).toBe("回旋之刃");
    expect(coverage?.patchVersion).toBe("1.0-pob2-compat.1");
    expect(coverage?.unmodeledSkills).toEqual(
      expect.arrayContaining([
        expect.stringContaining("灵体穿刺"),
        expect.stringContaining("蝙翼迷雾"),
      ]),
    );
    expect(coverage?.unmodeledItems).toEqual(
      expect.arrayContaining([
        expect.stringContaining("贝尔蒙德之厄"),
        expect.stringContaining("苍白王谕"),
        expect.stringContaining("圣洁君临"),
      ]),
    );
    expect(result.hints?.some((hint) => hint.includes("暂未完整建模"))).toBe(true);
  });

  it.skipIf(!detectPobRuntime().engineReady)(
    "真实引擎对 WeGame 1.0 刺客草稿算出回旋之刃非零 DPS 与准确 coverage",
    async () => {
      const realEngine = createPobEngineFromRuntime();
      if (!realEngine) throw new Error("缺少真实引擎");
      try {
        const service = makeService(null);
        const raw = readFileSync(fixturePath("wegame/sample_martial_artist_79.json"), "utf8");
        const imported = await service.buildImport({
          sourceType: "wegame_json",
          payload: raw,
        });
        if (!imported.ok || imported.data === undefined) throw new Error("导入失败");
        const buildId = imported.data.build.buildId;
        const realService = createPoe2CoreService({
          dataDir: tempDir,
          clipboard: new StaticClipboardProvider(null),
          pobEngine: realEngine,
        });
        const calc = await realService.simCalcStats({
          buildId,
          preset: "pinnacle_boss",
          nodesOverride: [],
          gearOverride: [
            {
              slot: "Weapon 1",
              name: "贝尔蒙德之厄",
              baseType: "翼形匕首",
              rarity: "unique",
              itemLevel: 82,
              corrupted: false,
              implicitMods: ["暴击率提高 25%"],
              explicitMods: [
                "物理伤害提高 175%",
                "攻击速度提高 15%",
                "+4% 暴击率",
                "投射物连锁 +2 次",
              ],
            },
            {
              slot: "Weapon 2",
              name: "暗影短刃",
              baseType: "午夜短剑",
              rarity: "rare",
              itemLevel: 82,
              corrupted: false,
              implicitMods: ["暴击率提高 25%"],
              explicitMods: ["物理伤害提高 150%", "攻击速度提高 16%"],
              runeMods: ["物理伤害提高 20%"],
            },
          ],
          jewelsOverride: [],
          skillsOverride: [
            {
              label: "卡古兰残片",
              enabled: true,
              mainSkill: "卡古兰残片",
              gems: [{ name: "卡古兰残片", level: 20, quality: 20, support: false, enabled: true }],
            },
            {
              label: "回旋之刃",
              enabled: true,
              mainSkill: "回旋之刃",
              gems: [
                { name: "回旋之刃", level: 20, quality: 20, support: false, enabled: true },
                { name: "穿刺", level: 1, quality: 0, support: true, enabled: true },
              ],
            },
          ],
        });
        expect(calc.ok, JSON.stringify(calc.error)).toBe(true);
        if (!calc.ok || calc.data === undefined) throw new Error("unexpected");
        expect(calc.data.fullDps ?? 0).toBeGreaterThan(0);
        expect(calc.data.coverage?.activeMainSkill).toBe("回旋之刃");
        expect(calc.data.coverage?.dpsReliable).toBe(false);
        expect(calc.data.coverage?.patchVersion).toBe("1.0-pob2-compat.1");
        expect(calc.data.coverage?.unmodeledItems).toEqual(
          expect.arrayContaining([expect.stringContaining("贝尔蒙德之厄")]),
        );
      } finally {
        await realEngine.dispose();
      }
    },
    40000,
  );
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

describe("sim_diff_tree", () => {
  it("按 addNodes / removeNodes 计算天赋加点对比而不污染已保存 Build", async () => {
    const baseCharStats = {
      strength: 100,
      dexterity: 100,
      intelligence: 100,
      movementSpeed: 100,
      life: 2500,
      energyShield: 0,
      mana: 500,
      armour: 1000,
      physicalDamageReduction: 10,
      evasionRating: 1000,
      evasionChance: 10,
      blockChance: 0,
      maxPowerCharges: 3,
      maxFrenzyCharges: 3,
      maxEnduranceCharges: 3,
    };
    const engine = new MockPobEngineAdapter({
      panel: mockPanel({ characterStats: baseCharStats }),
    });
    const baseCalc = engine.calcStats.bind(engine);
    engine.calcStats = async (request) => {
      const panel = await baseCalc(request);
      if (request.buildXml.includes("99901")) {
        return {
          ...panel,
          fullDps: 1_200_000,
          ehp: 6_600,
          resists: { ...panel.resists, fire: 80 },
          characterStats: { ...baseCharStats, life: 3_500 },
        };
      }
      return panel;
    };
    const service = makeService(engine);
    const buildId = await importBuild(service);
    const xmlPath = join(tempDir, `${buildId}.xml`);
    const xmlBefore = readFileSync(xmlPath, "utf8");

    const result = await service.simDiffTree({
      buildId,
      addNodes: [99901],
      preset: "mapping",
    });
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    if (!result.ok || result.data === undefined) throw new Error("unexpected");
    expect(result.data.addedNodes).toEqual([99901]);
    expect(result.data.removedNodes).toEqual([]);
    expect(result.data.netNodeDelta).toBe(1);
    expect(result.data.finalNodes).toContain(99901);
    expect(result.data.dpsDeltaPct).toBe(20);
    expect(result.data.ehpDeltaPct).toBe(10);
    expect(result.data.lifeDelta).toBe(1000);
    expect(result.data.resistDelta.fire).toBe(5);
    expect(readFileSync(xmlPath, "utf8")).toBe(xmlBefore);
  });

  it("未传任何节点参数时返回 INVALID_INPUT", async () => {
    const service = makeService(new MockPobEngineAdapter());
    const buildId = await importBuild(service);
    const result = await service.simDiffTree({ buildId, preset: "mapping" });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("INVALID_INPUT");
  });
});
