export interface ModTierBadge {
  tier: "T1" | "T2" | "T3" | "T4" | "T5";
  tone: string;
}

interface TierRule {
  pattern: RegExp;
  /** 从 T1 到 T5 的最低阈值（降序）。 */
  thresholds: readonly [number, number, number, number, number];
}

const JEWEL_RULES: readonly TierRule[] = [
  { pattern: /(?:法术)?暴击率提高\s*(\d+)%/, thresholds: [12, 10, 8, 6, 4] },
  { pattern: /(?:法术)?暴击伤害加成提高\s*(\d+)%/, thresholds: [18, 15, 12, 9, 6] },
  { pattern: /法术伤害提高\s*(\d+)%/, thresholds: [14, 12, 10, 8, 5] },
  { pattern: /(?:能量护盾上限|生命上限)提高\s*(\d+)%/, thresholds: [16, 13, 10, 7, 5] },
  { pattern: /(?:施法|攻击)速度(?:提高|加快)\s*(\d+)%/, thresholds: [5, 4, 3, 2, 1] },
  { pattern: /诅咒的效果范围提高\s*(\d+)%/, thresholds: [22, 18, 14, 10, 6] },
];

const GEAR_RULES: readonly TierRule[] = [
  { pattern: /\+(\d+)\s*生命上限/, thresholds: [150, 125, 100, 75, 50] },
  { pattern: /\+(\d+)\s*魔力上限/, thresholds: [150, 120, 90, 65, 40] },
  { pattern: /(?:火焰|冰霜|闪电)抗性\s*\+(\d+)%/, thresholds: [41, 35, 29, 23, 17] },
  { pattern: /混沌抗性\s*\+(\d+)%/, thresholds: [26, 21, 16, 11, 6] },
  { pattern: /\+(\d+)\s*(?:力量|敏捷|智慧|全属性)/, thresholds: [38, 32, 26, 20, 14] },
  { pattern: /移动速度(?:提高|加快)\s*(\d+)%/, thresholds: [35, 30, 25, 20, 15] },
  { pattern: /(?:施法|攻击)速度(?:提高|加快)\s*(\d+)%/, thresholds: [22, 18, 14, 10, 6] },
  { pattern: /法术伤害提高\s*(\d+)%/, thresholds: [110, 90, 70, 50, 30] },
  {
    pattern: /所有(?:法术|火焰|冰霜|闪电|物理|混沌|投射物|近战)?技能等级\s*\+(\d+)/,
    thresholds: [4, 3, 2, 1, 1],
  },
];

const TIER_LABELS = ["T1", "T2", "T3", "T4", "T5"] as const;
const TIER_TONES: Readonly<Record<(typeof TIER_LABELS)[number], string>> = {
  T1: "border-[#f5c84c]/70 bg-[#f5c84c]/15 text-[#ffd866]",
  T2: "border-orange-400/60 bg-orange-500/15 text-orange-300",
  T3: "border-sky-400/50 bg-sky-500/10 text-sky-300",
  T4: "border-slate-500/50 bg-slate-700/30 text-slate-300",
  T5: "border-slate-600/40 bg-slate-800/40 text-slate-400",
};

/** 按国服常见 PoE 2 数值区间估算词缀参考阶位（T1~T5），暗金固定词缀不标注。 */
export function estimateModTier(mod: string, kind: "gear" | "jewel"): ModTierBadge | null {
  const rules = kind === "jewel" ? JEWEL_RULES : GEAR_RULES;
  for (const rule of rules) {
    const match = rule.pattern.exec(mod);
    if (match?.[1] === undefined) continue;
    const value = Number.parseInt(match[1], 10);
    if (!Number.isFinite(value)) continue;
    for (let i = 0; i < rule.thresholds.length; i += 1) {
      const min = rule.thresholds[i];
      const tier = TIER_LABELS[i];
      if (min !== undefined && tier !== undefined && value >= min) {
        return { tier, tone: TIER_TONES[tier] };
      }
    }
    return { tier: "T5", tone: TIER_TONES.T5 };
  }
  return null;
}
