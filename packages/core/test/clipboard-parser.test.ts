import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ClipboardParseError, parseCnClipboardText } from "@poe2-copilot/core";
import { describe, expect, it } from "vitest";

function fixture(name: string): string {
  return readFileSync(
    fileURLToPath(new URL(`../../../fixtures/clipboard/${name}`, import.meta.url)),
    "utf8",
  );
}

describe("国服剪贴板解析器", () => {
  it("解析暗金装备：名称/底材/物等/腐化/显式词缀", () => {
    const item = parseCnClipboardText(fixture("01_unique_armor.txt"));
    expect(item.realm).toBe("cn");
    expect(item.kind).toBe("equipment");
    expect(item.rarity).toBe("unique");
    expect(item.name).toBe("星界旋律");
    expect(item.baseType).toBe("专家级 信徒长袍");
    expect(item.itemLevel).toBe(72);
    expect(item.quality).toBe(20);
    expect(item.corrupted).toBe(true);
    expect(item.sockets).toEqual(["S", "S"]);
    expect(item.requirements).toEqual({
      level: 65,
      strength: null,
      dexterity: 86,
      intelligence: 86,
    });
    expect(item.implicitMods).toHaveLength(0);
    expect(item.explicitMods.map((mod) => mod.text)).toContain("+25% 火焰抗性");
    expect(item.explicitMods).toHaveLength(4);
    expect(item.waystone).toBeNull();
    expect(item.gem).toBeNull();
  });

  it("解析稀有黄装武器：隐式与显式词缀拆分", () => {
    const item = parseCnClipboardText(fixture("02_rare_weapon.txt"));
    expect(item.kind).toBe("equipment");
    expect(item.rarity).toBe("rare");
    expect(item.itemLevel).toBe(82);
    expect(item.requirements?.dexterity).toBe(110);
    expect(item.implicitMods.map((mod) => mod.text)).toEqual(["+30 敏捷"]);
    expect(item.implicitMods[0]?.kind).toBe("implicit");
    expect(item.explicitMods).toHaveLength(4);
    expect(item.explicitMods.every((mod) => mod.kind === "explicit")).toBe(true);
  });

  it("解析带符文与已腐化的护甲", () => {
    const item = parseCnClipboardText(fixture("03_runed_corrupted_armor.txt"));
    expect(item.rarity).toBe("rare");
    expect(item.corrupted).toBe(true);
    expect(item.runes).toEqual(["铁壁符文", "熔岩符文"]);
    expect(item.soulCores).toEqual([]);
    expect(item.explicitMods).toHaveLength(3);
  });

  it("解析 T15 换界石：阶位/怪物等级/掉落加成/高危词缀标签", () => {
    const item = parseCnClipboardText(fixture("04_waystone_t15.txt"));
    expect(item.kind).toBe("waystone");
    expect(item.waystone).not.toBeNull();
    const waystone = item.waystone;
    if (waystone === null) throw new Error("waystone 不应为 null");
    expect(waystone.tier).toBe(15);
    expect(waystone.tierLabel).toBe("T15");
    expect(waystone.monsterLevel).toBe(79);
    expect(waystone.itemQuantity).toBe(85);
    expect(waystone.itemRarity).toBe(40);
    expect(waystone.packSize).toBe(32);
    expect(waystone.monsterEffectiveness).toBe(20);
    expect(waystone.mods).toHaveLength(8);

    const codes = waystone.dangerTags.map((tag) => tag.code);
    expect(codes).toContain("minus_max_resist");
    expect(codes).toContain("extra_chaos_damage");
    expect(codes).toContain("extra_elemental_damage");
    expect(codes).toContain("monster_crit");
    expect(codes).toContain("monster_crit_damage");
    expect(codes).toContain("player_loss_dot");
    expect(codes).toContain("no_regen");
    expect(codes).toContain("reduced_armour");
    expect(waystone.dangerTags).toHaveLength(8);
    expect(waystone.dangerScore).toBe(18);
  });

  it("解析技能宝石", () => {
    const item = parseCnClipboardText(fixture("06_gem.txt"));
    expect(item.kind).toBe("gem");
    expect(item.rarity).toBe("gem");
    expect(item.baseType).toBeNull();
    expect(item.gem?.level).toBe(20);
    expect(item.gem?.quality).toBe(20);
    expect(item.gem?.tags).toContain("投射物");
    expect(item.gem?.support).toBe(false);
  });

  it("解析多行需求段：等级/力量/敏捷归入 requirements，不泄漏进词缀", () => {
    const item = parseCnClipboardText(fixture("07_multiline_requirements.txt"));
    expect(item.kind).toBe("equipment");
    expect(item.rarity).toBe("rare");
    expect(item.requirements).toEqual({
      level: 78,
      strength: 110,
      dexterity: 110,
      intelligence: null,
    });
    const explicitTexts = item.explicitMods.map((mod) => mod.text);
    expect(explicitTexts).toEqual([
      "+45 最大生命",
      "+25% 火焰抗性",
      "+18% 混沌抗性",
      "+12% 冰霜抗性",
    ]);
    expect(item.implicitMods.map((mod) => mod.text)).toEqual(["增加 120% 护甲"]);
    for (const text of explicitTexts) {
      expect(text).not.toMatch(/^(等级|力量|敏捷|智慧|需求)/);
    }
    expect(item.gem).toBeNull();
  });

  it("中文词缀后缀映射 implicit/enchant/crafted/fractured", () => {
    const item = parseCnClipboardText(fixture("07_multiline_requirements.txt"));
    const kinds = [...item.implicitMods, ...item.explicitMods].map((mod) => [mod.text, mod.kind]);
    expect(kinds).toContainEqual(["增加 120% 护甲", "implicit"]);
    expect(kinds).toContainEqual(["+12% 冰霜抗性", "enchant"]);
    expect(kinds).toContainEqual(["+25% 火焰抗性", "crafted"]);
    expect(kinds).toContainEqual(["+18% 混沌抗性", "fractured"]);
    expect(kinds).toContainEqual(["+45 最大生命", "explicit"]);
  });

  it("非 PoE2 文本抛出 CLIPBOARD_NOT_POE2_ITEM", () => {
    try {
      parseCnClipboardText(fixture("05_not_poe2_text.txt"));
      throw new Error("应当抛出 ClipboardParseError");
    } catch (error) {
      expect(error).toBeInstanceOf(ClipboardParseError);
      expect((error as ClipboardParseError).code).toBe("CLIPBOARD_NOT_POE2_ITEM");
    }
  });
});
