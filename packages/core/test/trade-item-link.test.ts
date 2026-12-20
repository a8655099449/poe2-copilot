import { gunzipSync } from "node:zlib";
import {
  TradeItemLinkInputSchema,
  TradeItemLinkOutputSchema,
  TradeItemLinkQuerySchema,
} from "@poe2-copilot/contracts";
import { describe, expect, it } from "vitest";
import { buildTradeItemLink } from "../src/service/trade-item-link.js";

function decodeQuery(link: string) {
  const code = new URL(link).pathname.split("/").at(-1) ?? "";
  const decoded: unknown = JSON.parse(gunzipSync(Buffer.from(code, "base64url")).toString());
  return TradeItemLinkQuerySchema.parse(decoded);
}

describe("国服集市物品直达", () => {
  it("稀有装备按国服基底查询，链接以 gzip 编码一口价筛选条件", () => {
    const input = TradeItemLinkInputSchema.parse({
      league: "测试赛季",
      name: "Invented Rare Name",
      baseType: "Breach Ring",
      rarity: "rare",
    });
    const result = buildTradeItemLink(input, () => 10);
    expect(result.ok).toBe(true);
    const { query, webUrl } = TradeItemLinkOutputSchema.parse(result.data);
    expect(result.meta).toMatchObject({ source: "static_parser", durationMs: 0 });
    expect(query).toEqual({
      status: { option: "securable" },
      stats: [],
      type: "裂隙戒指",
      filters: { type_filters: { filters: { rarity: { option: "rare" } } } },
    });
    const url = new URL(webUrl);
    expect(url.origin).toBe("https://poe.game.qq.com");
    expect(decodeURIComponent(url.pathname)).toMatch(/^\/trade2\/search\/poe2\/测试赛季\/H4sI/);
    const code = url.pathname.split("/").at(-1) ?? "";
    const decoded: unknown = JSON.parse(gunzipSync(Buffer.from(code, "base64url")).toString());
    expect(decoded).toEqual(query);
  });

  it.each([
    ["单挑法杖", "决斗法杖"],
    ["Dueling Wand", "决斗法杖"],
    ["海妖鳞手套", "海妖之鳞手套"],
    ["Sirenscale Gloves", "海妖之鳞手套"],
    ["符锻海妖鳞手套", "符文海妖之鳞手套"],
    ["Runeforged Sirenscale Gloves", "符文海妖之鳞手套"],
    ["Sapphire", "蓝玉"],
    ["蓝宝石", "蓝玉"],
    ["Ancestral Tiara", "先祖冠冕"],
    ["先祖头冠", "先祖冠冕"],
    ["符锻先祖头冠", "符文先祖冠冕"],
    ["Absent Amulet", "失神项链"],
    ["虚无护身符", "失神项链"],
    ["Mnemonic Ring", "记忆戒指"],
    ["忆念之戒", "记忆戒指"],
    ["神圣法器", "神圣法器"],
  ])("将基底 %s 映射为国服市集名称 %s", (baseType, type) => {
    const input = TradeItemLinkInputSchema.parse({ baseType, rarity: "rare" });
    expect(buildTradeItemLink(input, () => 0).data?.query.type).toBe(type);
  });

  it.each([
    ["Rathpith Globe", "Sacred Focus", "圣洁法器"],
    ["献祭之心", "圣洁法器", "圣洁法器"],
    ["献祭之心", "符文师匠彩羽法器", "符文师匠彩羽法器"],
  ])("按国服目录组合暗金 %s 与对应基底 %s", (name, baseType, type) => {
    const result = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({ name, baseType, rarity: "unique" }),
      () => 0,
    );
    expect(decodeQuery(TradeItemLinkOutputSchema.parse(result.data).webUrl)).toMatchObject({
      name: "献祭之心",
      type,
    });
  });

  it("目录校验会拒绝未知中文基底，未确认的暗金基底组合按名称搜索", () => {
    const unknown = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({ baseType: "不存在的头盔", rarity: "rare" }),
      () => 0,
    );
    expect(unknown.error?.code).toBe("INVALID_INPUT");
    const unique = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({
        name: "Rathpith Globe",
        baseType: "钢铁护腕",
        rarity: "unique",
      }),
      () => 0,
    );
    expect(unique.data?.query.name).toBe("献祭之心");
    expect(unique.data?.query.type).toBeUndefined();
    expect(unique.hints).toContain("目录未确认这个暗金与基底的组合，已按暗金名称搜索。");
  });

  it("默认勾选显式词缀，预填基底与增幅器并应用 80% 下限", () => {
    const result = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({
        baseType: "Dueling Wand",
        rarity: "rare",
        affixes: {
          explicitMods: [
            "28% increased Cast Speed",
            "法术伤害提高 119%",
            "+4 to Level of all Spell Skills",
            "+1 to Level of all Spell Skills",
            "未登记的测试词缀",
          ],
          implicitMods: ["Grants Skill: Level 20 Spellslinger"],
          runeMods: ["+3 to Level of all Spell Skills"],
          mods: ["99% increased Cast Speed"],
        },
      }),
      () => 0,
    );
    const { query, webUrl, listingWebUrl, similarWebUrl, baseWebUrl } =
      TradeItemLinkOutputSchema.parse(result.data);
    expect(query.stats).toEqual([
      {
        type: "and",
        filters: [
          { id: "explicit.stat_2891184298", value: { min: 22 }, disabled: false },
          { id: "explicit.stat_2974417149", value: { min: 95 }, disabled: false },
          { id: "explicit.stat_124131830", value: { min: 3 }, disabled: false },
          { id: "skill.spellslinger_invocation", value: { min: 16 }, disabled: true },
          { id: "rune.stat_124131830", value: { min: 2 }, disabled: true },
        ],
      },
    ]);
    expect(result.hints).toContain("1 条词缀未匹配到国服市集筛选项。");
    expect(decodeQuery(webUrl)).toEqual(query);
    expect(listingWebUrl).toBe(webUrl);
    expect(decodeQuery(baseWebUrl ?? "")).toEqual({ ...query, stats: [] });
    expect(decodeQuery(similarWebUrl ?? "")).toEqual({
      ...query,
      stats: [
        {
          type: "count",
          value: { min: 2 },
          filters: [
            { id: "explicit.stat_2891184298", value: {}, disabled: false },
            { id: "explicit.stat_2974417149", value: {}, disabled: false },
            { id: "explicit.stat_124131830", value: {}, disabled: false },
          ],
        },
      ],
    });
  });

  it("显式和基底词缀指向同一技能时，保留启用的显式条件和它的下限", () => {
    const result = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({
        baseType: "Dueling Wand",
        affixMinPercent: 100,
        affixes: {
          explicitMods: ["Grants Skill: Level 15 Spellslinger"],
          implicitMods: ["Grants Skill: Level 20 Spellslinger"],
        },
      }),
      () => 0,
    );
    expect(result.data?.query.stats[0]?.filters).toEqual([
      { id: "skill.spellslinger_invocation", value: { min: 15 }, disabled: false },
    ]);
  });

  it.each([
    [0, [{}, {}]],
    [50, [{ min: 19 }, { min: 2 }]],
    [80, [{ min: 31 }, { min: 3 }]],
    [100, [{ min: 39 }, { min: 4 }]],
  ])("自定义比例 %i 时仍启用词缀，只在有下限时写入整数", (affixMinPercent, values) => {
    const result = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({
        baseType: "Sirenscale Gloves",
        rarity: "rare",
        affixMinPercent,
        affixes: { explicitMods: ["+39 最大生命", "4.8 Life Regeneration per second"] },
      }),
      () => 0,
    );
    const query = decodeQuery(TradeItemLinkOutputSchema.parse(result.data).webUrl);
    expect(query.stats[0]?.filters.map(({ value, disabled }) => ({ value, disabled }))).toEqual(
      values.map((value) => ({ value, disabled: false })),
    );
  });

  it("一条显式词缀也可搜相似珠宝，只有增幅器词缀时按基底搜索", () => {
    const ruby = {
      kind: "jewel",
      baseType: "Sapphire",
      rarity: "rare",
    };
    const similar = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({
        ...ruby,
        affixes: { explicitMods: ["15% increased Spell Damage"] },
      }),
      () => 0,
    );
    expect(decodeQuery(similar.data?.similarWebUrl ?? "")).toMatchObject({
      type: "蓝玉",
      stats: [{ type: "count", value: { min: 1 } }],
    });
    const runeOnly = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({
        ...ruby,
        affixes: { runeMods: ["+3 to Level of all Spell Skills"] },
      }),
      () => 0,
    );
    expect(runeOnly.data?.baseWebUrl).toBeDefined();
    expect(runeOnly.data?.similarWebUrl).toBe(runeOnly.data?.baseWebUrl);
    expect(runeOnly.data?.query.stats[0]?.filters[0]?.disabled).toBe(true);
  });

  it("暗金珠宝优先使用准确名称，缺少基底的稀有珠宝返回分类搜索提示", () => {
    const unique = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({ kind: "jewel", name: "Prism of Belief", rarity: "unique" }),
      () => 0,
    );
    expect(unique.data).toMatchObject({
      league: "瓦尔克拉斯征服者",
      query: { name: "信念的棱镜" },
    });
    const legacy = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({
        kind: "jewel",
        name: "水井之心",
        baseType: "钻石",
        rarity: "unique",
      }),
      () => 0,
    );
    expect(legacy.data?.query).toMatchObject({ name: "泉井之心", type: "宝钻" });
    const sparse = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({ kind: "jewel", name: "虚构之名", rarity: "rare" }),
      () => 0,
    );
    expect(sparse.data?.query.filters?.type_filters.filters).toEqual({
      category: { option: "jewel" },
      rarity: { option: "rare" },
    });
    expect(sparse.hints?.length).toBe(1);
  });

  it("无法确认装备名称或基底时返回 INVALID_INPUT", () => {
    const result = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({ name: "Unmapped Rare", rarity: "rare" }),
      () => 0,
    );
    expect(result.error?.code).toBe("INVALID_INPUT");
    expect(result.data).toBeUndefined();
  });

  it("按装备类别自动区分 (区域) 与全局词缀，修复武器攻速/命中与防具闪避/护盾", () => {
    // 武器：五指短剑 → 攻速、命中必须走 (区域) ID；附加物理范围计算均值
    const dagger = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({
        baseType: "五指短剑",
        rarity: "rare",
        affixMinPercent: 80,
        affixes: {
          explicitMods: [
            "攻击速度提高 15%",
            "+112 命中值",
            "附加 19 - 41 物理伤害",
            "暴击率提高 20%",
          ],
        },
      }),
      () => 0,
    );
    expect(dagger.data?.query.stats[0]?.filters).toEqual([
      { id: "explicit.stat_210067635", value: { min: 12 }, disabled: false },
      { id: "explicit.stat_691932474", value: { min: 89 }, disabled: false },
      { id: "explicit.stat_1940865751", value: { min: 24 }, disabled: false },
      { id: "explicit.stat_587431675", value: { min: 16 }, disabled: false },
    ]);

    // 胸甲：疾行者背心 → 闪避走 (区域)，精魂不再撞车丢失，属性需求降低转为负向 max
    const armour = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({
        baseType: "疾行者背心",
        rarity: "rare",
        affixMinPercent: 80,
        affixes: {
          explicitMods: ["+137 点闪避值", "闪避值提高 32%", "+52 精魂", "属性需求降低 20%"],
        },
      }),
      () => 0,
    );
    expect(armour.data?.query.stats[0]?.filters).toEqual([
      { id: "explicit.stat_53045048", value: { min: 109 }, disabled: false },
      { id: "explicit.stat_124859000", value: { min: 25 }, disabled: false },
      { id: "explicit.stat_3981240776", value: { min: 41 }, disabled: false },
      { id: "explicit.stat_3639275092", value: { max: -16 }, disabled: false },
    ]);

    // 头盔：贵族头冠 → ES 走 (区域)，命中保持全局
    const helm = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({
        baseType: "贵族头冠",
        rarity: "rare",
        affixMinPercent: 100,
        affixes: {
          explicitMods: ["+16 能量护盾上限", "+18 命中值"],
        },
      }),
      () => 0,
    );
    expect(helm.data?.query.stats[0]?.filters).toEqual([
      { id: "explicit.stat_4052037485", value: { min: 16 }, disabled: false },
      { id: "explicit.stat_803737631", value: { min: 18 }, disabled: false },
    ]);

    // 饰品：腰带/项链/戒指 → 护甲/ES/闪避全部保持全局；手套攻击附加伤害保留范围均值
    const belt = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({
        baseType: "双重腰带",
        rarity: "rare",
        affixMinPercent: 100,
        affixes: { explicitMods: ["+96 护甲"] },
      }),
      () => 0,
    );
    expect(belt.data?.query.stats[0]?.filters).toEqual([
      { id: "explicit.stat_809229260", value: { min: 96 }, disabled: false },
    ]);

    const amulet = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({
        baseType: "月影项链",
        rarity: "rare",
        affixMinPercent: 100,
        affixes: { explicitMods: ["+15 能量护盾上限", "+43 精魂"] },
      }),
      () => 0,
    );
    expect(amulet.data?.query.stats[0]?.filters).toEqual([
      { id: "explicit.stat_3489782002", value: { min: 15 }, disabled: false },
      { id: "explicit.stat_3981240776", value: { min: 43 }, disabled: false },
    ]);

    const ring = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({
        baseType: "锻铁戒指",
        rarity: "rare",
        affixMinPercent: 100,
        affixes: {
          implicitMods: ["攻击附加 1 - 4 物理伤害"],
          explicitMods: ["+55 点闪避值"],
        },
      }),
      () => 0,
    );
    expect(ring.data?.query.stats[0]?.filters).toEqual([
      { id: "explicit.stat_2144192055", value: { min: 55 }, disabled: false },
      { id: "implicit.stat_3032590688", value: { min: 2 }, disabled: true },
    ]);

    const gloves = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({
        baseType: "冷芒手甲",
        rarity: "rare",
        affixMinPercent: 100,
        affixes: {
          explicitMods: ["攻击附加 9 - 16 物理伤害", "攻击附加 1 - 25 基础闪电伤害"],
        },
      }),
      () => 0,
    );
    expect(gloves.data?.query.stats[0]?.filters).toEqual([
      { id: "explicit.stat_3032590688", value: { min: 12 }, disabled: false },
      { id: "explicit.stat_1754445556", value: { min: 13 }, disabled: false },
    ]);

    // 盾牌：格挡走 (区域) ID
    const shield = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({
        baseType: "皮制轻盾",
        rarity: "rare",
        affixMinPercent: 100,
        affixes: { explicitMods: ["格挡几率提高 20%"] },
      }),
      () => 0,
    );
    expect(shield.data?.query.stats[0]?.filters).toEqual([
      { id: "explicit.stat_2481353198", value: { min: 20 }, disabled: false },
    ]);

    // 1.0 新增词缀（原本地词库缺失）
    const charm = buildTradeItemLink(
      TradeItemLinkInputSchema.parse({
        baseType: "浸润咒符",
        rarity: "magic",
        affixMinPercent: 100,
        affixes: { explicitMods: ["击败敌人时有 28% 的几率获得一点充能"] },
      }),
      () => 0,
    );
    expect(charm.data?.query.stats[0]?.filters).toEqual([
      { id: "explicit.stat_828533480", value: { min: 28 }, disabled: false },
    ]);
  });
});
