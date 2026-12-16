import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseGear } from "../src/parsers/wegame/parse-gear.js";
import { parseSkills } from "../src/parsers/wegame/parse-skills.js";
import { parseWeGameSnapshot } from "../src/parsers/wegame/parse-wegame.js";
import { assessOfficialPanel } from "../src/service/official-panel-check.js";

const ROOT = new URL("../../../fixtures/wegame/", import.meta.url);

function fixtureText(name: string): string {
  return readFileSync(fileURLToPath(new URL(name, ROOT)), "utf8");
}

const bloodMage = () => parseWeGameSnapshot(fixtureText("sample_blood_mage_97.json"));
const martialArtist = () => parseWeGameSnapshot(fixtureText("sample_martial_artist_79.json"));

it("仅在快照技能数据指向同一国服联赛时识别联赛", () => {
  const snapshot = {
    schema: "wegame_poe2_profile_snapshot_v1",
    equipments: {},
    skills: { skills: [{}, { league: "周年庆巅峰挑战" }] },
  };
  expect(parseWeGameSnapshot(JSON.stringify(snapshot)).config.league).toBe("周年庆巅峰挑战");
  snapshot.skills.skills.push({ league: "永久" });
  expect(parseWeGameSnapshot(JSON.stringify(snapshot)).config.league).toBeUndefined();
});

describe("parseWeGameSnapshot — 97 级血法师", () => {
  it("解析角色基础信息、官方面板与精魂上限", () => {
    const parsed = bloodMage();
    expect(parsed.characterName).toBe("脱敏血法师97");
    expect(parsed.level).toBe(97);
    expect(parsed.className).toBe("Blood Mage");
    expect(parsed.spirit).toEqual({ used: null, max: 285 });
    expect(parsed.officialPanel.life).toBe(2747);
    expect(parsed.officialPanel.energyShield).toBe(0);
    expect(parsed.officialPanel.fireResist).toBe(32);
    expect(parsed.officialPanel.lightningResist).toBe(-31);
    expect(parsed.config.progressPhrase).toBe("异界T16");
    expect(parsed.config.league).toBe("永久");
  });

  it("装备 11 件，富文本词缀被清洗且符文词缀单独保留", () => {
    const parsed = bloodMage();
    expect(parsed.gear).toHaveLength(11);
    const helm = parsed.gear.find((slot) => slot.slot === "Helm");
    expect(helm).toBeDefined();
    expect(helm?.runic).toBeUndefined();
    expect(helm?.mods).toContain("能量护盾提高 30%");
    expect(helm?.runeMods).toContain("受到你诅咒的敌人承受的伤害提高 12%");
    expect(helm?.runeMods).toContain("羁绊： 诅咒的效果范围提高 40%");
    const weapon = parsed.gear.find((slot) => slot.slot === "Weapon");
    expect(weapon?.mods?.some((mod) => mod.includes("[Spirit|"))).toBe(false);
    expect(weapon?.mods).toContain("该装备精魂提高 75%");
  });

  it("技能组挂载辅助宝石链接，且技能 DPS 通过别名表关联中文名", () => {
    const parsed = bloodMage();
    expect(parsed.skills).toHaveLength(10);
    const triggerGroup = parsed.skills.find((group) => group.label === "暴击时施放");
    expect(triggerGroup?.mainSkill).toBe("暴击时施放");
    expect(triggerGroup?.gems).toHaveLength(6);
    const cometSupport = triggerGroup?.gems.find((gem) => gem.name === "彗星落");
    expect(cometSupport?.support).toBe(true);
    expect(parsed.mainSkill).toBe("彗星落");
    const comet = parsed.officialPanel.skillsDps.find((entry) => entry.skillId === "comet");
    expect(comet).toEqual({ skillId: "comet", skillName: "彗星落", dps: 12_015_798 });
    const doedre = parsed.officialPanel.skillsDps.find(
      (entry) => entry.skillId === "triggered_curse_zone_hazard_explosion",
    );
    expect(doedre?.skillName).toBe("德瑞的毁灭");
  });

  it("技能宝石保留 gemSkill 技能图标、物品图标、原始等级文本与面板描述", () => {
    const parsed = bloodMage();
    const group = parsed.skills.find((entry) => entry.label === "生命残片");
    const gem = group?.gems[0];
    expect(gem?.icon).toContain("https://poecdn.game.qq.com/");
    expect(gem?.gemSkillIcon).toContain("https://poecdn.game.qq.com/");
    expect(gem?.levelText).toBe("20(最高等级)");
    expect(gem?.level).toBe(20);
    expect(gem?.descriptions?.some((line) => line.includes("残片持续 8 秒"))).toBe(true);
    expect(gem?.descriptions?.some((line) => line.includes("[Remnant|"))).toBe(false);
    const support = group?.gems.find((entry) => entry.support);
    expect(support?.icon).toContain("https://poecdn.game.qq.com/");
    expect(support?.levelText).toBeUndefined();
  });

  it("jewel_data 二次 JSON 解析出 6 颗珠宝及其清洗后的词缀", () => {
    const parsed = bloodMage();
    expect(parsed.tree.allocatedNodeCount).toBe(129);
    expect(parsed.tree.jewelCount).toBe(6);
    expect(parsed.tree.jewels).toHaveLength(6);
    const first = parsed.tree.jewels?.[0];
    expect(first?.socketName).toBe("珠宝插槽4");
    expect(first?.jewelName).toBe("灾变之息");
    expect(first?.mods).toContain("暴击率提高 11%");
    expect(first?.mods?.some((mod) => mod.includes("[Critical|"))).toBe(false);
    expect(first?.rarity).toBe(2);
    expect(first?.icon).toContain("https://poecdn.game.qq.com/");
  });

  it("hashes / skill_overrides / quest_stats 全部按真实样本透出", () => {
    const parsed = bloodMage();
    expect(parsed.tree.hashes).toHaveLength(129);
    expect(parsed.tree.skillOverrides).toHaveLength(50);
    expect(parsed.tree.questStats).toHaveLength(12);
    expect(parsed.tree.specialisationCount).toBe(0);
  });
});

describe("parseWeGameSnapshot — 79 级武僧", () => {
  it("14 件装备全部解析，RunicRare / RunicUnique 归一化为 rare / unique 并标记 runic", () => {
    const parsed = martialArtist();
    expect(parsed.characterName).toBe("脱敏角色_martial_artist_79");
    expect(parsed.level).toBe(79);
    expect(parsed.gear).toHaveLength(14);
    expect(parsed.gear.filter((slot) => slot.runic === true)).toHaveLength(3);

    const body = parsed.gear.find((slot) => slot.slot === "BodyArmour");
    expect(body?.rarity).toBe("rare");
    expect(body?.baseType).toBe("符文开拓者护甲");

    const weapon = parsed.gear.find((slot) => slot.slot === "Weapon");
    expect(weapon?.rarity).toBe("unique");
    expect(weapon?.runic).toBe(true);
    expect(weapon?.runeMods).toContain("物理伤害提高 36%");
    expect(weapon?.runeMods).toContain("羁绊： 护甲完全破损效果提高 40%");

    const boots = parsed.gear.find((slot) => slot.slot === "Boots");
    expect(boots?.rarity).toBe("rare");
    expect(boots?.runeMods).toContain("闪电抗性 +18%");
    expect(boots?.mods).toContain("移动速度提高 30%");
  });

  it("装备富字段：icon / properties / requirements / 分层词缀 / 符文镶嵌全部保留", () => {
    const parsed = martialArtist();
    const body = parsed.gear.find((slot) => slot.slot === "BodyArmour");
    expect(body?.icon).toContain("https://poecdn.game.qq.com/");
    expect(body?.properties).toContainEqual({ name: "护甲", values: ["235"] });
    expect(body?.requirements).toContainEqual({ name: "等级", value: "59" });
    expect(body?.requirements).toContainEqual({ name: "力量", value: "52" });
    expect(body?.explicitMods).toContain("+125 生命上限");
    expect(body?.mods).toContain("+125 生命上限");
    expect(body?.socketedRunes).toBeUndefined();

    const weapon = parsed.gear.find((slot) => slot.slot === "Weapon");
    expect(weapon?.socketedRunes).toHaveLength(2);
    const rune = weapon?.socketedRunes?.[0];
    expect(rune?.name).toBe("高级钢铁符文");
    expect(rune?.icon).toContain("https://poecdn.game.qq.com/");
    expect(rune?.mods).toContain("战斗武器: 物理伤害提高 18%");
    expect(weapon?.flavourText).toContain("\n绝不可让你的敌人获得片刻的安生。");

    const manaFlask = parsed.gear.find((slot) => slot.slot === "Flask" && slot.slotIndex === 1);
    expect(manaFlask?.properties).toContainEqual({ name: "2.10 秒内回复 310 魔力", values: [] });
    expect(manaFlask?.properties).toContainEqual({
      name: "每次使用会从 103 充能次数中消耗 10 次",
      values: [],
    });
  });

  it("咒符保留官方数据的简介换行、基础效果和已记录的充能", () => {
    const charm = martialArtist().gear.find((item) => item.name === "落刃时刻");
    expect(charm?.flavourText?.split("\n")).toHaveLength(3);
    expect(charm?.flavourText).toContain("\n——被特赦两次的沃尔姆");
    expect(charm?.properties).toContainEqual({
      name: "基础效果",
      values: ["你的速度不受减速效果影响"],
    });
    expect(charm?.properties).toContainEqual({ name: "目前有 40 充能次数", values: [] });
  });

  it("主技能取官方 DPS 最高且可关联的中文技能；未匹配 id 绝不臆造", () => {
    const parsed = martialArtist();
    expect(parsed.mainSkill).toBe("终结掌");
    const dps = new Map(parsed.officialPanel.skillsDps.map((entry) => [entry.skillId, entry]));
    expect(dps.get("killing_palm")?.skillName).toBe("终结掌");
    expect(dps.get("whirling_assault")?.skillName).toBe("旋风击");
    expect(dps.get("hollow_form")?.skillName).toBeNull();
    expect(dps.get("player_melee_quarterstaff")?.skillName).toBeNull();
    expect(dps.get("player_melee_quarterstaff")?.dps).toBe(2_115_166);
  });

  it("官方面板与天赋树统计真实反映样本（火焰 58 / 闪电 51 / 107 点）", () => {
    const parsed = martialArtist();
    expect(parsed.officialPanel.fireResist).toBe(58);
    expect(parsed.officialPanel.lightningResist).toBe(51);
    expect(parsed.officialPanel.coldResist).toBe(75);
    expect(parsed.officialPanel.chaosResist).toBe(49);
    expect(parsed.officialPanel.movementSpeed).toBe(129);
    expect(parsed.tree.allocatedNodeCount).toBe(107);
    expect(parsed.tree.jewelCount).toBe(1);
    expect(parsed.tree.jewels?.[0]?.jewelName).toBe("泉井之心");
    expect(parsed.tree.jewels?.[0]?.rarity).toBe(3);
    expect(parsed.tree.jewels?.[0]?.icon).toContain("https://poecdn.game.qq.com/");
    expect(parsed.tree.hashes).toHaveLength(107);
    expect(parsed.tree.skillOverrides).toHaveLength(22);
    expect(parsed.tree.questStats).toHaveLength(11);
    expect(parsed.spirit).toEqual({ used: null, max: 146 });
  });

  it("Flask 保留 WeGame item.x：0/1 左右药剂、3/4 咒符", () => {
    const parsed = martialArtist();
    const flasks = parsed.gear.filter((slot) => slot.slot === "Flask");
    expect(flasks).toHaveLength(4);
    expect(new Set(flasks.map((slot) => slot.slotIndex))).toEqual(new Set([0, 1, 3, 4]));
    expect(flasks.find((slot) => slot.slotIndex === 0)?.baseType).toContain("生命");
    expect(flasks.find((slot) => slot.slotIndex === 1)?.baseType).toContain("魔力");
  });

  it("Foil 闪箔暗金稀有度归 unique 并标记 foil，slotIndex 记录 item.x", () => {
    const foil = parseGear({
      inventoryId: "Helm",
      frameTypeId: "Foil",
      baseType: "闪箔头盔",
      name: "测试闪箔",
      x: 0,
    });
    expect(foil?.rarity).toBe("unique");
    expect(foil?.foil).toBe(true);
    expect(foil?.slotIndex).toBe(0);

    const plain = parseGear({ inventoryId: "Ring", frameTypeId: "Rare", name: "普通戒指" });
    expect(plain?.rarity).toBe("rare");
    expect(plain?.foil).toBeUndefined();
    expect(plain?.slotIndex).toBeUndefined();
  });

  it("skill_overrides 节点明细带合法 nodeId 与清洗后的 stats", () => {
    const overrides = martialArtist().tree.skillOverrides ?? [];
    const strength = overrides.find((entry) => entry.nodeId === 722);
    expect(strength?.name).toBe("力量");
    expect(strength?.stats).toEqual(["+5 力量"]);
    expect(overrides.every((entry) => Number.isInteger(entry.nodeId))).toBe(true);
  });
});

describe("assessOfficialPanel — 官方面板静态体检", () => {
  it("武僧指出火焰/闪电抗性缺口与生命池风险，并声明不含一击线", () => {
    const assessment = assessOfficialPanel(martialArtist().officialPanel);
    const codes = assessment.vulnerabilities.map((item) => item.code);
    expect(codes).toContain("resist_below_cap");
    expect(codes).toContain("effective_life_low");
    const lightning = assessment.vulnerabilities.find(
      (item) => item.label.includes("闪电抗性") && item.code === "resist_below_cap",
    );
    expect(lightning?.severity).toBe("high");
    expect(lightning?.metric).toBe(51);
    const fire = assessment.vulnerabilities.find((item) => item.label.includes("火焰抗性"));
    expect(fire?.severity).toBe("medium");
    expect(assessment.hints.some((hint) => hint.includes("不含一击线"))).toBe(true);
    expect(assessment.hints.some((hint) => hint.includes("元素穿透"))).toBe(true);
  });

  it("血法师三元素抗性全部未满，闪电 -31% 判为高危", () => {
    const assessment = assessOfficialPanel(bloodMage().officialPanel);
    const lightning = assessment.vulnerabilities.find(
      (item) => item.label.includes("闪电抗性") && item.code === "resist_below_cap",
    );
    expect(lightning?.severity).toBe("high");
    expect(lightning?.metric).toBe(-31);
    expect(assessment.vulnerabilities.some((item) => item.code === "effective_life_low")).toBe(
      false,
    );
    expect(assessment.vulnerabilities).toHaveLength(3);
  });

  it("非法快照 JSON 与 schema 错误均映射为 POB_PARSE_FAILED", () => {
    expect(() => parseWeGameSnapshot("{not-json")).toThrowError(/合法 JSON/);
    expect(() => parseWeGameSnapshot("{}")).toThrowError(/schema 不符/);
  });
});

describe("WeGame 恢复精度回归", () => {
  it("腐化并不等于禁用：保留实际腐化状态与显式禁用标记", () => {
    const { groups } = parseSkills({
      skills: [
        {
          baseType: "测试技能",
          corrupted: true,
          socketedItems: [{ baseType: "测试辅助", corrupted: true }],
        },
        { baseType: "禁用技能", enabled: false },
      ],
    });
    expect(groups[0]?.gems[0]).toMatchObject({ corrupted: true, enabled: true });
    expect(groups[0]?.gems[1]).toMatchObject({ corrupted: true, enabled: true });
    expect(groups[1]?.gems[0]?.enabled).toBe(false);
  });
  it("武器自带宝石不会误作符文；装备镶嵌珠宝独立标记", () => {
    const gear = parseGear({
      inventoryId: "Gloves",
      baseType: "测试手套",
      frameTypeId: "Rare",
      socketedItems: [
        { typeLine: "魔侍武士", frameTypeId: "Gem", frameType: 4 },
        { typeLine: "卡迪甘的顿悟", frameTypeId: "Currency", frameType: 5 },
        { typeLine: "蓝玉", frameTypeId: "Rare", frameType: 2, explicitMods: ["+10 最大生命"] },
      ],
    });
    expect(gear?.socketedRunes?.map((r) => r.kind)).toEqual(["augment", "jewel"]);
    expect(gear?.socketedRunes?.[1]?.mods).toContain("+10 最大生命");
  });

  it("德瑞的毁灭 DPS 登顶时主技能锁定为德瑞的毁灭，未知技能 ID 保持 null", () => {
    const raw = JSON.parse(fixtureText("sample_blood_mage_97.json")) as {
      skillsDps: { skills_dps: { id: string; dps: string }[] };
    };
    raw.skillsDps.skills_dps = [
      { id: "triggered_curse_zone_hazard_explosion", dps: "15000000" },
      { id: "comet", dps: "6000000" },
      { id: "unknown_future_skill", dps: "99999999" },
    ];
    const parsed = parseWeGameSnapshot(JSON.stringify(raw));
    expect(parsed.mainSkill).toBe("德瑞的毁灭");
    expect(
      parsed.officialPanel.skillsDps.find((entry) => entry.skillId === "unknown_future_skill")
        ?.skillName,
    ).toBeNull();
  });
});
