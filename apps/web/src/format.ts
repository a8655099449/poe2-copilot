import type { ItemRarity } from "@poe2-copilot/contracts";

export function formatInt(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return value.toLocaleString("zh-CN");
}

export function formatDps(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(2)} 亿`;
  if (value >= 10_000) return `${(value / 10_000).toFixed(1)} 万`;
  return Math.round(value).toString();
}

export function rarityLabel(rarity: ItemRarity): string {
  switch (rarity) {
    case "normal":
      return "普通";
    case "magic":
      return "魔法";
    case "rare":
      return "稀有";
    case "unique":
      return "传奇";
    default:
      return rarity;
  }
}

export function rarityClass(rarity: ItemRarity): string {
  switch (rarity) {
    case "magic":
      return "text-magic border-magic/50";
    case "rare":
      return "text-rare border-rare/50";
    case "unique":
      return "text-unique border-unique/50";
    default:
      return "text-slate-400 border-slate-600/50";
  }
}

export const SLOT_LABELS: Readonly<Record<string, string>> = {
  Helm: "头盔",
  BodyArmour: "胸甲",
  Gloves: "手套",
  Boots: "靴子",
  Weapon: "武器",
  Offhand: "副手",
  Shield: "盾牌",
  Quiver: "箭袋",
  Amulet: "项链",
  Ring: "戒指",
  Ring1: "戒指 1",
  Ring2: "戒指 2",
  Belt: "腰带",
  Flask: "药剂",
  Flask1: "药剂 1",
  Flask2: "药剂 2",
  Weapon2: "武器 II",
  Offhand2: "副手 II",
  Jewel: "珠宝",
};

export function slotLabel(slot: string): string {
  return SLOT_LABELS[slot] ?? slot;
}

export function sourceLabel(sourceType: string): string {
  return sourceType.startsWith("wegame") ? "WeGame" : "PoB2";
}

export function severityClass(severity: string): string {
  switch (severity) {
    case "critical":
      return "border-red-500/60 bg-red-950/40 text-red-300";
    case "high":
      return "border-orange-500/60 bg-orange-950/30 text-orange-300";
    case "medium":
      return "border-amber-500/50 bg-amber-950/20 text-amber-300";
    default:
      return "border-slate-600/50 bg-slate-900/40 text-slate-300";
  }
}

export function severityLabel(severity: string): string {
  switch (severity) {
    case "critical":
      return "致命";
    case "high":
      return "高危";
    case "medium":
      return "中等";
    case "low":
      return "低";
    default:
      return severity;
  }
}
