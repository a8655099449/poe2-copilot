import { describe, expect, it } from "vitest";
import type { LayoutNode } from "../src/lib/tree-layout.js";
import { computeTreeStats, mergeStatLines, type TreeStatsSummary } from "../src/lib/tree-stats.js";

function makeNode(skill: number, stats: string[]): LayoutNode {
  return {
    skill,
    id: String(skill),
    name: `节点 ${skill}`,
    stats,
    flavour: null,
    icon: null,
    ascendancyId: null,
    isNotable: false,
    isKeystone: false,
    isMastery: false,
    isJewelSocket: false,
    isAscendancyStart: false,
    isClassStart: false,
    hideConnection: false,
    x: 0,
    y: 0,
  };
}

function bucket(summary: TreeStatsSummary, key: TreeStatsSummary["buckets"][number]["key"]) {
  return summary.buckets.find((entry) => entry.key === key)?.entries ?? [];
}

describe("mergeStatLines — 数值模板合并", () => {
  it("同一单数值模板自动求和，保留整数与小数精度", () => {
    const { merged, uncounted } = mergeStatLines([
      "+5 力量",
      "+5 力量",
      "暴击率提高 12.5%",
      "暴击率提高 12.5%",
      "[Strength|力量]提高 6%",
    ]);
    expect(merged).toContainEqual({ text: "+10 力量", count: 2 });
    expect(merged).toContainEqual({ text: "暴击率提高 25%", count: 2 });
    expect(merged).toContainEqual({ text: "力量提高 6%", count: 1 });
    expect(uncounted).toHaveLength(0);
  });

  it("多数值或无数值词缀不参与求和，单列去重", () => {
    const { merged, uncounted } = mergeStatLines([
      "对 6 米外的敌人造成的击中伤害提高 15%",
      "对 6 米外的敌人造成的击中伤害提高 15%",
      "技能造成额外随机元素伤害",
      "法术伤害提高 8%",
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toEqual({ text: "法术伤害提高 8%", count: 1 });
    expect(uncounted).toContainEqual({
      text: "对 6 米外的敌人造成的击中伤害提高 15%",
      count: 2,
    });
    expect(uncounted.some((entry) => entry.text === "技能造成额外随机元素伤害")).toBe(true);
  });
});

describe("computeTreeStats — 天赋树累加统计", () => {
  const nodes = new Map<number, LayoutNode>([
    [1, makeNode(1, ["+5 力量", "法术伤害提高 8%"])],
    [2, makeNode(2, ["+7 敏捷"])],
    [3, makeNode(3, ["+5 力量", "对 6 米外的敌人造成的击中伤害提高 15%"])],
    [4, makeNode(4, ["未点亮的节点不应计入"])],
  ]);
  const summary = computeTreeStats({
    hashes: [1, 2, 3, 999],
    nodes,
    overrides: [{ nodeId: 2, name: "敏捷", stats: ["+5 敏捷"] }],
    questStats: ["+20 生命"],
  });

  it("只统计已点亮节点，skill_overrides 优先于节点原始 stats", () => {
    expect(summary.allocatedCount).toBe(3);
    expect(bucket(summary, "attributes")).toContainEqual({ text: "+10 力量", count: 2 });
    expect(bucket(summary, "attributes")).toContainEqual({ text: "+5 敏捷", count: 1 });
    expect(bucket(summary, "attributes").some((entry) => entry.text.includes("7"))).toBe(false);
  });

  it("按 属性 / 攻防 / 其他 分类并并入剧情奖励", () => {
    expect(bucket(summary, "offense")).toContainEqual({ text: "法术伤害提高 8%", count: 1 });
    expect(bucket(summary, "defense")).toContainEqual({ text: "+20 生命", count: 1 });
    expect(summary.uncounted).toContainEqual({
      text: "对 6 米外的敌人造成的击中伤害提高 15%",
      count: 1,
    });
    expect(summary.countedLineCount).toBe(5);
  });
});
