import type { GearSlot } from "@poe2-copilot/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ItemTooltip } from "../src/components/ItemTooltip.js";
import { buildDoll, getOppositeRing } from "../src/lib/gear-layout.js";
import { gameText } from "../src/lib/localized-game.js";
import { findMageLegacy } from "../src/lib/mages-legacy.js";

const kalandra: GearSlot = {
  slot: "Ring 2",
  name: "Kalandra's Touch",
  baseType: "Ring",
  rarity: "unique",
  itemLevel: 80,
  corrupted: false,
  mods: [],
};

const sourceRing: GearSlot = {
  ...kalandra,
  slot: "Ring",
  name: "测试戒指",
  rarity: "rare",
  implicitMods: ["+20% 冰霜抗性", "Grants 1 additional Skill Slot"],
  enchantMods: ["攻击速度提高 5%"],
  mods: ["+20% 冰霜抗性", "攻击速度提高 5%", "+30 生命上限", "+12 力量", "+10 敏捷"],
  runeMods: ["+12 力量"],
  socketedRunes: [{ name: "测试镶嵌物", mods: ["+10 敏捷"] }],
};

function renderTooltip(item: GearSlot, oppositeRing: GearSlot | null): string {
  return renderToStaticMarkup(createElement(ItemTooltip, { item, oppositeRing, loading: false }));
}

it("咒符展示独立的充能、触发、效果和保留换行的物品简介", () => {
  const html = renderTooltip(
    {
      ...kalandra,
      slot: "Charm 3",
      name: "The Fall of the Axe",
      baseType: "Silver Charm",
      implicitMods: ["Used when you are affected by a Slow"],
      explicitMods: ["Grants Onslaught during effect"],
      properties: [
        { name: "基础持续时间", values: ["3"] },
        { name: "基础充能消耗", values: ["20"] },
        { name: "基础充能上限", values: ["40"] },
        { name: "基础效果", values: ["Your speed is unaffected by Slows"] },
      ],
    },
    null,
  );
  expect(html).toContain("落刃时刻");
  expect(html).toContain("真银咒符");
  expect(html).toContain("基础充能 · 消耗 20 / 上限 40");
  expect(html).toContain("你的速度不受减速效果影响");
  expect(html).toContain("当你受到减速影响时使用");
  expect(html).toContain("效果期间获得猛攻");
  expect(html).toContain("最后一刻便永远定格。”\n——被特赦两次的沃尔姆");
  expect(html).toContain("满足触发条件便自动使用");
  expect(html).not.toContain("目前有");
});

describe("法师之血浮窗", () => {
  it("显示国服名称、基础效果和重复遗产的增幅说明", () => {
    const html = renderTooltip(
      {
        ...kalandra,
        slot: "Belt",
        name: "魔血",
        baseType: "实用腰带",
        explicitMods: [
          "Legacy of Jade",
          "Legacy of Gold",
          "黄金之遗",
          "Legacy of Quicksilver",
          "All Mage's Legacies have 50% increased effect per duplicate Mage's Legacy you have",
        ],
      },
      null,
    );
    expect(html).toContain("法师之血");
    expect(html).toContain("万用腰带");
    expect(html).toContain("青玉遗产");
    expect(html).toContain("闪避值 +2,000");
    expect(html.match(/黄金遗产/g)).toHaveLength(2);
    expect(html.match(/物品稀有度提高 45%/g)).toHaveLength(1);
    expect(html).toContain("重复遗产 · 强化所有遗产");
    expect(html).toContain("移动速度提高 30%");
    expect(html).toContain("所有法师遗产效果提高 50%");
    expect(html).toContain("力量的河流曾于他们血管中奔涌");
  });

  it("识别旧名称和国服名，英文模式可显示英文词缀和条件", () => {
    const english = gameText("en", null);
    expect(english.item("法师之血")).toBe("Mageblood");
    expect(english.base("万用腰带")).toBe("Utility Belt");
    expect(english.mod("翠玉之遗")).toBe("Legacy of Jade");
    expect(findMageLegacy("硫磺遗产")?.effects.en).toContain("while stationary");
  });
});

describe("卡兰德之触浮窗", () => {
  it.each([
    ["Ring 2", "Ring", "ring2"],
    ["Ring", "Ring2", "ring1"],
  ] as const)("从 %s 的对侧槽位 %s 展示可映射的词缀", (mirrorSlot, sourceSlot, cell) => {
    const mirror = { ...kalandra, slot: mirrorSlot };
    const source = { ...sourceRing, slot: sourceSlot };
    const doll = buildDoll([mirror, source], 1);
    const html = renderTooltip(mirror, getOppositeRing(doll, cell));
    expect(html).toContain("映射另一枚戒指");
    expect(html).toContain("映射词缀");
    expect(html.match(/\+20% 冰霜抗性/g)).toHaveLength(1);
    expect(html.match(/攻击速度提高 5%/g)).toHaveLength(1);
    expect(html).toContain("+30 生命上限");
    expect(html).not.toMatch(/该槽位未记录词缀|额外.*技能|\+12 力量|\+10 敏捷/);
    expect(source.mods).toEqual(sourceRing.mods);
  });

  it.each([null, { ...kalandra, slot: "Ring 1", name: "卡兰德之触" }])(
    "对侧没有可映射的戒指时只显示一次固定词缀",
    (oppositeRing) => {
      const imported = { ...kalandra, explicitMods: ["Reflects opposite Ring"] };
      const html = renderTooltip(imported, oppositeRing);
      expect(html.match(/映射另一枚戒指/g)).toHaveLength(1);
      expect(html).not.toMatch(/映射词缀|该槽位未记录词缀/);
    },
  );
});
