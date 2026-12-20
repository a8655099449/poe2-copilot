import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

interface PobBase {
  type: string;
  subType: string;
  req: { level: number; str: number; dex: number; int: number };
  armour: { armour: number; evasion: number; ward: number; energyShield: number };
  weapon: { physicalMin: number; physicalMax: number };
  spirit: number;
  socketLimit: number;
  implicit: string;
  charm?: { duration: number; chargesUsed: number; chargesMax: number; buff: string };
}

interface PobGem {
  name: string;
  baseTypeName: string;
  gameId: string;
  variantId: string;
  grantedEffectId: string;
  icon: string;
  color: number;
  id: string;
}

interface PobUnique {
  base: string;
  raw: string;
}

interface GlobalDictFile {
  classes: Record<string, string>;
  ascendancies: Record<string, string>;
  classAliases?: Record<string, string>;
  ascendancyAliases?: Record<string, string>;
}

interface ElementsDictFile {
  bases: Record<string, string>;
  uniques: Record<string, string>;
  baseAliases?: Record<string, string>;
  uniqueAliases?: Record<string, string>;
}

export interface AscendancyInfo {
  className: string;
  classInternalId: number;
  ascendancyInternalId: string;
  /** PoB2 <Spec ascendClassId>：该升华在本职业 ascendancies 数组中的 1-based 序位。 */
  ascendClassId: number;
}

/** 1_0 树上的职业/升华内部 ID（与 vendor/pob2/src/TreeData/1_0/tree.lua 保持一致）。 */
export const ASCENDANCY_INFO: Readonly<Record<string, AscendancyInfo>> = (() => {
  const table: [string, string, number, string, number][] = [
    ["Infernalist", "Witch", 1, "Witch1", 1],
    ["Blood Mage", "Witch", 1, "Witch2", 2],
    ["Lich", "Witch", 1, "Witch3", 3],
    ["Abyssal Lich", "Witch", 1, "Witch3b", 4],
    ["Deadeye", "Ranger", 2, "Ranger1", 1],
    ["Pathfinder", "Ranger", 2, "Ranger3", 2],
    ["Master at Arms", "Duelist", 3, "Duelist1", 1],
    ["Knight", "Duelist", 3, "Duelist2", 2],
    ["Assassin", "Shadow", 4, "Shadow1", 1],
    ["Infiltrator", "Shadow", 4, "Shadow2", 2],
    ["Titan", "Warrior", 6, "Warrior1", 1],
    ["Warbringer", "Warrior", 6, "Warrior2", 2],
    ["Smith of Kitava", "Warrior", 6, "Warrior3", 3],
    ["Stormweaver", "Sorceress", 7, "Sorceress1", 1],
    ["Chronomancer", "Sorceress", 7, "Sorceress2", 2],
    ["Disciple of Varashta", "Sorceress", 7, "Sorceress3", 3],
    ["Amazon", "Huntress", 8, "Huntress1", 1],
    ["Spirit Walker", "Huntress", 8, "Huntress2", 2],
    ["Ritualist", "Huntress", 8, "Huntress3", 3],
    ["Tactician", "Mercenary", 9, "Mercenary1", 1],
    ["Witchhunter", "Mercenary", 9, "Mercenary2", 2],
    ["Gemling Legionnaire", "Mercenary", 9, "Mercenary3", 3],
    ["Martial Artist", "Monk", 10, "Monk1", 1],
    ["Invoker", "Monk", 10, "Monk2", 2],
    ["Acolyte of Chayula", "Monk", 10, "Monk3", 3],
    ["Oracle", "Druid", 11, "Druid1", 1],
    ["Shaman", "Druid", 11, "Druid2", 2],
  ];
  const info: Record<string, AscendancyInfo> = {};
  for (const [name, className, classInternalId, ascendancyInternalId, ascendClassId] of table) {
    info[name] = { className, classInternalId, ascendancyInternalId, ascendClassId };
  }
  return info;
})();

export const CLASS_INTERNAL_IDS: Readonly<Record<string, number>> = {
  Witch: 1,
  Ranger: 2,
  Duelist: 3,
  Shadow: 4,
  Warrior: 6,
  Sorceress: 7,
  Huntress: 8,
  Mercenary: 9,
  Monk: 10,
  Druid: 11,
};

/** 国服 WeGame（客户端简中）与 poe2db 简中译名不一致时的基底别名。 */
const BASE_ALIASES: Readonly<Record<string, string>> = {
  裂隙戒指: "Breach Ring",
  万用腰带: "Utility Belt",
  恢弘盛装: "Grand Regalia",
  束带长靴: "Cinched Boots",
  统御之臂: "Commanding Arm",
  疾奔之腿: "Sprinters Leg",
  偏转之臂: "Deflective Arm",
  闪避之腿: "Evasive Leg",
  血岩项链: "Bloodstone Amulet",
  浸润咒符: "Dousing Charm",
  磐石咒符: "Stone Charm",
  黄金咒符: "Golden Charm",
  角斗士头盔: "Gladiatorial Helm",
  符文瓦尔护手: "Runeforged Vaal Mitts",
  午夜短剑: "Midnight Dirk",
  翼形匕首: "Winged Dagger",
  巫蛊之刃: "Hexed Blade",
  五指短剑: "Cinquedea",
  钻石: "Diamond",
  宝钻: "Diamond",
  奢华王冠: "Lavish Crown",
  奢华之冠: "Lavish Crown",
};

const UNIQUE_ALIASES: Readonly<Record<string, string>> = {
  法师之血: "Mageblood",
  无生之辱: "Morior Invictus",
  血肉玄炉: "Flesh Crucible",
  信念的棱镜: "Prism of Belief",
  天神之音: "Voices",
  贝尔蒙德之厄: "Belmund's Bane",
  泉井之心: "Heart of the Well",
  水井之心: "Heart of the Well",
  苍白王谕: "Pale King's Writ",
  圣洁君临: "The Hallowed Monarch",
};

/** 支援宝石的 WeGame 图标艺术名（去掉 SupportGem 后缀）到 PoB2 宝石名的别名。 */
const SUPPORT_ART_ALIASES: Readonly<Record<string, string>> = {
  MoreDuration: "Prolonged Duration",
  CooldownReduction: "Cooldown Recovery",
  IncreasedAreaOfEffect: "Magnified Area",
  Inspiration: "Efficiency",
  MinionMeleeSplash: "Minion Splash",
  RushedRemnants: "Harmonic Remnants",
  Interlude: "Remnant Potency",
  RitualisticCurse: "Ritualistic Curse",
};

const WEAPON_SLOT_TYPES: readonly string[] = [
  "One Hand Mace",
  "Two Hand Mace",
  "Sceptre",
  "Spear",
  "Staff",
  "Bow",
  "Crossbow",
  "One Hand Sword",
  "Two Hand Sword",
  "One Hand Axe",
  "Two Hand Axe",
  "Claw",
  "Dagger",
  "Wand",
  "Quarterstaff",
  "Flail",
  "Talisman",
  "TrapTool",
];

const OFFHAND_SLOT_TYPES: readonly string[] = [
  "Shield",
  "Buckler",
  "Sceptre",
  "Staff",
  "Focus",
  "Quiver",
  "Dagger",
  "TrapTool",
];

const SLOT_TYPES: Readonly<Record<string, readonly string[]>> = {
  Helm: ["Helmet"],
  BodyArmour: ["Body Armour"],
  Gloves: ["Gloves"],
  Boots: ["Boots"],
  Belt: ["Belt"],
  Amulet: ["Amulet"],
  Ring: ["Ring"],
  Ring2: ["Ring"],
  Ring3: ["Ring"],
  Weapon: WEAPON_SLOT_TYPES,
  Weapon2: WEAPON_SLOT_TYPES,
  Offhand: OFFHAND_SLOT_TYPES,
  Offhand2: OFFHAND_SLOT_TYPES,
  IncursionArmLeft: ["Transcendent Limb"],
  IncursionArmRight: ["Transcendent Limb"],
  IncursionLegLeft: ["Transcendent Limb"],
  IncursionLegRight: ["Transcendent Limb"],
  Flask: ["Flask", "Charm"],
  Charm: ["Charm"],
};

const BASE_CN_TYPE_HINTS: readonly [string, readonly string[]][] = [
  ["权杖", ["Sceptre"]],
  ["弓", ["Bow"]],
  ["十字弓", ["Crossbow"]],
  ["法杖", ["Staff"]],
  ["长矛", ["Spear"]],
  ["长棍", ["Quarterstaff"]],
  ["陷阱", ["TrapTool"]],
  ["连枷", ["Flail"]],
  ["魔符", ["Talisman"]],
  ["箭袋", ["Quiver"]],
  ["聚灵器", ["Focus"]],
  ["法器", ["Focus"]],
  ["盾", ["Shield", "Buckler"]],
  ["爪", ["Claw"]],
  ["匕首", ["Dagger"]],
  ["短剑", ["Dagger"]],
  ["小刀", ["Dagger"]],
  ["波刃", ["Dagger"]],
  ["短刃", ["Dagger"]],
  ["单手剑", ["One Hand Sword"]],
  ["双手剑", ["Two Hand Sword"]],
  ["单手斧", ["One Hand Axe"]],
  ["双手斧", ["Two Hand Axe"]],
  ["钉锤", ["One Hand Mace", "Two Hand Mace"]],
  ["巨锤", ["Two Hand Mace"]],
  ["战锤", ["One Hand Mace", "Two Hand Mace"]],
];

const ROMAN_TIERS: Readonly<Record<string, string>> = {
  i: "1",
  ii: "2",
  iii: "3",
  iv: "4",
  v: "5",
};

export function decodePoeArtPath(url: string | null | undefined): string | null {
  if (typeof url !== "string" || url.length === 0) return null;
  const match = url.match(/\/gen\/image\/([^/]+)\//);
  if (match === null) return null;
  try {
    const decoded = JSON.parse(Buffer.from(match[1] ?? "", "base64").toString("utf8")) as unknown;
    if (!Array.isArray(decoded)) return null;
    const payload = decoded[2];
    if (typeof payload !== "object" || payload === null) return null;
    const art = (payload as { f?: unknown; k?: unknown }).f ?? (payload as { k?: unknown }).k;
    return typeof art === "string" && art.length > 0 ? art : null;
  } catch {
    return null;
  }
}

function artBaseName(art: string | null): string | null {
  if (art === null) return null;
  const file = art.split("/").pop();
  return file === undefined ? null : file.replace(/\.(dds|png|jpg)$/i, "");
}

function normalizeGemName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(i{1,3}|iv|v)\b/g, (roman) => ROMAN_TIERS[roman] ?? roman)
    .replace(/[^a-z0-9]/g, "");
}

function normalizeCoreName(core: string): string {
  return core.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function tierSuffixFrom(name: string): string {
  const token = name.trim().split(/\s+/).pop() ?? "";
  return ROMAN_TIERS[token.toLowerCase()] ?? "";
}

function reverseUnique(values: Record<string, string>): Map<string, string> {
  const map = new Map<string, string>();
  for (const [en, cn] of Object.entries(values)) {
    if (en.startsWith("[DNT")) continue;
    const existing = map.get(cn);
    if (existing === undefined || en.length < existing.length) map.set(cn, en);
  }
  return map;
}

function reverseSimple(values: Record<string, string>): Map<string, string> {
  const map = new Map<string, string>();
  for (const [en, cn] of Object.entries(values)) {
    if (en.startsWith("[DNT")) continue;
    if (!map.has(cn)) map.set(cn, en);
  }
  return map;
}

function buildGemReverseIndexes(
  values: Record<string, string>,
  aliases: Record<string, string> | undefined,
  pobGems: readonly PobGem[],
): {
  gemByCn: Map<string, string>;
  gemCandidatesByCn: Map<string, string[]>;
} {
  const pobByName = new Map<string, PobGem>();
  for (const gem of pobGems) {
    if (!pobByName.has(gem.name)) pobByName.set(gem.name, gem);
  }
  const candidatesByCn = new Map<string, string[]>();
  const pushCandidate = (cn: string, en: string) => {
    if (en.startsWith("[DNT") || cn.length === 0) return;
    const list = candidatesByCn.get(cn);
    if (list === undefined) {
      candidatesByCn.set(cn, [en]);
    } else if (!list.includes(en)) {
      list.push(en);
    }
  };
  for (const [cn, en] of Object.entries(aliases ?? {})) {
    pushCandidate(cn, en);
  }
  for (const [en, cn] of Object.entries(values)) {
    pushCandidate(cn, en);
  }
  const rankCandidate = (cn: string, en: string): number => {
    let score = 0;
    if (aliases?.[cn] === en) score += 100;
    const pobGem = pobByName.get(en);
    if (pobGem !== undefined) {
      score += 50;
      if (!isSupportPobGem(pobGem)) score += 20;
    } else if (en !== "Roll") {
      score += 5;
    }
    return score;
  };
  const gemByCn = new Map<string, string>();
  for (const [cn, list] of candidatesByCn.entries()) {
    list.sort((a, b) => rankCandidate(cn, b) - rankCandidate(cn, a));
    const preferred = list[0];
    if (preferred !== undefined) gemByCn.set(cn, preferred);
  }
  return { gemByCn, gemCandidatesByCn: candidatesByCn };
}

function readDictJson<T>(name: string): T {
  const url = new URL(`../../data/dict/${name}`, import.meta.url);
  return JSON.parse(readFileSync(fileURLToPath(url), "utf8")) as T;
}

export interface ResolvedGem {
  name: string;
  tier: string;
  /** 该宝石在 PoB2 skill group 的 activeSkillList 中是否会产出主动技能位（含主动技能与授予主动技能的辅助宝石）。 */
  producesActiveSkill: boolean;
}

const ACTIVE_GRANTING_SUPPORT_NAMES: ReadonlySet<string> = new Set([
  "Accelerated Growth",
  "Accelerated Growth II",
  "Armour Explosion",
  "Battershout",
  "Bone Shrapnel",
  "Brambleslam",
  "Burning Inscription",
  "Bursting Plague",
  "Caltrops",
  "Catalysing Elements",
  "Charged Mark",
  "Concussive Runes",
  "Corrupting Cry I",
  "Corrupting Cry II",
  "Coursing Current",
  "Crater",
  "Creeping Chill",
  "Deadly Resolve",
  "Decaying Hex",
  "Doedre's Undoing",
  "Electromagnetism",
  "Elemental Discharge",
  "Empowered Sparks I",
  "Eonyr's Thunder",
  "Fan The Flames",
  "Fan The Flames II",
  "Fiery Death",
  "Fist Of Kalguur",
  "Flame Pillar",
  "Frozen Spite",
  "Haemocrystals",
  "Hayoxi's Fulmination",
  "Impending Doom",
  "Living Lightning",
  "Living Lightning II",
  "Mana Flare",
  "Morrigan's Insight",
  "Paquate's Pact",
  "Poison Spores",
  "Quill Burst",
  "Runeforged Blades",
  "Skittering Stone I",
  "Skittering Stone II",
  "Static Shocks",
  "Stomping Ground",
  "Tawhoa's Tending",
  "Trickster's Shard",
  "Volcanic Eruption",
  "Wind Wave",
  "Xibaqua's Rending",
]);

function isSupportPobGem(gem: PobGem): boolean {
  return (
    gem.baseTypeName === "" &&
    (gem.grantedEffectId.startsWith("Support") || gem.gameId.includes("Support"))
  );
}

function toResolvedGem(gem: PobGem, tier: string): ResolvedGem {
  return {
    name: gem.name,
    tier,
    producesActiveSkill: !isSupportPobGem(gem) || ACTIVE_GRANTING_SUPPORT_NAMES.has(gem.name),
  };
}

export interface PobRuneSlot {
  type: string;
  lines: string[];
}

export interface WegameDicts {
  readonly classes: GlobalDictFile;
  readonly classByCn: Map<string, string>;
  readonly ascendancyByCn: Map<string, string>;
  readonly uniqueByCn: Map<string, string>;
  readonly baseByCn: Map<string, string>;
  readonly gemByCn: Map<string, string>;
  readonly gemCandidatesByCn: ReadonlyMap<string, readonly string[]>;
  readonly bases: Record<string, PobBase>;
  readonly uniques: Record<string, PobUnique>;
  readonly gems: readonly PobGem[];
  readonly gemNames: ReadonlySet<string>;
  readonly gemByIcon: ReadonlyMap<string, readonly PobGem[]>;
  readonly jewelSlots: readonly number[];
  readonly runes: Record<string, Record<string, PobRuneSlot>>;
}

let cached: WegameDicts | null = null;
let pobBases: Record<string, PobBase> | null = null;
let itemNames: ElementsDictFile | null = null;

export function loadPobBases(): Readonly<Record<string, PobBase>> {
  pobBases ??= readDictJson<Record<string, PobBase>>("pob-bases.json");
  return pobBases;
}

function loadItemNames(): ElementsDictFile {
  itemNames ??= readDictJson<ElementsDictFile>("items.json");
  return itemNames;
}

export function loadWegameDicts(): WegameDicts {
  if (cached !== null) return cached;
  const classes = readDictJson<GlobalDictFile>("classes.json");
  const elements = loadItemNames();
  const gemsDict = readDictJson<{ gems: Record<string, string>; aliases?: Record<string, string> }>(
    "gems.json",
  );
  const bases = loadPobBases();
  const uniques = readDictJson<Record<string, PobUnique>>("pob-uniques.json");
  const gems = readDictJson<PobGem[]>("pob-gems.json");
  const jewelSlots = readDictJson<number[]>("wegame-jewel-slots.json");
  const runes = readDictJson<Record<string, Record<string, PobRuneSlot>>>("pob-runes.json");

  const gemByIcon = new Map<string, PobGem[]>();
  for (const gem of gems) {
    const base = artBaseName(gem.icon);
    if (base === null) continue;
    const key = base.toLowerCase();
    const list = gemByIcon.get(key);
    if (list === undefined) gemByIcon.set(key, [gem]);
    else list.push(gem);
  }

  const { gemByCn, gemCandidatesByCn } = buildGemReverseIndexes(
    gemsDict.gems,
    gemsDict.aliases,
    gems,
  );

  cached = {
    classes,
    classByCn: new Map([
      ...reverseSimple(classes.classes),
      ...Object.entries(classes.classAliases ?? {}),
    ]),
    ascendancyByCn: new Map([
      ...reverseSimple(classes.ascendancies),
      ...Object.entries(classes.ascendancyAliases ?? {}),
    ]),
    uniqueByCn: new Map([
      ...reverseUnique(elements.uniques),
      ...Object.entries(elements.uniqueAliases ?? {}),
    ]),
    baseByCn: new Map([
      ...reverseSimple(elements.bases),
      ...Object.entries(elements.baseAliases ?? {}),
    ]),
    gemByCn,
    gemCandidatesByCn,
    bases,
    uniques,
    gems,
    gemNames: new Set(gems.map((gem) => gem.name)),
    gemByIcon,
    jewelSlots,
    runes,
  };
  return cached;
}

export interface ClassResolution {
  className: string;
  classInternalId: number;
  ascendClassName: string | null;
  ascendancyInternalId: string;
  ascendClassId: number;
}

export function resolveClass(
  dicts: WegameDicts,
  className: string | null,
  ascendancy: string | null,
): ClassResolution | null {
  const resolveClassEn = (value: string): string | null => {
    if (value in CLASS_INTERNAL_IDS) return value;
    const en = dicts.classByCn.get(value);
    return en !== undefined && en in CLASS_INTERNAL_IDS ? en : null;
  };
  const resolveAscendEn = (value: string): string | null => {
    if (value in ASCENDANCY_INFO) return value;
    const en = dicts.ascendancyByCn.get(value);
    return en !== undefined && en in ASCENDANCY_INFO ? en : null;
  };

  let ascend: string | null = ascendancy === null ? null : resolveAscendEn(ascendancy);
  let klass: string | null = className === null ? null : resolveClassEn(className);
  if (klass === null && className !== null) {
    ascend = ascend ?? resolveAscendEn(className);
  }
  if (klass === null && ascend !== null) {
    klass = ASCENDANCY_INFO[ascend]?.className ?? null;
  }
  if (klass === null) return null;
  let info = ASCENDANCY_INFO[ascend ?? ""];
  if (info === undefined || info.className !== klass) {
    if (ascend !== null) return null;
    info = {
      className: klass,
      classInternalId: CLASS_INTERNAL_IDS[klass] ?? 0,
      ascendancyInternalId: "",
      ascendClassId: 0,
    };
  }
  return {
    className: klass,
    classInternalId: info.classInternalId,
    ascendClassName: ascend,
    ascendancyInternalId: info.ascendancyInternalId,
    ascendClassId: info.ascendClassId,
  };
}

export function resolveUniqueName(dicts: WegameDicts, name: string): string | null {
  const direct = UNIQUE_ALIASES[name] ?? dicts.uniqueByCn.get(name);
  if (direct !== undefined && dicts.uniques[direct] !== undefined) return direct;
  return null;
}

function uniqueNameFromArt(art: string | null): string | null {
  const base = artBaseName(art);
  if (base === null) return null;
  return base.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
}

export interface BaseResolution {
  name: string;
  confidence: "exact" | "unique" | "alias" | "fuzzy";
}

export function resolveBaseName(
  dicts: WegameDicts,
  slot: string,
  baseCn: string | null,
  uniqueEn: string | null,
  requirements: readonly { name: string; value: string }[],
  runic = false,
  classHint: string | null = null,
): BaseResolution | null {
  if (uniqueEn !== null) {
    const unique = dicts.uniques[uniqueEn];
    if (unique !== undefined) return { name: unique.base, confidence: "unique" };
  }
  if (baseCn !== null) {
    if (dicts.bases[baseCn] !== undefined) return { name: baseCn, confidence: "exact" };
    const exact = dicts.baseByCn.get(baseCn);
    if (exact !== undefined && dicts.bases[exact] !== undefined) {
      return { name: exact, confidence: "exact" };
    }
    const alias = BASE_ALIASES[baseCn];
    if (alias !== undefined && dicts.bases[alias] !== undefined) {
      return { name: alias, confidence: "alias" };
    }
  }
  const slotTypes = SLOT_TYPES[slot];
  if (slotTypes === undefined || slotTypes.length === 0) return null;
  let types: readonly string[] = slotTypes;
  const hintSource = classHint ?? baseCn;
  if (hintSource !== null) {
    for (const [keyword, hinted] of BASE_CN_TYPE_HINTS) {
      if (!hintSource.includes(keyword)) continue;
      const overlap = hinted.filter((type) => slotTypes.includes(type));
      if (overlap.length > 0) {
        types = overlap;
        break;
      }
    }
  }
  const req = { level: 0, str: 0, dex: 0, int: 0 };
  const ATTR_KEYS: Readonly<Record<string, keyof typeof req>> = {
    等级: "level",
    力量: "str",
    敏捷: "dex",
    智慧: "int",
  };
  for (const entry of requirements) {
    const key = ATTR_KEYS[entry.name];
    const value = Number.parseInt(entry.value, 10);
    if (key !== undefined && Number.isFinite(value)) req[key] = value;
  }
  let best: { name: string; score: number } | null = null;
  for (const [name, base] of Object.entries(dicts.bases)) {
    if (!types.includes(base.type)) continue;
    if (runic && !name.startsWith("Runeforged ")) continue;
    const levelDiff = Math.abs(base.req.level - req.level);
    if (req.level > 0 && levelDiff > 12) continue;
    const attrDiff =
      Math.abs(base.req.str - req.str) +
      Math.abs(base.req.dex - req.dex) +
      Math.abs(base.req.int - req.int);
    if (req.str + req.dex + req.int > 0 && attrDiff > 25) continue;
    const score = levelDiff * 4 + attrDiff;
    if (best === null || score < best.score) best = { name, score };
  }
  return best === null ? null : { name: best.name, confidence: "fuzzy" };
}

export interface GemContext {
  support: boolean;
  icon: string | null | undefined;
  gemSkillIcon: string | null | undefined;
}

export function resolveGem(
  dicts: WegameDicts,
  name: string,
  context: GemContext,
): ResolvedGem | null {
  const tier = tierSuffixFrom(name);
  const aliases: Readonly<Record<string, string>> = {
    特克罗的复仇: "Tecrod's Revenge",
    卡莉莎的强音: "Kalisa's Crescendo",
    阿曼娜姆的奉纳: "Amanamu's Tithe",
    布鲁特斯之脑: "Brutus' Brain",
    回旋之刃: "Whirling Blades",
  };
  const candidateNames = [
    ...(aliases[name] !== undefined ? [aliases[name]] : []),
    ...(dicts.gemCandidatesByCn.get(name) ?? []),
    ...(dicts.gemByCn.get(name) !== undefined ? [dicts.gemByCn.get(name) ?? ""] : []),
  ].filter((candidate, index, all) => candidate.length > 0 && all.indexOf(candidate) === index);

  if (candidateNames.length > 0) {
    const matchedGems = candidateNames
      .map((candidate) => dicts.gems.find((gem) => gem.name === candidate))
      .filter((gem): gem is PobGem => gem !== undefined);
    const preferred = context.support
      ? (matchedGems.find((gem) => isSupportPobGem(gem)) ?? matchedGems[0])
      : (matchedGems.find((gem) => !isSupportPobGem(gem)) ?? matchedGems[0]);
    if (preferred !== undefined) return toResolvedGem(preferred, tier);
  }

  const iconArt = context.support ? context.icon : context.gemSkillIcon;
  const base = artBaseName(decodePoeArtPath(iconArt));

  if (!context.support && base !== null) {
    const candidates = dicts.gemByIcon.get(base.toLowerCase());
    if (candidates !== undefined && candidates.length > 0) {
      const preferred =
        candidates.find(
          (gem) =>
            gem.baseTypeName.length > 0 &&
            normalizeGemName(gem.baseTypeName).includes(normalizeGemName(gem.name)),
        ) ?? candidates[0];
      return preferred === undefined ? null : toResolvedGem(preferred, tier);
    }
  }

  if (context.support && base !== null) {
    const core = base.replace(/SupportGem$/, "");
    const coreKey = normalizeCoreName(core) + tier;
    const alias = SUPPORT_ART_ALIASES[core];
    if (alias !== undefined) {
      const byAlias = dicts.gems.find(
        (gem) => normalizeGemName(gem.name) === normalizeGemName(alias + tier),
      );
      if (byAlias !== undefined) return toResolvedGem(byAlias, tier);
    }
    const byName = dicts.gems.find((gem) => normalizeGemName(gem.name) === coreKey);
    if (byName !== undefined) return toResolvedGem(byName, tier);
    if (base.endsWith("SupportGem")) {
      const byGameId = dicts.gems.find(
        (gem) =>
          gem.gameId.toLowerCase().includes(core.toLowerCase()) &&
          (tier === "" || normalizeGemName(gem.name).endsWith(tier)),
      );
      if (byGameId !== undefined) return toResolvedGem(byGameId, tier);
    }
  }

  const byNormalized = dicts.gems.find(
    (gem) => normalizeGemName(gem.name) === normalizeGemName(name),
  );
  return byNormalized === undefined ? null : toResolvedGem(byNormalized, tier);
}

export function resolveJewelBase(
  dicts: WegameDicts,
  icon: string | null | undefined,
): string | null {
  const base = artBaseName(decodePoeArtPath(icon));
  if (base === null) return null;
  const stripped = base.replace(/Jewel$/, "");
  const alias = dicts.baseByCn.get(stripped);
  if (alias !== undefined) return alias;
  for (const candidate of [stripped, `${stripped} Jewel`]) {
    if (dicts.bases[candidate] !== undefined) return candidate;
  }
  return null;
}

export function resolveUniqueFromArt(
  dicts: WegameDicts,
  icon: string | null | undefined,
): string | null {
  const candidate = uniqueNameFromArt(decodePoeArtPath(icon));
  if (candidate === null) return null;
  if (dicts.uniques[candidate] !== undefined) return candidate;
  const lower = candidate.toLowerCase();
  for (const key of Object.keys(dicts.uniques)) {
    if (key.toLowerCase() === lower) return key;
  }
  return null;
}

export function pobGemExists(dicts: WegameDicts, name: string): boolean {
  return dicts.gemNames.has(name);
}
