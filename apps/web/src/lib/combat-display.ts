import type { DamageType } from "@poe2-copilot/contracts";

export const DAMAGE_TYPE_META: Readonly<
  Record<DamageType, { label: string; textClass: string; barClass: string }>
> = {
  physical: { label: "物理", textClass: "text-slate-200", barClass: "bg-slate-300/80" },
  fire: { label: "火焰", textClass: "text-orange-300", barClass: "bg-orange-400/85" },
  cold: { label: "冰霜", textClass: "text-sky-300", barClass: "bg-sky-400/85" },
  lightning: { label: "闪电", textClass: "text-yellow-200", barClass: "bg-yellow-300/85" },
  chaos: { label: "混沌", textClass: "text-violet-300", barClass: "bg-violet-400/85" },
};

export const RATE_TYPE_LABELS: Readonly<Record<string, string>> = {
  hit: "击中频率",
  attack: "攻击频率",
  cast: "施法频率",
  trigger: "触发频率",
  trap: "陷阱投掷频率",
  mine: "地雷投掷频率",
  totem: "图腾攻击频率",
};

export const SKILL_TAG_LABELS: Readonly<Record<string, string>> = {
  attack: "攻击",
  spell: "法术",
  hit: "击中",
  dot: "持续",
  melee: "近战",
  projectile: "投射物",
  area: "范围",
  chaining: "连锁",
  minion: "召唤",
  totem: "图腾",
  trap: "陷阱",
  mine: "地雷",
  triggered: "触发",
  channel: "引导",
};

export const AILMENT_ROWS = [
  ["ignite", "点燃"],
  ["bleed", "流血"],
  ["poison", "中毒"],
] as const;
