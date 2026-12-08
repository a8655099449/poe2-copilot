import type {
  DangerSeverity,
  DefensePanel,
  SimDiagnoseDefenseInput,
  Vulnerability,
  WaystoneDangerTag,
} from "@poe2-copilot/contracts";
import { RESIST_CAP } from "@poe2-copilot/contracts";
import { parseCnClipboardText } from "../parsers/cn-clipboard/parse-clipboard.js";
import { computeDangerScore, matchDangerTags } from "../parsers/cn-clipboard/waystone-danger.js";

export type RiskLevel = "low" | "medium" | "high" | "critical";

export interface MapModInfo {
  readonly mods: readonly string[];
  readonly dangerTags: readonly WaystoneDangerTag[];
  readonly dangerScore: number;
}

const ELEMENT_LABELS: Readonly<Record<"fire" | "cold" | "lightning", string>> = {
  fire: "火焰",
  cold: "冰霜",
  lightning: "闪电",
};

/** T15 物理一击线参考危险线：1000 + 500 × (tier - 1)。仅作静态风险阈值，不是模拟值。 */
export function physMaxHitDangerLine(targetTier: number): number {
  return 1000 + 500 * (Math.max(1, targetTier) - 1);
}

function fromModLines(mods: readonly string[]): MapModInfo {
  const tags = matchDangerTags(mods);
  return { mods, dangerTags: tags, dangerScore: computeDangerScore(tags) };
}

/** 兼容「整个换界石 Ctrl+C 文本」与「裸词缀行数组/多行文本」两种输入。 */
export function parseMapModInput(input: SimDiagnoseDefenseInput["mapTextOrMods"]): MapModInfo {
  if (input === undefined) return { mods: [], dangerTags: [], dangerScore: 0 };
  if (Array.isArray(input)) {
    return fromModLines(input.map((line) => line.trim()).filter((line) => line.length > 0));
  }
  const text = input.trim();
  if (text.includes("稀 有 度") || text.includes("稀有度")) {
    try {
      const parsed = parseCnClipboardText(text);
      if (parsed.waystone !== null) {
        return {
          mods: parsed.waystone.mods.map((mod) => mod.text),
          dangerTags: parsed.waystone.dangerTags,
          dangerScore: parsed.waystone.dangerScore,
        };
      }
      return fromModLines(parsed.explicitMods.map((mod) => mod.text));
    } catch {
      // 不是合法物品文本时按裸词缀行处理。
    }
  }
  return fromModLines(
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0),
  );
}

export interface AnalyzeDefenseParams {
  readonly baseline: DefensePanel;
  readonly withMapMods: DefensePanel | null;
  readonly dangerTags: readonly WaystoneDangerTag[];
  readonly targetTier: number;
}

export interface DefenseAnalysis {
  readonly riskLevel: RiskLevel;
  readonly vulnerabilities: Vulnerability[];
}

const SEVERITY_RANK: Readonly<Record<DangerSeverity, number>> = {
  critical: 3,
  high: 2,
  medium: 1,
  low: 0,
};

export function analyzeDefense(params: AnalyzeDefenseParams): DefenseAnalysis {
  const { baseline, withMapMods, dangerTags, targetTier } = params;
  const vulnerabilities: Vulnerability[] = [];
  const seen = new Set<string>();

  const push = (entry: Vulnerability): void => {
    if (seen.has(entry.code)) return;
    seen.add(entry.code);
    vulnerabilities.push(entry);
  };

  for (const element of ["fire", "cold", "lightning"] as const) {
    const value = baseline.resists[element];
    if (value === null || value >= RESIST_CAP) continue;
    push({
      code: `uncapped_${element}_resist`,
      severity: value < 0 ? "critical" : "high",
      label: `${ELEMENT_LABELS[element]}抗性未达 ${RESIST_CAP}% 上限`,
      detail: `当前 ${ELEMENT_LABELS[element]}抗性 ${value}%，距 ${RESIST_CAP}% 还差 ${RESIST_CAP - value} 点。`,
      metric: value,
      threshold: RESIST_CAP,
    });
  }

  const chaos = baseline.resists.chaos;
  if (chaos !== null && chaos < 0) {
    push({
      code: "negative_chaos_resist",
      severity: "critical",
      label: "混沌抗性为负数",
      detail: `当前混沌抗性 ${chaos}%，额外混沌伤害词缀会直接放大为致命一击。`,
      metric: chaos,
      threshold: 0,
    });
  } else if (chaos !== null && chaos < 30) {
    push({
      code: "low_chaos_resist",
      severity: "high",
      label: "混沌抗性偏低",
      detail: `当前混沌抗性 ${chaos}%，低于 30% 安全线，遇到额外混沌伤害词缀极易猝死。`,
      metric: chaos,
      threshold: 30,
    });
  }

  const dangerLine = physMaxHitDangerLine(targetTier);
  const physMaxHit = baseline.maxHit.phys;
  if (physMaxHit !== null && physMaxHit < dangerLine) {
    push({
      code: "low_phys_max_hit",
      severity: physMaxHit < dangerLine * 0.6 ? "critical" : "high",
      label: `物理一击线低于 T${targetTier} 危险线`,
      detail: `当前物理最大承受伤害 ${Math.round(physMaxHit)}，T${targetTier} 参考危险线 ${dangerLine}。`,
      metric: physMaxHit,
      threshold: dangerLine,
    });
  }

  if (withMapMods !== null && baseline.ehp !== null && withMapMods.ehp !== null) {
    const dropPct = baseline.ehp > 0 ? ((baseline.ehp - withMapMods.ehp) / baseline.ehp) * 100 : 0;
    if (dropPct >= 25) {
      push({
        code: "map_mods_ehp_drop",
        severity: dropPct >= 40 ? "critical" : "high",
        label: "叠加地图词缀后有效血量大幅下跌",
        detail: `有效血量由 ${Math.round(baseline.ehp)} 降至 ${Math.round(withMapMods.ehp)}（-${dropPct.toFixed(1)}%）。`,
        metric: withMapMods.ehp,
        threshold: baseline.ehp * 0.75,
      });
    }
    const physDrop =
      physMaxHit !== null && withMapMods.maxHit.phys !== null
        ? physMaxHit - withMapMods.maxHit.phys
        : 0;
    if (physDrop > 0 && withMapMods.maxHit.phys !== null && withMapMods.maxHit.phys < dangerLine) {
      push({
        code: "map_mods_phys_max_hit_below_line",
        severity: "critical",
        label: "地图词缀叠加后物理一击线跌破危险线",
        detail: `叠加词缀后物理一击线 ${Math.round(withMapMods.maxHit.phys)}，低于 T${targetTier} 危险线 ${dangerLine}。`,
        metric: withMapMods.maxHit.phys,
        threshold: dangerLine,
      });
    }
  }

  const noRegen = dangerTags.some(
    (tag) => tag.code === "no_regen" || tag.code === "reduced_recovery",
  );
  const lifeRecovery = baseline.recovery.lifePerSecond ?? 0;
  const esRecovery = baseline.recovery.esPerSecond ?? 0;
  if (noRegen && lifeRecovery <= 0 && esRecovery <= 0) {
    push({
      code: "no_recovery_with_no_regen",
      severity: "critical",
      label: "地图禁止/削弱回复且角色没有回复来源",
      detail: "换界石词缀削弱回复，同时面板生命/护盾每秒回复均为 0，持续消耗下无法自愈。",
      metric: Math.max(lifeRecovery, esRecovery),
      threshold: 0,
    });
  }

  for (const tag of dangerTags) {
    if (tag.severity !== "critical") continue;
    push({
      code: `lethal_map_mod_${tag.code}`,
      severity: "critical",
      label: `致命地图词缀：${tag.label}`,
      detail: `换界石词缀「${tag.matchedText ?? tag.label}」与当前防御体系直接冲突，属于禁打词缀。`,
    });
  }

  const worst = vulnerabilities.reduce<DangerSeverity>(
    (acc, entry) => (SEVERITY_RANK[entry.severity] > SEVERITY_RANK[acc] ? entry.severity : acc),
    "low",
  );
  return { riskLevel: worst, vulnerabilities };
}
