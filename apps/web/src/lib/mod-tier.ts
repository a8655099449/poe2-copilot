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
  // 暴击 / 速度 / 伤害
  { pattern: /(?:法术)?暴击率提高\s*(\d+)%/, thresholds: [12, 10, 8, 6, 4] },
  { pattern: /召唤生物的暴击伤害加成提高\s*(\d+)%/, thresholds: [34, 28, 22, 16, 10] },
  { pattern: /(?:法术)?暴击伤害加成提高\s*(\d+)%/, thresholds: [20, 16, 13, 10, 6] },
  { pattern: /召唤生物的伤害提高\s*(\d+)%/, thresholds: [20, 16, 12, 9, 6] },
  {
    pattern: /(?:法术|元素|火焰|冰霜|闪电|物理|混沌|攻击)伤害提高\s*(\d+)%/,
    thresholds: [15, 13, 10, 8, 5],
  },
  {
    pattern: /获得相当于伤害\s*(\d+)%\s*的额外(?:火焰|冰霜|闪电|混沌|物理)伤害/,
    thresholds: [11, 9, 7, 5, 3],
  },
  { pattern: /召唤生物的攻击和施法速度提高\s*(\d+)%/, thresholds: [6, 5, 4, 3, 2] },
  { pattern: /(?:施法|攻击)速度(?:提高|加快)\s*(\d+)%/, thresholds: [5, 4, 3, 2, 1] },
  // 生存 / 资源 / 机制
  { pattern: /(?:能量护盾上限|生命上限|魔力上限)提高\s*(\d+)%/, thresholds: [16, 13, 10, 7, 5] },
  { pattern: /能量护盾充能率提高\s*(\d+)%/, thresholds: [18, 15, 12, 9, 6] },
  { pattern: /冷却回复速度提高\s*(\d+)%/, thresholds: [8, 6, 5, 3, 2] },
  { pattern: /魔力在击败敌人时恢复\s*(\d+)%/, thresholds: [3, 2, 2, 1, 1] },
  { pattern: /冻结积蓄值提高\s*(\d+)%/, thresholds: [20, 16, 12, 8, 5] },
  { pattern: /诅咒的效果范围提高\s*(\d+)%/, thresholds: [24, 20, 16, 12, 8] },
  { pattern: /诅咒激活速度加快\s*(\d+)%/, thresholds: [15, 12, 10, 8, 5] },
  { pattern: /在场范围提高\s*(\d+)%/, thresholds: [38, 30, 22, 15, 8] },
  // 时光/深渊/特殊珠宝词缀效果加成
  { pattern: /(?:前缀|后缀)效果提高\s*(\d+)%/, thresholds: [55, 48, 40, 32, 20] },
];

const GEAR_RULES: readonly TierRule[] = [
  // 基础生命 / 魔力 / 精魂 / 防御点值
  { pattern: /\+(\d+)\s*生命上限/, thresholds: [150, 125, 100, 75, 45] },
  { pattern: /\+(\d+)\s*魔力上限/, thresholds: [160, 130, 100, 70, 40] },
  { pattern: /(?:生命上限|魔力上限)提高\s*(\d+)%/, thresholds: [8, 7, 5, 4, 2] },
  { pattern: /\+(\d+)\s*精魂/, thresholds: [50, 40, 30, 20, 10] },
  { pattern: /该装备精魂提高\s*(\d+)%/, thresholds: [70, 55, 40, 25, 15] },
  { pattern: /\+(\d+)\s*能量护盾上限/, thresholds: [100, 80, 60, 40, 20] },
  { pattern: /\+(\d+)\s*护甲/, thresholds: [180, 140, 100, 65, 35] },
  { pattern: /\+(\d+)\s*点?闪避值/, thresholds: [180, 140, 100, 65, 35] },
  {
    pattern: /(?:护甲与闪避|护甲与能量护盾|闪避与能量护盾)提高\s*(\d+)%/,
    thresholds: [110, 85, 60, 40, 20],
  },
  { pattern: /(?:护甲|闪避值|能量护盾)提高\s*(\d+)%/, thresholds: [120, 95, 70, 45, 25] },
  { pattern: /\+(\d+)%\s*的护甲同样作用于元素伤害/, thresholds: [40, 34, 28, 22, 15] },
  // 抗性
  { pattern: /所有元素抗性\s*\+(\d+)%/, thresholds: [16, 13, 10, 7, 5] },
  { pattern: /(?:火焰|冰霜|闪电)抗性\s*\+(\d+)%/, thresholds: [41, 35, 29, 23, 17] },
  { pattern: /混沌抗性\s*\+(\d+)%/, thresholds: [26, 21, 16, 11, 6] },
  {
    pattern: /\+(\d+)%\s*(?:火焰|冰霜|闪电|混沌)与(?:火焰|冰霜|闪电|混沌)抗性/,
    thresholds: [16, 13, 10, 7, 5],
  },
  // 属性
  { pattern: /\+(\d+)\s*全属性/, thresholds: [20, 16, 12, 8, 5] },
  { pattern: /\+(\d+)\s*(?:力量|敏捷|智慧)和(?:力量|敏捷|智慧)/, thresholds: [25, 20, 15, 10, 6] },
  { pattern: /\+(\d+)\s*(?:力量|敏捷|智慧)/, thresholds: [36, 30, 24, 18, 12] },
  { pattern: /(?:力量|敏捷|智慧)提高\s*(\d+)%/, thresholds: [12, 10, 8, 6, 4] },
  // 速度 / 冷却 / 稀有度 / 回复
  { pattern: /移动速度(?:提高|加快)\s*(\d+)%/, thresholds: [35, 30, 25, 20, 15] },
  { pattern: /(?:施法|攻击)速度(?:提高|加快)\s*(\d+)%/, thresholds: [28, 22, 16, 11, 6] },
  { pattern: /冷却回复速度提高\s*(\d+)%/, thresholds: [16, 13, 10, 7, 4] },
  { pattern: /物品稀有度提高\s*(\d+)%/, thresholds: [24, 20, 16, 12, 8] },
  { pattern: /魔力再生率提高\s*(\d+)%/, thresholds: [50, 40, 30, 20, 10] },
  { pattern: /生命每秒再生\s*(\d+(?:\.\d+)?)/, thresholds: [35, 28, 20, 12, 6] },
  { pattern: /\+(\d+)\s*命中值/, thresholds: [300, 220, 150, 90, 40] },
  // 伤害 / 暴击 / 技能等级 / 友军光环
  {
    pattern: /(?:法术|元素|火焰|冰霜|闪电|物理|混沌)伤害提高\s*(\d+)%/,
    thresholds: [110, 90, 70, 50, 30],
  },
  {
    pattern: /获得相当于伤害\s*(\d+)%\s*的额外(?:火焰|冰霜|闪电|混沌|物理)伤害/,
    thresholds: [28, 22, 16, 11, 6],
  },
  { pattern: /(?:法术)?暴击率提高\s*(\d+)%/, thresholds: [60, 45, 32, 20, 10] },
  { pattern: /(?:法术)?暴击伤害加成提高\s*(\d+)%/, thresholds: [45, 35, 25, 18, 10] },
  {
    pattern: /攻击附加\s*\d+\s*-\s*(\d+)\s*(?:基础)?(?:火焰|冰霜|闪电|物理|混沌)伤害/,
    thresholds: [45, 35, 25, 16, 8],
  },
  {
    pattern:
      /所有(?:法术|火焰|冰霜|闪电|物理|混沌|投射物|近战|召唤生物|闪电|火焰)?技能等级\s*\+(\d+)/,
    thresholds: [4, 3, 2, 1, 1],
  },
  { pattern: /在场的友军造成的伤害提高\s*(\d+)%/, thresholds: [85, 65, 45, 30, 15] },
  { pattern: /在场的友军的(?:攻击|施法)速度提高\s*(\d+)%/, thresholds: [18, 14, 10, 7, 4] },
  { pattern: /在场的友军的所有元素抗性\s*\+(\d+)%/, thresholds: [16, 13, 10, 7, 4] },
  { pattern: /在场的友军附加\s*\d+\s*-\s*(\d+)\s*攻击/, thresholds: [26, 20, 15, 10, 6] },
];

const TIER_LABELS = ["T1", "T2", "T3", "T4", "T5"] as const;
const TIER_TONES: Readonly<Record<(typeof TIER_LABELS)[number], string>> = {
  T1: "border-amber-400/90 bg-amber-500/25 text-amber-300 font-bold shadow-[0_0_8px_rgba(251,191,36,0.28)]",
  T2: "border-purple-400/85 bg-purple-500/20 text-purple-300 font-semibold",
  T3: "border-sky-400/80 bg-sky-500/20 text-sky-300 font-semibold",
  T4: "border-emerald-400/75 bg-emerald-500/18 text-emerald-300",
  T5: "border-zinc-500/70 bg-zinc-700/35 text-zinc-300",
};

/** 按国服常见 PoE 2 数值区间估算词缀参考阶位（T1~T5），暗金固定词缀不标注。 */
export function estimateModTier(mod: string, kind: "gear" | "jewel"): ModTierBadge | null {
  const rules = kind === "jewel" ? JEWEL_RULES : GEAR_RULES;
  for (const rule of rules) {
    const match = rule.pattern.exec(mod);
    if (match?.[1] === undefined) continue;
    const value = Number.parseFloat(match[1]);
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
