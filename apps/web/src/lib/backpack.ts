import type {
  BackpackItem,
  GearSlot,
  ParsedItem,
  SkillGem,
  SkillGroup,
  TreeJewel,
  WeaponSet,
} from "@poe2-copilot/contracts";
import { buildItemText, draftFromJewel, EQUIPMENT_SLOTS } from "./item-builder.js";
import { translateBaseType, translateGem } from "./poe2-cn-dict.js";

export const BACKPACK_PAGE_SIZE = 40;

export interface BuildDraft {
  activeWeaponSet?: WeaponSet;
  gear: GearSlot[];
  hashes: number[];
  jewels: TreeJewel[];
  skills: SkillGroup[];
  backpack: BackpackItem[];
}

export type PackTarget =
  | { kind: "gear" | "jewel"; slot: string }
  | { kind: "gem"; group: number; support: boolean };

export function engineSlot(item: GearSlot): string {
  const slots: Record<string, string> = {
    Weapon: "Weapon 1",
    Weapon2: "Weapon 1 Swap",
    Offhand: "Weapon 2",
    Offhand2: "Weapon 2 Swap",
    Helm: "Helmet",
    BodyArmour: "Body Armour",
    Ring: "Ring 1",
    Ring2: "Ring 2",
    Ring3: "Ring 3",
  };
  if (item.slot === "Flask") {
    const index = item.slotIndex ?? 0;
    return index < 2 ? `Flask ${index + 1}` : `Charm ${index - 1}`;
  }
  return slots[item.slot] ?? item.slot;
}

export function packItem(
  item: GearSlot,
  source: BackpackItem["source"],
  kind: BackpackItem["kind"] = "gear",
): BackpackItem {
  return {
    id: crypto.randomUUID(),
    item,
    kind,
    slotHint: engineSlot(item),
    rawText: item.rawText ?? "",
    source,
    createdAt: new Date().toISOString(),
  };
}

export function packGem(gem: SkillGem, source: BackpackItem["source"]): BackpackItem {
  const item: GearSlot = {
    slot: "技能",
    name: gem.name,
    baseType: null,
    rarity: "gem",
    itemLevel: null,
    corrupted: gem.corrupted ?? false,
    icon: gem.gemSkillIcon ?? gem.icon,
    properties: [
      ...(gem.level === null ? [] : [{ name: "技能等级", values: [String(gem.level)] }]),
      ...(gem.quality === null ? [] : [{ name: "品质", values: [String(gem.quality)] }]),
    ],
  };
  return { ...packItem(item, source, "gem"), gem };
}

export function gemOf(packed: BackpackItem): SkillGem | null {
  if (packed.kind !== "gem") return null;
  if (packed.gem) return packed.gem;
  const property = (label: string) => {
    const text = packed.item.properties?.find((entry) => entry.name === label)?.values[0] ?? "";
    const value = Number.parseInt(text, 10);
    return Number.isFinite(value) ? value : null;
  };
  return {
    name: packed.item.name,
    support: /辅助宝石|Support Gem/i.test(packed.rawText),
    level: property("技能等级"),
    quality: property("品质"),
    enabled: true,
    corrupted: packed.item.corrupted,
    icon: packed.item.icon,
  };
}

export function gemFromParsed(item: ParsedItem): SkillGem {
  return {
    name: item.name,
    level: item.gem?.level ?? null,
    quality: item.quality,
    support: item.gem?.support ?? false,
    corrupted: item.corrupted,
    enabled: true,
  };
}

function gemKey(name: string): string {
  return translateGem(name).replace(/\s+(?:I{1,3}|[123])$/i, "");
}

export function canEquipGem(
  draft: BuildDraft,
  packed: BackpackItem,
  target: Extract<PackTarget, { kind: "gem" }>,
): boolean {
  const gem = gemOf(packed);
  if (!gem || gem.support !== target.support) return false;
  const group = draft.skills[target.group];
  if (!group) return !target.support && target.group === draft.skills.length;
  if (!target.support) return !group.gems.some((entry) => !entry.support);
  const assists = group.gems.filter((entry) => entry.support);
  return (
    group.gems.some((entry) => !entry.support) &&
    assists.length < 5 &&
    !assists.some((entry) => gemKey(entry.name) === gemKey(gem.name))
  );
}

export function equipGem(
  draft: BuildDraft,
  packed: BackpackItem,
  target: Extract<PackTarget, { kind: "gem" }>,
): BuildDraft {
  const gem = gemOf(packed);
  if (
    !gem ||
    !canEquipGem(draft, packed, target) ||
    !draft.backpack.some(({ id }) => id === packed.id)
  )
    return draft;
  const skills = [...draft.skills];
  const group = skills[target.group] ?? { label: null, enabled: true, mainSkill: null, gems: [] };
  skills[target.group] = {
    ...group,
    mainSkill: target.support ? group.mainSkill : gem.name,
    gems: target.support ? [...group.gems, gem] : [gem, ...group.gems],
  };
  return { ...draft, skills, backpack: draft.backpack.filter(({ id }) => id !== packed.id) };
}

export function removeGem(draft: BuildDraft, groupIndex: number, gemIndex: number): BuildDraft {
  const group = draft.skills[groupIndex];
  const gem = group?.gems[gemIndex];
  if (!group || !gem) return draft;
  const gems = group.gems.filter((_, index) => index !== gemIndex);
  const skills = [...draft.skills];
  skills[groupIndex] = {
    ...group,
    mainSkill:
      (
        gems.find((entry) => !entry.support && entry.name === group.mainSkill) ??
        gems.find((entry) => !entry.support)
      )?.name ?? null,
    gems,
  };
  return { ...draft, skills, backpack: [...draft.backpack, packGem(gem, "unequipped")] };
}

export function setMainSkill(draft: BuildDraft, groupIndex: number): BuildDraft {
  const target = draft.skills[groupIndex];
  if (!target) return draft;
  const skills = draft.skills.map((group, index) => ({
    ...group,
    isMain: index === groupIndex,
  }));
  return { ...draft, skills };
}

export function gearFromParsed(item: ParsedItem, slot: string, rawText: string): GearSlot {
  return {
    slot,
    name: item.name,
    baseType: item.baseType,
    rarity: item.rarity,
    itemLevel: item.itemLevel,
    corrupted: item.corrupted,
    rawText,
    mods: [...item.implicitMods, ...item.explicitMods].map((mod) => mod.text),
    implicitMods: item.implicitMods.map((mod) => mod.text),
    explicitMods: item.explicitMods.map((mod) => mod.text),
    properties: [
      ...(item.gem?.level == null ? [] : [{ name: "技能等级", values: [String(item.gem.level)] }]),
      ...(item.quality === null ? [] : [{ name: "品质", values: [String(item.quality)] }]),
    ],
    requirements: Object.entries(item.requirements ?? {}).flatMap(([key, value]) =>
      value === null
        ? []
        : [
            {
              name:
                (
                  {
                    level: "等级",
                    strength: "力量",
                    dexterity: "敏捷",
                    intelligence: "智慧",
                  } as Record<string, string>
                )[key] ?? key,
              value: String(value),
            },
          ],
    ),
    flavourText: item.flavourText,
  };
}

export function jewelGear(jewel: TreeJewel): GearSlot {
  if (jewel.item) return jewel.item;
  const draft = draftFromJewel(jewel);
  return {
    slot: jewel.socketName,
    name: jewel.jewelName,
    baseType: draft.base,
    rarity: draft.rarity,
    itemLevel: null,
    corrupted: false,
    mods: jewel.mods,
    icon: jewel.icon,
    rawText: buildItemText("插槽 1", draft, new Map()),
  };
}

export function removeGear(draft: BuildDraft, item: GearSlot): BuildDraft {
  return {
    ...draft,
    gear: draft.gear.filter((entry) => entry !== item),
    backpack: [...draft.backpack, packItem(item, "unequipped")],
  };
}

export function equipGear(draft: BuildDraft, packed: BackpackItem, slot: string): BuildDraft {
  const old = draft.gear.find((item) => engineSlot(item) === slot);
  const item = {
    ...packed.item,
    slot,
    slotIndex: null,
    ...(packed.rawText ? { rawText: packed.rawText } : {}),
  };
  return {
    ...draft,
    gear: [...draft.gear.filter((entry) => entry !== old), item],
    backpack: [
      ...draft.backpack.filter((entry) => entry.id !== packed.id),
      ...(old ? [packItem(old, "unequipped")] : []),
    ],
  };
}

export function equipJewel(
  draft: BuildDraft,
  packed: BackpackItem,
  socketName: string,
  old?: TreeJewel,
): BuildDraft {
  const item = {
    ...packed.item,
    slot: socketName,
    ...(packed.rawText ? { rawText: packed.rawText } : {}),
  };
  const rarity = ["normal", "magic", "rare", "unique"].indexOf(item.rarity);
  return {
    ...draft,
    jewels: [
      ...draft.jewels.filter((jewel) => jewel !== old),
      {
        socketName,
        jewelName: item.name,
        mods: item.mods ?? [],
        icon: item.icon,
        rarity: Math.max(0, rarity),
        item,
      },
    ],
    backpack: [
      ...draft.backpack.filter((entry) => entry.id !== packed.id),
      ...(old ? [packItem(jewelGear(old), "unequipped", "jewel")] : []),
    ],
  };
}

const CLASS_SLOT_HINTS: readonly [RegExp, readonly string[]][] = [
  [/药剂/, ["Flask 1", "Flask 2"]],
  [/咒符/, ["Charm 1", "Charm 2", "Charm 3"]],
  [/戒指/, ["Ring 1", "Ring 2", "Ring 3"]],
  [/项链/, ["Amulet"]],
  [/腰带/, ["Belt"]],
  [/头盔/, ["Helmet"]],
  [/胸甲|身体/, ["Body Armour"]],
  [/手套/, ["Gloves"]],
  [/鞋|靴/, ["Boots"]],
  [/盾|法器|箭袋|权杖/, ["Weapon 2"]],
  [/单手|双手|剑|斧|锤|弓|十字弓|长矛|长棍|法杖|战杖/, ["Weapon 1"]],
];

export function slotCandidatesOf(item: ParsedItem | null): string[] {
  if (item === null || item.kind !== "equipment") return [];
  const cls = item.itemClass ?? "";
  const base = translateBaseType(item.baseType) ?? "";
  for (const [pattern, slots] of CLASS_SLOT_HINTS) {
    if (pattern.test(cls)) return [...slots];
  }
  for (const [pattern, slots] of CLASS_SLOT_HINTS) {
    if (pattern.test(base)) return [...slots];
  }
  return [];
}

export function gearTargets(item: BackpackItem): string[] {
  if (item.kind !== "gear") return [];
  const slot = item.slotHint ?? engineSlot(item.item);
  if (slot.startsWith("Ring")) return ["Ring 1", "Ring 2", "Ring 3"];
  if (slot.startsWith("Flask")) {
    const base = translateBaseType(item.item.baseType) ?? "";
    if (/生命|Life/i.test(base)) return ["Flask 1"];
    if (/魔力|Mana/i.test(base)) return ["Flask 2"];
    return ["Flask 1", "Flask 2"];
  }
  if (slot.startsWith("Charm")) return ["Charm 1", "Charm 2", "Charm 3"];
  if (slot.startsWith("Weapon")) {
    const base = translateBaseType(item.item.baseType) ?? "";
    if (/盾|法器|箭袋|权杖|Shield|Focus|Quiver|Sceptre/i.test(base))
      return ["Weapon 2", "Weapon 2 Swap"];
    if (isTwoHanded(base) || /法杖|长矛|战矛|Wand|Spear/i.test(base))
      return ["Weapon 1", "Weapon 1 Swap"];
    return [
      slot,
      ...["Weapon 1", "Weapon 1 Swap", "Weapon 2", "Weapon 2 Swap"].filter(
        (target) => target !== slot,
      ),
    ];
  }
  return slot ? [slot] : [];
}

function isTwoHanded(base: string): boolean {
  return /双手|弓|弩|长棍|战杖|Two.Hand(?:ed)?|Bow|Crossbow|Quarterstaff|Warstaff|Talisman/i.test(
    base,
  );
}

export function canEquipGear(draft: BuildDraft, item: BackpackItem, slot: string): boolean {
  if (!gearTargets(item).includes(slot) || !EQUIPMENT_SLOTS.some(([id]) => id === slot))
    return false;
  if (!slot.startsWith("Weapon")) return true;
  const suffix = slot.endsWith(" Swap") ? " Swap" : "";
  const main = slot.startsWith("Weapon 1");
  const other = draft.gear.find(
    (gear) => engineSlot(gear) === `Weapon ${main ? "2" : "1"}${suffix}`,
  );
  const candidateBase = translateBaseType(item.item.baseType) ?? "";
  const otherBase = translateBaseType(other?.baseType ?? null) ?? "";
  const mainBase = main ? candidateBase : otherBase;
  const offBase = main ? otherBase : candidateBase;
  if (/箭袋|Quiver/i.test(offBase)) return /弓|\bBow\b/i.test(mainBase);
  return !isTwoHanded(mainBase) || (main && !other);
}
