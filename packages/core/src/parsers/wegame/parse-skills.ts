import type { OfficialSkillDps, SkillGem, SkillGroup } from "@poe2-copilot/contracts";
import { asArray, asRecord, readNumber, readString } from "./raw-fields.js";
import { cleanModText, stripRichText } from "./richtext.js";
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

/** 保留原始等级文本（如 "20(最高等级)"），供技能页 1:1 展示。 */
function propertyText(properties: unknown, label: string): string | null {
  for (const entry of asArray(properties)) {
    const prop = asRecord(entry);
    if (prop === null) continue;
    const name = readString(prop, "name");
    if (name === null || !name.includes(label)) continue;
    for (const pair of asArray(prop.values)) {
      const first = asArray(pair)[0];
      if (typeof first !== "string") continue;
      const text = stripRichText(first);
      if (text.length > 0) return text;
    }
  }
  return null;
}

function gemDescriptions(node: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const tab of asArray(node.gemTabs)) {
    for (const page of asArray(asRecord(tab)?.pages)) {
      for (const stat of asArray(asRecord(page)?.stats)) {
        const text = cleanModText(stat);
        if (text !== null && !out.includes(text)) out.push(text);
      }
    }
  }
  return out;
}

function gemFromNode(node: Record<string, unknown>, support: boolean): SkillGem | null {
  const rawName = readString(node, "baseType") ?? readString(node, "typeLine");
  if (rawName === null) return null;
  const name = stripRichText(rawName);
  if (name.length === 0) return null;
  const icon = readString(node, "icon");
  const gemSkillIcon = readString(node, "gemSkill");
  const levelText = propertyText(node.properties, "等级");
  const descriptions = gemDescriptions(node);
  return {
    name,
    level: propertyNumber(node.properties, "等级"),
    quality: propertyNumber(node.properties, "品质"),
    support,
    enabled: node.enabled !== false && node.disabled !== true && node.isEnabled !== false,
    ...(typeof node.corrupted === "boolean" ? { corrupted: node.corrupted } : {}),
    ...(icon !== null ? { icon } : {}),
    ...(gemSkillIcon !== null ? { gemSkillIcon } : {}),
    ...(levelText !== null ? { levelText } : {}),
    ...(descriptions.length > 0 ? { descriptions: descriptions.slice(0, 12) } : {}),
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
  const rawLabel = readString(node, "baseType");
  const label = rawLabel === null ? null : stripRichText(rawLabel);
  const inventoryId = readString(node, "inventoryId");
  return {
    group: {
      label: label !== null && label.length > 0 ? label : null,
      enabled: node.enabled !== false && node.disabled !== true && node.isEnabled !== false,
      mainSkill: main.name,
      gems,
      ...(inventoryId === "AscendancySkills" ? { source: inventoryId } : {}),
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
