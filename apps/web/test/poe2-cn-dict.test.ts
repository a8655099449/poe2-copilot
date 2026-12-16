import { describe, expect, it } from "vitest";
import { slotLabel } from "../src/format.js";
import {
  describeJewel,
  lookupGemIcon,
  lookupItemIcon,
  translateBaseType,
  translateClass,
  translateGem,
  translateItemName,
  translateModLine,
} from "../src/lib/poe2-cn-dict.js";

function resolvedIcon(url: string | null): string {
  expect(url).not.toBeNull();
  expect(url).toMatch(/^https?:\/\//);
  return url ?? "";
}

describe("poe2-cn-dict 装备图标与词缀翻译", () => {
  it("同类不同基底命中各自精确图标，不退化到同一兜底图", () => {
    const soaringSpear = resolvedIcon(
      lookupItemIcon("Soaring Spear", "Soaring Spear", "rare", "Weapon 1"),
    );
    const runicFork = resolvedIcon(
      lookupItemIcon("Runemastered Runic Fork", "Runemastered Runic Fork", "rare", "Weapon 1"),
    );
    expect(runicFork).not.toBe(soaringSpear);

    const sirenscaleGloves = resolvedIcon(
      lookupItemIcon("Sirenscale Gloves", "Sirenscale Gloves", "rare", "Gloves"),
    );
    const runeforgedWraps = resolvedIcon(
      lookupItemIcon("Runeforged Secured Wraps", "Runeforged Secured Wraps", "rare", "Gloves"),
    );
    expect(sirenscaleGloves).not.toBe(runeforgedWraps);

    const ancientLeggings = resolvedIcon(
      lookupItemIcon("Ancient Leggings", "Ancient Leggings", "rare", "Boots"),
    );
    const daggerfootShoes = resolvedIcon(
      lookupItemIcon("Daggerfoot Shoes", "Daggerfoot Shoes", "rare", "Boots"),
    );
    expect(ancientLeggings).not.toBe(daggerfootShoes);
  });

  it("中文基底名反查英文标准 Key，得到与英文输入相同的精确图标", () => {
    const pairs: ReadonlyArray<readonly [string, string]> = [
      ["符炼符文尖叉", "Runemastered Runic Fork"],
      ["海妖鳞手套", "Sirenscale Gloves"],
      ["远古护腿", "Ancient Leggings"],
    ];
    for (const [chinese, english] of pairs) {
      expect(lookupItemIcon(chinese, chinese, "rare")).toBe(
        lookupItemIcon(english, english, "rare"),
      );
    }
  });

  it("带前后缀的魔法装备与槽位兜底仍能返回真实图标", () => {
    expect(lookupItemIcon("Rainbow Sirenscale Gloves of the Fire", null, "magic", "Gloves")).toBe(
      lookupItemIcon("Sirenscale Gloves", "Sirenscale Gloves", "rare", "Gloves"),
    );
    expect(resolvedIcon(lookupItemIcon("未知奇异武器", null, "magic", "Weapon 1"))).not.toBe("");
  });

  it("暗金装备英文与中文名都能命中自身贴图", () => {
    const headhunter = resolvedIcon(lookupItemIcon("Headhunter", "Heavy Belt", "unique", "Belt"));
    expect(lookupItemIcon("猎首", "重型腰带", "unique", "Belt")).toBe(headhunter);

    const wickedQuill = resolvedIcon(lookupItemIcon("The Wicked Quill", null, "unique"));
    expect(lookupItemIcon("邪恶羽毛", null, "unique")).toBe(wickedQuill);
    expect(wickedQuill).not.toBe(headhunter);
  });

  it("技能石支持罗马数字等级后缀与中文名反查", () => {
    const clarityII = resolvedIcon(lookupGemIcon("Clarity II"));
    expect(lookupGemIcon("清晰 II")).toBe(clarityII);

    const demolisherII = resolvedIcon(lookupGemIcon("Armour Demolisher II"));
    expect(lookupGemIcon("护甲破坏者 II")).toBe(demolisherII);
    expect(demolisherII).not.toBe(clarityII);

    const ambush = resolvedIcon(lookupGemIcon("Ambush"));
    expect(lookupGemIcon("伏击")).toBe(ambush);
  });

  it("Grants Skill 行可稳定显示国服的获得技能格式", () => {
    expect(translateModLine("Grants Skill: Level 18 Purity of Fire")).toContain(
      "获得技能：等级 18",
    );
  });
});

it("优先显示国服名称和词缀，并识别旧存档用过的译名", () => {
  expect(translateClass("僧侣")).toBe("行者");
  expect(translateClass("Gemling Legionnaire")).toBe("古灵使徒斗士");
  expect(slotLabel("Weapon 1 Swap")).toBe("主手 II");
  expect(slotLabel("Charm 3")).toBe("咒符 3");
  expect(translateBaseType("展翼长矛")).toBe("翱翔战矛");
  expect(translateItemName("The Fall of the Axe", "unique")).toBe("落刃时刻");
  expect(translateGem("Twister")).toBe("旋龙");
  expect(translateModLine("Grants Onslaught during effect")).toBe("效果期间获得猛攻");
  expect(translateModLine("12% increased Critical Hit Chance for Attacks")).toBe(
    "攻击暴击率提高 12%",
  );
});
it("稀有珠宝优先显示国服基底和对应图标，保留导入的随机名称", () => {
  const item = {
    slot: "插槽 7960",
    name: "Dusk Eye",
    baseType: "Sapphire",
    rarity: "rare" as const,
    itemLevel: 81,
    corrupted: false,
  };
  expect(
    describeJewel({ socketName: item.slot, jewelName: item.name, item, rarity: 2, mods: [] }),
  ).toEqual({
    title: "蓝玉",
    subtitle: "Dusk Eye",
    rarity: "rare",
    icons: [undefined, undefined, expect.stringContaining("/SapphireJewel.")],
  });
  expect(lookupItemIcon("Dusk Eye", "蓝宝石", "rare")).toBe(
    lookupItemIcon("Sapphire", "蓝玉", "rare"),
  );
  expect(lookupItemIcon("Diamond", "宝钻", "rare")).toContain("/DiamondJewel.");
});

it("旧称暗金珠宝显示国服名称并保留专属图标", () => {
  const display = describeJewel({
    socketName: "插槽 1",
    jewelName: "水井之心",
    rarity: 3,
    mods: [],
  });
  expect(display.title).toBe("泉井之心");
  expect(display.icons).toContainEqual(expect.stringContaining("ApostatesHeart"));
});
