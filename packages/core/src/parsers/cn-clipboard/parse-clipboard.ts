import type {
  GemDetail,
  ItemKind,
  ItemRarity,
  ItemRequirements,
  ModKind,
  ParsedItem,
  ParsedMod,
  WaystoneDetail,
} from "@poe2-copilot/contracts";
import { ClipboardParseError } from "../../errors.js";
import {
  compact,
  extractUnsignedInt,
  firstIntAfter,
  looksLikeModLine,
  splitLines,
} from "../../util/text.js";
import { computeDangerScore, matchDangerTags } from "./waystone-danger.js";

const RARITY_LABELS: Readonly<Record<string, ItemRarity>> = {
  普通: "normal",
  魔法: "magic",
  稀有: "rare",
  暗金: "unique",
  传奇: "unique",
  通货: "currency",
  宝石: "gem",
  技能宝石: "gem",
  换界石: "waystone",
  地图: "waystone",
};

const PROPERTY_KEY = new RegExp(
  "^(物品类别|稀有度|质量|物品等级|需求|插槽|符文|灵魂核心|精魂|品质|等级|标签|物品数量|物品稀有度|怪物群大小|怪物效果|地图等级|怪物等级|地图阶位|地图阶级|攻击速度|物理伤害|暴击几率|护甲|闪避值|能量护盾|保留|持续时间|范围|充能)" +
    "\\s*[:：]",
);

const MOD_SUFFIXES: ReadonlyArray<readonly [RegExp, ModKind]> = [
  [/\s*[（(]implicit[)）]\s*$/i, "implicit"],
  [/\s*[（(](?:基底|隐式)[)）]\s*$/, "implicit"],
  [/\s*[（(]enchant[)）]\s*$/i, "enchant"],
  [/\s*[（(](?:附魔|已附魔|符文|rune)[)）]\s*$/i, "enchant"],
  [/\s*[（(]crafted[)）]\s*$/i, "crafted"],
  [/\s*[（(](?:工艺|已工艺)[)）]\s*$/, "crafted"],
  [/\s*[（(]fractured[)）]\s*$/i, "fractured"],
  [/\s*[（(](?:破裂|已破裂)[)）]\s*$/, "fractured"],
];

const REQUIREMENT_SECTION_LINE = /^(需求|等级|力量|敏捷|智慧)\s*[:：]?/;

/** 真实国服文本里「需求」是独立分段：需求: \n 等级: 78 \n 力量: 110；整段归入 requirements。 */
function isRequirementSection(section: readonly string[]): boolean {
  if (section.length === 0) return false;
  const compacted = section.map((line) => compact(line));
  return (
    compacted.some((line) => line.startsWith("需求:") || line.startsWith("需求：")) &&
    compacted.every((line) => REQUIREMENT_SECTION_LINE.test(line))
  );
}

function splitSections(text: string): string[][] {
  const sections: string[][] = [];
  let current: string[] = [];
  for (const line of splitLines(text)) {
    if (/^-{4,}$/.test(line)) {
      if (current.length > 0) sections.push(current);
      current = [];
      continue;
    }
    if (line.length > 0) current.push(line);
  }
  if (current.length > 0) sections.push(current);
  return sections;
}

interface HeaderInfo {
  itemClass: string | null;
  rarityLabel: string | null;
  rarity: ItemRarity;
  name: string;
  secondLine: string | null;
}

function parseHeader(header: readonly string[]): HeaderInfo {
  let itemClass: string | null = null;
  let rarityLabel: string | null = null;
  const rest: string[] = [];
  for (const line of header) {
    const classMatch = /^物品类别\s*[:：]\s*(.+)$/.exec(line);
    if (classMatch?.[1] !== undefined) {
      itemClass = classMatch[1].trim();
      continue;
    }
    const rarityMatch = /^稀有度[:：](.+)$/.exec(compact(line));
    if (rarityMatch?.[1] !== undefined) {
      rarityLabel = rarityMatch[1].trim();
      continue;
    }
    rest.push(line);
  }
  const name = rest[0]?.trim() ?? "";
  if (name.length === 0) {
    throw new ClipboardParseError("剪贴板文本缺少物品名称，无法识别为 PoE 2 物品文本");
  }
  const rarity = rarityLabel === null ? "unknown" : (RARITY_LABELS[rarityLabel] ?? "unknown");
  return {
    itemClass,
    rarityLabel,
    rarity,
    name,
    secondLine: rest[1]?.trim() ?? null,
  };
}

function detectKind(header: HeaderInfo): ItemKind {
  const { itemClass, rarity, name, secondLine } = header;
  if (
    itemClass?.includes("换界石") ||
    itemClass?.includes("地图") ||
    name.includes("换界石") ||
    (secondLine?.includes("换界石") ?? false)
  ) {
    return "waystone";
  }
  if (rarity === "gem" || (itemClass?.includes("宝石") ?? false)) return "gem";
  if (rarity === "currency" || (itemClass?.includes("通货") ?? false)) return "currency";
  if (rarity === "normal" || rarity === "magic" || rarity === "rare" || rarity === "unique") {
    return "equipment";
  }
  return "unknown";
}

interface Accumulator {
  itemLevel: number | null;
  quality: number | null;
  requirementText: string;
  sockets: string[];
  runes: string[];
  soulCores: string[];
  corrupted: boolean;
  waystoneProps: {
    monsterLevel: number | null;
    itemQuantity: number | null;
    itemRarity: number | null;
    packSize: number | null;
    monsterEffectiveness: number | null;
    tierFromProp: number | null;
    tierLabelFromProp: string | null;
  };
  gemLevel: number | null;
  gemQuality: number | null;
}

function absorbPropertyLine(line: string, acc: Accumulator): boolean {
  if (!PROPERTY_KEY.test(line) && !/^已(腐化|污染)$/.test(line)) return false;
  const subject = compact(line);
  if (subject.startsWith("物品等级:")) acc.itemLevel = extractUnsignedInt(subject) ?? acc.itemLevel;
  else if (subject.startsWith("质量:")) acc.quality = extractUnsignedInt(subject) ?? acc.quality;
  else if (subject.startsWith("需求:")) acc.requirementText += ` ${subject}`;
  else if (subject.startsWith("插槽:")) {
    const socketValue = line.replace(/^[^:：]*[:：]\s*/, "");
    for (const token of socketValue.split(/[\s,，、]+/)) {
      if (token.length > 0) acc.sockets.push(token);
    }
  } else if (subject.startsWith("符文:")) {
    for (const part of subject.slice(3).split(/[,，、]/)) {
      const name = part.replace(/[（(].*$/, "").trim();
      if (name.length > 0) acc.runes.push(name);
    }
  } else if (subject.startsWith("灵魂核心:")) {
    for (const part of subject.slice(5).split(/[,，、]/)) {
      const name = part.replace(/[（(].*$/, "").trim();
      if (name.length > 0) acc.soulCores.push(name);
    }
  } else if (subject.includes("腐化") || subject.includes("污染")) acc.corrupted = true;
  else if (subject.startsWith("物品数量:") || subject.startsWith("掉落数量:")) {
    acc.waystoneProps.itemQuantity = extractUnsignedInt(subject);
  } else if (subject.startsWith("物品稀有度:")) {
    acc.waystoneProps.itemRarity = extractUnsignedInt(subject);
  } else if (subject.startsWith("怪物群大小:")) {
    acc.waystoneProps.packSize = extractUnsignedInt(subject);
  } else if (subject.startsWith("怪物效果:")) {
    acc.waystoneProps.monsterEffectiveness = extractUnsignedInt(subject);
  } else if (subject.startsWith("怪物等级:") || subject.startsWith("地图等级:")) {
    acc.waystoneProps.monsterLevel = extractUnsignedInt(subject);
  } else if (subject.startsWith("地图阶位:") || subject.startsWith("地图阶级:")) {
    acc.waystoneProps.tierFromProp = extractUnsignedInt(subject);
    acc.waystoneProps.tierLabelFromProp = subject;
  } else if (subject.startsWith("等级:")) acc.gemLevel = extractUnsignedInt(subject);
  else if (subject.startsWith("品质:")) acc.gemQuality = extractUnsignedInt(subject);
  return true;
}

function cleanModLine(line: string): { text: string; kind: ModKind | null } {
  for (const [suffix, kind] of MOD_SUFFIXES) {
    if (suffix.test(line)) return { text: line.replace(suffix, "").trim(), kind };
  }
  return { text: line, kind: null };
}

function parseRequirements(requirementText: string): ItemRequirements | null {
  if (requirementText.trim().length === 0) return null;
  const level = firstIntAfter(requirementText, ["等级"]);
  const strength = firstIntAfter(requirementText, ["力量"]);
  const dexterity = firstIntAfter(requirementText, ["敏捷"]);
  const intelligence = firstIntAfter(requirementText, ["智慧"]);
  if (level === null && strength === null && dexterity === null && intelligence === null) {
    return null;
  }
  return { level, strength, dexterity, intelligence };
}

function parseTier(text: string): { tier: number | null; tierLabel: string | null } {
  for (const pattern of [/阶位\s*(\d{1,2})/, /阶级\s*(\d{1,2})/, /\bT(\d{1,2})\b/]) {
    const match = pattern.exec(text);
    if (match?.[1] !== undefined) {
      const tier = Number.parseInt(match[1], 10);
      if (tier >= 1 && tier <= 16) return { tier, tierLabel: `T${tier}` };
    }
  }
  return { tier: null, tierLabel: null };
}

/**
 * 解析国服《流放之路 2》客户端 Ctrl+C 复制的物品 / 换界石 / 宝石文本。
 * 输入不是 PoE 2 物品文本时抛出 ClipboardParseError（CLIPBOARD_NOT_POE2_ITEM）。
 */
export function parseCnClipboardText(rawText: string): ParsedItem {
  const normalized = rawText.replace(/^\uFEFF/, "").trim();
  if (normalized.length < 10) {
    throw new ClipboardParseError("剪贴板文本过短，无法识别为 PoE 2 物品文本");
  }
  const sections = splitSections(normalized);
  const header = sections[0];
  if (header === undefined) {
    throw new ClipboardParseError("剪贴板文本为空，无法识别为 PoE 2 物品文本");
  }
  const headerInfo = parseHeader(header);
  if (headerInfo.rarityLabel === null) {
    throw new ClipboardParseError(
      "未找到『稀 有 度』字段，这不是 PoE 2 游戏内 Ctrl+C 复制的物品文本",
    );
  }
  const kind = detectKind(headerInfo);

  const acc: Accumulator = {
    itemLevel: null,
    quality: null,
    requirementText: "",
    sockets: [],
    runes: [],
    soulCores: [],
    corrupted: false,
    waystoneProps: {
      monsterLevel: null,
      itemQuantity: null,
      itemRarity: null,
      packSize: null,
      monsterEffectiveness: null,
      tierFromProp: null,
      tierLabelFromProp: null,
    },
    gemLevel: null,
    gemQuality: null,
  };

  const modSections: { lines: { text: string; kind: ModKind | null }[]; kind: ModKind | null }[] =
    [];
  const flavourLines: string[] = [];

  for (const section of sections.slice(1)) {
    if (isRequirementSection(section)) {
      for (const line of section) acc.requirementText += ` ${compact(line)}`;
      continue;
    }
    const propLines: string[] = [];
    const otherLines: string[] = [];
    for (const line of section) {
      if (absorbPropertyLine(line, acc)) propLines.push(line);
      else otherLines.push(line);
    }
    if (otherLines.length === 0) continue;
    const isFlavour =
      headerInfo.rarity === "unique" &&
      otherLines.every((line) => !looksLikeModLine(line) && !line.includes(":"));
    if (isFlavour) {
      flavourLines.push(...otherLines);
      continue;
    }
    const cleaned = otherLines.map(cleanModLine);
    const kinds = cleaned
      .map((entry) => entry.kind)
      .filter((kind): kind is ModKind => kind !== null);
    const sectionKind =
      kinds.length > 0 && kinds.every((kind) => kind === kinds[0]) ? kinds[0] : null;
    modSections.push({ lines: cleaned, kind: sectionKind ?? null });
  }

  const implicitMods: ParsedMod[] = [];
  const explicitMods: ParsedMod[] = [];
  const firstSectionIsImplicit = kind === "equipment" && modSections.length >= 2;
  modSections.forEach((section, index) => {
    const isImplicit =
      section.kind === "implicit" ||
      (section.kind === null && firstSectionIsImplicit && index === 0);
    const target = isImplicit ? implicitMods : explicitMods;
    for (const entry of section.lines) {
      if (entry.text.length === 0) continue;
      const kind = entry.kind ?? section.kind ?? (isImplicit ? "implicit" : "explicit");
      const bucket = kind === "implicit" ? implicitMods : target;
      bucket.push({ text: entry.text, kind });
    }
  });

  let waystone: WaystoneDetail | null = null;
  if (kind === "waystone") {
    const modLines = explicitMods.map((mod) => mod.text);
    const tierSource = [
      headerInfo.secondLine ?? "",
      headerInfo.name,
      acc.waystoneProps.tierLabelFromProp ?? "",
    ].join(" ");
    const fromText = parseTier(tierSource);
    const tier = fromText.tier ?? acc.waystoneProps.tierFromProp;
    const dangerTags = matchDangerTags(modLines);
    waystone = {
      tier,
      tierLabel: fromText.tierLabel ?? (tier === null ? null : `T${tier}`),
      monsterLevel: acc.waystoneProps.monsterLevel,
      itemQuantity: acc.waystoneProps.itemQuantity,
      itemRarity: acc.waystoneProps.itemRarity,
      packSize: acc.waystoneProps.packSize,
      monsterEffectiveness: acc.waystoneProps.monsterEffectiveness,
      mods: explicitMods,
      dangerTags,
      dangerScore: computeDangerScore(dangerTags),
    };
  }

  let gem: GemDetail | null = null;
  if (kind === "gem") {
    const tagLine = headerInfo.secondLine ?? "";
    const tags = tagLine
      .split(/[,，、]/)
      .map((tag) => tag.trim())
      .filter((tag) => tag.length > 0);
    gem = {
      level: acc.gemLevel,
      quality: acc.gemQuality ?? acc.quality,
      tags,
      support: headerInfo.itemClass?.includes("辅助") ?? false,
    };
  }

  return {
    rawText: normalized,
    realm: "cn",
    kind,
    itemClass: headerInfo.itemClass,
    name: headerInfo.name,
    baseType: kind === "gem" ? null : headerInfo.secondLine,
    rarity: headerInfo.rarity,
    itemLevel: acc.itemLevel,
    quality: acc.quality,
    requirements: parseRequirements(acc.requirementText),
    sockets: acc.sockets,
    runes: acc.runes,
    soulCores: acc.soulCores,
    corrupted: acc.corrupted,
    implicitMods,
    explicitMods,
    flavourText: flavourLines.length > 0 ? flavourLines.join("\n") : null,
    waystone,
    gem,
  };
}
