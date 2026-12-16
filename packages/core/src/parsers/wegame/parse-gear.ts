import type {
  GearProperty,
  GearRequirement,
  GearSlot,
  ItemRarity,
  SocketedRune,
} from "@poe2-copilot/contracts";
import { ItemRaritySchema } from "@poe2-copilot/contracts";
import { asArray, asRecord, readInt, readString } from "./raw-fields.js";
import { cleanFlavourText, cleanModText } from "./richtext.js";

function extractMods(value: unknown): string[] {
  const out: string[] = [];
  for (const entry of asArray(value)) {
    const cleaned = cleanModText(entry);
    if (cleaned !== null && !out.includes(cleaned)) out.push(cleaned);
  }
  return out;
}

/** WeGame 的 values 形如 [["235", 1], ...]；只取首列文本并清洗富文本。 */
function readValueTexts(value: unknown): string[] {
  const out: string[] = [];
  for (const entry of asArray(value)) {
    const first = Array.isArray(entry) ? entry[0] : entry;
    const cleaned = cleanModText(first);
    if (cleaned !== null && !out.includes(cleaned)) out.push(cleaned);
  }
  return out;
}

const PLACEHOLDER = /\{\d+\}/;

/** WeGame 数值行以 "{0} 秒内回复 {1} 魔力" 模板 + values 下标替换渲染。 */
function fillPlaceholders(name: string, values: readonly string[]): string {
  let filled = name;
  values.forEach((value, index) => {
    filled = filled.replaceAll(`{${index}}`, value);
  });
  return filled
    .replace(/\{[^{}]*\}/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseProperties(value: unknown): GearProperty[] {
  const out: GearProperty[] = [];
  for (const entry of asArray(value)) {
    const node = asRecord(entry);
    const name = cleanModText(node?.name);
    if (name === null) continue;
    const values = readValueTexts(node?.values);
    if (PLACEHOLDER.test(name)) {
      const filled = fillPlaceholders(name, values);
      if (filled.length === 0) continue;
      out.push({ name: filled, values: [] });
      continue;
    }
    if (values.length === 0 && node?.type !== 109) continue;
    out.push({ name, values });
  }
  return out;
}

function parseRequirements(value: unknown): GearRequirement[] {
  const out: GearRequirement[] = [];
  for (const entry of asArray(value)) {
    const node = asRecord(entry);
    const name = cleanModText(node?.name);
    const [first] = readValueTexts(node?.values);
    if (name === null || first === undefined) continue;
    out.push({ name, value: first });
  }
  return out;
}

function parseSocketedRunes(value: unknown): SocketedRune[] {
  const out: SocketedRune[] = [];
  for (const entry of asArray(value)) {
    const node = asRecord(entry);
    if (node === null) continue;
    const frameType = readString(node, "frameTypeId")?.toLowerCase();
    // Equipment-granted gems are represented in the skill groups, not augment sockets.
    if (frameType === "gem" || node.frameType === 4) continue;
    const isJewel =
      frameType === "rare" ||
      frameType === "magic" ||
      frameType === "unique" ||
      frameType === "normal";
    const name = cleanModText(node.typeLine) ?? cleanModText(node.baseType);
    if (name === null) continue;
    const mods = [...extractMods(node.explicitMods), ...extractMods(node.bondedMods)].filter(
      (mod, index, all) => all.indexOf(mod) === index,
    );
    out.push({
      name,
      icon: readString(node, "icon"),
      mods,
      kind: isJewel ? "jewel" : "augment",
      ...(isJewel ? { rarity: normalizeRarity(frameType ?? null) } : {}),
    });
  }
  return out;
}

function normalizeRarity(frameTypeId: string | null): ItemRarity {
  const parsed = ItemRaritySchema.safeParse(frameTypeId ?? "unknown");
  return parsed.success ? parsed.data : "unknown";
}

export function parseGear(raw: unknown): GearSlot | null {
  const node = asRecord(raw);
  if (node === null) return null;
  const slot = readString(node, "inventoryId");
  if (slot === null) return null;
  const frameTypeId = readString(node, "frameTypeId") ?? readString(node, "rarity");
  const baseType = readString(node, "baseType");
  const name = readString(node, "name") ?? readString(node, "typeLine") ?? baseType ?? slot;
  const runeMods = extractMods(node.runeMods);
  const implicitMods = extractMods(node.implicitMods);
  const enchantMods = extractMods(node.enchantMods);
  const explicitMods = extractMods(node.explicitMods);
  const utilityMods = extractMods(node.utilityMods);
  const mods = [
    ...implicitMods,
    ...explicitMods,
    ...enchantMods,
    ...runeMods,
    ...utilityMods,
    ...extractMods(node.bondedMods),
  ].filter((mod, index, all) => all.indexOf(mod) === index);
  const runic = frameTypeId !== null && /^runic/i.test(frameTypeId);
  // WeGame 的 Foil（闪箔暗金）稀有度归 unique，另以 foil 标记供前端渲染彩金流光标题。
  const foil = frameTypeId !== null && /^foil$/i.test(frameTypeId);
  const properties = parseProperties(node.properties);
  if (frameTypeId !== "gem" && /(?:咒符|Charm)$/.test(baseType ?? "") && utilityMods.length > 0)
    properties.push({ name: "基础效果", values: utilityMods });
  const requirements = parseRequirements(node.requirements);
  const socketedRunes = parseSocketedRunes(node.socketedItems);
  const flavourText = cleanFlavourText(node.flavourText);
  const icon = readString(node, "icon");
  const slotIndex = readInt(node, "x");
  return {
    slot,
    name,
    baseType,
    rarity: foil ? "unique" : normalizeRarity(frameTypeId),
    itemLevel: readInt(node, "ilvl"),
    corrupted: node.corrupted === true,
    mods,
    icon,
    ...(slotIndex !== null ? { slotIndex } : {}),
    ...(foil ? { foil: true } : {}),
    ...(properties.length > 0 ? { properties } : {}),
    ...(requirements.length > 0 ? { requirements } : {}),
    ...(implicitMods.length > 0 ? { implicitMods } : {}),
    ...(enchantMods.length > 0 ? { enchantMods } : {}),
    ...(explicitMods.length > 0 ? { explicitMods } : {}),
    ...(flavourText !== null ? { flavourText } : {}),
    ...(runic ? { runic: true } : {}),
    ...(runeMods.length > 0 ? { runeMods } : {}),
    ...(socketedRunes.length > 0 ? { socketedRunes } : {}),
  };
}
