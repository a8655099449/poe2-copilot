import { z } from "zod";

export const REALMS = ["cn"] as const;
export const RealmSchema = z.enum(REALMS);
export type Realm = z.infer<typeof RealmSchema>;
export const DEFAULT_REALM: Realm = "cn";

export const ITEM_KINDS = ["equipment", "waystone", "gem", "currency", "unknown"] as const;
export const ItemKindSchema = z.enum(ITEM_KINDS);
export type ItemKind = z.infer<typeof ItemKindSchema>;

export const ITEM_RARITIES = [
  "normal",
  "magic",
  "rare",
  "unique",
  "currency",
  "gem",
  "waystone",
  "unknown",
] as const;
export const ItemRaritySchema = z.enum(ITEM_RARITIES);
export type ItemRarity = z.infer<typeof ItemRaritySchema>;

export const MOD_KINDS = [
  "implicit",
  "explicit",
  "enchant",
  "crafted",
  "fractured",
  "rune",
  "soul_core",
] as const;
export const ModKindSchema = z.enum(MOD_KINDS);
export type ModKind = z.infer<typeof ModKindSchema>;

export const ParsedModSchema = z.object({
  text: z.string().min(1),
  kind: ModKindSchema,
  value: z.number().optional(),
});
export type ParsedMod = z.infer<typeof ParsedModSchema>;

export const DANGER_TAG_CODES = [
  "minus_max_resist",
  "extra_chaos_damage",
  "extra_elemental_damage",
  "elemental_penetration",
  "monster_crit",
  "monster_crit_damage",
  "reduced_recovery",
  "no_regen",
  "player_loss_dot",
  "reduced_armour",
  "reduced_evasion",
  "monster_damage",
  "monster_speed",
  "extra_projectiles",
  "ailment_chance",
] as const;
export const DangerTagCodeSchema = z.enum(DANGER_TAG_CODES);
export type DangerTagCode = z.infer<typeof DangerTagCodeSchema>;

export const DangerSeveritySchema = z.enum(["critical", "high", "medium", "low"]);
export type DangerSeverity = z.infer<typeof DangerSeveritySchema>;

/** 换界石（Waystone）高危词缀静态标签。 */
export const WaystoneDangerTagSchema = z.object({
  code: DangerTagCodeSchema,
  severity: DangerSeveritySchema,
  label: z.string().min(1),
  matchedText: z.string().optional(),
});
export type WaystoneDangerTag = z.infer<typeof WaystoneDangerTagSchema>;

export const WaystoneDetailSchema = z.object({
  tier: z.number().int().min(0).max(16).nullable(),
  tierLabel: z.string().nullable(),
  monsterLevel: z.number().int().nullable(),
  itemQuantity: z.number().int().nullable(),
  itemRarity: z.number().int().nullable(),
  packSize: z.number().int().nullable(),
  monsterEffectiveness: z.number().int().nullable(),
  mods: z.array(ParsedModSchema),
  dangerTags: z.array(WaystoneDangerTagSchema),
  dangerScore: z.number().nonnegative(),
});
export type WaystoneDetail = z.infer<typeof WaystoneDetailSchema>;

export const GemDetailSchema = z.object({
  level: z.number().int().nullable(),
  quality: z.number().int().nullable(),
  tags: z.array(z.string()),
  support: z.boolean(),
});
export type GemDetail = z.infer<typeof GemDetailSchema>;

export const ItemRequirementsSchema = z.object({
  level: z.number().int().nullable(),
  strength: z.number().int().nullable(),
  dexterity: z.number().int().nullable(),
  intelligence: z.number().int().nullable(),
});
export type ItemRequirements = z.infer<typeof ItemRequirementsSchema>;

/** 国服 Ctrl+C 剪贴板解析后的统一领域模型。 */
export const ParsedItemSchema = z.object({
  realm: RealmSchema,
  kind: ItemKindSchema,
  itemClass: z.string().nullable(),
  name: z.string().min(1),
  baseType: z.string().nullable(),
  rarity: ItemRaritySchema,
  itemLevel: z.number().int().nullable(),
  quality: z.number().int().nullable(),
  requirements: ItemRequirementsSchema.nullable(),
  sockets: z.array(z.string()),
  runes: z.array(z.string()),
  soulCores: z.array(z.string()),
  corrupted: z.boolean(),
  implicitMods: z.array(ParsedModSchema),
  explicitMods: z.array(ParsedModSchema),
  flavourText: z.string().nullable(),
  waystone: WaystoneDetailSchema.nullable(),
  gem: GemDetailSchema.nullable(),
  rawText: z.string().optional(),
});
export type ParsedItem = z.infer<typeof ParsedItemSchema>;

export const BUILD_SOURCE_TYPES = ["pob_code", "pobb_url", "xml_file", "raw_xml"] as const;
export const BuildSourceTypeSchema = z.enum(BUILD_SOURCE_TYPES);
export type BuildSourceType = z.infer<typeof BuildSourceTypeSchema>;

export const BuildSummarySchema = z.object({
  buildId: z.string().min(1),
  alias: z.string().nullable(),
  characterName: z.string().nullable(),
  className: z.string().nullable(),
  ascendancy: z.string().nullable(),
  level: z.number().int().nullable(),
  mainSkill: z.string().nullable(),
  sourceType: BuildSourceTypeSchema,
  importedAt: z.string().min(1),
});
export type BuildSummary = z.infer<typeof BuildSummarySchema>;

export const GearSlotSchema = z.object({
  slot: z.string().min(1),
  name: z.string(),
  baseType: z.string().nullable(),
  rarity: ItemRaritySchema,
  itemLevel: z.number().int().nullable(),
  corrupted: z.boolean(),
  mods: z.array(z.string()).optional(),
});
export type GearSlot = z.infer<typeof GearSlotSchema>;

export const SkillGemSchema = z.object({
  name: z.string().min(1),
  level: z.number().int().nullable(),
  quality: z.number().int().nullable(),
  support: z.boolean(),
  enabled: z.boolean(),
});
export type SkillGem = z.infer<typeof SkillGemSchema>;

export const SkillGroupSchema = z.object({
  label: z.string().nullable(),
  enabled: z.boolean(),
  mainSkill: z.string().nullable(),
  gems: z.array(SkillGemSchema),
});
export type SkillGroup = z.infer<typeof SkillGroupSchema>;

export const TreeSummarySchema = z.object({
  allocatedNodeCount: z.number().int().nullable(),
  keystoneCount: z.number().int().nullable(),
  masteryEffectCount: z.number().int().nullable(),
});
export type TreeSummary = z.infer<typeof TreeSummarySchema>;

export const SpiritSummarySchema = z.object({
  used: z.number().int().nullable(),
  max: z.number().int().nullable(),
});
export type SpiritSummary = z.infer<typeof SpiritSummarySchema>;

export const BuildDetailSchema = BuildSummarySchema.extend({
  gear: z.array(GearSlotSchema),
  skills: z.array(SkillGroupSchema),
  tree: TreeSummarySchema,
  spirit: SpiritSummarySchema,
  config: z.record(z.string(), z.string()),
});
export type BuildDetail = z.infer<typeof BuildDetailSchema>;
