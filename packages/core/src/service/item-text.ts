import type { ParsedItem } from "@poe2-copilot/contracts";
import {
  loadWegameDicts,
  resolveBaseName,
  resolveUniqueName,
  type WegameDicts,
} from "./wegame-dict.js";
import { translateMods } from "./wegame-mods.js";

/** PoB2 装备槽位名 → 基底字典中的槽位分组键。 */
const ENGINE_SLOT_TO_DICT_SLOT: Readonly<Record<string, string>> = {
  Helmet: "Helm",
  "Body Armour": "BodyArmour",
  Gloves: "Gloves",
  Boots: "Boots",
  Belt: "Belt",
  Amulet: "Amulet",
  "Ring 1": "Ring",
  "Ring 2": "Ring",
  "Ring 3": "Ring",
  "Weapon 1": "Weapon",
  "Weapon 2": "Offhand",
  "Weapon 1 Swap": "Weapon",
  "Weapon 2 Swap": "Offhand",
  "Arm 1": "IncursionArmLeft",
  "Arm 2": "IncursionArmRight",
  "Leg 1": "IncursionLegLeft",
  "Leg 2": "IncursionLegRight",
  "Flask 1": "Flask",
  "Flask 2": "Flask",
  "Charm 1": "Charm",
  "Charm 2": "Charm",
  "Charm 3": "Charm",
};

const RARITY_LABEL: Readonly<Record<string, string>> = {
  normal: "NORMAL",
  magic: "MAGIC",
  rare: "RARE",
  unique: "UNIQUE",
};

function expandRange(text: string): string {
  return text.replace(/\((\d+)-(\d+)\)/g, "$2");
}

function requirementList(item: ParsedItem): { name: string; value: string }[] {
  const req = item.requirements;
  if (req === null) return [];
  const list: { name: string; value: string }[] = [];
  if (req.level !== null) list.push({ name: "等级", value: String(req.level) });
  if (req.strength !== null) list.push({ name: "力量", value: String(req.strength) });
  if (req.dexterity !== null) list.push({ name: "敏捷", value: String(req.dexterity) });
  if (req.intelligence !== null) list.push({ name: "智慧", value: String(req.intelligence) });
  return list;
}

export interface CandidateItemText {
  text: string;
  warnings: string[];
}

/**
 * 将国服剪贴板解析出的候选装备转换为 PoB2 可解析的英文物品文本。
 * 词缀走统一 CN→EN 翻译器；无法确定的基底或词缀会显式写入 warnings，避免静默失真。
 */
export function parsedItemToPobText(
  item: ParsedItem,
  engineSlot: string,
  dicts: WegameDicts = loadWegameDicts(),
): CandidateItemText {
  const warnings: string[] = [];
  if (item.kind !== "equipment") {
    warnings.push(`「${item.name}」不是可换装装备（kind=${item.kind}），无法进行换装模拟。`);
    return { text: "", warnings };
  }
  const dictSlot = ENGINE_SLOT_TO_DICT_SLOT[engineSlot];
  if (dictSlot === undefined) {
    warnings.push(`槽位「${engineSlot}」不支持换装模拟。`);
    return { text: "", warnings };
  }

  const uniqueName = item.rarity === "unique" ? resolveUniqueName(dicts, item.name) : null;
  const baseResolution = resolveBaseName(
    dicts,
    dictSlot,
    item.baseType,
    uniqueName,
    requirementList(item),
    false,
    item.itemClass,
  );
  const base = baseResolution?.name ?? null;
  if (base === null) {
    warnings.push(
      `候选装备基底「${item.baseType ?? item.name}」无法映射到 PoB2 基底，已终止模拟。`,
    );
    return { text: "", warnings };
  }
  if (baseResolution?.confidence === "fuzzy") {
    warnings.push(`候选装备基底按属性近似匹配为 ${base}，结果可能与游戏内完全一致有所偏差。`);
  }

  const baseData = dicts.bases[base];
  const implicitInput: string[] = [];
  if (baseData !== undefined && baseData.implicit.length > 0 && item.implicitMods.length === 0) {
    implicitInput.push(expandRange(baseData.implicit));
  }
  implicitInput.push(...item.implicitMods.map((mod) => mod.text));
  const implicit = translateMods(implicitInput);
  const implicitLines: string[] = [];
  for (const line of implicit.lines) {
    if (!implicitLines.includes(line)) implicitLines.push(line);
  }
  const explicit = translateMods(item.explicitMods.map((mod) => mod.text));
  warnings.push(...implicit.warnings, ...explicit.warnings);

  const rarity = RARITY_LABEL[item.rarity] ?? "RARE";
  const title = uniqueName ?? item.name;
  const lines: string[] = [`Rarity: ${rarity}`, title, base];
  if (item.itemLevel !== null) lines.push(`Item Level: ${item.itemLevel}`);
  if (item.quality !== null && item.quality > 0) lines.push(`Quality: ${item.quality}`);
  if (item.sockets.length > 0) lines.push(`Sockets: ${item.sockets.join(" ")}`);
  if (item.runes.length > 0) {
    warnings.push(
      `候选装备上的符文/雕像「${item.runes.join("、")}」暂未还原为 PoB2 物品文本，差异不含符文词缀。`,
    );
  }
  if (item.requirements?.level != null) lines.push(`LevelReq: ${item.requirements.level}`);
  lines.push(`Implicits: ${implicitLines.length}`);
  lines.push(...implicitLines);
  lines.push(...explicit.lines);
  if (item.corrupted) lines.push("Corrupted");

  return { text: lines.join("\n"), warnings };
}

/** 判断传入文本是否为国服剪贴板格式（而非 PoB2 英文物品文本）。 */
export function looksLikeCnClipboardText(text: string): boolean {
  return /(^|\n)\s*(物品类别|稀有度)[:：]/.test(text);
}
