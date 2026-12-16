import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { decodePobCode, encodePobCode, PobParseError, parsePobXml } from "@poe2-copilot/core";
import { describe, expect, it } from "vitest";

function fixtureXml(): string {
  return readFileSync(
    fileURLToPath(new URL("../../../fixtures/pob2/sample_build.xml", import.meta.url)),
    "utf8",
  );
}

function realStructureXml(): string {
  return readFileSync(
    fileURLToPath(new URL("../../../fixtures/pob2/real_structure_build.xml", import.meta.url)),
    "utf8",
  );
}

function expectPobError(fn: () => unknown): void {
  try {
    fn();
    throw new Error("应当抛出 PobParseError");
  } catch (error) {
    expect(error).toBeInstanceOf(PobParseError);
    expect((error as PobParseError).code).toBe("POB_PARSE_FAILED");
  }
}

describe("PoB2 解析器", () => {
  it("保留腰带的重复魔遗，并区分护符的基础属性、触发条件和显性词缀", () => {
    const xml = readFileSync(
      new URL("../../../fixtures/pob2/weapon_sets_and_charm_mods.xml", import.meta.url),
      "utf8",
    );
    const { gear } = parsePobXml(xml);
    expect(gear.find((item) => item.slot === "Belt")?.explicitMods).toEqual([
      "Legacy of Jade",
      "Legacy of Gold",
      "Legacy of Gold",
      "Legacy of Quicksilver",
      "All Mage's Legacies have 50% increased effect per duplicate Mage's Legacy you have",
    ]);
    expect(gear.find((item) => item.slot === "Charm 2")).toMatchObject({
      implicitMods: ["Used when you kill a Rare or Unique enemy"],
      explicitMods: ["Possessed by Spirit Of The Cat for 20 seconds on use"],
      properties: [
        { name: "基础持续时间", values: ["1"] },
        { name: "基础充能消耗", values: ["80"] },
        { name: "基础充能上限", values: ["80"] },
        { name: "基础效果", values: ["15% increased Rarity of Items found"] },
      ],
    });
  });

  it("按 XML 原始组号和主动效果编号识别主技能，保留不同武器组同名配置", () => {
    const xml = readFileSync(
      new URL("../../../fixtures/pob2/ninja_skill_groups.xml", import.meta.url),
      "utf8",
    );
    const parsed = parsePobXml(xml);
    expect(parsed.mainSkill).toBe("Twister");
    expect(parsed.skills.map((group) => group.pobIndex)).toEqual([2, 3, 4, 5]);
    expect(parsed.skills.filter((group) => group.isMain)).toMatchObject([
      { pobIndex: 4, mainSkill: "Twister" },
    ]);
    expect(parsed.skills.filter((group) => group.mainSkill === "Spear Throw")).toMatchObject([
      { slot: "Weapon 1" },
      { slot: "Weapon 1 Swap" },
    ]);
  });

  it("只读取活动配置中的已选剧情奖励，拆分多行并保留可叠加的奖励", () => {
    const xml = readFileSync(
      new URL("../../../fixtures/pob2/quest_config_sets.xml", import.meta.url),
      "utf8",
    );
    const parsed = parsePobXml(xml);
    expect(parsed.config.enemyLevel).toBe("82");
    expect(parsed.tree.questStats).toEqual([
      "30% increased Charm Effect Duration",
      "+1 Charm Slot",
      "+30 to Spirit",
      "+30 to Spirit",
    ]);
    expect(parsed.tree.hashes).toEqual([1, 2]);
  });

  it("解析 PoB2 天赋中的 WeaponSet1 / WeaponSet2 专精节点并计算双武器专精点数", () => {
    const xml = fixtureXml().replace(
      'nodes="101,202,303,404,505" />',
      'nodes="101,202,303,404,505"><WeaponSet1 nodes="202,303"/><WeaponSet2 nodes="404,505"/></Spec>',
    );
    expect(xml).toContain("<WeaponSet1");
    const parsed = parsePobXml(xml);
    expect(parsed.tree.weaponSet1Hashes).toEqual([202, 303]);
    expect(parsed.tree.weaponSet2Hashes).toEqual([404, 505]);
    expect(parsed.tree.specialisationCount).toBe(2);
  });

  it("解析 XML：角色/技能/装备/天赋/配置", () => {
    const parsed = parsePobXml(fixtureXml());
    expect(parsed.characterName).toBe("脱敏测试游侠");
    expect(parsed.className).toBe("游侠");
    expect(parsed.ascendancy).toBe("寻路者");
    expect(parsed.level).toBe(92);
    expect(parsed.mainSkill).toBe("闪电箭");

    expect(parsed.skills).toHaveLength(2);
    const first = parsed.skills[0];
    expect(first?.label).toBe("清图主技能");
    expect(first?.gems).toHaveLength(2);
    expect(first?.gems[1]?.support).toBe(true);
    expect(first?.mainSkill).toBe("闪电箭");

    expect(parsed.gear).toHaveLength(3);
    const weapon = parsed.gear.find((slot) => slot.slot === "Weapon 1");
    expect(weapon?.rarity).toBe("rare");
    expect(weapon?.itemLevel).toBe(82);
    expect(weapon?.mods?.length).toBeGreaterThan(0);
    const body = parsed.gear.find((slot) => slot.slot === "Body Armour");
    expect(body?.corrupted).toBe(true);

    expect(parsed.tree.allocatedNodeCount).toBe(5);
    expect(parsed.spirit).toEqual({ used: null, max: null });
    expect(parsed.config.enemyIsBoss).toBe("false");
  });

  it("PoB 分享码编码 → 解码 → XML 往返闭环", () => {
    const xml = fixtureXml();
    const code = encodePobCode(xml);
    expect(code).not.toContain("+");
    expect(code).not.toContain("/");
    expect(code).not.toContain("=");
    expect(decodePobCode(code)).toBe(xml);
    const parsed = parsePobXml(decodePobCode(code));
    expect(parsed.className).toBe("游侠");
  });

  it("非法分享码返回 POB_PARSE_FAILED", () => {
    expectPobError(() => decodePobCode("这不是base64!!"));
    expectPobError(() => decodePobCode("YWJjYWJj"));
  });

  it("非 PoB XML 返回 POB_PARSE_FAILED", () => {
    expectPobError(() => parsePobXml("<Root><Child /></Root>"));
    expectPobError(() => parsePobXml("plain text"));
    expectPobError(() => parsePobXml("<PathOfBuilding></PathOfBuilding>"));
  });
});

describe("PoB2 真实结构兼容", () => {
  it("保留卡兰德之触没有数值的传奇词缀", () => {
    const xml = readFileSync(
      new URL("../../../fixtures/pob2/kalandras_touch.xml", import.meta.url),
      "utf8",
    );
    const parsed = parsePobXml(xml);
    const ring = parsed.gear.find((slot) => slot.slot === "Ring 2");
    expect(ring?.mods).toEqual(["Reflects opposite Ring"]);
    expect(ring?.explicitMods).toEqual(["Reflects opposite Ring"]);
  });

  it("Item 直接挂载 <Items> 下且 ItemSet 按 @_id 选取", () => {
    const parsed = parsePobXml(realStructureXml());
    expect(parsed.gear).toHaveLength(3);
    expect(parsed.gear.map((slot) => slot.slot)).toEqual(["Weapon 1", "Body Armour", "Helmet"]);
    const weapon = parsed.gear.find((slot) => slot.slot === "Weapon 1");
    expect(weapon?.name).toBe("末日 尖啸");
    expect(weapon?.baseType).toBe("疾风细剑");
    expect(weapon?.itemLevel).toBe(82);
    expect(weapon?.rarity).toBe("rare");
  });

  it("PoB2 元数据行不得泄漏进 mods", () => {
    const parsed = parsePobXml(realStructureXml());
    const weapon = parsed.gear.find((slot) => slot.slot === "Weapon 1");
    expect(weapon?.mods).toEqual(["+30 敏捷", "增加 145% 物理伤害", "增加 18% 攻击速度"]);
    const body = parsed.gear.find((slot) => slot.slot === "Body Armour");
    expect(body?.corrupted).toBe(true);
    for (const mod of weapon?.mods ?? []) {
      expect(mod).not.toMatch(/(Unique ID|Implicits|Prefix|Suffix|Variant|League|Crafted|Radius)/i);
    }
    const helmet = parsed.gear.find((slot) => slot.slot === "Helmet");
    expect(helmet?.mods).toEqual(["+90 最大生命"]);
  });

  it("activeSkillSet / activeSpec 按 @_id 命中，而非数组下标", () => {
    const parsed = parsePobXml(realStructureXml());
    expect(parsed.skills).toHaveLength(1);
    expect(parsed.skills[0]?.label).toBe("真实结构主技能");
    expect(parsed.mainSkill).toBe("雷霆之杖");
    expect(parsed.tree.allocatedNodeCount).toBe(7);
  });

  it("<Skills> 直接挂 <Skill> 子节点（无 SkillSet）也能解析", () => {
    const xml = `<PathOfBuilding>
  <Build className="游侠" level="10" />
  <Skills>
    <Skill label="直挂技能">
      <Gem nameSpec="火球" level="5" quality="0" enabled="true" />
    </Skill>
  </Skills>
</PathOfBuilding>`;
    const parsed = parsePobXml(xml);
    expect(parsed.skills).toHaveLength(1);
    expect(parsed.skills[0]?.label).toBe("直挂技能");
    expect(parsed.skills[0]?.mainSkill).toBe("火球");
  });

  it("解析 PoB2 品质、精魂、需求与赋予技能字段而不污染 mods", () => {
    const xml = `<PathOfBuilding>
  <Build className="Witch" level="90" />
  <Items activeItemSet="1">
    <Item id="1">
      Rarity: UNIQUE
Guiding Palm of the Eye
Shrine Sceptre
Item Level: 79
Quality: 20
Spirit: 115
Requires: Level 65, 17 Str, 38 Int
Implicits: 2
{rune}6% increased Attack Speed
Grants Skill: Level 18 Purity of Fire
15% increased Spirit
      <ModRange id="1" range="0.5"/>
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
</PathOfBuilding>`;
    const parsed = parsePobXml(xml);
    const weapon = parsed.gear.find((slot) => slot.slot === "Weapon 1");
    expect(weapon?.itemLevel).toBe(79);
    expect(weapon?.properties).toEqual([
      { name: "品质", values: ["+20%"] },
      { name: "精魂", values: ["115"] },
    ]);
    expect(weapon?.requirements).toEqual([
      { name: "等级", value: "65" },
      { name: "力量", value: "17" },
      { name: "智慧", value: "38" },
    ]);
    expect(weapon?.runeMods).toEqual(["6% increased Attack Speed"]);
    expect(weapon?.implicitMods).toEqual(["Grants Skill: Level 18 Purity of Fire"]);
    expect(weapon?.explicitMods).toEqual(["15% increased Spirit"]);
  });
});
