/**
 * PoE2 英文（国际服 PoB2 / poe.ninja）→ 国服简体中文全量展示词库与图标映射。
 */
import classesData from "../data/dict/classes.json" with { type: "json" };
import gemsData from "../data/dict/gems.json" with { type: "json" };
import iconsData from "../data/dict/icons.json" with { type: "json" };
import itemsData from "../data/dict/items.json" with { type: "json" };
import modsData from "../data/dict/mods.json" with { type: "json" };

const CLASS_MAP: Readonly<Record<string, string>> = {
  ...classesData.classes,
  ...classesData.ascendancies,
};

const GEM_MAP: Readonly<Record<string, string>> = gemsData.gems;
const BASE_TYPE_MAP: Readonly<Record<string, string>> = itemsData.bases;
const UNIQUE_MAP: Readonly<Record<string, string>> = itemsData.uniques;
const PREFIX_MAP: Readonly<Record<string, string>> = itemsData.prefixes ?? {};
const SUFFIX_MAP: Readonly<Record<string, string>> = itemsData.suffixes ?? {};
const BASE_ICON_MAP: Readonly<Record<string, string>> = iconsData.bases;
const UNIQUE_ICON_MAP: Readonly<Record<string, string>> = iconsData.uniques;
const GEM_ICON_MAP: Readonly<Record<string, string>> = iconsData.gems;

const BASE_KEYS_BY_LEN: readonly string[] = Object.keys(BASE_TYPE_MAP).sort(
  (a, b) => b.length - a.length,
);
const ICON_BASE_KEYS: readonly string[] = Object.keys(BASE_ICON_MAP).sort(
  (a, b) => b.length - a.length,
);

const COMPILED_MOD_RULES: ReadonlyArray<readonly [RegExp, string]> = modsData.rules.flatMap(
  ([pattern, replacement]) =>
    pattern !== undefined && replacement !== undefined
      ? ([[new RegExp(pattern, "i"), replacement]] as const)
      : [],
);

const ROMAN_SUFFIX_RE = /^(.+?)\s+(I|II|III|IV|V)$/;
const HAS_CJK_RE = /[\u4e00-\u9fff]/;

function extractMatchedBase(text: string): string | null {
  for (const key of BASE_KEYS_BY_LEN) {
    if (key.length < 4) continue;
    const idx = text.indexOf(key);
    if (idx === -1) continue;
    const beforeOk = idx === 0 || text[idx - 1] === " ";
    const afterIdx = idx + key.length;
    const afterOk = afterIdx === text.length || text[afterIdx] === " ";
    if (beforeOk && afterOk) return key;
  }
  return null;
}

function lookupFallbackCategoryIcon(text: string): string | null {
  const lower = text.toLowerCase();
  const categoryHints: readonly (readonly [string, string])[] = [
    ["life flask", "Life Flask"],
    ["mana flask", "Mana Flask"],
    ["charm", "Charm"],
    ["ring", "Ring"],
    ["amulet", "Amulet"],
    ["belt", "Belt"],
    ["spear", "Spear"],
    ["sceptre", "Sceptre"],
    ["talisman", "Talisman"],
    ["club", "Club"],
    ["shield", "Shield"],
    ["helmet", "Helm"],
    ["greathelm", "Helm"],
    ["tiara", "Tiara"],
    ["cuirass", "Cuirass"],
    ["armour", "Armour"],
    ["mitts", "Mitts"],
    ["gloves", "Gloves"],
    ["greaves", "Greaves"],
    ["boots", "Boots"],
    ["emerald", "Emerald"],
    ["sapphire", "Sapphire"],
    ["ruby", "Ruby"],
    ["diamond", "Diamond"],
  ];
  for (const [needle, suffix] of categoryHints) {
    if (!lower.includes(needle)) continue;
    const found = ICON_BASE_KEYS.find((k) => k.toLowerCase().includes(suffix.toLowerCase()));
    if (found !== undefined) return BASE_ICON_MAP[found] ?? null;
  }
  return null;
}

export function translateClass(name: string | null | undefined): string {
  if (name === null || name === undefined || name.length === 0 || name === "None") return "";
  return CLASS_MAP[name] ?? name;
}

export function translateGem(name: string): string {
  if (HAS_CJK_RE.test(name)) return name;
  const direct = GEM_MAP[name];
  if (direct !== undefined) return direct;
  const match = ROMAN_SUFFIX_RE.exec(name);
  if (match?.[1] !== undefined && match[2] !== undefined) {
    const baseCn = GEM_MAP[match[1]];
    if (baseCn !== undefined) return `${baseCn} ${match[2]}`;
  }
  return name;
}

export function translateBaseType(baseType: string | null): string | null {
  if (baseType === null || HAS_CJK_RE.test(baseType)) return baseType;
  return BASE_TYPE_MAP[baseType] ?? baseType;
}

export function translateItemName(name: string, rarity?: string): string {
  if (name.length === 0 || HAS_CJK_RE.test(name)) return name;
  if (rarity === "unique" || UNIQUE_MAP[name] !== undefined) {
    return UNIQUE_MAP[name] ?? name;
  }
  if (BASE_TYPE_MAP[name] !== undefined) {
    return BASE_TYPE_MAP[name];
  }
  // 魔法装备 / 魔法药剂：拆出 BaseType + 可选前缀 / "of (the) X" 后缀
  const matchedBase = extractMatchedBase(name);
  if (matchedBase !== null) {
    const baseCn = BASE_TYPE_MAP[matchedBase] ?? matchedBase;
    const idx = name.indexOf(matchedBase);
    const rawPrefix = name.slice(0, idx).trim();
    const rawSuffix = name.slice(idx + matchedBase.length).trim();
    const prefixCn = rawPrefix.length > 0 ? PREFIX_MAP[rawPrefix] : undefined;
    const suffixKey = rawSuffix.replace(/^of\s+(?:the\s+)?/i, "").trim();
    const suffixCn = suffixKey.length > 0 ? SUFFIX_MAP[suffixKey] : undefined;
    const parts: string[] = [];
    if (prefixCn !== undefined) parts.push(prefixCn);
    parts.push(baseCn);
    if (suffixCn !== undefined) parts.push(`之${suffixCn}`);
    if (parts.length > 1 || (rawPrefix.length === 0 && rawSuffix.length === 0)) {
      return parts.join(" ");
    }
    return baseCn;
  }
  return name;
}

export function lookupItemIcon(
  name: string,
  baseType: string | null,
  rarity?: string,
): string | null {
  if (rarity === "unique" && UNIQUE_ICON_MAP[name] !== undefined) {
    return UNIQUE_ICON_MAP[name];
  }
  if (UNIQUE_ICON_MAP[name] !== undefined) {
    return UNIQUE_ICON_MAP[name];
  }
  if (baseType !== null && BASE_ICON_MAP[baseType] !== undefined) {
    return BASE_ICON_MAP[baseType];
  }
  if (BASE_ICON_MAP[name] !== undefined) {
    return BASE_ICON_MAP[name];
  }
  const matchedBase = extractMatchedBase(name);
  if (matchedBase !== null && BASE_ICON_MAP[matchedBase] !== undefined) {
    return BASE_ICON_MAP[matchedBase];
  }
  return lookupFallbackCategoryIcon(baseType ?? name);
}

export function lookupGemIcon(name: string): string | null {
  if (GEM_ICON_MAP[name] !== undefined) return GEM_ICON_MAP[name];
  const match = ROMAN_SUFFIX_RE.exec(name);
  if (match?.[1] !== undefined && GEM_ICON_MAP[match[1]] !== undefined) {
    return GEM_ICON_MAP[match[1]] ?? null;
  }
  return null;
}

export function translateModLine(mod: string): string {
  let text = mod.trim();
  if (text.length === 0 || HAS_CJK_RE.test(text)) return mod;
  let prefix = "";
  while (/^\{[^}]+\}/.test(text)) {
    if (/^\{rune\}/i.test(text)) {
      prefix += "[符文] ";
    } else if (/^\{crafted\}/i.test(text)) {
      prefix += "[工艺] ";
    }
    text = text.replace(/^\{[^}]+\}/, "").trim();
  }
  if (/^Bonded:\s*/i.test(text)) {
    prefix += "连结：";
    text = text.replace(/^Bonded:\s*/i, "").trim();
  }
  for (const [pattern, replacement] of COMPILED_MOD_RULES) {
    if (pattern.test(text)) {
      return `${prefix}${text.replace(pattern, replacement)}`;
    }
  }
  return `${prefix}${text}`;
}
