import type { OfficialSkillDps, SkillGem, SkillGroup } from "@poe2-copilot/contracts";
import { asArray, asRecord, readNumber, readString } from "./raw-fields.js";
import { aliasCandidates } from "./skill-alias.js";

function propertyNumber(properties: unknown, label: string): number | null {
  for (const entry of asArray(properties)) {
    const prop = asRecord(entry);
    if (prop === null) continue;
    const name = readString(prop, "name");
    if (name === null || !name.includes(label)) continue;
    for (const pair of asArray(prop.values)) {
      const first = asArray(pair)[0];
      const parsed =
        typeof first === "number"
          ? first
          : typeof first === "string"
            ? Number.parseInt(first, 10)
            : Number.NaN;
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

function gemFromNode(node: Record<string, unknown>, support: boolean): SkillGem | null {
  const name = readString(node, "baseType") ?? readString(node, "typeLine");
  if (name === null) return null;
  return {
    name,
    level: propertyNumber(node.properties, "等级"),
    quality: propertyNumber(node.properties, "品质"),
    support,
    enabled: node.corrupted !== true,
  };
}

function parseSkillGroup(raw: unknown): { group: SkillGroup; names: string[] } | null {
  const node = asRecord(raw);
  if (node === null) return null;
  const main = gemFromNode(node, false);
  if (main === null) return null;
  const names = new Set<string>([main.name]);
  const gems: SkillGem[] = [main];
  for (const candidate of asArray(node.socketedItems)) {
    const supportNode = asRecord(candidate);
    if (supportNode === null) continue;
    const support = gemFromNode(supportNode, true);
    if (support === null) continue;
    gems.push(support);
    names.add(support.name);
  }
  for (const tab of asArray(node.gemTabs)) {
    for (const page of asArray(asRecord(tab)?.pages)) {
      const skillName = readString(asRecord(page), "skillName");
      if (skillName !== null) names.add(skillName);
    }
  }
  return {
    group: {
      label: readString(node, "baseType"),
      enabled: node.unmodifiable !== true,
      mainSkill: main.name,
      gems,
    },
    names: [...names],
  };
}

export function parseSkills(raw: unknown): { groups: SkillGroup[]; knownNames: Set<string> } {
  const root = asRecord(raw);
  const groups: SkillGroup[] = [];
  const knownNames = new Set<string>();
  for (const candidate of asArray(root?.skills)) {
    const parsed = parseSkillGroup(candidate);
    if (parsed === null) continue;
    groups.push(parsed.group);
    for (const name of parsed.names) knownNames.add(name);
  }
  return { groups, knownNames };
}

export function parseSkillsDps(raw: unknown, knownNames: ReadonlySet<string>): OfficialSkillDps[] {
  const entries = asArray(asRecord(raw)?.skills_dps);
  const out: OfficialSkillDps[] = [];
  for (const candidate of entries) {
    const node = asRecord(candidate);
    const skillId = readString(node, "id");
    if (node === null || skillId === null) continue;
    const dps = readNumber(node, "dps") ?? 0;
    const skillName = aliasCandidates(skillId).find((name) => knownNames.has(name)) ?? null;
    out.push({ skillId, skillName, dps });
  }
  return out;
}
