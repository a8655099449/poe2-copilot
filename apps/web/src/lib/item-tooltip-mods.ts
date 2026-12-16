import type { GearSlot } from "@poe2-copilot/contracts";
import { translateGem, translateItemName, translateModLine } from "./poe2-cn-dict.js";

const GRANTS_SKILL_LINE_RE =
  /^(?:Grants Skill|赋予技能|获得技能)\s*[:：]\s*(?:(?:(?:Level|等级)\s+(\d+)\s+|(\d+)\s*级\s*))?(.+)$/i;

export function extractGrantedSkill(mods: readonly string[]): {
  skillLine: string | null;
  skillName: string | null;
  rest: string[];
} {
  let skillLine: string | null = null;
  let skillName: string | null = null;
  const rest: string[] = [];
  for (const mod of mods) {
    const match = GRANTS_SKILL_LINE_RE.exec(mod.trim());
    if (match?.[3] !== undefined && skillLine === null) {
      const level = match[1] ?? match[2];
      const rawName = match[3].trim();
      const cnName = translateGem(rawName);
      skillName = rawName;
      skillLine = level !== undefined ? `获得技能：等级 ${level} ${cnName}` : `获得技能：${cnName}`;
    } else {
      rest.push(mod);
    }
  }
  return { skillLine, skillName, rest };
}

export const RING_REFLECTION_TEXT = "映射另一枚戒指";
const SOCKET_MOD_RE =
  /^(?:额外获得 \d+ 个技能槽位|获得 \d+ 个额外技能栏位|你只能在该物品中镶嵌.+珠宝)$/;

export function isKalandrasTouch(item: GearSlot): boolean {
  return item.rarity === "unique" && translateItemName(item.name, item.rarity) === "卡兰德之触";
}

export function reflectedRingMods(ring: GearSlot | null): string[] {
  if (ring === null || isKalandrasTouch(ring)) return [];
  const implicit = ring.implicitMods ?? [];
  const enchant = ring.enchantMods ?? [];
  const nonExplicit = new Set([
    ...implicit,
    ...enchant,
    ...(ring.runeMods ?? []),
    ...(ring.socketedRunes ?? []).flatMap((rune) => rune.mods),
  ]);
  const explicit = ring.explicitMods ?? (ring.mods ?? []).filter((mod) => !nonExplicit.has(mod));
  return [...implicit, ...enchant, ...explicit].filter(
    (mod) => !SOCKET_MOD_RE.test(translateModLine(mod).trim()),
  );
}
