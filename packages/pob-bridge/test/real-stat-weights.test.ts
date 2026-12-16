import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { createPobEngineFromRuntime, detectPobRuntime } from "../src/index.js";

describe.skipIf(!detectPobRuntime().engineReady)("真实 PoB2 黄金回归（本机引擎）", () => {
  it("使用实际抗性上限和余量，并区分综合 DPS 与主技能输出", async () => {
    const engine = createPobEngineFromRuntime();
    if (!engine) throw new Error("engine missing");
    try {
      const buildXml = await readFile(
        new URL("../../../fixtures/pob2/combat_panel.xml", import.meta.url),
        "utf8",
      );
      const full = await engine.calcStats({ buildXml, preset: "mapping" });
      expect(full.resists).toMatchObject({ fire: 80, maxFire: 80, maxCold: 75 });
      expect(full.resists.overcap).toMatchObject({ fire: 20, cold: 0 });
      expect(full.recovery.lifeLeechPerSecond).toBe(0);
      expect(full.recovery.esRechargeDelay).toBeGreaterThan(0);
      expect(full.combatDetails?.dpsScope).toBe("full");
      expect(full.combatDetails?.contributions.map((entry) => entry.name)).toEqual([
        "Best Bleed DPS",
        "Rolling Slam",
      ]);
      expect(full.combatDetails?.dps).toBe(full.fullDps);
      expect(full.combatDetails?.averageHit).toBeGreaterThan(0);
      expect(full.combatDetails?.hitChance).toBeGreaterThan(0);
      expect(full.combatDetails?.effectiveCritChance).toBeGreaterThan(0);
      expect(full.combatDetails?.ailments.bleed.damagePerApplication).toBeGreaterThan(0);
      expect(full.combatDetails?.mana.costPerUse).toBeGreaterThan(0);
      expect(full.combatDetails?.mana.sustainedCost).toBeGreaterThan(0);
      expect(full.combatDetails?.mana.estimatedNetPerSecond).toBeLessThan(0);
      expect(full.combatDetails?.damageBreakdown).toMatchObject({
        types: [{ type: "physical", sharePct: 100 }],
        scaling: {
          rateType: "attack",
          dominantType: "physical",
          critMultiplier: 2,
        },
      });
      expect(full.combatDetails?.damageBreakdown?.dotSharePct).toBeGreaterThan(0);
      expect(full.combatDetails?.damageBreakdown?.scaling.skillTags).toEqual(
        expect.arrayContaining(["attack", "melee"]),
      );
      expect(full.combatDetails?.skillBreakdown?.map((entry) => entry.name)).toEqual([
        "Mace Strike",
        "Rolling Slam",
      ]);
      const main = await engine.calcStats({
        buildXml: buildXml.replace('includeInFullDPS="true"', 'includeInFullDPS="nil"'),
        preset: "mapping",
      });
      expect(main.combatDetails?.dpsScope).toBe("main_skill");
      expect(main.combatDetails?.contributions).toEqual([]);
      expect(main.combatDetails?.skillBreakdown?.length).toBe(2);
      expect(main.combatDetails?.dps).toBe(full.combatDetails?.contributions[1]?.dps);
      expect(main.combatDetails?.dps).toBeLessThan(main.combatDetails?.averageHit ?? 0);

      const upgraded = await engine.calcStats({
        buildXml: buildXml.replace(
          "100% increased Physical Damage",
          "200% increased Physical Damage",
        ),
        preset: "mapping",
      });
      expect(upgraded.combatDetails?.dps).toBeGreaterThan(full.combatDetails?.dps ?? 0);
      expect(upgraded.combatDetails?.averageHit).toBeGreaterThan(
        full.combatDetails?.averageHit ?? 0,
      );
    } finally {
      await engine.dispose();
    }
  }, 40000);

  it("非零权重、原有分组词缀及禁用分组不受扰动污染", async () => {
    const engine = createPobEngineFromRuntime();
    if (!engine) throw new Error("engine missing");
    try {
      const buildXml = await readFile(
        new URL("../../../fixtures/pob2/stat_weights_custom_mods.xml", import.meta.url),
        "utf8",
      );
      const baseline = await engine.calcStats({ buildXml, preset: "mapping" });
      const weights = await engine.calcStatWeights({ buildXml, metric: "dps" });
      expect(baseline.fullDps).toBeGreaterThan(0);
      expect(weights.baseline.fullDps).toEqual(baseline.fullDps);
      expect(weights.weights.find((w) => w.stat === "攻击速度")?.gainPct).toBeGreaterThan(0);
      expect(
        weights.weights.every(
          (w, i, all) => i === 0 || (all[i - 1]?.gainPct ?? -Infinity) >= w.gainPct,
        ),
      ).toBe(true);
      const uncapped = await engine.calcStats({
        buildXml: buildXml.replace("100% increased Attack Speed", "0% increased Attack Speed"),
        preset: "mapping",
      });
      expect(uncapped.fullDps).toBeLessThan(baseline.fullDps ?? 0);
      const after = await engine.calcStats({ buildXml, preset: "mapping" });
      expect(after.fullDps).toEqual(baseline.fullDps);
      expect(after.ehp).toEqual(baseline.ehp);
    } finally {
      await engine.dispose();
    }
  }, 40000);
});
