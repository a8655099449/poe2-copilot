import type {
  DefensePanel,
  GearSlot,
  OfficialPanel,
  TradeSearchCandidate,
  UpgradePlan,
} from "@poe2-copilot/contracts";
import { describe, expect, it } from "vitest";
import {
  canonicalEquipmentSlot,
  deriveBargainDefaultFilters,
  formatTradePrice,
  mergeCandidateIntoPlanInput,
  overlayPlanOnGear,
} from "../src/lib/upgrade-plan.js";

function sampleGear(slot: string, name: string): GearSlot {
  return {
    slot,
    name,
    baseType: "专家级头盔",
    rarity: "rare",
    itemLevel: 80,
    corrupted: false,
    explicitMods: ["+85 最大生命", "+32% 火焰抗性"],
  };
}

describe("upgrade-plan helpers", () => {
  it("normalizes Chinese, WeGame, and PoB2 slot aliases", () => {
    expect(canonicalEquipmentSlot("Helm")).toBe("Helmet");
    expect(canonicalEquipmentSlot("头盔")).toBe("Helmet");
    expect(canonicalEquipmentSlot("BodyArmour")).toBe("Body Armour");
    expect(canonicalEquipmentSlot("Ring")).toBe("Ring 1");
    expect(canonicalEquipmentSlot("右戒指")).toBe("Ring 2");
    expect(canonicalEquipmentSlot("Flask", 0)).toBe("Flask 1");
    expect(canonicalEquipmentSlot("Flask", 3)).toBe("Charm 2");
  });

  it("overlays plan slot changes onto base gear and extracts replaced old items", () => {
    const base = [sampleGear("Helm", "旧稀有头盔"), sampleGear("Boots", "原装战靴")];
    const newHelm = sampleGear("Helmet", "绿光淘漏头盔");
    const newRing = sampleGear("Ring 1", "淘漏紫晶戒指");
    const plan: UpgradePlan = {
      planId: "plan_demo_1",
      buildId: "b1",
      title: "测试方案",
      createdAt: "2026-04-20T00:00:00Z",
      updatedAt: "2026-04-20T00:00:00Z",
      notes: [],
      slotChanges: [
        {
          slot: "头盔",
          newItem: newHelm,
          replacedItem: null,
          status: "pending",
          backups: [],
        },
        {
          slot: "Ring 1",
          newItem: newRing,
          replacedItem: null,
          status: "bought",
          backups: [],
        },
      ],
    };

    const overlaid = overlayPlanOnGear(base, plan);
    expect(overlaid.gear).toHaveLength(3);
    expect(overlaid.gear.find((g) => g.slot === "Helmet")?.name).toBe("绿光淘漏头盔");
    expect(overlaid.gear.find((g) => g.slot === "Boots")?.name).toBe("原装战靴");
    expect(overlaid.gear.find((g) => g.slot === "Ring 1")?.name).toBe("淘漏紫晶戒指");
    expect(overlaid.replacedBySlot.get("Helmet")?.newItem.name).toBe("绿光淘漏头盔");
    expect(overlaid.replacedBySlot.get("Ring 1")?.status).toBe("bought");
    expect(overlaid.pinnedOldChanges).toHaveLength(1);
    expect(overlaid.pinnedOldChanges[0]?.replacedItem?.name).toBe("旧稀有头盔");
  });

  it("derives default bargain filters from movement speed and highest resist deficits", () => {
    const defense: DefensePanel = {
      ehp: 15000,
      resists: {
        fire: 75,
        cold: 42,
        lightning: 55,
        chaos: 10,
        maxFire: 75,
        maxCold: 75,
        maxLightning: 75,
        maxChaos: 75,
      },
      maxHit: { phys: 8000, fire: 12000, cold: 6000, lightning: 8000, chaos: 5000 },
      recovery: {
        lifePerSecond: 120,
        esPerSecond: 0,
        lifeLeechPerSecond: 0,
        esLeechPerSecond: 0,
        lifeOnHit: 0,
        esOnHit: 0,
        esRechargePerSecond: 0,
        esRechargeDelay: 4,
      },
      spirit: { current: 100, max: 100, reserved: 0 },
    };
    const official = { life: 2400, energyShield: 200 } as OfficialPanel;

    const filters = deriveBargainDefaultFilters("Boots", defense, official);
    expect(filters[0]).toEqual({ query: "移动速度", min: 25 });
    expect(filters[1]).toEqual({ query: "最大生命", min: 60 });
    expect(filters.map((f) => f.query)).toContain("冰霜抗性");
  });

  it("merges a trade candidate into an existing UpgradePlan while preserving original replacedItem", () => {
    const oldHelm = sampleGear("Helmet", "原始头盔");
    const firstNewHelm = sampleGear("Helmet", "第一版新头盔");
    const secondNewHelm = sampleGear("Helmet", "第二版更便宜头盔");

    const existingPlan: UpgradePlan = {
      planId: "plan_keep_1",
      buildId: "b1",
      title: "自定义换装方案",
      budgetLabel: "300 崇高石",
      createdAt: "2026-04-20T00:00:00Z",
      updatedAt: "2026-04-20T00:00:00Z",
      notes: ["注意力量需求"],
      slotChanges: [
        {
          slot: "Helmet",
          newItem: firstNewHelm,
          replacedItem: oldHelm,
          priceLabel: "180 崇高石",
          status: "pending",
          backups: [],
        },
      ],
    };

    const candidate: TradeSearchCandidate = {
      id: "cand_2",
      name: secondNewHelm.name,
      baseType: secondNewHelm.baseType,
      rarity: "rare",
      itemLevel: 81,
      corrupted: false,
      price: { amount: 95, currency: "exalted" },
      seller: { accountName: "acc", characterName: "流放老铁", online: true },
      implicitMods: [],
      explicitMods: ["+95 最大生命", "+38% 冰霜抗性"],
      fracturedMods: [],
      desecratedMods: [],
      runeMods: [],
      enchantMods: [],
      directUrl: "https://poe.game.qq.com/trade2/search/poe2/%E6%B0%B8%E4%B9%85?q=H4sI",
      gearItem: secondNewHelm,
      simDiff: {
        slot: "Helmet",
        dpsDeltaPct: 4.2,
        ehpDeltaPct: 12.5,
        lifeDelta: 110,
        energyShieldDelta: 0,
        manaDelta: 0,
        spiritDelta: 0,
        resistDelta: { fire: 0, cold: 38, lightning: 0, chaos: 0 },
        requirementBroken: false,
        engineWarnings: [],
      },
    };

    expect(formatTradePrice(candidate.price)).toBe("95 崇高石");
    const merged = mergeCandidateIntoPlanInput({
      buildId: "b1",
      buildTitle: "锐眼",
      existingPlan,
      slot: "头盔",
      candidate,
      currentGear: [firstNewHelm],
    });

    expect(merged.planId).toBe("plan_keep_1");
    expect(merged.slotChanges).toHaveLength(1);
    expect(merged.slotChanges[0]?.newItem.name).toBe("第二版更便宜头盔");
    expect(merged.slotChanges[0]?.replacedItem?.name).toBe("原始头盔");
    expect(merged.slotChanges[0]?.priceLabel).toBe("95 崇高石");
    expect(merged.slotChanges[0]?.seller).toBe("流放老铁");
    expect(merged.notes).toEqual(["注意力量需求"]);
  });
});
