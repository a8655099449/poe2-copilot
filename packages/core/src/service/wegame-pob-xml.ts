import {
  type BuildDetail,
  type GearSlot,
  type ParsedItem,
  POE2_TREE_VERSION,
  type SkillGem,
  type TreeJewel,
  type WeaponSet,
} from "@poe2-copilot/contracts";
import { CoreError } from "../errors.js";
import {
  loadWegameDicts,
  resolveBaseName,
  resolveClass,
  resolveGem,
  resolveJewelBase,
  resolveUniqueFromArt,
  resolveUniqueName,
  type WegameDicts,
} from "./wegame-dict.js";
import { translateModLine, translateMods } from "./wegame-mods.js";

export interface WegameXmlResult {
  xml: string;
  warnings: string[];
  activeWeaponSet: WeaponSet;
}

const RARITY_LABEL: Readonly<Record<string, string>> = {
  normal: "NORMAL",
  magic: "MAGIC",
  rare: "RARE",
  unique: "UNIQUE",
};

const GEAR_SLOT_NAMES: Readonly<Record<string, string>> = {
  Weapon: "Weapon 1",
  Weapon2: "Weapon 1 Swap",
  Offhand: "Weapon 2",
  Offhand2: "Weapon 2 Swap",
  Helm: "Helmet",
  BodyArmour: "Body Armour",
  Gloves: "Gloves",
  Boots: "Boots",
  Amulet: "Amulet",
  Ring: "Ring 1",
  Ring2: "Ring 2",
  Ring3: "Ring 3",
  Belt: "Belt",
  IncursionArmLeft: "Arm 2",
  IncursionArmRight: "Arm 1",
  IncursionLegLeft: "Leg 2",
  IncursionLegRight: "Leg 1",
};

/** PoB2 固定槽位列表（顺序与官方导出保持一致）。 */
const ITEM_SET_SLOTS: readonly { name: string; active: boolean }[] = [
  { name: "Weapon 1", active: false },
  { name: "Weapon 1 Swap", active: false },
  { name: "Weapon 2", active: false },
  { name: "Weapon 2 Swap", active: false },
  { name: "Helmet", active: false },
  { name: "Body Armour", active: false },
  { name: "Gloves", active: false },
  { name: "Boots", active: false },
  { name: "Amulet", active: false },
  { name: "Ring 1", active: false },
  { name: "Ring 2", active: false },
  { name: "Ring 3", active: false },
  { name: "Belt", active: false },
  { name: "Charm 1", active: true },
  { name: "Charm 2", active: true },
  { name: "Charm 3", active: true },
  { name: "Flask 1", active: true },
  { name: "Flask 2", active: true },
  { name: "Arm 1", active: false },
  { name: "Arm 2", active: false },
  { name: "Leg 1", active: false },
  { name: "Leg 2", active: false },
];

const CN_SLOT_PREFIXES: Readonly<Record<string, string>> = {
  头盔: "helmet",
  护甲: "armour",
  胸甲: "body armour",
  手套: "gloves",
  长靴: "boots",
  鞋子: "boots",
  权杖: "sceptre",
  盾牌: "shield",
  战斗武器: "weapon",
  武器: "weapon",
  弓: "bow",
  十字弓: "crossbow",
  法杖: "staff",
  魔杖: "wand",
  长矛: "spear",
  长棍: "quarterstaff",
  匕首: "dagger",
  短剑: "dagger",
};

const BASE_TYPE_GROUPS: Readonly<Record<string, string>> = {
  Sceptre: "sceptre",
  Shield: "shield",
  Buckler: "buckler",
  Focus: "focus",
  Bow: "bow",
  Crossbow: "crossbow",
  Staff: "staff",
  Wand: "wand",
  Spear: "spear",
  Quarterstaff: "quarterstaff",
  Dagger: "dagger",
  Claw: "claw",
  "One Hand Sword": "one hand sword",
  "Two Hand Sword": "two hand sword",
  "One Hand Axe": "one hand axe",
  "Two Hand Axe": "two hand axe",
  "One Hand Mace": "one hand mace",
  "Two Hand Mace": "two hand mace",
  Flail: "flail",
  Talisman: "talisman",
};

/**
 * 纯保留光环、纯辅助/触发器、功能性残片/姿态/防御增益：
 * 自动推断 `<Build mainSocketGroup>` 时必须跳过，除非用户显式传入 `mainSkillOverride`、
 * 用户在界面手动锁定了 `isMain`，或角色快照没有任何主动输出技能组。
 */
const NON_OFFENSIVE_MAIN_SKILLS: ReadonlySet<string> = new Set([
  "Remnants of Kalguur",
  "卡古兰残片",
  "Wind Dancer",
  "风舞者",
  "Blasphemy",
  "诅咒光环",
  "Verisium Manifestations",
  "维金化形",
  "Ravenous Swarm",
  "饕餮虫群",
  "Eclipse",
  "黑暗之蚀",
  "Cloak of Darkness",
  "黑暗披风",
  "Into The Shadows",
  "遁入暗影",
  "Shadowstep",
  "暗影步",
  "Shadow Illusion",
  "暗影幻象",
  "Maligaro's Extraction",
  "马雷格罗的完美",
  "马雷格罗的汲取",
  "Grim Feast",
  "冷酷之宴",
  "Ghost Dance",
  "鬼魂之舞",
  "Time of Need",
  "急迫时刻",
  "Withering Presence",
  "凋零光环",
  "Archmage",
  "大法师",
  "Berserk",
  "狂战",
  "Scavenged Plating",
  "拾荒护板",
  "Overwhelming Presence",
  "威压光环",
  "Attrition",
  "消耗战",
  "Meditation",
  "冥想",
  "Convalescence",
  "休养",
  "Blink",
  "闪现",
  "Lingering Illusion",
  "残存幻象",
  "Mana Remnants",
  "魔力残片",
  "Life Remnants",
  "生命残片",
  "Alchemist's Boon",
  "炼金术士的恩惠",
  "Combat Frenzy",
  "战斗狂怒",
  "Charge Infusion",
  "充能灌注",
  "Sacrifice",
  "献祭",
  "Trinity",
  "三位一体",
  "Plague Bearer",
  "瘟疫使徒",
  "Herald of Ash",
  "灰烬之捷",
  "Herald of Ice",
  "冰霜之捷",
  "Herald of Thunder",
  "闪电之捷",
  "Herald of Plague",
  "瘟疫之捷",
  "Herald of Blood",
  "鲜血之捷",
  "Purity of Fire",
  "火焰净化",
  "Purity of Ice",
  "冰霜净化",
  "Purity of Lightning",
  "闪电净化",
  "Arctic Armour",
  "极地装甲",
  "Magma Barrier",
  "熔岩屏障",
  "Cast on Critical",
  "暴击时施放",
  "Cast on Shock",
  "感电时施放",
  "Cast on Freeze",
  "冰冻时施放",
  "Cast on Ignite",
  "点燃时施放",
  "Cast on Dodge",
  "躲闪时施放",
  "Cast on Minion Death",
  "召唤物死亡时施放",
  "Elemental Invocation",
  "元素祈愿",
  "Reaper's Invocation",
  "收割者祈愿",
  "Barrier Invocation",
  "屏障祈愿",
  "普通攻击",
]);

const NON_OFFENSIVE_SKILL_IDS: ReadonlySet<string> = new Set([
  "remnants_of_kalguur",
  "maligaros_perfection",
  "wind_dancer",
  "blasphemy",
  "ravenous_swarm",
  "eclipse",
  "verisium_manifestations",
]);

const OFFICIAL_SKILL_ID_ALIASES: Readonly<Record<string, readonly string[]>> = {
  comet: ["彗星落", "彗星", "Comet"],
  elemental_weakness: ["元素要害", "Elemental Weakness"],
  temporal_chains: ["时空锁链", "Temporal Chains"],
  vulnerability: ["脆弱", "Vulnerability"],
  soul_offering: ["灵之奉献", "Soul Offering"],
  killing_palm: ["终结掌", "夺命掌", "Killing Palm"],
  whirling_assault: ["旋风击", "Whirling Assault"],
  hollow_form: ["空明形态", "虚空形态"],
  triggered_curse_zone_hazard_explosion: [
    "德瑞的黑暗设计",
    "德瑞的黑暗谋略",
    "黑暗业报",
    "德瑞的毁灭",
    "Doedre's Undoing",
    "Dark Consequences",
  ],
  teleport_ball: ["闪电传送", "Lightning Warp"],
  ball_lightning: ["天雷之珠", "Ball Lightning"],
  galvanic_field: ["电流场"],
  frost_wall: ["冰墙", "Frost Wall"],
  arc: ["电弧", "Arc"],
  spark: ["电球", "Spark"],
  whirling_blades: ["回旋之刃", "Whirling Blades"],
  blade_of_night: ["暗夜之刃", "Blade of Night"],
  eclipse: ["黑暗之蚀", "Eclipse"],
  wind_dancer: ["风舞者", "Wind Dancer"],
  blasphemy: ["诅咒光环", "Blasphemy"],
  ravenous_swarm: ["饕餮虫群", "Ravenous Swarm"],
  repulsion: ["斥退", "Repulsion"],
  remnants_of_kalguur: ["卡古兰残片", "Remnants of Kalguur"],
  maligaros_perfection: ["马雷格罗的完美", "Maligaro's Extraction"],
};

export function isNonOffensiveMainSkill(name: string | null | undefined): boolean {
  if (name === null || name === undefined || name.trim().length === 0) return true;
  return NON_OFFENSIVE_MAIN_SKILLS.has(name.trim());
}

function xmlEscape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function attr(name: string, value: string | number): string {
  return `${name}="${xmlEscape(String(value))}"`;
}

function expandRange(text: string): string {
  return text.replace(/\((\d+)-(\d+)\)/g, "$2");
}

export function slotNameOf(gear: GearSlot): string | null {
  if (gear.slot === "Flask") {
    const index = gear.slotIndex ?? 0;
    if (index <= 1) return `Flask ${index + 1}`;
    if (index <= 4) return `Charm ${index - 1}`;
    return null;
  }
  return (
    GEAR_SLOT_NAMES[gear.slot] ??
    (ITEM_SET_SLOTS.some((slot) => slot.name === gear.slot) ? gear.slot : null)
  );
}

function qualityOf(gear: GearSlot): number | null {
  const property = gear.properties?.find((entry) => entry.name === "品质");
  const raw = property?.values[0];
  if (raw === undefined) return null;
  const match = raw.match(/(\d+)/);
  return match === null ? null : Number.parseInt(match[1] ?? "", 10);
}

function levelReqOf(gear: GearSlot): number | null {
  const requirement = gear.requirements?.find((entry) => entry.name === "等级");
  if (requirement === undefined) return null;
  const value = Number.parseInt(requirement.value, 10);
  return Number.isFinite(value) ? value : null;
}

interface RuneSockets {
  lines: string[];
  fallbackModLines: string[];
  warnings: string[];
}

function runeLineTemplate(line: string): string {
  return line
    .trim()
    .toLowerCase()
    .replace(/[+-]?\d+(?:\.\d+)?/g, "#");
}

function translateScopedRuneModLines(
  rawLines: readonly string[],
  groups: readonly string[],
): { lines: string[]; warnings: string[] } {
  const out: string[] = [];
  const warnings: string[] = [];
  let bonded = false;
  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;
    if (trimmed === "羁绊" || trimmed === "羁绊：" || trimmed === "羁绊:") {
      bonded = true;
      continue;
    }
    if (trimmed.startsWith("羁绊")) continue;
    if (bonded) continue;
    const prefixed = trimmed.match(/^([^:：]+)[:：]\s*(.+)$/);
    let group = "";
    let payload = trimmed;
    if (prefixed !== null) {
      const mapped = CN_SLOT_PREFIXES[prefixed[1] ?? ""];
      if (mapped !== undefined) {
        group = mapped;
        payload = (prefixed[2] ?? "").trim();
      }
    }
    if (payload.length === 0 || payload === "羁绊") continue;
    if (group !== "" && !groups.includes(group)) continue;
    const translated = translateModLine(payload);
    if (translated.en !== null) {
      out.push(translated.en);
    } else if (!translated.skipped && /[\u4e00-\u9fff]/.test(payload)) {
      warnings.push(payload);
    }
  }
  return { lines: out, warnings };
}

function runeGroupsForSlot(slotName: string, baseType: string | null): string[] {
  const groups = new Set<string>(["armour", "weapon"]);
  if (slotName === "Helmet") groups.add("helmet");
  if (slotName === "Body Armour") groups.add("body armour");
  if (slotName === "Gloves") groups.add("gloves");
  if (slotName === "Boots") groups.add("boots");
  const mapped = baseType === null ? undefined : BASE_TYPE_GROUPS[baseType];
  if (mapped !== undefined) groups.add(mapped);
  return [...groups];
}

function resolveRune(
  dicts: WegameDicts,
  rune: { name: string; mods: string[] },
  groups: readonly string[],
): string | null {
  const aliases: Readonly<Record<string, string>> = {
    狡兔雕像: "Rabbit Idol",
    狐狸雕像: "Fox Idol",
    黑豹雕像: "Panther Idol",
    鹰隼雕像: "Hawk Idol",
    雕琢威严: "Carved Majesty",
    伊娜之雕像: "Idol of Yeena",
    卡迪甘的顿悟: "Cadigan's Epiphany",
  };
  const alias = aliases[rune.name];
  if (alias && dicts.runes[alias]) return alias;
  const expectations: { groups: readonly string[]; line: string }[] = [];
  let bonded = false;
  for (const mod of rune.mods) {
    const trimmed = mod.trim();
    if (trimmed.length === 0) continue;
    if (trimmed.startsWith("羁绊")) {
      bonded = true;
      continue;
    }
    if (bonded) continue;
    const prefixed = trimmed.match(/^([^:：]+)[:：]\s*(.+)$/);
    let group = "";
    let payload = trimmed;
    if (prefixed !== null) {
      const mapped = CN_SLOT_PREFIXES[prefixed[1] ?? ""];
      if (mapped !== undefined) {
        group = mapped;
        payload = prefixed[2] ?? "";
      }
    }
    if (payload.length === 0 || payload === "羁绊") continue;
    const translated = translateModLine(payload);
    if (translated.en === null) continue;
    if (group !== "" && !groups.includes(group)) continue;
    expectations.push({
      groups: group === "" ? groups : [group],
      line: translated.en,
    });
  }
  if (expectations.length === 0) return null;
  let best: { name: string; score: number } | null = null;
  for (const [name, slotMap] of Object.entries(dicts.runes)) {
    let score = 0;
    for (const expectation of expectations) {
      if (expectation.groups.some((g) => slotMap[g]?.lines.includes(expectation.line) === true)) {
        score += 1;
      }
    }
    if (score > 0 && (best === null || score > best.score)) best = { name, score };
  }
  if (best === null || best.score < expectations.length) return null;
  return best.name;
}

function runeSockets(
  dicts: WegameDicts,
  gear: GearSlot,
  slotName: string,
  baseType: string | null,
): RuneSockets {
  const sockets = gear.socketedRunes ?? [];
  const runes = sockets.filter((rune) => rune.kind !== "jewel");
  const groups = runeGroupsForSlot(slotName, baseType);
  const warnings: string[] = [];
  const fallbackModLines: string[] = [];

  if (sockets.length === 0 || runes.length === 0) {
    const headerLines =
      sockets.length > 0
        ? [`Sockets: ${sockets.map((socket) => (socket.kind === "jewel" ? "J" : "S")).join(" ")}`]
        : [];
    if ((gear.runeMods?.length ?? 0) > 0) {
      const translated = translateScopedRuneModLines(gear.runeMods ?? [], groups);
      for (const line of translated.lines) {
        fallbackModLines.push(`{rune}${line}`);
      }
      warnings.push(...translated.warnings);
    }
    return { lines: headerLines, fallbackModLines, warnings };
  }

  const lines: string[] = [
    `Sockets: ${sockets.map((socket) => (socket.kind === "jewel" ? "J" : "S")).join(" ")}`,
  ];
  const coveredTemplates = new Set<string>();
  let unresolvedCount = 0;
  let unresolvedWithEmptyMods = 0;

  for (const rune of runes) {
    const resolved = resolveRune(dicts, rune, groups);
    if (resolved === null) {
      unresolvedCount += 1;
      lines.push("Rune: None");
      const perRune = translateScopedRuneModLines(rune.mods, groups);
      if (perRune.lines.length > 0) {
        for (const line of perRune.lines) {
          fallbackModLines.push(`{rune}${line}`);
          coveredTemplates.add(runeLineTemplate(line));
        }
        warnings.push(`${slotName} 符文/雕像「${rune.name}」未在 PoB2 数据中匹配，已回退翻译词缀`);
      } else {
        unresolvedWithEmptyMods += 1;
        warnings.push(`${slotName} 符文/雕像「${rune.name}」未在 PoB2 数据中匹配，已按空插槽处理`);
      }
      warnings.push(...perRune.warnings);
    } else {
      lines.push(`Rune: ${resolved}`);
      const slotMap = dicts.runes[resolved];
      if (slotMap !== undefined) {
        for (const group of groups) {
          for (const runeLine of slotMap[group]?.lines ?? []) {
            coveredTemplates.add(runeLineTemplate(runeLine));
          }
        }
      }
    }
  }

  if (unresolvedCount > 0 && unresolvedWithEmptyMods > 0 && (gear.runeMods?.length ?? 0) > 0) {
    const fallback = translateScopedRuneModLines(gear.runeMods ?? [], groups);
    for (const line of fallback.lines) {
      const template = runeLineTemplate(line);
      if (!coveredTemplates.has(template)) {
        fallbackModLines.push(`{rune}${line}`);
      }
    }
    warnings.push(...fallback.warnings);
  }

  return { lines, fallbackModLines, warnings };
}

function insertBeforeImplicits(lines: string[], extra: string[]): string[] {
  if (extra.length === 0) return lines;
  const index = lines.findIndex((line) => line.startsWith("Implicits:"));
  if (index === -1) return [...lines, ...extra];
  return [...lines.slice(0, index), ...extra, ...lines.slice(index)];
}

interface BuiltItem {
  text: string;
  warnings: string[];
}

function buildUniqueItem(dicts: WegameDicts, gear: GearSlot, slotName: string): BuiltItem | null {
  const uniqueName = resolveUniqueFromArt(dicts, gear.icon) ?? resolveUniqueName(dicts, gear.name);
  if (uniqueName === null) return null;
  const entry = dicts.uniques[uniqueName];
  if (entry === undefined) return null;
  const lines = entry.raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (!lines[0]?.startsWith("Rarity:")) lines.unshift("Rarity: UNIQUE");
  const baseData = dicts.bases[entry.base];
  const runes = runeSockets(dicts, gear, slotName, baseData?.type ?? entry.base);
  const withRunes = insertBeforeImplicits(lines, runes.lines);
  if (runes.fallbackModLines.length > 0) {
    const corruptedIdx = withRunes.findIndex((line) => line.trim() === "Corrupted");
    if (corruptedIdx === -1) withRunes.push(...runes.fallbackModLines);
    else withRunes.splice(corruptedIdx, 0, ...runes.fallbackModLines);
  }
  return {
    text: withRunes.join("\n"),
    warnings: runes.warnings,
  };
}

function buildGenericItem(dicts: WegameDicts, gear: GearSlot, slotName: string): BuiltItem | null {
  const warnings: string[] = [];
  const uniqueName =
    gear.rarity === "unique"
      ? (resolveUniqueFromArt(dicts, gear.icon) ?? resolveUniqueName(dicts, gear.name))
      : null;
  const baseResolution = resolveBaseName(
    dicts,
    Object.entries(GEAR_SLOT_NAMES).find(([, value]) => value === gear.slot)?.[0] ?? gear.slot,
    gear.baseType,
    uniqueName,
    gear.requirements ?? [],
    gear.runic === true,
  );
  const base = baseResolution?.name ?? resolveJewelBase(dicts, gear.icon);
  if (base === null) {
    warnings.push(
      `${slotName} 基底「${gear.baseType ?? gear.name}」无法映射到 PoB2 基底，已跳过该装备`,
    );
    return { text: "", warnings };
  }
  const baseData = dicts.bases[base];
  const baseImplicit =
    baseData !== undefined && baseData.implicit.length > 0 ? expandRange(baseData.implicit) : null;

  const runeSet = new Set(gear.runeMods ?? []);
  // 若显式提供了 explicitMods（如换装草稿 gearOverride 或已拆分词缀），仅以 explicitMods 为准，绝不混入旧 mods。
  const explicitSource = gear.explicitMods !== undefined ? gear.explicitMods : (gear.mods ?? []);
  const explicit = translateMods(
    explicitSource.filter(
      (line) =>
        !runeSet.has(line) &&
        !(gear.explicitMods === undefined && (gear.implicitMods ?? []).includes(line)) &&
        !(gear.explicitMods === undefined && (gear.enchantMods ?? []).includes(line)),
    ),
  );

  const implicitInput: string[] = [];
  if (baseImplicit !== null && (gear.implicitMods ?? []).length === 0)
    implicitInput.push(baseImplicit);
  implicitInput.push(...(gear.implicitMods ?? []));
  const implicit = translateMods(implicitInput);

  const rawImplicitCount = implicit.lines.length;
  if (baseResolution?.confidence === "fuzzy")
    warnings.push(`槽位 ${slotName} 基底近似匹配为 ${base}`);
  const enchant = translateMods(gear.enchantMods ?? []);
  const enchantLines = enchant.lines.map((line) => `{enchant}${line}`);
  const runes = runeSockets(dicts, gear, slotName, baseData?.type ?? null);

  warnings.push(...explicit.warnings, ...implicit.warnings, ...enchant.warnings, ...runes.warnings);

  const title =
    gear.rarity === "unique"
      ? (uniqueName ?? gear.name)
      : gear.rarity === "normal"
        ? base
        : gear.name.length > 0
          ? gear.name
          : base;

  const lines: string[] = [`Rarity: ${RARITY_LABEL[gear.rarity] ?? "RARE"}`, title, base];
  if (gear.itemLevel !== null) lines.push(`Item Level: ${gear.itemLevel}`);
  const quality = qualityOf(gear);
  if (quality !== null) lines.push(`Quality: ${quality}`);
  lines.push(...runes.lines);
  const levelReq = levelReqOf(gear);
  if (levelReq !== null) lines.push(`LevelReq: ${levelReq}`);
  lines.push(`Implicits: ${rawImplicitCount}`);
  lines.push(...implicit.lines, ...enchantLines, ...runes.fallbackModLines, ...explicit.lines);
  if (gear.corrupted) lines.push("Corrupted");

  return { text: lines.join("\n"), warnings };
}

export function buildGearItem(
  dicts: WegameDicts,
  gear: GearSlot,
  slotName: string,
): BuiltItem | null {
  if (
    gear.rarity === "unique" &&
    (gear.explicitMods ?? []).length === 0 &&
    !slotName.startsWith("Flask") &&
    !slotName.startsWith("Charm")
  ) {
    const unique = buildUniqueItem(dicts, gear, slotName);
    if (unique !== null) return unique;
  }
  return buildGenericItem(dicts, gear, slotName);
}

export function buildJewelItem(dicts: WegameDicts, jewel: TreeJewel): BuiltItem | null {
  const uniqueName =
    jewel.rarity === 3
      ? (resolveUniqueFromArt(dicts, jewel.icon) ?? resolveUniqueName(dicts, jewel.jewelName))
      : null;
  const base =
    (uniqueName !== null ? dicts.uniques[uniqueName]?.base : undefined) ??
    resolveJewelBase(dicts, jewel.icon);
  if (base === undefined || base === null) {
    return {
      text: "",
      warnings: [`珠宝「${jewel.jewelName}」无法识别基底，已跳过`],
    };
  }
  const rarity =
    uniqueName !== null
      ? "UNIQUE"
      : jewel.rarity === 2
        ? "RARE"
        : jewel.rarity === 1
          ? "MAGIC"
          : "NORMAL";
  const title = uniqueName ?? jewel.jewelName;
  const mods = translateMods(jewel.mods);
  const lines = [`Rarity: ${rarity}`, title, base, "Implicits: 0", ...mods.lines];
  return { text: lines.join("\n"), warnings: mods.warnings };
}

/** 国服剪贴板珠宝采用与快照珠宝相同的基底字典及词缀翻译。 */
export function parsedJewelToPobText(item: ParsedItem, dicts = loadWegameDicts()): BuiltItem {
  const uniqueName = item.rarity === "unique" ? resolveUniqueName(dicts, item.name) : null;
  const baseName = item.baseType ?? item.name;
  const base =
    (uniqueName === null ? undefined : dicts.uniques[uniqueName]?.base) ??
    dicts.baseByCn.get(baseName) ??
    baseName;
  if (dicts.bases[base]?.type !== "Jewel") {
    return { text: "", warnings: [`候选珠宝基底「${baseName}」无法映射到 PoB2 珠宝基底。`] };
  }
  const implicit = translateMods(item.implicitMods.map((mod) => mod.text));
  const explicit = translateMods(item.explicitMods.map((mod) => mod.text));
  const lines = [
    `Rarity: ${RARITY_LABEL[item.rarity] ?? "RARE"}`,
    uniqueName ?? item.name,
    base,
    `Implicits: ${implicit.lines.length}`,
    ...implicit.lines,
    ...explicit.lines,
    ...(item.corrupted ? ["Corrupted"] : []),
  ];
  return { text: lines.join("\n"), warnings: [...implicit.warnings, ...explicit.warnings] };
}

const MINION_IDS: Readonly<Record<string, string>> = {
  "灵体：血匪毒蜂": "Metadata/Monsters/PlagueSwarm/BloodDrone",
  "伙伴：群奔狼人": "Metadata/Monsters/Werewolves/WerewolfPack1",
  "伙伴：泽廓尔，碾压者": "Metadata/Monsters/Quadrilla/QuadrillaBossMinion2",
};

interface ActiveGemCandidate {
  ordinal: number;
  cnName: string;
  enName: string;
  level: number;
  isOffensive: boolean;
}

interface SkillGroupXml {
  minions: { id: string; type: "Spectre" | "BeastCompanion" }[];
  gemXml: string[];
  label: string;
  source: string | undefined;
  isUserMain: boolean;
  supportCount: number;
  activeCandidates: ActiveGemCandidate[];
  mainActiveSkill: number;
  mainActiveName: string | null;
  sourceMainSkill: string | null;
  warnings: string[];
  enabled: boolean;
}

function renderSkillGroupElement(group: SkillGroupXml): string {
  const skillAttrs = [
    attr("enabled", group.enabled ? "true" : "false"),
    attr("includeInFullDPS", group.enabled ? "true" : "nil"),
    attr("label", group.label),
    attr("mainActiveSkill", group.mainActiveSkill),
    attr("mainActiveSkillCalcs", group.mainActiveSkill),
  ].join(" ");
  return `<Skill ${skillAttrs}>\n${group.gemXml.join("\n")}\n</Skill>`;
}

function buildSkillGroup(
  dicts: WegameDicts,
  group: BuildDetail["skills"][number],
): SkillGroupXml | null {
  const warnings: string[] = [];
  const gems: { gem: SkillGem; name: string; tier: string; producesActive: boolean }[] = [];
  for (const gem of group.gems) {
    const resolved = resolveGem(dicts, gem.name, {
      support: gem.support,
      icon: gem.icon,
      gemSkillIcon: gem.gemSkillIcon,
    });
    if (resolved === null) {
      warnings.push(`技能组「${group.label}」宝石「${gem.name}」未匹配到 PoB2 宝石，已忽略`);
      continue;
    }
    gems.push({
      gem,
      name: resolved.name,
      tier: resolved.tier,
      producesActive: resolved.producesActiveSkill,
    });
  }
  if (gems.length === 0) return null;
  const hasActive = gems.some((entry) => entry.producesActive);
  if (!hasActive) return null;
  const enabled =
    Boolean(group.enabled) && gems.some((entry) => entry.producesActive && entry.gem.enabled);

  const mainName = group.mainSkill;
  let activeOrdinal = 0;
  let groupActiveSkill = 0;
  let groupActiveName: string | null = null;
  let firstOffensiveSkill = 0;
  let firstOffensiveName: string | null = null;
  let firstActiveSkill = 0;
  let firstActiveName: string | null = null;
  let supportCount = 0;
  const activeCandidates: ActiveGemCandidate[] = [];
  const gemXml: string[] = [];
  const minions: SkillGroupXml["minions"] = [];
  for (const entry of gems) {
    // 元技能嵌槽内的主动宝石保留实际等级，避免被 support=true 降级为 1 级。
    const level = entry.gem.level ?? (entry.gem.support ? 1 : 20);
    const quality = entry.gem.quality ?? 0;
    if (entry.gem.support && !entry.producesActive && entry.gem.enabled) {
      supportCount += 1;
    }
    const attrs = [
      attr("corruptLevel", "0"),
      attr("corrupted", entry.gem.corrupted === true ? "true" : "nil"),
      attr("count", "1"),
      attr("enableGlobal1", "true"),
      attr("enableGlobal2", "true"),
      attr("enabled", entry.gem.enabled ? "true" : "false"),
      attr("level", level),
      attr("nameSpec", entry.name),
      attr("quality", quality),
    ].join(" ");
    const isSpectre = entry.name === "Summon Spectre";
    const isCompanion = entry.name === "Tamed Companion";
    const minionId = MINION_IDS[entry.gem.name] ?? MINION_IDS[group.label ?? ""];
    let minionAttrs = "";
    if (isSpectre || isCompanion) {
      if (minionId) {
        minions.push({ id: minionId, type: isSpectre ? "Spectre" : "BeastCompanion" });
        minionAttrs = ` ${attr("skillMinion", minionId)} ${attr("skillMinionCalcs", minionId)}`;
      } else
        warnings.push(`技能组「${group.label}」未识别召唤灵体/伙伴的怪物类型，PoB2 将使用默认种类`);
    }
    gemXml.push(`<Gem ${attrs}${minionAttrs}/>`);
    if (entry.producesActive && entry.gem.enabled) {
      activeOrdinal += 1;
      const isOffensive =
        !isNonOffensiveMainSkill(entry.name) && !isNonOffensiveMainSkill(entry.gem.name);
      activeCandidates.push({
        ordinal: activeOrdinal,
        cnName: entry.gem.name,
        enName: entry.name,
        level,
        isOffensive,
      });
      if (firstActiveSkill === 0) {
        firstActiveSkill = activeOrdinal;
        firstActiveName = entry.name;
      }
      if (isOffensive && firstOffensiveSkill === 0) {
        firstOffensiveSkill = activeOrdinal;
        firstOffensiveName = entry.name;
      }
      if (!entry.gem.support && groupActiveSkill === 0 && entry.gem.name === mainName) {
        groupActiveSkill = activeOrdinal;
        groupActiveName = entry.name;
      }
    }
  }
  const useOffensiveOverMetaTrigger =
    groupActiveName !== null && isNonOffensiveMainSkill(groupActiveName) && firstOffensiveSkill > 0;
  const mainActiveSkill = useOffensiveOverMetaTrigger
    ? firstOffensiveSkill
    : groupActiveSkill > 0
      ? groupActiveSkill
      : firstOffensiveSkill > 0
        ? firstOffensiveSkill
        : Math.max(1, firstActiveSkill);
  const mainActiveName = useOffensiveOverMetaTrigger
    ? firstOffensiveName
    : (groupActiveName ?? firstOffensiveName ?? firstActiveName);
  return {
    minions,
    gemXml,
    label: group.label ?? "",
    source: group.source,
    isUserMain: group.isMain === true,
    supportCount,
    activeCandidates,
    mainActiveSkill,
    mainActiveName,
    sourceMainSkill: group.mainSkill ?? null,
    warnings,
    enabled,
  };
}

function matchSkillGroupForCandidates(
  skillGroups: readonly SkillGroupXml[],
  candidates: readonly string[],
  requireEnabled: boolean,
): { groupIndex: number; activeOrdinal: number; activeEnName: string } | null {
  const normalized = candidates
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.length > 0);
  if (normalized.length === 0) return null;

  for (let index = 0; index < skillGroups.length; index += 1) {
    const group = skillGroups[index];
    if (group === undefined || (requireEnabled && !group.enabled)) continue;
    for (const active of group.activeCandidates) {
      const cn = active.cnName.trim().toLowerCase();
      const en = active.enName.trim().toLowerCase();
      if (normalized.includes(cn) || normalized.includes(en)) {
        return { groupIndex: index, activeOrdinal: active.ordinal, activeEnName: active.enName };
      }
    }
    const label = group.label.trim().toLowerCase();
    const srcMain = (group.sourceMainSkill ?? "").trim().toLowerCase();
    if (
      (label.length > 0 && normalized.includes(label)) ||
      (srcMain.length > 0 && normalized.includes(srcMain))
    ) {
      return {
        groupIndex: index,
        activeOrdinal: group.mainActiveSkill,
        activeEnName: group.mainActiveName ?? "",
      };
    }
  }
  return null;
}

function selectMainSocketGroup(
  dicts: WegameDicts,
  detail: BuildDetail,
  skillGroups: SkillGroupXml[],
  mainSkillOverride?: string,
): number {
  const applyMatch = (match: {
    groupIndex: number;
    activeOrdinal: number;
    activeEnName: string;
  }): number => {
    const group = skillGroups[match.groupIndex];
    if (group !== undefined && match.activeOrdinal > 0) {
      group.mainActiveSkill = match.activeOrdinal;
      if (match.activeEnName.length > 0) group.mainActiveName = match.activeEnName;
    }
    return match.groupIndex;
  };

  // 1. 显式 mainSkillOverride（CLI --main-skill / API mainSkillOverride）最高优先级
  if (mainSkillOverride !== undefined && mainSkillOverride.trim().length > 0) {
    const raw = mainSkillOverride.trim();
    const dictEn = dicts.gemByCn.get(raw);
    const candidates = dictEn !== undefined ? [raw, dictEn] : [raw];
    const matched =
      matchSkillGroupForCandidates(skillGroups, candidates, true) ??
      matchSkillGroupForCandidates(skillGroups, candidates, false);
    if (matched !== null) return applyMatch(matched);
  }

  // 2. 用户手动设为主技能的技能组（若非纯功能残片，或为 userSaved 显式保存）
  const userMainIndex = skillGroups.findIndex(
    (group) =>
      group.enabled &&
      group.isUserMain &&
      (detail.userSaved === true ||
        group.activeCandidates.some((candidate) => candidate.isOffensive)),
  );
  if (userMainIndex >= 0) return userMainIndex;

  // 3. WeGame officialPanel.skillsDps 中 DPS 最高的非普攻、非功能性残片/光环主动技能组
  const rankedPanelSkills = [...(detail.officialPanel?.skillsDps ?? [])].sort(
    (a, b) => b.dps - a.dps,
  );
  for (const entry of rankedPanelSkills) {
    if (entry.dps <= 0) continue;
    if (entry.skillId.startsWith("player_melee_")) continue;
    if (NON_OFFENSIVE_SKILL_IDS.has(entry.skillId)) continue;
    const names = [
      ...(entry.skillName !== null ? [entry.skillName] : []),
      ...(OFFICIAL_SKILL_ID_ALIASES[entry.skillId] ?? []),
    ].filter((name) => !isNonOffensiveMainSkill(name));
    const matched = matchSkillGroupForCandidates(skillGroups, names, true);
    if (matched !== null) return applyMatch(matched);
  }

  // 4. detail.mainSkill（若该技能不是纯光环/触发器/功能性残片）
  if (detail.mainSkill !== null && !isNonOffensiveMainSkill(detail.mainSkill)) {
    const dictEn = dicts.gemByCn.get(detail.mainSkill);
    const candidates = dictEn !== undefined ? [detail.mainSkill, dictEn] : [detail.mainSkill];
    const matched =
      matchSkillGroupForCandidates(skillGroups, candidates, true) ??
      matchSkillGroupForCandidates(skillGroups, candidates, false);
    if (matched !== null) return applyMatch(matched);
  }

  // 5. 已解析出的最高优先级主动输出技能组（排除 AscendancySkills、纯保留光环、纯辅助/触发器、功能性残片）
  let bestOffensive: {
    groupIndex: number;
    activeOrdinal: number;
    activeEnName: string;
    score: number;
  } | null = null;
  for (let index = 0; index < skillGroups.length; index += 1) {
    const group = skillGroups[index];
    if (group === undefined || !group.enabled) continue;
    const offensive = group.activeCandidates.find((candidate) => candidate.isOffensive);
    if (offensive === undefined) continue;
    const notAscendancy = group.source !== "AscendancySkills" ? 1 : 0;
    const score = notAscendancy * 1000 + group.supportCount * 20 + offensive.level;
    if (bestOffensive === null || score > bestOffensive.score) {
      bestOffensive = {
        groupIndex: index,
        activeOrdinal: offensive.ordinal,
        activeEnName: offensive.enName,
        score,
      };
    }
  }
  if (bestOffensive !== null) return applyMatch(bestOffensive);

  // 6. 兜底：若角色仅有光环/功能性技能，退回 detail.mainSkill 或首个已启用技能组
  if (detail.mainSkill !== null) {
    const matched =
      matchSkillGroupForCandidates(skillGroups, [detail.mainSkill], true) ??
      matchSkillGroupForCandidates(skillGroups, [detail.mainSkill], false);
    if (matched !== null) return applyMatch(matched);
  }
  const firstEnabledIndex = skillGroups.findIndex((group) => group.enabled);
  return Math.max(firstEnabledIndex, 0);
}

export function parseJewelSocketIndex(socketName: string): number | null {
  const match = socketName.match(/(\d+)$/);
  if (match === null) return socketName.includes("珠宝插槽") ? 0 : null;
  const value = Number.parseInt(match[1] ?? "", 10);
  return Number.isFinite(value) ? value : null;
}

export interface WegameToPobXmlOptions {
  readonly mainSkillOverride?: string | undefined;
}

export function wegameToPobXml(
  detail: BuildDetail,
  options?: WegameToPobXmlOptions,
): WegameXmlResult {
  const dicts = loadWegameDicts();
  const warnings: string[] = [];
  if (detail.officialPanel?.skillsDps.some((s) => s.skillId.startsWith("player_melee_"))) {
    warnings.push(
      "官方面板为普通攻击技能估计；PoB2 FullDPS 为已启用技能组的计算总和，不能直接比较。",
    );
  }
  const cls = resolveClass(dicts, detail.className, detail.ascendancy);
  if (cls === null) {
    throw new CoreError(
      "UNSUPPORTED_OPERATION",
      `无法解析职业「${detail.className ?? "未知"}」与升华「${detail.ascendancy ?? "无"}」，请确认国服快照数据完整`,
    );
  }

  interface PlacedItem {
    id: number;
    slotName: string;
    text: string;
  }
  const placed: PlacedItem[] = [];
  let nextItemId = 1;

  for (const gear of detail.gear) {
    const slotName = slotNameOf(gear);
    if (slotName === null) {
      warnings.push(`未知装备槽「${gear.slot}」，已跳过`);
      continue;
    }
    const built = buildGearItem(dicts, gear, slotName);
    if (built === null) continue;
    warnings.push(...built.warnings);
    if (built.text.length === 0) continue;
    placed.push({ id: nextItemId, slotName, text: built.text });
    nextItemId += 1;
    let socketIndex = 0;
    for (const socket of gear.socketedRunes ?? []) {
      if (socket.kind !== "jewel") continue;
      socketIndex++;
      const base = resolveJewelBase(dicts, socket.icon) ?? dicts.baseByCn.get(socket.name);
      if (!base || dicts.bases[base]?.type !== "Jewel") {
        warnings.push(`${slotName} 镶嵌珠宝「${socket.name}」无法识别基底`);
        continue;
      }
      const mods = translateMods(socket.mods);
      warnings.push(...mods.warnings);
      placed.push({
        id: nextItemId++,
        slotName: `${slotName} Jewel Socket ${socketIndex}`,
        text: [
          `Rarity: ${RARITY_LABEL[socket.rarity ?? "rare"] ?? "RARE"}`,
          socket.name,
          base,
          "Implicits: 0",
          ...mods.lines,
        ].join("\n"),
      });
    }
  }

  const jewelSockets: { itemId: number; nodeId: number }[] = [];
  const allocated = new Set(detail.tree.hashes ?? []);
  for (const jewel of detail.tree.jewels ?? []) {
    const index = parseJewelSocketIndex(jewel.socketName);
    if (index === null) {
      warnings.push(`珠宝插槽「${jewel.socketName}」无法解析，已跳过`);
      continue;
    }
    const nodeId = dicts.jewelSlots[index];
    if (nodeId === undefined) {
      warnings.push(`珠宝插槽「${jewel.socketName}」超出国服插槽表范围，已跳过`);
      continue;
    }
    if (allocated.size > 0 && !allocated.has(nodeId)) continue;
    const built = buildJewelItem(dicts, jewel);
    if (built === null) continue;
    warnings.push(...built.warnings);
    if (built.text.length === 0) continue;
    placed.push({ id: nextItemId, slotName: `Jewel ${nodeId}`, text: built.text });
    jewelSockets.push({ itemId: nextItemId, nodeId });
    nextItemId += 1;
  }

  const skillGroups: SkillGroupXml[] = [];
  for (const group of detail.skills) {
    const built = buildSkillGroup(dicts, group);
    if (built !== null) {
      skillGroups.push(built);
      warnings.push(...built.warnings);
    }
  }
  if (skillGroups.length === 0) {
    throw new CoreError(
      "UNSUPPORTED_OPERATION",
      "该角色快照没有可映射到 PoB2 的主动技能宝石，无法进行 DPS 模拟",
    );
  }
  warnings.push(
    "角色快照可能未记录技能启用/敌人状态和全部战斗配置；PoB2 使用可识别技能及默认条件，不能与官方面板直接等同。",
  );
  const resolvedMainIndex = selectMainSocketGroup(
    dicts,
    detail,
    skillGroups,
    options?.mainSkillOverride,
  );
  const mainSocketGroup = resolvedMainIndex + 1;

  const chosen = skillGroups[mainSocketGroup - 1] ?? skillGroups[0];
  if (chosen !== undefined && chosen.mainActiveName === null) {
    warnings.push("主技能组未能确定主输出技能，PoB2 可能取首个主动技能");
  }

  const equipmentJewelSlots = placed
    .filter((item) => item.slotName.includes(" Jewel Socket "))
    .map((item) => ({ name: item.slotName, active: false }));
  const itemSetSlots = [...ITEM_SET_SLOTS, ...equipmentJewelSlots].map((slot) => {
    const hit = placed.find((entry) => entry.slotName === slot.name);
    const id = hit?.id ?? 0;
    return `<Slot ${attr("itemId", id)} ${attr("itemPbURL", "")} ${attr("name", slot.name)}${
      slot.active ? ` ${attr("active", "true")}` : ""
    }/>`;
  });

  const itemsXml = placed
    .map((entry) => `<Item ${attr("id", entry.id)}>\n${xmlEscape(entry.text)}</Item>`)
    .join("\n");

  const hashList = [...allocated].sort((a, b) => a - b);

  const overrides = { str: [] as string[], dex: [] as string[], int: [] as string[] };
  for (const override of detail.tree.skillOverrides ?? []) {
    const text = override.stats.join(" ");
    if (/力量/.test(text)) overrides.str.push(String(override.nodeId));
    else if (/敏捷/.test(text)) overrides.dex.push(String(override.nodeId));
    else if (/智慧/.test(text)) overrides.int.push(String(override.nodeId));
  }
  const overrideXml =
    overrides.str.length + overrides.dex.length + overrides.int.length > 0
      ? [
          "<Overrides>",
          `<AttributeOverride ${attr("dexNodes", overrides.dex.join(","))} ${attr(
            "intNodes",
            overrides.int.join(","),
          )} ${attr("strNodes", overrides.str.join(","))}/>`,
          "</Overrides>",
        ].join("\n")
      : "";
  const socketsXml =
    jewelSockets.length > 0
      ? [
          "<Sockets>",
          ...jewelSockets.map(
            (socket) =>
              `<Socket ${attr("itemId", socket.itemId)} ${attr("nodeId", socket.nodeId)}/>`,
          ),
          "</Sockets>",
        ].join("\n")
      : "";

  const specAttrs = [
    attr("ascendClassId", cls.ascendClassId),
    attr("ascendancyInternalId", cls.ascendancyInternalId),
    attr("classId", cls.classInternalId),
    attr("classInternalId", cls.classInternalId),
    attr("masteryEffects", ""),
    attr("nodes", hashList.join(",")),
    attr("secondaryAscendClassId", "nil"),
    attr("treeVersion", POE2_TREE_VERSION),
  ].join(" ");

  const buildAttrs = [
    attr("ascendClassName", cls.ascendClassName ?? ""),
    attr("className", cls.className),
    attr("level", detail.level ?? 100),
    attr("mainSocketGroup", mainSocketGroup),
    attr("targetVersion", "0_1"),
    attr("viewMode", "TREE"),
  ].join(" ");

  const questStats = detail.tree.questStats ?? [];
  const q = questStats.join("\n");
  // ConfigTab defaults alone do not select the optional quest rewards.
  const questOptions: [string, string, boolean][] = [
    [
      "questAct 4Halls Of The DeadNgamahu's Test",
      "+5 to Strength",
      /(?:^|\n)\+5\s*(?:力量|to Strength)(?:\n|$)/i.test(q),
    ],
    [
      "questAct 4Halls Of The DeadNgamahu's Test",
      "+5% to Fire Resistance",
      /火焰抗性\s*\+(?:15|20)%|\+5%\s*to Fire Resistance/i.test(q),
    ],
    [
      "questAct 4Halls Of The DeadTasalio's Test",
      "+5 to Intelligence",
      /(?:^|\n)\+5\s*(?:智慧|to Intelligence)(?:\n|$)/i.test(q),
    ],
    [
      "questAct 4Halls Of The DeadTasalio's Test",
      "+5% to Cold Resistance",
      /冰霜抗性\s*\+(?:15|20)%|\+5%\s*to Cold Resistance/i.test(q),
    ],
    [
      "questAct 4Halls Of The DeadTawhoa's Test",
      "+5 to Dexterity",
      /(?:^|\n)\+5\s*(?:敏捷|to Dexterity)(?:\n|$)/i.test(q),
    ],
    [
      "questAct 4Halls Of The DeadTawhoa's Test",
      "+5% to Lightning Resistance",
      /闪电抗性\s*\+(?:15|20)%|\+5%\s*to Lightning Resistance/i.test(q),
    ],
    [
      "questInterlude 2QimahSeven Pillars",
      "+5% to all Elemental Resistances",
      /所有元素抗性\s*\+5%|\+5%\s*to all Elemental Resistances|(?:火焰抗性\s*\+20%.*冰霜抗性\s*\+20%.*闪电抗性\s*\+20%)/is.test(
        q,
      ),
    ],
    [
      "questInterlude 2QimahSeven Pillars",
      "3% increased Movement Speed",
      /移动速度提高\s*3%|3%\s*increased Movement Speed/i.test(q),
    ],
    [
      "questInterlude 2QimahSeven Pillars",
      "15% increased Global Armour, Evasion and Energy Shield",
      /全局护甲.*15%|15%\s*increased Global Armour/i.test(q),
    ],
    [
      "questInterlude 2QimahSeven Pillars",
      "20% increased Presence Area Of Effect",
      /在场.*范围.*20%|20%\s*increased Presence Area Of Effect/i.test(q),
    ],
    [
      "questInterlude 2QimahSeven Pillars",
      "12% increased Cooldown Recovery Rate",
      /冷却回复速度提高\s*12%|12%\s*increased Cooldown Recovery Rate/i.test(q),
    ],
    [
      "questInterlude 2QimahSeven Pillars",
      "+5 to all Attributes",
      /\+5\s*(?:全属性|to all Attributes)/i.test(q),
    ],
    [
      "questInterlude 2QimahSeven Pillars",
      "5% increased Experience Gain\n\t-5% to all Elemental Resistances\n\t3% reduced Movement Speed\n\t15% reduced Global Armour, Evasion and Energy Shield\n\t20% reduced Presence Area Of Effect\n\t12% reduced Cooldown Recovery Rate\n\t5% reduced Attributes",
      /经验值获取提高\s*5%|5%\s*increased Experience Gain/i.test(q),
    ],
    [
      "questAct 4Eye of HinekoraTribal Medicine",
      "30% increased Global Armour, Evasion and Energy Shield",
      /全局护甲.*30%|30%\s*increased Global Armour/i.test(q),
    ],
    [
      "questAct 4Eye of HinekoraTribal Medicine",
      "+15% of Armour also applies to Elemental Damage\n\tGain Deflection Rating equal to 12% of Evasion Rating\n\t12% faster start of Energy Shield Recharge",
      /15%\s*的?护甲同样作用于元素伤害|Deflection Rating equal to 12%/i.test(q),
    ],
    [
      "questAct 4Abandoned PrisonGoddess of Justice",
      "30% increased Life Recovery from Flasks",
      /药剂的?生命回复提高\s*30%|30%\s*increased Life Recovery from Flasks/i.test(q),
    ],
    [
      "questAct 4Abandoned PrisonGoddess of Justice",
      "30% increased Mana Recovery from Flasks",
      /药剂的?魔力回复提高\s*30%|30%\s*increased Mana Recovery from Flasks/i.test(q),
    ],
    [
      "questAct 3Venom CryptsVenom Draught",
      "25% increased Stun Threshold",
      /(?:晕眩|眩晕)阈值提高\s*25%|25%\s*increased Stun Threshold/i.test(q),
    ],
    [
      "questAct 3Venom CryptsVenom Draught",
      "30% increased Elemental Ailment Threshold",
      /元素异常状态阈值提高\s*30%|30%\s*increased Elemental Ailment Threshold/i.test(q),
    ],
    [
      "questAct 3Venom CryptsVenom Draught",
      "25% increased Mana Regeneration Rate",
      /魔力(?:回复|再生)速度提高\s*25%|25%\s*increased Mana Regeneration Rate/i.test(q),
    ],
    [
      "questAct 2Valley of the TitansMedallion",
      "30% increased Charm Effect Duration\n\t+1 Charm Slot",
      /咒符效果(?:的)?持续时间提高\s*30%|30%\s*increased Charm Effect Duration/i.test(q),
    ],
    [
      "questAct 2Valley of the TitansMedallion",
      "30% increased Charm Charges Gained\n\t+1 Charm Slot",
      /获得的?咒符充能提高\s*30%|30%\s*increased Charm Charges Gained/i.test(q),
    ],
  ];
  const seenQuestInputs = new Set<string>();
  const configLines = questOptions
    .filter(([name, , selected]) => {
      if (!selected || seenQuestInputs.has(name)) return false;
      seenQuestInputs.add(name);
      return true;
    })
    .map(
      ([name, value]) =>
        `<Input ${attr("name", name)} string="${xmlEscape(value).replaceAll("\n", "&#10;").replaceAll("\t", "&#9;")}"/>`,
    );
  const brokenFaceMatch =
    /(?:^|\n)\s*(\d+)\s*(?:个\s*)?(?:Broken Boss Faces?|毁面首领)\s*(?:\n|$)/i.exec(q);
  if (brokenFaceMatch?.[1] !== undefined) {
    configLines.push(`<Input name="configBossFaceBroken" number="${brokenFaceMatch[1]}"/>`);
  }
  const configXml = configLines.join("\n");
  const firstWeaponSet = placed.some(
    (item) => item.slotName === "Weapon 1" || item.slotName === "Weapon 2",
  );
  const secondWeaponSet = placed.some(
    (item) => item.slotName === "Weapon 1 Swap" || item.slotName === "Weapon 2 Swap",
  );
  const activeWeaponSet = !firstWeaponSet && secondWeaponSet ? 2 : 1;
  const useSecondWeaponSet = String(activeWeaponSet === 2);
  if (firstWeaponSet && secondWeaponSet)
    warnings.push("快照包含双武器组，未提供当前活动组；默认使用第一组，保留第二组装备。");
  const minionXml = skillGroups
    .flatMap((group) => group.minions)
    .map((m) => `<${m.type} ${attr("id", m.id)}/>`)
    .join("");
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<PathOfBuilding2>",
    minionXml ? `<Build ${buildAttrs}>${minionXml}</Build>` : `<Build ${buildAttrs}/>`,
    `<Items ${attr("activeItemSet", 1)} ${attr("showStatDifferences", "true")} ${attr(
      "useSecondWeaponSet",
      useSecondWeaponSet,
    )}>`,
    itemsXml,
    `<ItemSet ${attr("id", 1)} ${attr("title", "Default")} ${attr("useSecondWeaponSet", useSecondWeaponSet)}>`,
    ...itemSetSlots,
    "</ItemSet>",
    "</Items>",
    `<Skills ${attr("activeSkillSet", 1)} ${attr("defaultGemLevel", "normalMaximum")} ${attr(
      "defaultGemQuality",
      "0",
    )} ${attr("defaultGemQualityMaximum", "20")}>`,
    `<SkillSet ${attr("id", 1)}>`,
    ...skillGroups.map((group) => renderSkillGroupElement(group)),
    "</SkillSet>",
    "</Skills>",
    `<Tree ${attr("activeSpec", 1)}>`,
    `<Spec ${specAttrs}>`,
    socketsXml,
    overrideXml,
    "</Spec>",
    "</Tree>",
    `<Config activeConfigSet="1"><ConfigSet id="1" title="Default">${configXml}</ConfigSet></Config>`,
    `<TreeView ${attr("searchStr", "")} ${attr("showStatDifferences", "true")} ${attr(
      "zoomLevel",
      3,
    )} ${attr("zoomX", 0)} ${attr("zoomY", 0)}/>`,
    "</PathOfBuilding2>",
  ]
    .filter((line) => line.length > 0)
    .join("\n");

  const uniqueWarnings = [...new Set(warnings)];
  return { xml, warnings: uniqueWarnings, activeWeaponSet };
}
