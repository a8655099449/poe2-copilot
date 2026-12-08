import type { DangerSeverity, DangerTagCode, WaystoneDangerTag } from "@poe2-copilot/contracts";

interface DangerRule {
  readonly code: DangerTagCode;
  readonly severity: DangerSeverity;
  readonly label: string;
  readonly patterns: readonly RegExp[];
}

/**
 * 国服换界石（Waystone）高危词缀静态标签表。
 * 仅做文本识别与风险标注，不参与任何数值模拟。
 */
export const WAYSTONE_DANGER_RULES: readonly DangerRule[] = [
  {
    code: "minus_max_resist",
    severity: "critical",
    label: "降低玩家最大元素抗性",
    patterns: [
      /降低\d+%?最大(元素)?抗性/,
      /-\d+%?最大(元素)?抗性/,
      /最大(元素)?抗性-\d+%/,
      /-\d+%[^,，]*最大(元素)?抗性/,
    ],
  },
  {
    code: "extra_chaos_damage",
    severity: "high",
    label: "怪物获得额外混沌伤害",
    patterns: [/额外.*混沌伤害/],
  },
  {
    code: "extra_elemental_damage",
    severity: "high",
    label: "怪物获得额外元素伤害",
    patterns: [/额外.*(火焰|冰霜|闪电|元素).*伤害/],
  },
  {
    code: "elemental_penetration",
    severity: "high",
    label: "怪物元素穿透",
    patterns: [/穿透.*(抗性|元素)/, /(火焰|冰霜|闪电)穿透/],
  },
  {
    code: "monster_crit",
    severity: "high",
    label: "怪物暴击几率提高",
    patterns: [/怪物.*暴击几率.*(提高|增加)/],
  },
  {
    code: "monster_crit_damage",
    severity: "high",
    label: "怪物暴击伤害加成提高",
    patterns: [/怪物.*暴击伤害.*(提高|增加)/],
  },
  {
    code: "no_regen",
    severity: "critical",
    label: "玩家无法回复生命/魔力/能量护盾",
    patterns: [/无法回复(生命|魔力|能量护盾)/, /不能回复(生命|魔力|能量护盾)/],
  },
  {
    code: "reduced_recovery",
    severity: "high",
    label: "玩家回复速率降低",
    patterns: [/(降低|减少).*(生命|魔力|能量护盾).*(回复|恢复)/],
  },
  {
    code: "player_loss_dot",
    severity: "critical",
    label: "玩家每秒持续损失生命",
    patterns: [/每秒.*(损失|失去|受到).*(生命|魔力|能量护盾)/],
  },
  {
    code: "reduced_armour",
    severity: "medium",
    label: "玩家护甲降低",
    patterns: [/(降低|减少).*护甲/],
  },
  {
    code: "reduced_evasion",
    severity: "medium",
    label: "玩家闪避降低",
    patterns: [/(降低|减少).*闪避/],
  },
  {
    code: "monster_damage",
    severity: "high",
    label: "怪物伤害提高",
    patterns: [/怪物(?!.*额外)(?!.*暴击).*(伤害|攻击).*(提高|增加)/],
  },
  {
    code: "monster_speed",
    severity: "medium",
    label: "怪物攻击/移动速度提高",
    patterns: [/怪物.*(移动|攻击|施法)速度.*(提高|增加)/],
  },
  {
    code: "extra_projectiles",
    severity: "high",
    label: "怪物额外投射物",
    patterns: [/额外.*投射物/],
  },
  {
    code: "ailment_chance",
    severity: "medium",
    label: "怪物异常状态几率提高",
    patterns: [/(点燃|冰冻|感电|中毒|流血).*(几率|概率).*(提高|增加)/],
  },
];

const SEVERITY_SCORE: Readonly<Record<DangerSeverity, number>> = {
  critical: 3,
  high: 2,
  medium: 1,
  low: 0.5,
};

export function matchDangerTags(modLines: readonly string[]): WaystoneDangerTag[] {
  const tags: WaystoneDangerTag[] = [];
  const seen = new Set<DangerTagCode>();
  for (const line of modLines) {
    const subject = line.replace(/\s+/g, "");
    for (const rule of WAYSTONE_DANGER_RULES) {
      if (seen.has(rule.code)) continue;
      if (rule.patterns.some((pattern) => pattern.test(subject))) {
        seen.add(rule.code);
        tags.push({
          code: rule.code,
          severity: rule.severity,
          label: rule.label,
          matchedText: line,
        });
      }
    }
  }
  return tags;
}

export function computeDangerScore(tags: readonly WaystoneDangerTag[]): number {
  const raw = tags.reduce((sum, tag) => sum + SEVERITY_SCORE[tag.severity], 0);
  return Math.round(raw * 10) / 10;
}
