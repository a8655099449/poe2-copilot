import type {
  CalcStatsRequest,
  CalcStatsResult,
  DiffItemRequest,
  DiffItemResult,
  PobEngineAdapter,
  PobEngineStatus,
  StatWeightsRequest,
  StatWeightsResult,
} from "@poe2-copilot/pob-bridge";

export interface MockCall {
  readonly method: "calc_stats" | "diff_item" | "stat_weights";
  readonly request: CalcStatsRequest | DiffItemRequest | StatWeightsRequest;
}

/** 默认面板：抗性满、混沌 10%、物理一击线 3000，便于测试按需覆盖。 */
export function mockPanel(overrides: Partial<CalcStatsResult> = {}): CalcStatsResult {
  return {
    fullDps: 1_000_000,
    ehp: 6000,
    maxHit: { phys: 3000, fire: 4000, cold: 4000, lightning: 4000, chaos: 1500 },
    resists: {
      fire: 75,
      cold: 75,
      lightning: 75,
      chaos: 10,
      maxFire: 75,
      maxCold: 75,
      maxLightning: 75,
      maxChaos: 0,
    },
    spirit: { used: 60, max: 100 },
    recovery: { lifePerSecond: 150, esPerSecond: null },
    ...overrides,
  };
}

function defaultWeights(): StatWeightsResult {
  const weights = Array.from({ length: 12 }, (_, index) => ({
    stat: `测试属性_${index + 1}`,
    unit: "%",
    gainPct: Math.round((5 - index * 0.3) * 100) / 100,
    gainValue: 50_000 - index * 2_000,
  }));
  return { baseline: { fullDps: 1_000_000, ehp: 6000 }, weights };
}

export interface MockEngineOptions {
  panel?: CalcStatsResult;
  diffResult?: DiffItemResult;
  weightsResult?: StatWeightsResult;
  failWith?: Error;
  version?: string;
}

/**
 * 仅限测试使用的确定性 Mock 引擎；生产工厂绝不会返回它（缺失运行环境时诚实返回 null）。
 */
export class MockPobEngineAdapter implements PobEngineAdapter {
  readonly calls: MockCall[] = [];
  disposed = false;
  failWith: Error | null;
  restarts = 0;
  private readonly panel: CalcStatsResult;
  private readonly diffResult: DiffItemResult | undefined;
  private readonly weightsResult: StatWeightsResult;
  private readonly version: string;

  constructor(options: MockEngineOptions = {}) {
    this.panel = options.panel ?? mockPanel();
    this.diffResult = options.diffResult;
    this.weightsResult = options.weightsResult ?? defaultWeights();
    this.failWith = options.failWith ?? null;
    this.version = options.version ?? "mock-pob-2.0.0";
  }

  async getStatus(): Promise<PobEngineStatus> {
    return { running: !this.disposed, version: this.version, restarts: this.restarts };
  }

  async calcStats(request: CalcStatsRequest): Promise<CalcStatsResult> {
    this.record("calc_stats", request);
    if (request.mapMods !== undefined && request.mapMods.length > 0) {
      // 模拟地图词缀压制：仅返回临时面板，绝不修改基线。
      return {
        ...this.panel,
        ehp: this.panel.ehp === null ? null : Math.round(this.panel.ehp * 0.5),
        maxHit: {
          ...this.panel.maxHit,
          phys: this.panel.maxHit.phys === null ? null : Math.round(this.panel.maxHit.phys * 0.5),
        },
      };
    }
    return { ...this.panel };
  }

  async diffItem(request: DiffItemRequest): Promise<DiffItemResult> {
    this.record("diff_item", request);
    if (this.diffResult !== undefined) return this.diffResult;
    const baseline = { ...this.panel };
    return {
      baseline,
      candidate: {
        ...baseline,
        fullDps: baseline.fullDps === null ? null : Math.round(baseline.fullDps * 1.1),
        ehp: baseline.ehp === null ? null : Math.round(baseline.ehp * 1.05),
      },
      requirementBroken: false,
      attributeShortfalls: [],
    };
  }

  async calcStatWeights(request: StatWeightsRequest): Promise<StatWeightsResult> {
    this.record("stat_weights", request);
    return this.weightsResult;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
  }

  private record(
    method: MockCall["method"],
    request: CalcStatsRequest | DiffItemRequest | StatWeightsRequest,
  ): void {
    this.calls.push({ method, request });
    if (this.failWith !== null) throw this.failWith;
  }
}
