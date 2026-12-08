import { z } from "zod";
import { DangerSeveritySchema, SpiritSummarySchema, WaystoneDangerTagSchema } from "./models.js";

// ---------------------------------------------------------------------------
// 共享面板模型（严格由 PoB2 引擎产出，source: pob_engine）
// ---------------------------------------------------------------------------
export const SIM_PRESETS = ["mapping", "pinnacle_boss"] as const;
export const SimPresetSchema = z.enum(SIM_PRESETS);
export type SimPreset = z.infer<typeof SimPresetSchema>;

export const SIM_METRICS = ["dps", "ehp", "balanced"] as const;
export const SimMetricSchema = z.enum(SIM_METRICS);
export type SimMetric = z.infer<typeof SimMetricSchema>;

export const MaxHitSchema = z.object({
  phys: z.number().nullable(),
  fire: z.number().nullable(),
  cold: z.number().nullable(),
  lightning: z.number().nullable(),
  chaos: z.number().nullable(),
});
export type MaxHit = z.infer<typeof MaxHitSchema>;

export const ResistsSchema = z.object({
  fire: z.number().nullable(),
  cold: z.number().nullable(),
  lightning: z.number().nullable(),
  chaos: z.number().nullable(),
  maxFire: z.number().nullable(),
  maxCold: z.number().nullable(),
  maxLightning: z.number().nullable(),
  maxChaos: z.number().nullable(),
});
export type Resists = z.infer<typeof ResistsSchema>;

export const RecoverySchema = z.object({
  lifePerSecond: z.number().nullable(),
  esPerSecond: z.number().nullable(),
});
export type Recovery = z.infer<typeof RecoverySchema>;

/** 防御面板：可复用给 sim_calc_stats 与 build_inspect(section="defense")。 */
export const DefensePanelSchema = z.object({
  ehp: z.number().nullable(),
  maxHit: MaxHitSchema,
  resists: ResistsSchema,
  spirit: SpiritSummarySchema,
  recovery: RecoverySchema,
});
export type DefensePanel = z.infer<typeof DefensePanelSchema>;

// ---------------------------------------------------------------------------
// sim_calc_stats
// ---------------------------------------------------------------------------
export const SimCalcStatsInputSchema = z.object({
  buildId: z.string().min(1),
  preset: SimPresetSchema.default("mapping"),
  mapMods: z.array(z.string().min(1)).max(50).optional(),
});
export type SimCalcStatsInput = z.infer<typeof SimCalcStatsInputSchema>;

export const SimCalcStatsOutputSchema = z
  .object({
    buildId: z.string().min(1),
    preset: SimPresetSchema,
    fullDps: z.number().nullable(),
  })
  .merge(DefensePanelSchema);
export type SimCalcStatsOutput = z.infer<typeof SimCalcStatsOutputSchema>;

// ---------------------------------------------------------------------------
// sim_diagnose_defense
// ---------------------------------------------------------------------------
export const VulnerabilitySchema = z.object({
  code: z.string().min(1),
  severity: DangerSeveritySchema,
  label: z.string().min(1),
  detail: z.string().min(1),
  metric: z.number().nullable().optional(),
  threshold: z.number().nullable().optional(),
});
export type Vulnerability = z.infer<typeof VulnerabilitySchema>;

export const SimDiagnoseDefenseInputSchema = z.object({
  buildId: z.string().min(1),
  mapTextOrMods: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]).optional(),
  targetTier: z.number().int().min(1).max(16).default(15),
});
export type SimDiagnoseDefenseInput = z.infer<typeof SimDiagnoseDefenseInputSchema>;

export const RESIST_CAP = 75;

export const SimDiagnoseDefenseOutputSchema = z.object({
  buildId: z.string().min(1),
  targetTier: z.number().int().min(1).max(16),
  riskLevel: z.enum(["low", "medium", "high", "critical"]),
  vulnerabilities: z.array(VulnerabilitySchema),
  baseline: DefensePanelSchema,
  withMapMods: DefensePanelSchema.nullable(),
  waystoneDangerTags: z.array(WaystoneDangerTagSchema),
  waystoneDangerScore: z.number().nonnegative(),
  mapMods: z.array(z.string()),
});
export type SimDiagnoseDefenseOutput = z.infer<typeof SimDiagnoseDefenseOutputSchema>;

// ---------------------------------------------------------------------------
// sim_stat_weights
// ---------------------------------------------------------------------------
export const SimStatWeightEntrySchema = z.object({
  stat: z.string().min(1),
  unit: z.string().min(1),
  gainPct: z.number(),
  gainValue: z.number().nullable(),
});
export type SimStatWeightEntry = z.infer<typeof SimStatWeightEntrySchema>;

export const SimStatWeightsInputSchema = z.object({
  buildId: z.string().min(1),
  metric: SimMetricSchema.default("balanced"),
  topN: z.number().int().min(1).max(50).default(10),
});
export type SimStatWeightsInput = z.infer<typeof SimStatWeightsInputSchema>;

export const SimStatWeightsOutputSchema = z.object({
  buildId: z.string().min(1),
  metric: SimMetricSchema,
  baseline: z.object({
    fullDps: z.number().nullable(),
    ehp: z.number().nullable(),
  }),
  weights: z.array(SimStatWeightEntrySchema),
  totalCount: z.number().int().nonnegative(),
});
export type SimStatWeightsOutput = z.infer<typeof SimStatWeightsOutputSchema>;

// ---------------------------------------------------------------------------
// sim_diff_item
// ---------------------------------------------------------------------------
export const ATTRIBUTE_KEYS = ["strength", "dexterity", "intelligence"] as const;
export const AttributeKeySchema = z.enum(ATTRIBUTE_KEYS);
export type AttributeKey = z.infer<typeof AttributeKeySchema>;

export const AttributeShortfallSchema = z.object({
  attribute: AttributeKeySchema,
  required: z.number().int(),
  actual: z.number().int(),
});
export type AttributeShortfall = z.infer<typeof AttributeShortfallSchema>;

export const SimDiffItemInputSchema = z.object({
  buildId: z.string().min(1),
  slot: z.string().min(1),
  itemText: z.string().min(1),
  preset: SimPresetSchema.default("mapping"),
});
export type SimDiffItemInput = z.infer<typeof SimDiffItemInputSchema>;

export const ResistDeltaSchema = z.object({
  fire: z.number().nullable(),
  cold: z.number().nullable(),
  lightning: z.number().nullable(),
  chaos: z.number().nullable(),
});

export const SimDiffItemOutputSchema = z.object({
  buildId: z.string().min(1),
  slot: z.string().min(1),
  preset: SimPresetSchema,
  dpsDeltaPct: z.number().nullable(),
  ehpDeltaPct: z.number().nullable(),
  maxHitDelta: MaxHitSchema,
  resistDelta: ResistDeltaSchema,
  attributeShortfalls: z.array(AttributeShortfallSchema),
  spiritDelta: z.number().nullable(),
  requirementBroken: z.boolean(),
});
export type SimDiffItemOutput = z.infer<typeof SimDiffItemOutputSchema>;

// ---------------------------------------------------------------------------
// system_doctor
// ---------------------------------------------------------------------------
export const RuntimePathSchema = z.object({
  available: z.boolean(),
  path: z.string().nullable(),
});
export type RuntimePath = z.infer<typeof RuntimePathSchema>;

export const SystemDoctorInputSchema = z.object({});
export type SystemDoctorInput = z.infer<typeof SystemDoctorInputSchema>;

export const SystemDoctorOutputSchema = z.object({
  engineReady: z.boolean(),
  runtime: z.object({
    luajit: RuntimePathSchema,
    pobDir: RuntimePathSchema,
    bridgeScript: RuntimePathSchema,
  }),
  env: z.object({
    POE2_LUAJIT_PATH: z.boolean(),
    POE2_POB_DIR: z.boolean(),
  }),
  engine: z.object({
    running: z.boolean(),
    version: z.string().nullable(),
    restarts: z.number().int().nonnegative(),
  }),
  hints: z.array(z.string()),
});
export type SystemDoctorOutput = z.infer<typeof SystemDoctorOutputSchema>;
