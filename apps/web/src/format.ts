import type { ItemRarity } from "@poe2-copilot/contracts";
import type { UiLanguage } from "./lib/locale.js";

export type NumericValue = number | null | undefined;

export function formatInt(value: NumericValue, language: UiLanguage = "zh-CN"): string {
  if (value === null || value === undefined) return "—";
  return value.toLocaleString(language);
}

export function formatDps(value: NumericValue, language: UiLanguage = "zh-CN"): string {
  if (value === null || value === undefined) return "—";
  if (language === "en") {
    return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 2 }).format(
      value,
    );
  }
  if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(2)} 亿`;
  if (value >= 10_000) return `${(value / 10_000).toFixed(1)} 万`;
  return Math.round(value).toString();
}

const combatDecimal = new Intl.NumberFormat("zh-CN", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const combatEnglish = new Intl.NumberFormat("en", {
  notation: "compact",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

export function formatCombatValue(value: NumericValue, language: UiLanguage): string {
  if (value == null || !Number.isFinite(value)) return "—";
  if (language === "en") return combatEnglish.format(value || 0);
  const magnitude = Math.abs(value);
  // Promote when one-decimal rounding reaches the next unit.
  if (magnitude >= 99_999_500) return `${combatDecimal.format(value / 100_000_000)}亿`;
  if (magnitude >= 9_999.95) return `${combatDecimal.format(value / 10_000)}万`;
  return combatDecimal.format(value || 0);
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
  Helmet: "头盔",
  BodyArmour: "胸甲",
  "Body Armour": "胸甲",
  Gloves: "手套",
  Boots: "靴子",
  Weapon: "武器",
  "Weapon 1": "主手",
  "Weapon 2": "副手",
  "Weapon 1 Swap": "主手 II",
  "Weapon 2 Swap": "副手 II",
  Offhand: "副手",
  Shield: "盾牌",
  Quiver: "箭袋",
  Amulet: "项链",
  Ring: "戒指",
  Ring1: "戒指 1",
  Ring2: "戒指 2",
  "Ring 1": "戒指 1",
  "Ring 2": "戒指 2",
  "Ring 3": "戒指 3",
  Belt: "腰带",
  Flask: "药剂",
  Flask1: "药剂 1",
  Flask2: "药剂 2",
  "Flask 1": "药剂 1",
  "Flask 2": "药剂 2",
  "Charm 1": "咒符 1",
  "Charm 2": "咒符 2",
  "Charm 3": "咒符 3",
  Weapon2: "武器 II",
  Offhand2: "副手 II",
  Jewel: "珠宝",
};

export function slotLabel(slot: string): string {
  return SLOT_LABELS[slot] ?? slot;
}

export function sourceLabel(sourceType: string): string {
  return sourceType.startsWith("wegame") ? "国服快照" : "PoB2";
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

const SKILL_ID_DISPLAY: Readonly<Record<string, string>> = {
  comet: "彗星落",
  triggered_curse_zone_hazard_explosion: "德瑞的毁灭",
  teleport_ball: "闪电传送",
  ball_lightning: "天雷之珠",
  galvanic_field: "电流场",
  elemental_weakness: "元素要害",
  temporal_chains: "时空锁链",
  vulnerability: "脆弱",
  soul_offering: "灵之奉献",
  killing_palm: "终结掌",
  whirling_assault: "旋风击",
  hollow_form: "空明形态",
  player_melee_quarterstaff: "普通攻击",
};

export function skillDisplayName(
  skillId: string,
  skillName: string | null,
  isPrimary = false,
): string {
  if (skillName !== null && skillName.length > 0) return skillName;
  return SKILL_ID_DISPLAY[skillId] ?? (isPrimary ? "主输出技能" : skillId);
}
