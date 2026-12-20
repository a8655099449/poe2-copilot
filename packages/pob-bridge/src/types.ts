import type {
  AttributeShortfall,
  CharacterStats,
  CombatDetails,
  DefensePanel,
  SimMetric,
  SimPreset,
  WeaponSet,
} from "@poe2-copilot/contracts";

export interface PobEngineStatus {
  readonly running: boolean;
  readonly version: string | null;
  readonly restarts: number;
  readonly patchVersion?: string | null | undefined;
}

export interface CalcStatsRequest {
  readonly buildXml: string;
  readonly preset: SimPreset;
  readonly mapMods?: readonly string[];
  readonly mainSkillOverride?: string | undefined;
}

export interface CalcStatsResult extends DefensePanel {
  readonly fullDps: number | null;
  readonly characterStats?: CharacterStats | undefined;
  readonly combatDetails?: CombatDetails | undefined;
  readonly weaponSetUsed?: WeaponSet | undefined;
  readonly engineWarnings?: string[] | undefined;
  readonly patchVersion?: string | null | undefined;
}

export interface DiffItemRequest {
  readonly buildXml: string;
  readonly slot: string;
  readonly itemText: string;
  readonly preset: SimPreset;
}

export interface DiffItemResult {
  readonly baseline: CalcStatsResult;
  readonly candidate: CalcStatsResult;
  readonly requirementBroken: boolean;
  readonly attributeShortfalls: AttributeShortfall[];
}

export interface StatWeightsRequest {
  readonly buildXml: string;
  readonly metric: SimMetric;
}

export interface StatWeightEntry {
  readonly stat: string;
  readonly unit: string;
  readonly gainPct: number;
  readonly gainValue: number | null;
}

export interface StatWeightsResult {
  readonly engineWarnings?: string[] | undefined;
  readonly baseline: { readonly fullDps: number | null; readonly ehp: number | null };
  readonly weights: StatWeightEntry[];
}

/** core 只依赖此接口；真实实现为 LuaJIT 子进程，测试可用 Mock。 */
export interface PobEngineAdapter {
  getStatus(): Promise<PobEngineStatus>;
  calcStats(request: CalcStatsRequest): Promise<CalcStatsResult>;
  diffItem(request: DiffItemRequest): Promise<DiffItemResult>;
  calcStatWeights(request: StatWeightsRequest): Promise<StatWeightsResult>;
  dispose(): Promise<void>;
}
