import type { GearSlot, TreeJewel } from "@poe2-copilot/contracts";
import { describe, expect, it } from "vitest";
import {
  type BuildDraft,
  canEquipGear,
  canEquipGem,
  equipGear,
  equipGem,
  equipJewel,
  packGem,
  packItem,
  removeGear,
  removeGem,
} from "../src/lib/backpack.js";

const oldRing: GearSlot = {
  slot: "Ring2",
  name: "Old Ring",
  baseType: "Ruby Ring",
  rarity: "rare",
  itemLevel: 80,
  corrupted: false,
  rawText: "old",
};
const newRing = { ...oldRing, name: "New Ring", rawText: "new" };
const oldJewel: TreeJewel = {
  socketName: "插槽 32763",
  jewelName: "Old Jewel",
  mods: ["old"],
  item: { ...oldRing, slot: "插槽 32763" },
};
describe("role backpack", () => {
  it("exchanges exact equipment slots and preserves raw text", () => {
    const packed = packItem(newRing, "craft");
    const draft: BuildDraft = {
      gear: [oldRing],
      hashes: [],
      jewels: [],
      skills: [],
      backpack: [packed],
    };
    const equipped = equipGear(draft, packed, "Ring 2");
    expect(equipped.gear[0]?.name).toBe("New Ring");
    expect(equipped.backpack[0]?.rawText).toBe("old");
    const removed = removeGear(equipped, equipped.gear[0] ?? newRing);
    expect(removed.gear).toHaveLength(0);
    expect(removed.backpack.map((item) => item.rawText)).toEqual(["old", "new"]);
  });
  it("returns replaced jewel to the backpack", () => {
    const packed = packItem({ ...newRing, slot: "Jewel" }, "craft", "jewel");
    const draft: BuildDraft = {
      gear: [],
      hashes: [32763],
      jewels: [oldJewel],
      skills: [],
      backpack: [packed],
    };
    const equipped = equipJewel(draft, packed, "插槽 32763", oldJewel);
    expect(equipped.jewels[0]?.item?.rawText).toBe("new");
    expect(equipped.backpack[0]?.kind).toBe("jewel");
    expect(equipped.backpack[0]?.rawText).toBe("old");
  });

  it("reserves active and support sockets for the correct gems", () => {
    const active = packGem(
      { name: "Spark", level: 20, quality: 12, enabled: true, support: false },
      "clipboard",
    );
    const support = packGem(
      { name: "Arcane Tempo", level: 1, quality: 0, enabled: true, support: true },
      "clipboard",
    );
    const draft: BuildDraft = {
      gear: [],
      hashes: [],
      jewels: [],
      skills: [],
      backpack: [active, support],
    };
    const primary = { kind: "gem", group: 0, support: false } as const;
    const auxiliary = { ...primary, support: true };
    expect(canEquipGem(draft, support, primary)).toBe(false);
    expect(canEquipGem(draft, support, auxiliary)).toBe(false);
    const withSkill = equipGem(draft, active, primary);
    expect(canEquipGem(withSkill, active, auxiliary)).toBe(false);
    const linked = equipGem(withSkill, support, auxiliary);
    expect(linked.skills[0]?.gems).toEqual([active.gem, support.gem]);
    expect(canEquipGem(linked, support, auxiliary)).toBe(false);
    const removed = removeGem(linked, 0, 0);
    expect(removed.skills[0]?.gems).toEqual([support.gem]);
    expect(removed.backpack[0]?.gem).toEqual(active.gem);
    expect(equipGem(removed, removed.backpack[0] ?? active, primary).skills[0]?.gems).toEqual([
      active.gem,
      support.gem,
    ]);
  });

  it("disables shields when a bow occupies the weapon set", () => {
    const bow = { ...oldRing, slot: "Weapon 1", baseType: "Basic Bow" };
    const shield = packItem({ ...oldRing, slot: "Weapon 2", baseType: "Shield" }, "clipboard");
    const quiver = packItem({ ...oldRing, slot: "Weapon 2", baseType: "Quiver" }, "clipboard");
    const draft: BuildDraft = {
      gear: [bow],
      hashes: [],
      jewels: [],
      skills: [],
      backpack: [shield, quiver],
    };
    expect(canEquipGear(draft, shield, "Weapon 1")).toBe(false);
    expect(canEquipGear(draft, shield, "Weapon 2")).toBe(false);
    expect(canEquipGear(draft, shield, "Weapon 2 Swap")).toBe(true);
    expect(canEquipGear(draft, quiver, "Weapon 2")).toBe(true);
    const spear = { ...bow, baseType: "Soaring Spear" };
    expect(canEquipGear({ ...draft, gear: [spear] }, shield, "Weapon 2")).toBe(true);
  });
});
