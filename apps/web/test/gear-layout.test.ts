import type { GearSlot } from "@poe2-copilot/contracts";
import { describe, expect, it } from "vitest";
import { buildDoll } from "../src/lib/gear-layout.js";

function gear(slot: string, name: string, slotIndex?: number): GearSlot {
  return {
    slot,
    name,
    rarity: "rare",
    baseType: null,
    itemLevel: null,
    corrupted: false,
    ...(slotIndex === undefined ? {} : { slotIndex }),
  };
}

describe("装备纸娃娃槽位", () => {
  it.each(["Ring2", "Ring 2"])("单独装备 %s 时仍显示在右戒位", (slot) => {
    const right = gear(slot, "右戒");
    const doll = buildDoll([right], 1);
    expect(doll.get("ring2")?.item).toBe(right);
    expect(doll.has("ring1")).toBe(false);
  });

  it("显式药剂和咒符槽位优先于旧快照的名称匹配", () => {
    const right = gear("Flask", "生命药剂", 1);
    const left = gear("Flask", "旧生命药剂");
    const thirdCharm = gear("Flask", "翡翠咒符", 4);
    const firstCharm = gear("Flask", "旧红玉咒符");
    const doll = buildDoll([right, left, thirdCharm, firstCharm], 1);
    expect(doll.get("lifeFlask")?.item).toBe(left);
    expect(doll.get("manaFlask")?.item).toBe(right);
    expect(doll.get("charm1")?.item).toBe(firstCharm);
    expect(doll.has("charm2")).toBe(false);
    expect(doll.get("charm3")?.item).toBe(thirdCharm);
  });
});
