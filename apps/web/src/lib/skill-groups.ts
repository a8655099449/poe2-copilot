import type { SkillGroup } from "@poe2-copilot/contracts";
import { translateGem } from "./poe2-cn-dict.js";

export interface SkillGroupRow {
  group: SkillGroup;
  index: number;
  primaryGemIndex: number;
}

function matchesSkillName(candidate: string | null | undefined, target: string | null): boolean {
  if (!candidate || !target) return false;
  const rawCandidate = candidate.trim().toLowerCase();
  const rawTarget = target.trim().toLowerCase();
  if (rawCandidate === rawTarget) return true;
  return translateGem(candidate).trim().toLowerCase() === translateGem(target).trim().toLowerCase();
}

export function skillGroupRows(skills: readonly SkillGroup[], mainSkill: string | null) {
  const rows = skills.map((group, index): SkillGroupRow => {
    const named = group.gems.findIndex((gem) => !gem.support && gem.name === group.mainSkill);
    return {
      group,
      index,
      primaryGemIndex: named !== -1 ? named : group.gems.findIndex((gem) => !gem.support),
    };
  });
  const eligible = rows.filter(
    ({ group, primaryGemIndex }) => group.enabled && group.gems[primaryGemIndex]?.enabled,
  );
  const primary =
    eligible.find(({ group }) => group.isMain) ??
    eligible.find(
      ({ group, primaryGemIndex }) =>
        matchesSkillName(group.gems[primaryGemIndex]?.name, mainSkill) ||
        matchesSkillName(group.mainSkill, mainSkill),
    ) ??
    eligible.find(({ group }) =>
      group.gems.some((gem) => gem.enabled && matchesSkillName(gem.name, mainSkill)),
    ) ??
    eligible.find(({ group }) => group.source !== "AscendancySkills") ??
    eligible[0];
  const embeddedIndex =
    primary &&
    mainSkill !== null &&
    !matchesSkillName(primary.group.gems[primary.primaryGemIndex]?.name, mainSkill)
      ? primary.group.gems.findIndex((gem) => gem.enabled && matchesSkillName(gem.name, mainSkill))
      : -1;
  const embeddedMainGemIndex = embeddedIndex >= 0 ? embeddedIndex : null;
  const bySkill = new Map<string, SkillGroupRow[]>();
  for (const row of rows) {
    const skill = row.group.gems[row.primaryGemIndex]?.name;
    const key = skill ? translateGem(skill).trim().toLowerCase() : `empty:${row.index}`;
    const siblings = bySkill.get(key);
    if (siblings) siblings.push(row);
    else bySkill.set(key, [row]);
  }
  const sections = [...bySkill.entries()].map(([key, siblings]) => {
    const visible =
      primary && siblings.includes(primary)
        ? primary
        : siblings.reduce((best, row) =>
            (row.group.enabled && !best.group.enabled) ||
            (row.group.enabled === best.group.enabled &&
              row.group.gems.length > best.group.gems.length)
              ? row
              : best,
          );
    return {
      key,
      visible,
      alternatives: siblings.filter((row) => row !== visible),
    };
  });
  const primaryIndex = sections.findIndex(({ visible }) => visible === primary);
  if (primaryIndex > 0) sections.unshift(...sections.splice(primaryIndex, 1));
  return { sections, primary, embeddedMainGemIndex };
}
