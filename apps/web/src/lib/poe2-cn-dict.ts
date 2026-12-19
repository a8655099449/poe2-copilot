/**
 * PoE2 英文（国际服 PoB2 / poe.ninja）→ 国服简体中文全量展示词库与图标映射。
 */
import type { TreeJewel } from "@poe2-copilot/contracts";
import classesData from "../data/dict/classes.json" with { type: "json" };
import gemsData from "../data/dict/gems.json" with { type: "json" };
import iconsData from "../data/dict/icons.json" with { type: "json" };
import itemsData from "../data/dict/items.json" with { type: "json" };
import { findMageLegacy } from "./mages-legacy.js";
import { initialModsDict, type ModsDictPayload } from "./mods-dict-seed.js";

const CLASS_MAP: Readonly<Record<string, string>> = {
  ...classesData.classes,
  ...classesData.ascendancies,
};

const GEM_MAP: Readonly<Record<string, string>> = gemsData.gems;
const BASE_TYPE_MAP: Readonly<Record<string, string>> = itemsData.bases;
const UNIQUE_MAP: Readonly<Record<string, string>> = itemsData.uniques;
const BASE_ALIASES: Readonly<Record<string, string>> = itemsData.baseAliases;
const UNIQUE_ALIASES: Readonly<Record<string, string>> = itemsData.uniqueAliases;
const PREFIX_MAP: Readonly<Record<string, string>> = itemsData.prefixes ?? {};
const SUFFIX_MAP: Readonly<Record<string, string>> = itemsData.suffixes ?? {};
const BASE_ICON_MAP: Readonly<Record<string, string>> = iconsData.bases;
const UNIQUE_ICON_MAP: Readonly<Record<string, string>> = iconsData.uniques;
const GEM_ICON_MAP: Readonly<Record<string, string>> = iconsData.gems;

const HAS_CJK_RE = /[\u4e00-\u9fff]/;
const ROMAN_SUFFIX_RE = /^(.+?)\s+(I|II|III|IV|V)$/;

const BASE_KEYS_BY_LEN: readonly string[] = Object.keys(BASE_TYPE_MAP).sort(
  (a, b) => b.length - a.length,
);
const ICON_BASE_KEYS: readonly string[] = Object.keys(BASE_ICON_MAP).sort(
  (a, b) => b.length - a.length,
);

/** 中文显示名 → 英文标准 Key，供中文名称反查原版图标使用。 */
function buildReverseIndex(source: Readonly<Record<string, string>>): Map<string, string> {
  const result = new Map<string, string>();
  for (const [english, chinese] of Object.entries(source)) {
    if (typeof chinese !== "string" || chinese.length === 0 || !HAS_CJK_RE.test(chinese)) continue;
    if (!result.has(chinese)) result.set(chinese, english);
  }
  return result;
}

const CN_TO_BASE_KEYS: ReadonlyMap<string, string> = new Map([
  ...buildReverseIndex(BASE_TYPE_MAP),
  ...Object.entries(BASE_ALIASES),
]);
const CN_TO_UNIQUE_KEYS: ReadonlyMap<string, string> = new Map([
  ...buildReverseIndex(UNIQUE_MAP),
  ...Object.entries(UNIQUE_ALIASES),
]);
const CN_TO_GEM_KEYS: ReadonlyMap<string, string> = new Map([
  ...buildReverseIndex(GEM_MAP),
  ...Object.entries(gemsData.aliases),
]);
const CN_TO_CLASS_KEYS = new Map([
  ...buildReverseIndex(CLASS_MAP),
  ...Object.entries(classesData.classAliases),
  ...Object.entries(classesData.ascendancyAliases),
  ["武僧", "Monk"],
]);

function keysByLength(index: ReadonlyMap<string, string>): readonly string[] {
  return [...index.keys()].sort((a, b) => b.length - a.length);
}

const CN_BASE_KEYS_BY_LEN: readonly string[] = keysByLength(CN_TO_BASE_KEYS);
const CN_UNIQUE_KEYS_BY_LEN: readonly string[] = keysByLength(CN_TO_UNIQUE_KEYS);
const CN_GEM_KEYS_BY_LEN: readonly string[] = keysByLength(CN_TO_GEM_KEYS);

type CompiledModPair = readonly [RegExp, string];

function compileCnTradeRules(
  entries: ReadonlyArray<readonly [string, string]>,
): ReadonlyArray<CompiledModPair> {
  return entries.flatMap(([en, cn]) =>
    en && cn
      ? [
          [
            new RegExp(
              `^${en
                .split("#")
                .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
                .join("([+-]?\\d+(?:\\.\\d+)?)")}$`,
              "i",
            ),
            cn.replace("#", "$1"),
          ] as const,
        ]
      : [],
  );
}

function compileRegexRules(
  entries: ReadonlyArray<readonly [string, string]>,
): ReadonlyArray<CompiledModPair> {
  return entries.flatMap(([pattern, replacement]) =>
    pattern !== undefined && replacement !== undefined
      ? ([[new RegExp(pattern, "i"), replacement]] as const)
      : [],
  );
}

let cnTradeModRules: ReadonlyArray<CompiledModPair> =
  initialModsDict !== null ? compileCnTradeRules(initialModsDict.cnTradeRules) : [];
let compiledModRules: ReadonlyArray<CompiledModPair> =
  initialModsDict !== null ? compileRegexRules(initialModsDict.rules) : [];
let modsDictLoaded = initialModsDict !== null;
let modsDictPromise: Promise<boolean> | null = null;
const modsDictListeners = new Set<() => void>();

function applyModsDictPayload(payload: ModsDictPayload): void {
  cnTradeModRules = compileCnTradeRules(payload.cnTradeRules ?? []);
  compiledModRules = compileRegexRules(payload.rules ?? []);
  modsDictLoaded = true;
  for (const listener of modsDictListeners) listener();
}

export function isCnModsDictLoaded(): boolean {
  return modsDictLoaded;
}

export function subscribeCnModsDict(listener: () => void): () => void {
  modsDictListeners.add(listener);
  return () => {
    modsDictListeners.delete(listener);
  };
}

/** 浏览器端按需异步拉取国服词缀翻译字典（/locales/mods-cn.json），加载完成后通知界面刷新。 */
export function ensureCnModsDictLoaded(): Promise<boolean> {
  if (modsDictLoaded) return Promise.resolve(true);
  if (typeof fetch !== "function") return Promise.resolve(false);
  modsDictPromise ??= fetch("/locales/mods-cn.json")
    .then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = (await response.json()) as ModsDictPayload;
      applyModsDictPayload(payload);
      return true;
    })
    .catch(() => {
      modsDictPromise = null;
      return false;
    });
  return modsDictPromise;
}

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

/** 从带前后缀的中文装备名中提取最长的中文基底/暗金名。 */
function extractCnKey(text: string, keys: readonly string[]): string | null {
  for (const key of keys) {
    if (key.length < 3) continue;
    if (text.includes(key)) return key;
  }
  return null;
}

function iconForEnglishBase(english: string | undefined): string | null {
  if (english === undefined) return null;
  return BASE_ICON_MAP[english] ?? null;
}

function iconForEnglishUnique(english: string | undefined): string | null {
  if (english === undefined) return null;
  return UNIQUE_ICON_MAP[english] ?? null;
}

/** 将任意装备/词缀关键词与槽位映射到 `icons.json` 中真实存在的代表基底图标。 */
const CATEGORY_ICON_FALLBACKS: ReadonlyArray<readonly [RegExp, string]> = [
  [/life\s*flask|生命药剂|血瓶/i, "Ultimate Life Flask"],
  [/mana\s*flask|魔力药剂|蓝瓶/i, "Gargantuan Mana Flask"],
  [/charm|咒符/i, "Golden Charm"],
  [/time-lost|失落/i, "Time-Lost Emerald"],
  [/diamond|钻石/i, "Diamond"],
  [/emerald|sapphire|ruby|jewel|翠绿|钴蓝|红玉|珠宝/i, "Emerald"],
  [/ring|戒指|宝戒|指环/i, "Unset Ring"],
  [/amulet|项链|颈符|护身符/i, "Bloodstone Amulet"],
  [/belt|sash|腰带/i, "Heavy Belt"],
  [/spear|fork|pike|lance|glaive|长矛|尖叉/i, "Soaring Spear"],
  [
    /sceptre|talisman|club|mace|wand|staff|quarterstaff|focus|shield|buckler|quiver|bow|crossbow|sword|axe|claw|权杖|节杖|法杖|细杖|魔符|法器|大锤|单手剑|双手剑|弓|弩|盾|箭袋|爪/i,
    "Shrine Sceptre",
  ],
  [/helm|greathelm|tiara|crown|hood|mask|cap|circlet|头盔|头冠|冠冕|兜帽|面具/i, "Ancestral Tiara"],
  [
    /cuirass|armour|vest|jacket|coat|robe|regalia|brigandine|raiment|plate|garb|胸甲|护甲|盛装|法衣|束衣|战铠/i,
    "Slipstrike Vest",
  ],
  [/gloves|mitts|gauntlets|wraps|cuffs|bracers|手套|护手|腕带|掌爪/i, "Runeforged Secured Wraps"],
  [
    /boots|greaves|shoes|leggings|sabatons|slippers|护腿|胫甲|长靴|战靴|鞋履|靴子/i,
    "Daggerfoot Shoes",
  ],
];

const SLOT_ICON_FALLBACKS: Readonly<Record<string, string>> = {
  weapon: "Soaring Spear",
  weapon2: "Soaring Spear",
  "weapon 1": "Soaring Spear",
  "weapon 1 swap": "Soaring Spear",
  offhand: "Shrine Sceptre",
  offhand2: "Shrine Sceptre",
  shield: "Shrine Sceptre",
  "weapon 2": "Shrine Sceptre",
  "weapon 2 swap": "Shrine Sceptre",
  helm: "Ancestral Tiara",
  helmet: "Ancestral Tiara",
  bodyarmour: "Slipstrike Vest",
  "body armour": "Slipstrike Vest",
  gloves: "Runeforged Secured Wraps",
  boots: "Daggerfoot Shoes",
  belt: "Heavy Belt",
  amulet: "Bloodstone Amulet",
  ring: "Unset Ring",
  ring2: "Unset Ring",
  "ring 1": "Unset Ring",
  "ring 2": "Unset Ring",
  flask: "Ultimate Life Flask",
  "flask 1": "Ultimate Life Flask",
  "flask 2": "Gargantuan Mana Flask",
  "charm 1": "Golden Charm",
  "charm 2": "Silver Charm",
  "charm 3": "Dousing Charm",
};

function lookupFallbackCategoryIcon(text: string, slot?: string): string | null {
  for (const [pattern, targetBase] of CATEGORY_ICON_FALLBACKS) {
    if (!pattern.test(text)) continue;
    if (BASE_ICON_MAP[targetBase] !== undefined) return BASE_ICON_MAP[targetBase];
    const found = ICON_BASE_KEYS.find((k) => k.toLowerCase().includes(targetBase.toLowerCase()));
    if (found !== undefined) return BASE_ICON_MAP[found] ?? null;
  }
  if (slot !== undefined) {
    const slotTarget = SLOT_ICON_FALLBACKS[slot.trim().toLowerCase()];
    if (slotTarget !== undefined && BASE_ICON_MAP[slotTarget] !== undefined) {
      return BASE_ICON_MAP[slotTarget];
    }
  }
  return null;
}

export function translateClass(name: string | null | undefined): string {
  if (name === null || name === undefined || name.length === 0 || name === "None") return "";
  return CLASS_MAP[englishClass(name)] ?? name;
}

export function englishClass(name: string | null | undefined): string {
  if (name === null || name === undefined || name === "None") return "";
  return CN_TO_CLASS_KEYS.get(name) ?? name;
}

export function englishGem(name: string): string {
  const direct = CN_TO_GEM_KEYS.get(name);
  if (direct !== undefined) return direct;
  const match = ROMAN_SUFFIX_RE.exec(name);
  const base = match?.[1] === undefined ? undefined : CN_TO_GEM_KEYS.get(match[1]);
  return base !== undefined && match?.[2] !== undefined ? `${base} ${match[2]}` : name;
}

export function englishBaseType(name: string | null): string | null {
  return name === null ? null : (CN_TO_BASE_KEYS.get(name) ?? name);
}

export function englishItemName(name: string): string {
  return CN_TO_UNIQUE_KEYS.get(name) ?? englishBaseType(name) ?? name;
}

export function translateGem(name: string): string {
  const english = englishGem(name);
  const direct = GEM_MAP[english];
  if (direct !== undefined) return direct;
  const match = ROMAN_SUFFIX_RE.exec(english);
  if (match?.[1] !== undefined && match[2] !== undefined) {
    const baseCn = GEM_MAP[match[1]];
    if (baseCn !== undefined) return `${baseCn} ${match[2]}`;
  }
  return name;
}

export function translateBaseType(baseType: string | null): string | null {
  if (baseType === null) return null;
  return BASE_TYPE_MAP[BASE_ALIASES[baseType] ?? baseType] ?? baseType;
}

export function translateItemName(name: string, rarity?: string): string {
  if (HAS_CJK_RE.test(name)) {
    return UNIQUE_MAP[UNIQUE_ALIASES[name] ?? name] ?? translateBaseType(name) ?? name;
  }
  if (name.length === 0) return name;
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
  _rarity?: string,
  slot?: string,
): string | null {
  const itemName = name.trim();
  const base = baseType?.trim() ?? "";
  // 暗金名优先于基底名，避免稀有/魔法装备的 baseType 抢走暗金贴图。
  for (const candidate of [itemName, base]) {
    const icon = iconForEnglishUnique(candidate);
    if (icon !== null) return icon;
  }
  for (const candidate of [base, itemName]) {
    const icon = BASE_ICON_MAP[candidate];
    if (icon !== undefined) return icon;
  }

  // 中文名/中文基底 → 反查英文标准 Key → 命中精确图标表。
  for (const text of [itemName, base]) {
    if (text.length === 0) continue;
    const uniqueIcon = iconForEnglishUnique(CN_TO_UNIQUE_KEYS.get(text));
    if (uniqueIcon !== null) return uniqueIcon;
    const baseIcon = iconForEnglishBase(CN_TO_BASE_KEYS.get(text));
    if (baseIcon !== null) return baseIcon;
  }

  // 魔法/稀有装备带前后缀：剥出真实基底后再匹配（英文按词边界，中文按最长名）。
  for (const text of [itemName, base]) {
    if (text.length === 0) continue;
    const englishBase = extractMatchedBase(text);
    const englishIcon = iconForEnglishBase(englishBase ?? undefined);
    if (englishIcon !== null) return englishIcon;
    if (!HAS_CJK_RE.test(text)) continue;
    const cnUnique = extractCnKey(text, CN_UNIQUE_KEYS_BY_LEN);
    const uniqueIcon = iconForEnglishUnique(
      cnUnique === null ? undefined : CN_TO_UNIQUE_KEYS.get(cnUnique),
    );
    if (uniqueIcon !== null) return uniqueIcon;
    const cnBase = extractCnKey(text, CN_BASE_KEYS_BY_LEN);
    const baseIcon = iconForEnglishBase(cnBase === null ? undefined : CN_TO_BASE_KEYS.get(cnBase));
    if (baseIcon !== null) return baseIcon;
  }

  return lookupFallbackCategoryIcon(`${base} ${itemName}`.trim(), slot);
}

const JEWEL_RARITIES = ["normal", "magic", "rare", "unique"] as const;

export function describeJewel(
  jewel: Pick<TreeJewel, "jewelName" | "item" | "rarity" | "icon">,
  language: "zh-CN" | "en" = "zh-CN",
) {
  const rarity = jewel.item?.rarity ?? JEWEL_RARITIES[jewel.rarity ?? -1] ?? "unknown";
  const base = translateBaseType(jewel.item?.baseType ?? null);
  const name = translateItemName(jewel.jewelName, rarity);
  const displayBase = base !== null && rarity === "rare" && !HAS_CJK_RE.test(name);
  const title = displayBase ? base : name;
  const subtitle = displayBase ? name : base !== name ? base : null;
  const imageName = rarity === "unique" ? jewel.jewelName : (base ?? jewel.jewelName);
  const icons = [jewel.item?.icon, jewel.icon, lookupItemIcon(imageName, base, rarity)];
  if (language === "zh-CN") return { title, subtitle, icons, rarity };
  const englishName = englishItemName(jewel.jewelName);
  const englishBase = englishBaseType(jewel.item?.baseType ?? null);
  const englishTitle = rarity === "rare" && englishBase ? englishBase : englishName;
  const other = englishTitle === englishName ? englishBase : englishName;
  return { title: englishTitle, subtitle: other === englishTitle ? null : other, icons, rarity };
}

export function lookupGemIcon(name: string): string | null {
  const gemName = name.trim();
  const direct = GEM_ICON_MAP[gemName];
  if (direct !== undefined) return direct;
  // 带等级后缀的中文名（如「护甲破坏者 II」）先整体反查，避免拆词后命中别的技能。
  const fullChineseKey = CN_TO_GEM_KEYS.get(gemName);
  if (fullChineseKey !== undefined) {
    const icon = GEM_ICON_MAP[fullChineseKey];
    if (icon !== undefined) return icon;
  }

  const match = ROMAN_SUFFIX_RE.exec(gemName);
  const baseName = match?.[1] ?? gemName;
  const tier = match?.[2];

  const englishKeys: string[] = [baseName];
  const mapped = CN_TO_GEM_KEYS.get(baseName);
  if (mapped !== undefined && !englishKeys.includes(mapped)) englishKeys.push(mapped);
  if (HAS_CJK_RE.test(baseName)) {
    const cnKey = extractCnKey(baseName, CN_GEM_KEYS_BY_LEN);
    const extracted = cnKey === null ? undefined : CN_TO_GEM_KEYS.get(cnKey);
    if (extracted !== undefined && !englishKeys.includes(extracted)) englishKeys.push(extracted);
  }
  for (const english of englishKeys) {
    if (tier !== undefined) {
      const tiered = GEM_ICON_MAP[`${english} ${tier}`];
      if (tiered !== undefined) return tiered;
    }
    const icon = GEM_ICON_MAP[english];
    if (icon !== undefined) return icon;
  }
  return null;
}

const CHARM_SPIRITS: Readonly<Record<string, string>> = {
  Bear: "熊",
  Boar: "野猪",
  Cat: "猫",
  Owl: "猫头鹰",
  Ox: "公牛",
  Primate: "猿猴",
  Serpent: "蝮蛇",
  Stag: "公鹿",
  Wolf: "狼",
};

const CHARM_AND_BELT_MOD_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(\d+)\s+Broken Boss Faces?$/i, "$1 个毁面首领"],
  [/^Has (\d+) Charm Slots?$/i, "具有 $1 个咒符位"],
  [
    /^All Mage's Legacies have (\d+)% increased effect per duplicate Mage's Legacy you have$/i,
    "你每拥有一个重复的法师遗产，所有法师遗产效果提高 $1%",
  ],
];

export function translateModLine(mod: string): string {
  let text = mod.trim();
  const directLegacy = findMageLegacy(text);
  if (directLegacy) return directLegacy.chineseName;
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
  const grantMatch = /^Grants Skill\s*[:：]\s*(?:Level\s+(\d+)\s+)?(.+)$/i.exec(text);
  if (grantMatch?.[2] !== undefined) {
    const level = grantMatch[1];
    const gemName = translateGem(grantMatch[2].trim());
    return level !== undefined ? `获得技能：等级 ${level} ${gemName}` : `获得技能：${gemName}`;
  }
  const legacy = prefix ? findMageLegacy(text) : undefined;
  if (legacy) return `${prefix}${legacy.chineseName}`;
  const possession = /^Possessed by Spirit Of The (\w+) for (\d+(?:\.\d+)?) seconds on use$/.exec(
    text,
  );
  const spirit = possession?.[1] ? CHARM_SPIRITS[possession[1]] : undefined;
  if (spirit && possession?.[2])
    return `${prefix}使用时被${spirit}之魂附身，持续 ${possession[2]} 秒`;
  for (const [pattern, replacement] of CHARM_AND_BELT_MOD_RULES) {
    if (pattern.test(text)) return `${prefix}${text.replace(pattern, replacement)}`;
  }
  for (const [pattern, replacement] of cnTradeModRules) {
    if (pattern.test(text)) return `${prefix}${text.replace(pattern, replacement)}`;
  }
  for (const [pattern, replacement] of compiledModRules) {
    if (pattern.test(text)) {
      return `${prefix}${text.replace(pattern, replacement)}`;
    }
  }
  return `${prefix}${text}`;
}
