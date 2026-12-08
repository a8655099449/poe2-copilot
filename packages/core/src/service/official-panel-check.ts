import type { OfficialPanel, Vulnerability } from "@poe2-copilot/contracts";
import { RESIST_CAP } from "@poe2-copilot/contracts";

const ELEMENT_LABELS = [
  ["fireResist", "火焰抗性", "fire"],
  ["coldResist", "冰霜抗性", "cold"],
  ["lightningResist", "闪电抗性", "lightning"],
] as const;

export interface OfficialPanelAssessment {
  vulnerabilities: Vulnerability[];
  hints: string[];
}

function severityForGap(gap: number): Vulnerability["severity"] {
  if (gap >= 20) return "high";
  if (gap >= 10) return "medium";
  return "low";
}

/**
 * 基于 WeGame 官方面板做轻量静态体检：官方数据没有 Max Hit / EHP，只检查抗性缺口与基础生命池。
 * 结论必须标注 local_store 语义，严禁冒充 pob_engine 模拟结果。
 */
export function assessOfficialPanel(
  panel: OfficialPanel,
  targetTier = 15,
): OfficialPanelAssessment {
  const vulnerabilities: Vulnerability[] = [];
  const missingElements: string[] = [];

  for (const [key, label] of ELEMENT_LABELS) {
    const resist = panel[key];
    if (resist === null || resist >= RESIST_CAP) continue;
    const gap = RESIST_CAP - resist;
    missingElements.push(`${label} ${resist}%（缺口 ${gap}%）`);
    vulnerabilities.push({
      code: "resist_below_cap",
      severity: severityForGap(gap),
      label: `${label}未达 ${RESIST_CAP}% 上限`,
      detail: `WeGame 官方面板 ${label}=${resist}%，距离上限还差 ${gap} 个百分点；T${targetTier} 异界地图元素伤害会显著放大该缺口。`,
      metric: resist,
      threshold: RESIST_CAP,
    });
  }

  if (panel.chaosResist !== null && panel.chaosResist < 0) {
    vulnerabilities.push({
      code: "chaos_resist_negative",
      severity: "medium",
      label: "混沌抗性为负",
      detail: `官方面板混沌抗性=${panel.chaosResist}%，混沌伤害将持续放大，需避免额外混沌伤害词缀。`,
      metric: panel.chaosResist,
      threshold: 0,
    });
  }

  const pool = (panel.life ?? 0) + (panel.energyShield ?? 0);
  const poolThreshold = targetTier >= 10 ? 2500 : 1800;
  if (panel.life !== null && pool < poolThreshold) {
    vulnerabilities.push({
      code: "effective_life_low",
      severity: "medium",
      label: "生命池偏低",
      detail: `官方面板生命+护盾=${pool}，低于 T${targetTier} 参考线 ${poolThreshold}；官方面板不含 Max Hit，实际一击线需 PoB2 引擎。`,
      metric: pool,
      threshold: poolThreshold,
    });
  }

  const hints = [
    "本结论来自 WeGame 官方面板（meta.source=local_store），不含一击线 Max Hit 与精确 EHP；安装 Headless PoB2 并导入 XML 后可解锁精确模拟。",
  ];
  if (missingElements.length > 0) {
    hints.push(
      `抗性缺口：${missingElements.join("、")}；地图请规避「降低最大抗性 / 元素穿透 / 额外元素伤害 / 降低回复」类词缀。`,
    );
  }
  if (vulnerabilities.length === 0) {
    hints.push("三元素抗性均已达到 75% 上限，官方面板未见明显静态缺口。");
  } else {
    hints.push("以上为静态体检结论，涉及生存上限的判断必须等 PoB2 引擎精确计算后再下结论。");
  }
  return { vulnerabilities, hints };
}
