import type {
  CalcStatsRequest,
  CalcStatsResult,
  DiffItemRequest,
  DiffItemResult,
  PobEngineAdapter,
  PobEngineStatus,
  StatWeightsRequest,
  StatWeightsResult,
} from "../src/types.js";

export type MockEngineCall =
  | { method: "calcStats"; request: CalcStatsRequest }
  | { method: "diffItem"; request: DiffItemRequest }
  | { method: "calcStatWeights"; request: StatWeightsRequest };

const DEFAULT_PANEL: CalcStatsResult = {
  fullDps: 125_000,
  ehp: 18_500,
  maxHit: {
    phys: 6200,
    fire: 14_200,
    cold: 14_200,
    lightning: 14_200,
    chaos: 5800,
  },
  resists: {
    fire: 75,
    cold: 75,
    lightning: 75,
    chaos: 35,
    maxFire: 75,
    maxCold: 75,
    maxLightning: 75,
    maxChaos: 75,
  },
  spirit: {
    total: 160,
    used: 120,
    free: 40,
  },
  recovery: {
    lifePerSecond: 240,
    esPerSecond: 120,
  },
};

export class MockPobEngineAdapter implements PobEngineAdapter {
  readonly calls: MockEngineCall[] = [];

  async getStatus(): Promise<PobEngineStatus> {
    return { running: true, version: "0.24.0-mock", restarts: 0 };
  }

  async calcStats(request: CalcStatsRequest): Promise<CalcStatsResult> {
    this.calls.push({ method: "calcStats", request });
    return structuredClone(DEFAULT_PANEL);
  }

  async diffItem(request: DiffItemRequest): Promise<DiffItemResult> {
    this.calls.push({ method: "diffItem", request });
    return {
      baseline: structuredClone(DEFAULT_PANEL),
      candidate: {
        ...structuredClone(DEFAULT_PANEL),
        fullDps: 138_000,
        ehp: 19_400,
      },
      requirementBroken: false,
      attributeShortfalls: [],
    };
  }

  async calcStatWeights(request: StatWeightsRequest): Promise<StatWeightsResult> {
    this.calls.push({ method: "calcStatWeights", request });
    return {
      baseline: { fullDps: DEFAULT_PANEL.fullDps, ehp: DEFAULT_PANEL.ehp },
      weights: [
        { stat: "暴击伤害加成", unit: "+10%", gainPct: 4.8, gainValue: 6000 },
        { stat: "攻击速度", unit: "+5%", gainPct: 3.5, gainValue: 4375 },
      ],
    };
  }

  async dispose(): Promise<void> {}
}
