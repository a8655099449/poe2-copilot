import { RecoverySchema, ResistsSchema, SimCalcStatsInputSchema } from "@poe2-copilot/contracts";
import { describe, expect, it } from "vitest";

describe("SimCalcStatsInputSchema", () => {
  it("accepts only weapon set I or II", () => {
    expect(
      SimCalcStatsInputSchema.parse({ buildId: "build_001", weaponSetOverride: 2 })
        .weaponSetOverride,
    ).toBe(2);
    expect(
      SimCalcStatsInputSchema.safeParse({ buildId: "build_001", weaponSetOverride: 0 }).success,
    ).toBe(false);
  });

  it("distinguishes absent overrides from empty draft slots", () => {
    expect(SimCalcStatsInputSchema.parse({ buildId: "build_001" })).toEqual({
      buildId: "build_001",
      preset: "mapping",
    });
    expect(
      SimCalcStatsInputSchema.parse({
        buildId: "build_001",
        nodesOverride: [],
        gearOverride: [],
        jewelsOverride: [],
      }),
    ).toMatchObject({ nodesOverride: [], gearOverride: [], jewelsOverride: [] });
    expect(
      SimCalcStatsInputSchema.safeParse({
        buildId: "build_001",
        gearOverride: [{ slot: "Weapon 1" }],
      }).success,
    ).toBe(false);
    expect(
      SimCalcStatsInputSchema.safeParse({ buildId: "build_001", jewelsOverride: ["Ruby"] }).success,
    ).toBe(false);
  });
});

describe("模拟防御字段兼容旧引擎", () => {
  it("接受旧面板，并保留零余量、未知余量和充能延迟", () => {
    const base = {
      fire: 80,
      cold: 60,
      lightning: 75,
      chaos: null,
      maxFire: 80,
      maxCold: 75,
      maxLightning: 75,
      maxChaos: null,
    };
    expect(ResistsSchema.parse(base)).toEqual(base);
    const overcap = { fire: 20, cold: 0, lightning: 2, chaos: null };
    expect(ResistsSchema.parse({ ...base, overcap }).overcap).toEqual(overcap);
    const recovery = { lifePerSecond: 12, esPerSecond: null };
    expect(RecoverySchema.parse(recovery)).toEqual(recovery);
    expect(RecoverySchema.parse({ ...recovery, esRechargeDelay: 3.2, lifeOnHit: 0 })).toEqual({
      ...recovery,
      esRechargeDelay: 3.2,
      lifeOnHit: 0,
    });
  });
});
