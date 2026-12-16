import { describe, expect, it } from "vitest";
import { TradeItemLinkInputSchema, TradeItemLinkQuerySchema } from "../src/index.js";

describe("物品集市直达契约", () => {
  it("词缀下限比例默认 80，只接受 0 到 100 的整数", () => {
    expect(TradeItemLinkInputSchema.parse({}).affixMinPercent).toBe(80);
    for (const affixMinPercent of [0, 100]) {
      expect(TradeItemLinkInputSchema.safeParse({ affixMinPercent }).success).toBe(true);
    }
    for (const affixMinPercent of [-1, 100.1, 101, 80.5, "80"]) {
      expect(TradeItemLinkInputSchema.safeParse({ affixMinPercent }).success).toBe(false);
    }
  });

  it("联赛默认当前赛季瓦尔克拉斯征服者，兼容旧版标准设置，并校验路径段", () => {
    expect(TradeItemLinkInputSchema.parse({ baseType: "红宝石" }).league).toBe("瓦尔克拉斯征服者");
    expect(TradeItemLinkInputSchema.parse({ league: " 标准 " }).league).toBe("永久");
    expect(TradeItemLinkInputSchema.parse({ league: "周年庆巅峰挑战" }).league).toBe(
      "周年庆巅峰挑战",
    );
    expect(TradeItemLinkInputSchema.safeParse({ league: " ../other " }).success).toBe(false);
    expect(TradeItemLinkInputSchema.safeParse({ league: "   " }).success).toBe(false);
  });

  it("只接受一口价和已支持的物品筛选条件", () => {
    expect(
      TradeItemLinkQuerySchema.safeParse({
        status: { option: "any" },
        type: "裂隙戒指",
        stats: [],
      }).success,
    ).toBe(false);
  });

  it("接收分类词缀并校验结果中的官方词缀 ID", () => {
    expect(
      TradeItemLinkInputSchema.parse({ affixes: { explicitMods: [" +39 最大生命 "] } }).affixes,
    ).toEqual({ explicitMods: ["+39 最大生命"] });
    const query = {
      status: { option: "securable" },
      stats: [
        {
          type: "and",
          filters: [{ id: "skill.spellslinger_invocation", value: { min: 20 }, disabled: false }],
        },
      ],
    };
    expect(TradeItemLinkQuerySchema.safeParse(query).success).toBe(true);
    expect(
      TradeItemLinkQuerySchema.safeParse({
        ...query,
        stats: [
          {
            type: "count",
            value: { min: 1 },
            filters: [{ id: "explicit.stat_2891184298", value: {}, disabled: false }],
          },
        ],
      }).success,
    ).toBe(true);
    expect(
      TradeItemLinkQuerySchema.safeParse({
        ...query,
        stats: [{ type: "and", filters: [{ id: "unknown", value: {}, disabled: false }] }],
      }).success,
    ).toBe(false);
  });
});
