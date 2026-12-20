import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { BuildDetail, SimCoverage } from "@poe2-copilot/contracts";
import type { CalcStatsResult } from "@poe2-copilot/pob-bridge";

export interface SimCoverageCandidateItem {
  readonly name?: string | null | undefined;
  readonly baseType?: string | null | undefined;
  readonly rawText?: string | null | undefined;
}

export interface BuildSimCoverageInput {
  readonly detail: BuildDetail;
  readonly panel: CalcStatsResult;
  readonly warnings: readonly string[];
  readonly extraItems?: readonly SimCoverageCandidateItem[];
}

interface UnmodeledRule {
  readonly patterns: readonly string[];
  readonly label: string;
}

const PARTIAL_1_0_SKILLS: readonly UnmodeledRule[] = [
  {
    patterns: ["灵体穿刺", "Spectral Impale"],
    label: "灵体穿刺（穿刺层数引爆爆发暂未建模）",
  },
  {
    patterns: ["黑暗之蚀", "Eclipse"],
    label: "黑暗之蚀（潜行联动爆发增益暂未建模）",
  },
  {
    patterns: ["蝙翼迷雾", "Batwing Brume"],
    label: "蝙翼迷雾（贝尔蒙德之厄触发风暴暂未建模）",
  },
  {
    patterns: ["马雷格罗的完美", "Maligaro's Extraction", "Maligaro's Perfection"],
    label: "马雷格罗的完美（拔除穿刺叠层释放暂未建模）",
  },
];

const PARTIAL_1_0_ITEMS: readonly UnmodeledRule[] = [
  {
    patterns: ["贝尔蒙德之厄", "Belmund's Bane"],
    label: "贝尔蒙德之厄（5 层穿刺提取与蝙翼迷雾联动暂未建模）",
  },
  {
    patterns: ["苍白王谕", "Pale King's Writ", "Pale Sovereign's Demand"],
    label: "苍白王谕（亲和条件触发加成暂未建模）",
  },
  {
    patterns: ["圣洁君临", "The Hallowed Monarch"],
    label: "圣洁君临（击杀稀有怪偷取词缀暂未建模）",
  },
];

const MAX_UNMODELED_MODS = 30;

let cachedEnToCnGems: ReadonlyMap<string, string> | null = null;

function loadEnToCnGems(): ReadonlyMap<string, string> {
  if (cachedEnToCnGems !== null) return cachedEnToCnGems;
  const path = fileURLToPath(new URL("../../data/dict/gems.json", import.meta.url));
  const parsed = JSON.parse(readFileSync(path, "utf8")) as {
    gems: Record<string, string>;
  };
  const map = new Map<string, string>();
  for (const [en, cn] of Object.entries(parsed.gems)) {
    if (en.trim().length > 0 && cn.trim().length > 0) {
      map.set(en.trim(), cn.trim());
    }
  }
  cachedEnToCnGems = map;
  return map;
}

function matchesAnyPattern(haystacks: readonly string[], patterns: readonly string[]): boolean {
  for (const raw of haystacks) {
    const lower = raw.toLowerCase();
    for (const pattern of patterns) {
      const target = pattern.toLowerCase();
      if (lower === target || lower.includes(target)) return true;
    }
  }
  return false;
}

function localizeSkillName(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const enToCn = loadEnToCnGems();
  return enToCn.get(trimmed) ?? trimmed;
}

function isChineseConversionWarning(line: string): boolean {
  return /[\u3400-\u9fff]/.test(line);
}

/**
 * 生成确定性的 PoB2 1.0 伤害/防御覆盖率报告：
 * - 如实暴露当前实际选中的主技能与补丁包版本；
 * - 对 PoB2 尚未建模的 1.0 爆发联动机制（灵体穿刺、贝尔蒙德之厄、苍白王谕、圣洁君临等）绝不伪造系数，统一在此披露并标记 dpsReliable=false。
 */
export function buildSimCoverage(input: BuildSimCoverageInput): SimCoverage {
  const { detail, panel, warnings, extraItems = [] } = input;
  const activeMainSkill = localizeSkillName(panel.combatDetails?.mainSkill);

  const unmodeledSkills = new Set<string>();
  const unmodeledItems = new Set<string>();
  const unmodeledMods = new Set<string>();

  for (const warning of warnings) {
    const trimmed = warning.trim();
    if (trimmed.length === 0) continue;

    const skippedSkill =
      /技能(?:宝石)?「([^」]+)」(?:未收录|未匹配)/.exec(trimmed)?.[1]?.trim() ?? null;
    if (skippedSkill !== null && skippedSkill.length > 0) {
      unmodeledSkills.add(`${skippedSkill}（当前 PoB2 技能数据暂未收录）`);
      continue;
    }

    if (
      /基底「[^」]+」无法映射到 PoB2 基底，已跳过/.test(trimmed) ||
      /珠宝「[^」]+」无法识别基底/.test(trimmed) ||
      /符文「[^」]+」未映射，已跳过/.test(trimmed)
    ) {
      unmodeledItems.add(trimmed);
      continue;
    }

    const untranslated = /未翻译[：:]\s*(.+)$/.exec(trimmed)?.[1]?.trim() ?? null;
    if (untranslated !== null && untranslated.length > 0) {
      unmodeledMods.add(untranslated);
    }
  }

  const skillTexts: string[] = [];
  if (panel.combatDetails?.mainSkill) skillTexts.push(panel.combatDetails.mainSkill);
  for (const entry of panel.combatDetails?.skillBreakdown ?? []) {
    skillTexts.push(entry.name);
  }
  for (const group of detail.skills) {
    if (!group.enabled) continue;
    if (group.mainSkill) skillTexts.push(group.mainSkill);
    if (group.label) skillTexts.push(group.label);
    for (const gem of group.gems) {
      if (gem.enabled) skillTexts.push(gem.name);
    }
  }
  for (const gear of detail.gear) {
    for (const mod of [
      ...(gear.implicitMods ?? []),
      ...(gear.explicitMods ?? gear.mods ?? []),
      ...(gear.enchantMods ?? []),
    ]) {
      if (/(?:赋予技能|获得技能|Grants Skill|Trigger)\b/i.test(mod) || /赋予技能|触发/.test(mod)) {
        skillTexts.push(mod);
      }
    }
  }

  for (const rule of PARTIAL_1_0_SKILLS) {
    if (matchesAnyPattern(skillTexts, rule.patterns)) {
      unmodeledSkills.add(rule.label);
    }
  }

  const itemTexts: string[] = [];
  for (const gear of detail.gear) {
    if (gear.name) itemTexts.push(gear.name);
    if (gear.baseType) itemTexts.push(gear.baseType);
    if (gear.rawText) itemTexts.push(gear.rawText);
  }
  for (const jewel of detail.tree.jewels ?? []) {
    if (jewel.jewelName) itemTexts.push(jewel.jewelName);
    if (jewel.item?.name) itemTexts.push(jewel.item.name);
    if (jewel.item?.baseType) itemTexts.push(jewel.item.baseType);
    if (jewel.item?.rawText) itemTexts.push(jewel.item.rawText);
  }
  for (const extra of extraItems) {
    if (extra.name) itemTexts.push(extra.name);
    if (extra.baseType) itemTexts.push(extra.baseType);
    if (extra.rawText) itemTexts.push(extra.rawText);
  }

  for (const rule of PARTIAL_1_0_ITEMS) {
    if (matchesAnyPattern(itemTexts, rule.patterns)) {
      unmodeledItems.add(rule.label);
    }
  }

  for (const engineWarning of panel.engineWarnings ?? []) {
    const trimmed = engineWarning.trim();
    if (
      trimmed.length === 0 ||
      trimmed.startsWith("Missing optional stat description:") ||
      trimmed.startsWith("Failed stat probe:") ||
      isChineseConversionWarning(trimmed)
    ) {
      continue;
    }
    unmodeledMods.add(trimmed);
  }

  const skillsList = [...unmodeledSkills];
  const itemsList = [...unmodeledItems];
  const modsList = [...unmodeledMods].slice(0, MAX_UNMODELED_MODS);
  const hasPositiveDps =
    typeof panel.fullDps === "number" && Number.isFinite(panel.fullDps) && panel.fullDps > 0;
  const dpsReliable =
    hasPositiveDps && activeMainSkill !== null && skillsList.length === 0 && itemsList.length === 0;

  return {
    dpsReliable,
    activeMainSkill,
    unmodeledSkills: skillsList,
    unmodeledItems: itemsList,
    unmodeledMods: modsList,
    patchVersion: panel.patchVersion ?? null,
  };
}
