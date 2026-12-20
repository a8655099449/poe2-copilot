import { z } from "zod";
import {
  DangerSeveritySchema,
  GearSlotSchema,
  ParsedItemSchema,
  SkillGroupSchema,
  SpiritSummarySchema,
  TreeJewelSchema,
  WaystoneDangerTagSchema,
  WeaponSetSchema,
} from "./models.js";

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
  overcap: z
    .object({
      fire: z.number().nullable(),
      cold: z.number().nullable(),
      lightning: z.number().nullable(),
      chaos: z.number().nullable(),
    })
    .optional(),
});
export type Resists = z.infer<typeof ResistsSchema>;

export const RecoverySchema = z.object({
  lifePerSecond: z.number().nullable(),
  esPerSecond: z.number().nullable(),
  lifeLeechPerSecond: z.number().nullable().optional(),
  esLeechPerSecond: z.number().nullable().optional(),
  lifeOnHit: z.number().nullable().optional(),
  esOnHit: z.number().nullable().optional(),
  esRechargePerSecond: z.number().nullable().optional(),
  esRechargeDelay: z.number().nullable().optional(),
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

const stat = z.number().nullable();
export const CharacterStatsSchema = z.object({
  strength: stat,
  dexterity: stat,
  intelligence: stat,
  movementSpeed: stat,
  life: stat,
  energyShield: stat,
  mana: stat,
  armour: stat,
  physicalDamageReduction: stat,
  evasionRating: stat,
  evasionChance: stat,
  blockChance: stat,
  maxPowerCharges: stat,
  maxFrenzyCharges: stat,
  maxEnduranceCharges: stat,
});
export type CharacterStats = z.infer<typeof CharacterStatsSchema>;

export const DAMAGE_TYPES = ["physical", "fire", "cold", "lightning", "chaos"] as const;
export const DamageTypeSchema = z.enum(DAMAGE_TYPES);
export type DamageType = z.infer<typeof DamageTypeSchema>;

export const DamageTypeBreakdownSchema = z.object({
  type: DamageTypeSchema,
  averageHit: z.number(),
  sharePct: z.number(),
});
export type DamageTypeBreakdown = z.infer<typeof DamageTypeBreakdownSchema>;

export const DamageScalingBreakdownSchema = z.object({
  rate: z.number().nullable(),
  rateType: z.enum(["hit", "attack", "cast", "trigger", "trap", "mine", "totem"]).nullable(),
  critMultiplier: z.number().nullable(),
  critEffect: z.number().nullable(),
  dominantType: DamageTypeSchema.nullable(),
  increasedPct: z.number().nullable(),
  moreMultiplier: z.number().nullable(),
  enemyResistPct: z.number().nullable(),
  penetrationPct: z.number().nullable(),
  skillTags: z.array(z.string().min(1)),
});
export type DamageScalingBreakdown = z.infer<typeof DamageScalingBreakdownSchema>;

export const DamageBreakdownSchema = z.object({
  hitDps: z.number(),
  dotDps: z.number(),
  hitSharePct: z.number(),
  dotSharePct: z.number(),
  types: z.array(DamageTypeBreakdownSchema),
  scaling: DamageScalingBreakdownSchema,
});
export type DamageBreakdown = z.infer<typeof DamageBreakdownSchema>;

export const SkillBreakdownEntrySchema = z.object({
  name: z.string().min(1),
  dps: z.number(),
  hitDps: z.number(),
  dotDps: z.number(),
  sharePct: z.number(),
  rate: z.number().nullable(),
  critChance: z.number().nullable(),
  triggeredBy: z.string().min(1).nullable(),
  isMain: z.boolean(),
  includedInFullDps: z.boolean(),
  isMinion: z.boolean(),
  weaponSet: WeaponSetSchema.nullable(),
  dominantType: DamageTypeSchema.nullable(),
});
export type SkillBreakdownEntry = z.infer<typeof SkillBreakdownEntrySchema>;

const AilmentDamageSchema = z.object({ dps: stat, damagePerApplication: stat });
export const CombatDetailsSchema = z.object({
  dps: stat,
  dpsScope: z.enum(["full", "main_skill"]).nullable(),
  mainSkill: z.string().min(1).nullable(),
  averageHit: stat,
  averageHitByWeapon: z.object({ mainHand: z.number(), offHand: z.number() }).optional(),
  hitChance: stat,
  effectiveCritChance: stat,
  /** 主技能的异常伤害。综合 DPS 中实际计入的贡献见 contributions。 */
  ailments: z.object({
    ignite: AilmentDamageSchema,
    bleed: AilmentDamageSchema,
    poison: AilmentDamageSchema,
  }),
  contributions: z
    .array(
      z.object({
        name: z.string().min(1),
        part: z.string().min(1).optional(),
        dps: z.number(),
      }),
    )
    .max(20),
  contributionCount: z.number().int().nonnegative(),
  damageBreakdown: DamageBreakdownSchema.optional(),
  skillBreakdown: z.array(SkillBreakdownEntrySchema).max(20).optional(),
  skillBreakdownCount: z.number().int().nonnegative().optional(),
  mana: z.object({
    costPerUse: stat,
    percentCostPerUse: stat,
    sustainedCost: stat,
    percentSustainedCost: stat,
    regenPerSecond: stat,
    leechPerSecond: stat,
    onHitPerSecond: stat,
    estimatedNetPerSecond: stat,
  }),
});
export type CombatDetails = z.infer<typeof CombatDetailsSchema>;

// ---------------------------------------------------------------------------
// 覆盖率报告（诚实标注 1.0 新职业/新技能/新暗金在当前 PoB2 内核中的建模边界）
// ---------------------------------------------------------------------------
export const SimCoverageSchema = z.object({
  /** 当前 DPS 是否可作为完整真实输出直接采信（核心主动技能与爆发联动均已建模时为 true）。 */
  dpsReliable: z.boolean(),
  /** PoB2 本次实际选中计算的主技能名称。 */
  activeMainSkill: z.string().min(1).nullable(),
  /** 存在暂未建模机制或被跳过的技能说明列表。 */
  unmodeledSkills: z.array(z.string()),
  /** 存在暂未建模联动机制或被跳过的暗金/基底说明列表。 */
  unmodeledItems: z.array(z.string()),
  /** 未能翻译或 PoB2 未识别的词缀列表（已去重裁剪）。 */
  unmodeledMods: z.array(z.string()),
  /** 已加载的可插拔 1.0 Lua 补丁包版本（未加载时为 null）。 */
  patchVersion: z.string().min(1).nullable(),
});
export type SimCoverage = z.infer<typeof SimCoverageSchema>;

// ---------------------------------------------------------------------------
// sim_calc_stats
// ---------------------------------------------------------------------------
export const SimCalcStatsInputSchema = z.object({
  buildId: z.string().min(1),
  preset: SimPresetSchema.default("mapping"),
  mapMods: z.array(z.string().min(1)).max(50).optional(),
  /** 临时覆盖本次计算的主技能名称（支持国服中文技能名或 PoB2 英文名）。 */
  mainSkillOverride: z.string().trim().min(1).optional(),
  /** 完整的临时天赋节点集合；空数组表示清空已分配节点。 */
  nodesOverride: z.array(z.number().int().positive().safe()).optional(),
  /** 完整的临时装备与珠宝列表；空数组表示清空对应插槽。 */
  gearOverride: z.array(GearSlotSchema).optional(),
  jewelsOverride: z.array(TreeJewelSchema).optional(),
  skillsOverride: z.array(SkillGroupSchema).optional(),
  weaponSetOverride: WeaponSetSchema.optional(),
});
export type SimCalcStatsInput = z.infer<typeof SimCalcStatsInputSchema>;

export const SimCalcStatsOutputSchema = z
  .object({
    buildId: z.string().min(1),
    preset: SimPresetSchema,
    fullDps: z.number().nullable(),
    characterStats: CharacterStatsSchema.optional(),
    combatDetails: CombatDetailsSchema.optional(),
    /** PoB2 主技能实际采用的武器组，可能受技能的武器限制影响。 */
    weaponSetUsed: WeaponSetSchema.optional(),
    engineWarnings: z.array(z.string()).optional(),
    coverage: SimCoverageSchema.optional(),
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
  engineWarnings: z.array(z.string()).optional(),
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
  /** PoB2 英文物品文本；传国服剪贴板原文时由 core 自动翻译。 */
  itemText: z.string().min(1).optional(),
  /** 已解析的国服剪贴板物品；与 itemText 二选一，优先使用。 */
  item: ParsedItemSchema.optional(),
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
  engineWarnings: z.array(z.string()).optional(),
  coverage: SimCoverageSchema.optional(),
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
// sim_diff_tree
// ---------------------------------------------------------------------------
export const TreeNodeIdSchema = z.number().int().positive().safe();

export const SimDiffTreeInputSchema = z.object({
  buildId: z.string().min(1),
  /** 完整目标天赋节点 ID 集合；传入时直接覆盖当前活动天赋树。 */
  nodes: z.array(TreeNodeIdSchema).max(600).optional(),
  /** 在当前已点天赋基础上追加分配的节点 ID 列表。 */
  addNodes: z.array(TreeNodeIdSchema).max(200).optional(),
  /** 在当前已点天赋基础上取消分配的节点 ID 列表。 */
  removeNodes: z.array(TreeNodeIdSchema).max(200).optional(),
  preset: SimPresetSchema.default("mapping"),
  mapMods: z.array(z.string().min(1)).max(50).optional(),
});
export type SimDiffTreeInput = z.infer<typeof SimDiffTreeInputSchema>;

export const SimTreeSnapshotSchema = z.object({
  fullDps: z.number().nullable(),
  ehp: z.number().nullable(),
  life: z.number().nullable(),
  energyShield: z.number().nullable(),
  mana: z.number().nullable(),
  spirit: SpiritSummarySchema,
  resists: ResistsSchema,
  maxHit: MaxHitSchema,
  characterStats: CharacterStatsSchema.optional(),
});
export type SimTreeSnapshot = z.infer<typeof SimTreeSnapshotSchema>;

export const SimDiffTreeOutputSchema = z.object({
  buildId: z.string().min(1),
  preset: SimPresetSchema,
  baselineNodeCount: z.number().int().nonnegative(),
  candidateNodeCount: z.number().int().nonnegative(),
  netNodeDelta: z.number().int(),
  addedNodes: z.array(TreeNodeIdSchema),
  removedNodes: z.array(TreeNodeIdSchema),
  finalNodes: z.array(TreeNodeIdSchema),
  dpsDeltaPct: z.number().nullable(),
  ehpDeltaPct: z.number().nullable(),
  lifeDelta: z.number().nullable(),
  energyShieldDelta: z.number().nullable(),
  manaDelta: z.number().nullable(),
  spiritDelta: z.number().nullable(),
  maxHitDelta: MaxHitSchema,
  resistDelta: ResistDeltaSchema,
  baseline: SimTreeSnapshotSchema,
  candidate: SimTreeSnapshotSchema,
  engineWarnings: z.array(z.string()).optional(),
});
export type SimDiffTreeOutput = z.infer<typeof SimDiffTreeOutputSchema>;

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
