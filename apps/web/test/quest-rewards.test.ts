import { describe, expect, it } from "vitest";
import {
  matchQuestRewards,
  QUEST_POINT_CHAPTERS,
  QUEST_REWARD_CHAPTERS,
  summarizePassivePoints,
} from "../src/lib/quest-rewards.js";

describe("matchQuestRewards", () => {
  it("全 1.0 第 1~6 章剧情天赋合计 24 点，永久奖励含第 5 章生命与精魂", () => {
    expect(QUEST_POINT_CHAPTERS.map((c) => c.id)).toEqual([
      "act1",
      "act2",
      "act3",
      "act4",
      "act5",
      "act6",
    ]);
    expect(
      QUEST_POINT_CHAPTERS.reduce(
        (sum, c) => sum + c.locations.reduce((acc, loc) => acc + loc.points, 0),
        0,
      ),
    ).toBe(24);
    expect(QUEST_REWARD_CHAPTERS.map((c) => c.id)).toEqual([
      "act1",
      "act2",
      "act3",
      "act4",
      "act5",
    ]);
  });

  it("识别 PoB2 逐条英文剧情奖励与第 5 章永久加成", () => {
    const result = matchQuestRewards([
      "+10% to Cold Resistance",
      "+30 to Spirit",
      "+20 to maximum Life",
      "30% increased Charm Effect Duration",
      "+1 Charm Slot",
      "25% increased Mana Regeneration Rate",
      "5% increased Maximum Mana",
      "5% increased maximum Life",
    ]);

    expect(result.hasData).toBe(true);
    expect(result.matchedOptionIds.has("act1_beira_cold")).toBe(true);
    expect(result.matchedOptionIds.has("act1_king_spirit")).toBe(true);
    expect(result.matchedOptionIds.has("act1_candlemass_life")).toBe(true);
    expect(result.matchedOptionIds.has("act2_medallion_duration")).toBe(true);
    expect(result.matchedOptionIds.has("act3_venom_mana")).toBe(true);
    expect(result.matchedOptionIds.has("act4_silent_mana")).toBe(true);
    expect(result.matchedOptionIds.has("act5_cisterns_life")).toBe(true);
    expect(result.extraStats).toEqual([]);
  });

  it("拆解国服角色快照的合并汇总词条并保留其他记录", () => {
    const result = matchQuestRewards([
      "+20 生命上限",
      "生命上限提高 5%",
      "魔力上限提高 5%",
      "+100 [Spirit|精魂]",
      "[Resistances|火焰抗性] +15%",
      "[Resistances|冰霜抗性] +15%",
      "[Resistances|闪电抗性] +15%",
      "[Flask|药剂]的生命回复提高 30%",
      "获得的[Charm|咒符]充能提高 30%",
      "[Charm|咒符]栏 +1",
      "55 个[BrokenFace|毁面首领]",
    ]);

    expect(result.hasData).toBe(true);
    expect(result.matchedOptionIds.has("act1_king_spirit")).toBe(true);
    expect(result.matchedOptionIds.has("act3_ignagduk_spirit")).toBe(true);
    expect(result.matchedOptionIds.has("act5_crypt_spirit")).toBe(true);
    expect(result.matchedOptionIds.has("act5_cisterns_life")).toBe(true);
    expect(result.matchedOptionIds.has("act3_blackjaw_fire")).toBe(true);
    expect(result.matchedOptionIds.has("act4_ngamahu_res")).toBe(true);
    expect(result.matchedOptionIds.has("act1_beira_cold")).toBe(true);
    expect(result.matchedOptionIds.has("act4_tasalio_res")).toBe(true);
    expect(result.matchedOptionIds.has("act2_garukhan_light")).toBe(true);
    expect(result.matchedOptionIds.has("act4_tawhoa_res")).toBe(true);
    expect(result.matchedOptionIds.has("act4_justice_life")).toBe(true);
    expect(result.matchedOptionIds.has("act2_medallion_charges")).toBe(true);
    expect(result.extraStats).toEqual([{ label: "55 个毁面首领", count: 1 }]);
  });

  it("空记录返回未记录状态且不抛错", () => {
    const result = matchQuestRewards([]);
    expect(result.hasData).toBe(false);
    expect(result.matchedOptionIds.size).toBe(0);
    expect(result.extraStats).toEqual([]);
  });

  it("仅含毁面首领计数时翻译中文且不误判为已记录剧情属性奖励", () => {
    const result = matchQuestRewards(["29 Broken Boss Faces"]);
    expect(result.hasData).toBe(false);
    expect(result.matchedOptionIds.size).toBe(0);
    expect(result.extraStats).toEqual([{ label: "29 个毁面首领", count: 1 }]);
  });

  it("拆解总天赋点数时不把双武器专精复用节点误算为剧情点，且低等级零点不回退 24 点", () => {
    expect(summarizePassivePoints(137, 100)).toEqual({
      levelPoints: 99,
      questPoints: 24,
      weaponSetExtra: 14,
      questCap: 24,
    });
    expect(summarizePassivePoints(123, 100)).toEqual({
      levelPoints: 99,
      questPoints: 24,
      weaponSetExtra: 0,
      questCap: 24,
    });
    expect(summarizePassivePoints(0, 1)).toEqual({
      levelPoints: 0,
      questPoints: 0,
      weaponSetExtra: 0,
      questCap: 24,
    });
    expect(summarizePassivePoints(49, 40)).toEqual({
      levelPoints: 39,
      questPoints: 10,
      weaponSetExtra: 0,
      questCap: 24,
    });
  });
});
