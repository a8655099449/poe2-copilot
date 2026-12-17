import { z } from "zod";

export const REALMS = ["cn"] as const;
export const RealmSchema = z.enum(REALMS);
export type Realm = z.infer<typeof RealmSchema>;
export const DEFAULT_REALM: Realm = "cn";

/** 当前已适配的《流放之路 2》游戏版本与 PoB2 天赋树目录版本。 */
export const POE2_GAME_VERSION = "1.0";
export const POE2_TREE_VERSION = "1_0";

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
export type ItemRarity = (typeof ITEM_RARITIES)[number];

/** WeGame 快照使用 RunicRare / RunicUnique 等原始稀有度，统一归一化为标准稀有度。 */
const RARITY_ALIASES: Readonly<Record<string, ItemRarity>> = {
  normal: "normal",
  magic: "magic",
  rare: "rare",
  unique: "unique",
  currency: "currency",
  gem: "gem",
  waystone: "waystone",
  runicnormal: "normal",
  runicmagic: "magic",
  runicrare: "rare",
  runicunique: "unique",
  /** WeGame 闪箔暗金：稀有度按暗金处理，另由 GearSlot.foil 标记流光外观。 */
  foil: "unique",
};

function normalizeRarityInput(value: unknown): unknown {
  if (typeof value !== "string") return value;
  return RARITY_ALIASES[value.trim().toLowerCase()] ?? value;
}

export const ItemRaritySchema = z.preprocess(normalizeRarityInput, z.enum(ITEM_RARITIES));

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

export const BUILD_SOURCE_TYPES = [
  "pob_code",
  "pobb_url",
  "xml_file",
  "raw_xml",
  "wegame_file",
  "wegame_json",
  "wegame_share",
  "poe_ninja_url",
  "poe_ninja_file",
  "poe_ninja_json",
] as const;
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

/** WeGame 装备基础属性行（如 护甲 235 / 闪避值 220），values 已清洗为纯文本。 */
export const GearPropertySchema = z.object({
  name: z.string(),
  values: z.array(z.string()),
});
export type GearProperty = z.infer<typeof GearPropertySchema>;

export const GearRequirementSchema = z.object({
  name: z.string(),
  value: z.string(),
});
export type GearRequirement = z.infer<typeof GearRequirementSchema>;

/** 镶嵌在装备上的符文 / 灵魂核心。 */
export const SocketedRuneSchema = z.object({
  kind: z.enum(["augment", "jewel"]).optional(),
  rarity: ItemRaritySchema.optional(),
  name: z.string(),
  icon: z.string().nullable(),
  mods: z.array(z.string()),
});
export type SocketedRune = z.infer<typeof SocketedRuneSchema>;

export const GearSlotSchema = z.object({
  slot: z.string().min(1),
  rawText: z.string().optional(),
  name: z.string(),
  baseType: z.string().nullable(),
  rarity: ItemRaritySchema,
  itemLevel: z.number().int().nullable(),
  corrupted: z.boolean(),
  /** WeGame 的 item.x：区分同槽位多件物品（Flask 0=左药剂 1=右药剂 2~4=咒符）。 */
  slotIndex: z.number().int().nullable().optional(),
  /** WeGame frameTypeId=Foil：闪箔暗金（稀有度仍归 unique，由前端渲染流光标题）。 */
  foil: z.boolean().optional(),
  mods: z.array(z.string()).optional(),
  /** WeGame 快照原始 frameTypeId 为 RunicRare / RunicUnique 时标记。 */
  runic: z.boolean().optional(),
  runeMods: z.array(z.string()).optional(),
  /** 以下为 M2A-Upgrade 可选富字段（WeGame 快照提供，PoB2 XML 暂不提供）。 */
  icon: z.string().nullable().optional(),
  properties: z.array(GearPropertySchema).optional(),
  requirements: z.array(GearRequirementSchema).optional(),
  implicitMods: z.array(z.string()).optional(),
  enchantMods: z.array(z.string()).optional(),
  explicitMods: z.array(z.string()).optional(),
  flavourText: z.string().nullable().optional(),
  socketedRunes: z.array(SocketedRuneSchema).optional(),
});
export type GearSlot = z.infer<typeof GearSlotSchema>;

export const SkillGemSchema = z.object({
  name: z.string().min(1),
  gemId: z.string().optional(),
  level: z.number().int().nullable(),
  quality: z.number().int().nullable(),
  support: z.boolean(),
  enabled: z.boolean(),
  corrupted: z.boolean().optional(),
  /** 宝石物品图标与技能图标（WeGame gemSkill URL）。 */
  icon: z.string().nullable().optional(),
  gemSkillIcon: z.string().nullable().optional(),
  /** 原始等级文本，如 "20(最高等级)"。 */
  levelText: z.string().nullable().optional(),
  /** 技能/辅助宝石面板描述（已清洗 [Keyword|中文]）。 */
  descriptions: z.array(z.string()).optional(),
});
export type SkillGem = z.infer<typeof SkillGemSchema>;

export const BackpackItemSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["gear", "jewel", "gem", "currency"]),
  slotHint: z.string().nullable().optional(),
  item: GearSlotSchema,
  gem: SkillGemSchema.optional(),
  rawText: z.string().default(""),
  source: z.enum(["craft", "clipboard", "unequipped", "ai", "share"]),
  createdAt: z.string().min(1),
});
export type BackpackItem = z.infer<typeof BackpackItemSchema>;

export const SkillGroupSchema = z.object({
  label: z.string().nullable(),
  enabled: z.boolean(),
  mainSkill: z.string().nullable(),
  gems: z.array(SkillGemSchema),
  isMain: z.boolean().optional(),
  pobIndex: z.number().int().positive().optional(),
  source: z.string().optional(),
  slot: z.string().optional(),
});
export type SkillGroup = z.infer<typeof SkillGroupSchema>;

export const TreeJewelSchema = z.object({
  socketName: z.string().min(1),
  item: GearSlotSchema.optional(),
  jewelName: z.string().min(1),
  mods: z.array(z.string()),
  /** 珠宝物品图标（poecdn.game.qq.com）。 */
  icon: z.string().nullable().optional(),
  /** WeGame 珠宝稀有度数值（0 普通 / 1 魔法 / 2 稀有 / 3 暗金）。 */
  rarity: z.number().int().nullable().optional(),
});
export type TreeJewel = z.infer<typeof TreeJewelSchema>;

/** WeGame skill_overrides：被技能点改写的属性节点（如 +5 力量）。 */
export const TreeSkillOverrideSchema = z.object({
  nodeId: z.number().int(),
  name: z.string().nullable(),
  stats: z.array(z.string()),
});
export type TreeSkillOverride = z.infer<typeof TreeSkillOverrideSchema>;

export const TreeSummarySchema = z.object({
  allocatedNodeCount: z.number().int().nullable(),
  keystoneCount: z.number().int().nullable(),
  masteryEffectCount: z.number().int().nullable(),
  /** 已分配天赋 hash 列表、珠宝和专精等扩展数据。 */
  hashes: z.array(z.number().int()).optional(),
  weaponSet1Hashes: z.array(z.number().int()).optional(),
  weaponSet2Hashes: z.array(z.number().int()).optional(),
  jewelCount: z.number().int().nonnegative().nullable().optional(),
  jewels: z.array(TreeJewelSchema).optional(),
  skillOverrides: z.array(TreeSkillOverrideSchema).optional(),
  /** WeGame 剧情奖励原文，或 PoB2 活动配置中明确记录的任务奖励。 */
  questStats: z.array(z.string()).optional(),
  specialisationCount: z.number().int().nonnegative().nullable().optional(),
});
export type TreeSummary = z.infer<typeof TreeSummarySchema>;

export const SpiritSummarySchema = z.object({
  used: z.number().int().nullable(),
  max: z.number().int().nullable(),
});
export type SpiritSummary = z.infer<typeof SpiritSummarySchema>;

/** WeGame GetSkillsDps 单条记录；skillId 为官方内部英文 id，skillName 为关联到的国服技能名（未匹配则 null）。 */
export const OfficialSkillDpsSchema = z.object({
  skillId: z.string().min(1),
  skillName: z.string().nullable(),
  dps: z.number().nonnegative(),
});
export type OfficialSkillDps = z.infer<typeof OfficialSkillDpsSchema>;

/** WeGame GetPanelAttr 官方面板快照；source 语义固定为 local_store，绝不可冒充 pob_engine。 */
export const OfficialPanelSchema = z.object({
  life: z.number().nullable(),
  energyShield: z.number().nullable(),
  mana: z.number().nullable(),
  spirit: z.number().nullable(),
  armour: z.number().nullable(),
  physicalDamageReduction: z.number().nullable(),
  evasionRating: z.number().nullable(),
  evasionChance: z.number().nullable(),
  blockChance: z.number().nullable(),
  fireResist: z.number().nullable(),
  coldResist: z.number().nullable(),
  lightningResist: z.number().nullable(),
  chaosResist: z.number().nullable(),
  movementSpeed: z.number().nullable(),
  strength: z.number().nullable(),
  dexterity: z.number().nullable(),
  intelligence: z.number().nullable(),
  maxPowerCharges: z.number().nullable(),
  maxFrenzyCharges: z.number().nullable(),
  maxEnduranceCharges: z.number().nullable(),
  skillsDps: z.array(OfficialSkillDpsSchema),
});
export type OfficialPanel = z.infer<typeof OfficialPanelSchema>;

export const WeaponSetSchema = z.union([z.literal(1), z.literal(2)]);
export type WeaponSet = z.infer<typeof WeaponSetSchema>;

export const BuildDetailSchema = BuildSummarySchema.extend({
  activeWeaponSet: WeaponSetSchema.optional(),
  backpack: z.array(BackpackItemSchema).optional(),
  userSaved: z.boolean().optional(),
  xmlWarnings: z.array(z.string()).optional(),
  gear: z.array(GearSlotSchema),
  skills: z.array(SkillGroupSchema),
  tree: TreeSummarySchema,
  spirit: SpiritSummarySchema,
  config: z.record(z.string(), z.string()),
  /** 仅 WeGame 快照导入的构筑携带；PoB2 XML 构筑为 undefined。 */
  officialPanel: OfficialPanelSchema.optional(),
});
export type BuildDetail = z.infer<typeof BuildDetailSchema>;
