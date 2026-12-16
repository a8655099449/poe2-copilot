import { gzipSync } from "node:zlib";
import {
  ITEM_SHARE_PREFIX,
  ItemShareOutputSchema,
  type ItemShareSnapshot,
} from "@poe2-copilot/contracts";
import { describe, expect, it } from "vitest";
import { shareItem } from "../src/service/item-share.js";

const now = () => 0;
const boots: ItemShareSnapshot = {
  kind: "equipment",
  gear: {
    slot: "Boots",
    name: "测试便鞋",
    baseType: "Sekhema Sandals",
    rarity: "rare",
    itemLevel: 81,
    corrupted: true,
    properties: [{ name: "能量护盾", values: ["83"] }],
    icon: "https://example.invalid/item.png",
    rawText:
      "Rarity: Rare\r\nUnique ID: local-ref\r\nNote: example\r\n30% increased Movement Speed",
    explicitMods: ["30% increased Movement Speed"],
    socketedRunes: [
      { name: "测试符文", icon: "https://example.invalid/rune.png", mods: ["+7% 混沌抗性"] },
    ],
  },
};

describe("单件物品分享", () => {
  it("往返保留装备属性与构筑原文，移除本地编号和图片链接", () => {
    const encoded = ItemShareOutputSchema.parse(shareItem({ item: boots }, now).data);
    expect(encoded.action).toBe("encoded");
    if (encoded.action !== "encoded") throw new Error("预期返回分享码");
    expect(encoded.code).toMatch(/^POE2I1-[A-Za-z0-9_-]+$/);
    const result = shareItem(
      { code: encoded.code, league: "周年庆巅峰挑战", affixMinPercent: 0 },
      now,
    );
    const decoded = ItemShareOutputSchema.parse(result.data);
    expect(decoded).toMatchObject({
      action: "decoded",
      item: {
        kind: "equipment",
        gear: {
          slot: "Boots",
          itemLevel: 81,
          corrupted: true,
          properties: boots.gear.properties,
          rawText: "Rarity: Rare\r\n30% increased Movement Speed",
          explicitMods: boots.gear.explicitMods,
          socketedRunes: [{ name: "测试符文", icon: null, mods: ["+7% 混沌抗性"] }],
        },
      },
      market: {
        league: "周年庆巅峰挑战",
        query: {
          type: "丝克玛便鞋",
          stats: [{ type: "and", filters: [{ value: {}, disabled: false }] }],
        },
        listingWebUrl: expect.any(String),
      },
    });
    expect(JSON.stringify(decoded)).not.toContain("example.invalid");
    expect(result.hints).toContain("已带入 1 条词缀。");
  });

  it("解码外部珠宝时清理原角色的珠宝孔与图片地址", () => {
    const jewel = {
      kind: "jewel",
      gear: { ...boots.gear, slot: "插槽 7960", slotIndex: 10, baseType: "Sapphire" },
    };
    const code = ITEM_SHARE_PREFIX + gzipSync(JSON.stringify(jewel)).toString("base64url");
    expect(shareItem({ code }, now).data).toMatchObject({
      item: { kind: "jewel", gear: { slot: "插槽 0", slotIndex: null, baseType: "Sapphire" } },
      market: { query: { type: "蓝玉" } },
    });
  });

  it("拒绝损坏、双模式及超限的输入", () => {
    const oversized = ITEM_SHARE_PREFIX + gzipSync("x".repeat(32_001)).toString("base64url");
    for (const input of [
      {},
      { code: "POE2I1-corrupt" },
      { item: boots, code: oversized },
      { code: oversized },
    ]) {
      expect(shareItem(input, now)).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    }
  });
});
