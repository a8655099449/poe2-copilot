import type { GearSlot, ItemRarity } from "@poe2-copilot/contracts";
import { ItemRaritySchema } from "@poe2-copilot/contracts";
import { asArray, asRecord, readInt, readString } from "./raw-fields.js";
import { cleanModText } from "./richtext.js";

function extractMods(value: unknown): string[] {
  const out: string[] = [];
  for (const entry of asArray(value)) {
    const cleaned = cleanModText(entry);
    if (cleaned !== null && !out.includes(cleaned)) out.push(cleaned);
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
  const mods = [
    ...extractMods(node.implicitMods),
    ...extractMods(node.explicitMods),
    ...extractMods(node.enchantMods),
    ...runeMods,
    ...extractMods(node.utilityMods),
    ...extractMods(node.bondedMods),
  ].filter((mod, index, all) => all.indexOf(mod) === index);
  const runic = frameTypeId !== null && /^runic/i.test(frameTypeId);
  return {
    slot,
    name,
    baseType,
    rarity: normalizeRarity(frameTypeId),
    itemLevel: readInt(node, "ilvl"),
    corrupted: node.corrupted === true,
    mods,
    ...(runic ? { runic: true } : {}),
    ...(runeMods.length > 0 ? { runeMods } : {}),
  };
}
