import type { ParsedItem, ParsedMod, TradeRealm } from "@poe2-copilot/contracts";
import type { TradeListing } from "@poe2-copilot/trade";
import { parsedItemToPobText } from "./item-text.js";

const RARITY_MAP: Readonly<Record<string, ParsedItem["rarity"]>> = {
  normal: "normal",
  magic: "magic",
  rare: "rare",
  unique: "unique",
};

interface TradeModEntry {
  description?: unknown;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** 官方物品描述带 `[Armour|Armour]` 之类标记，转换为 PoB 可读纯文本。 */
export function sanitizeTradeModText(text: string): string {
  return text
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1")
    .trim();
}

function modDescriptions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    const mod = asRecord(entry) as TradeModEntry;
    const description = stringOrNull(mod.description);
    if (description !== null) out.push(sanitizeTradeModText(description));
  }
  return out;
}

function propertyValue(item: Record<string, unknown>, names: readonly string[]): string | null {
  const properties = Array.isArray(item.properties) ? item.properties : [];
  for (const property of properties) {
    const record = asRecord(property);
    const name = stringOrNull(record.name);
    if (name === null || !names.some((candidate) => name.includes(candidate))) continue;
    const values = Array.isArray(record.values) ? record.values : [];
    const first = values[0];
    if (Array.isArray(first)) {
      const text = stringOrNull(first[0]);
      if (text !== null) return text;
    }
  }
  return null;
}

function requirementValue(item: Record<string, unknown>, names: readonly string[]): number | null {
  const requirements = Array.isArray(item.requirements) ? item.requirements : [];
  for (const requirement of requirements) {
    const record = asRecord(requirement);
    const name = stringOrNull(record.name);
    if (name === null || !names.some((candidate) => name.includes(candidate))) continue;
    const values = Array.isArray(record.values) ? record.values : [];
    const first = values[0];
    if (Array.isArray(first)) {
      const parsed = Number(first[0]);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

function parseQuality(item: Record<string, unknown>): number | null {
  const text = propertyValue(item, ["Quality", "品质"]);
  if (text === null) return null;
  const parsed = Number(text.replace(/[^0-9]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function toParsedMods(lines: readonly string[], kind: ParsedMod["kind"]): ParsedMod[] {
  return lines.map((text) => ({ text, kind }));
}

/** 国际服物品：字段本身即英文，直接拼装 PoB2 物品文本。 */
function buildIntlItemText(item: Record<string, unknown>): string | null {
  const typeLine = stringOrNull(item.typeLine) ?? stringOrNull(item.baseType);
  if (typeLine === null) return null;
  const name = stringOrNull(item.name);
  const rarityRaw = (stringOrNull(item.rarity) ?? "normal").toLowerCase();
  const rarity = RARITY_MAP[rarityRaw] ?? "normal";
  const rarityLabel =
    rarity === "normal"
      ? "NORMAL"
      : rarity === "magic"
        ? "MAGIC"
        : rarity === "rare"
          ? "RARE"
          : "UNIQUE";
  const lines: string[] = [`Rarity: ${rarityLabel}`];
  if (name !== null && name !== typeLine) lines.push(name);
  lines.push(typeLine);
  const ilvl = typeof item.ilvl === "number" ? item.ilvl : null;
  if (ilvl !== null) lines.push(`Item Level: ${ilvl}`);
  const quality = parseQuality(item);
  if (quality !== null && quality > 0) lines.push(`Quality: +${quality}%`);
  lines.push("--------");
  const implicits = modDescriptions(item.implicitMods);
  if (implicits.length > 0) {
    lines.push(`Implicits: ${implicits.length}`, ...implicits, "--------");
  }
  lines.push(...modDescriptions(item.explicitMods));
  if (item.corrupted === true) lines.push("Corrupted");
  return lines.join("\n");
}

/** 国服物品：描述为中文字符串，构造 ParsedItem 后复用 CN→PoB2 翻译管线。 */
function buildCnParsedItem(item: Record<string, unknown>): ParsedItem | null {
  const typeLine = stringOrNull(item.typeLine) ?? stringOrNull(item.baseType);
  const name = stringOrNull(item.name) ?? typeLine;
  if (name === null || typeLine === null) return null;
  const rarityRaw = (stringOrNull(item.rarity) ?? "normal").toLowerCase();
  const properties = Array.isArray(item.properties) ? item.properties : [];
  const firstProperty = properties.length > 0 ? asRecord(properties[0]) : {};
  return {
    realm: "cn",
    kind: "equipment",
    itemClass: stringOrNull(firstProperty.name),
    name,
    baseType: typeLine,
    rarity: RARITY_MAP[rarityRaw] ?? "normal",
    itemLevel: typeof item.ilvl === "number" ? item.ilvl : null,
    quality: parseQuality(item),
    requirements: {
      level: requirementValue(item, ["Level", "等级"]),
      strength: requirementValue(item, ["Strength", "力量"]),
      dexterity: requirementValue(item, ["Dexterity", "敏捷"]),
      intelligence: requirementValue(item, ["Intelligence", "智慧", "智力"]),
    },
    sockets: [],
    runes: [],
    soulCores: [],
    corrupted: item.corrupted === true,
    implicitMods: toParsedMods(modDescriptions(item.implicitMods), "implicit"),
    explicitMods: toParsedMods(modDescriptions(item.explicitMods), "explicit"),
    flavourText: null,
    waystone: null,
    gem: null,
  };
}

export interface TradeItemText {
  text: string;
  warnings: string[];
}

/** 把市集挂单物品转为可送进 PoB2 diffItem 的英文物品文本。 */
export function tradeListingToPobText(
  listing: TradeListing,
  realm: TradeRealm,
  slot: string,
): TradeItemText {
  if (realm === "intl" || realm === "tw") {
    if (realm === "tw" && /[\u4e00-\u9fff]/.test(JSON.stringify(listing.item)))
      return {
        text: "",
        warnings: ["台服挂单为繁体中文，当前引擎词库仅保证国服简体映射，已跳过以避免误算。"],
      };
    const text = buildIntlItemText(listing.item);
    if (text === null) {
      return { text: "", warnings: [`挂单 ${listing.id.slice(0, 8)} 缺少物品名称，已跳过`] };
    }
    return { text, warnings: [] };
  }
  const parsed = buildCnParsedItem(listing.item);
  if (parsed === null) {
    return { text: "", warnings: [`挂单 ${listing.id.slice(0, 8)} 缺少物品名称，已跳过`] };
  }
  const built = parsedItemToPobText(parsed, slot);
  return { text: built.text, warnings: built.warnings };
}
