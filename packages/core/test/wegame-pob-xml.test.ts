import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPoe2CoreService, StaticClipboardProvider } from "@poe2-copilot/core";
import { createPobEngineFromRuntime, detectPobRuntime } from "@poe2-copilot/pob-bridge";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockPobEngineAdapter } from "../../pob-bridge/test/mock-adapter.js";
import { parseWeGameSnapshot } from "../src/parsers/wegame/parse-wegame.js";
import { overrideTreeNodes } from "../src/service/sim-shared.js";
import { loadWegameDicts, resolveGem } from "../src/service/wegame-dict.js";
import { wegameToPobXml } from "../src/service/wegame-pob-xml.js";

const FIXTURES = new URL("../../../fixtures/", import.meta.url);

function fixturePath(name: string): string {
  return fileURLToPath(new URL(name, FIXTURES));
}

let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "poe2-wegame-xml-"));
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

async function serviceWithEngine(): Promise<{
  service: ReturnType<typeof createPoe2CoreService>;
  engine: MockPobEngineAdapter;
  buildId: string;
}> {
  const engine = new MockPobEngineAdapter();
  const service = createPoe2CoreService({
    dataDir: tempDir,
    clipboard: new StaticClipboardProvider(null),
    now: () => 1_700_000_000_000,
    pobEngine: engine,
  });
  const imported = await service.buildImport({
    sourceType: "wegame_file",
    payload: fixturePath("wegame/sample_martial_artist_79.json"),
    alias: "武僧T15",
  });
  if (!imported.ok || imported.data === undefined) throw new Error("WeGame 快照导入失败");
  return { service, engine, buildId: imported.data.build.buildId };
}

describe("wegameToPobXml（经 sim_calc_stats 触达）", () => {
  const jewelText =
    "物品类别: 珠宝\n稀有度: 稀有\n测试珠宝\n红宝石\n--------\n物品等级: 81\n--------\n+10% 混沌抗性";

  it("国服珠宝剪贴板翻译并将中英文插槽归一化", async () => {
    const { service, engine, buildId } = await serviceWithEngine();
    for (const slot of ["插槽 32763", "Jewel 32763"]) {
      expect(
        (await service.simDiffItem({ buildId, slot, itemText: jewelText, preset: "mapping" })).ok,
      ).toBe(true);
    }
    for (const call of engine.calls) {
      expect(call.request).toMatchObject({ slot: "Jewel 32763" });
      expect(call.request).toHaveProperty("itemText", expect.stringContaining("Ruby"));
      expect(call.request).toHaveProperty(
        "itemText",
        expect.stringContaining("+10% to Chaos Resistance"),
      );
    }
  });

  it.skipIf(!detectPobRuntime().engineReady)(
    "真实引擎为空珠宝插槽模拟候选并保留基准",
    async () => {
      const { engine: mock, service, buildId } = await serviceWithEngine();
      await service.simCalcStats({ buildId, preset: "mapping" });
      const xml = mock.calls[0]?.request.buildXml;
      const engine = createPobEngineFromRuntime();
      if (!xml || !engine) throw new Error("缺少黄金样本或引擎");
      try {
        // sample_martial_artist_79 为 0.5 天赋树快照，测试旧版已分配珠宝槽 32763 时沿用 0_5 树目录。
        const xml05 = xml.replace('treeVersion="1_0"', 'treeVersion="0_5"');
        const request = {
          buildXml: xml05,
          preset: "mapping" as const,
        };
        const baseline = await engine.calcStats(request);
        const withoutNodes = await engine.calcStats({
          ...request,
          buildXml: overrideTreeNodes(xml05, []),
        });
        expect([withoutNodes.fullDps, withoutNodes.ehp]).not.toEqual([
          baseline.fullDps,
          baseline.ehp,
        ]);
        const diff = await engine.diffItem({
          ...request,
          slot: "Jewel 32763",
          itemText: "Rarity: RARE\nTest Jewel\nRuby\nImplicits: 0\n+10% to Chaos Resistance",
        });
        expect(diff.baseline.resists.chaos).toEqual(baseline.resists.chaos);
        expect(diff.candidate.resists.chaos).toBeGreaterThan(diff.baseline.resists.chaos ?? 0);
        expect(await engine.calcStats({ ...request, buildXml: `${xml05}\n` })).toEqual(baseline);
        // 修改 XML 后强制重新计算，验证替换路径同样由真实引擎加载。
        const oldSocket = '<Socket nodeId="32763" itemId="9999"/>';
        const xmlWithItem = xml05.replace(
          "</Items>",
          '<Item id="9999">Rarity: RARE\nOld Jewel\nRuby\nImplicits: 0\n+5% to Chaos Resistance</Item></Items>',
        );
        const withJewel = xmlWithItem.includes("</Sockets>")
          ? xmlWithItem.replace("</Sockets>", `${oldSocket}</Sockets>`)
          : xmlWithItem.replace("</Spec>", `<Sockets>${oldSocket}</Sockets></Spec>`);
        const replace = await engine.diffItem({
          ...request,
          buildXml: withJewel,
          slot: "插槽 32763",
          itemText: "Rarity: RARE\nTest Jewel\nRuby\nImplicits: 0\n+10% to Chaos Resistance",
        });
        expect(replace.candidate.resists.chaos).toBeGreaterThan(
          replace.baseline.resists.chaos ?? 0,
        );
      } finally {
        await engine.dispose();
      }
    },
    40000,
  );
  it("生成 PoB2 同层结构并由引擎收到完整 XML", async () => {
    const { service, engine, buildId } = await serviceWithEngine();
    const result = await service.simCalcStats({ buildId, preset: "mapping" });
    expect(result.ok).toBe(true);
    expect(engine.calls[0]?.method).toBe("calc_stats");
    const firstCall = engine.calls[0];
    if (firstCall === undefined) throw new Error("引擎未收到调用");
    const xml = (firstCall.request as { buildXml: string }).buildXml;

    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain("<PathOfBuilding2>");
    expect(xml).toMatch(/<Build [^>]*className="Monk"/);
    // Items/Skills/Tree 必须是 Build 的同级节点，而不是被嵌套在 Build 内。
    expect(xml).toMatch(/<\/Build>|<Build [^>]*\/>/);
    expect(xml).toMatch(/<Items [^>]*>/);
    expect(xml.indexOf("<Items")).toBeGreaterThan(xml.indexOf("/>", xml.indexOf("<Build ")));
    expect(xml).toContain("<Spec ascendClassId=");
    expect(xml).toContain('treeVersion="1_0"');
    expect(xml).toMatch(/<Skill [^>]*mainActiveSkill="[1-9]/);
    expect(xml).toContain("<Gem ");
    expect(xml).toContain('<Input name="configBossFaceBroken" number="42"/>');
    expect(xml).toContain(
      'name="questAct 3Venom CryptsVenom Draught" string="30% increased Elemental Ailment Threshold"',
    );
    expect(xml).toContain(
      'name="questAct 4Eye of HinekoraTribal Medicine" string="30% increased Global Armour, Evasion and Energy Shield"',
    );
  });

  it("WeGame 构建的换装模拟会把 CN 候选物品翻译成 EN 再交给引擎", async () => {
    const { service, engine, buildId } = await serviceWithEngine();
    const item = {
      realm: "cn" as const,
      kind: "equipment" as const,
      itemClass: "戒指",
      name: "石之誓约",
      baseType: "金光戒指",
      rarity: "rare" as const,
      itemLevel: 81,
      quality: null,
      requirements: { level: 59, strength: null, dexterity: null, intelligence: null },
      sockets: [],
      runes: [],
      soulCores: [],
      corrupted: false,
      implicitMods: [{ text: "物品稀有度提高 12%", kind: "implicit" as const }],
      explicitMods: [
        { text: "+95 最大生命", kind: "explicit" as const },
        { text: "增加 20% 火焰抗性", kind: "explicit" as const },
      ],
      flavourText: null,
      waystone: null,
      gem: null,
    };
    const result = await service.simDiffItem({
      buildId,
      slot: "Ring 1",
      item,
      preset: "mapping",
    });
    expect(result.ok).toBe(true);
    const request = engine.calls[0]?.request as { itemText: string };
    expect(request.itemText).toContain("Rarity: RARE");
    expect(request.itemText).toContain("Gold Ring");
    expect(request.itemText).toContain("+20% to Fire Resistance");
    expect(request.itemText).not.toContain("火焰抗性");
  });

  it("德瑞的毁灭与元技能嵌槽主动宝石在 PoB2 XML 中保留正确主技能组、序号与等级", () => {
    const raw = JSON.parse(
      readFileSync(fixturePath("wegame/sample_blood_mage_97.json"), "utf8"),
    ) as {
      skillsDps: { skills_dps: { id: string; dps: string }[] };
    };
    raw.skillsDps.skills_dps[1] = {
      id: "triggered_curse_zone_hazard_explosion",
      dps: "20000000",
    };
    const parsed = parseWeGameSnapshot(JSON.stringify(raw));
    expect(parsed.mainSkill).toBe("德瑞的毁灭");

    const { xml } = wegameToPobXml({
      ...parsed,
      buildId: "wegame_doedre_test",
      alias: null,
      sourceType: "wegame_file",
      importedAt: "2026-04-01T00:00:00.000Z",
    });
    const curseIndex = parsed.skills.findIndex((group) => group.label === "元素要害") + 1;
    expect(curseIndex).toBeGreaterThan(1);
    expect(xml).toContain(`mainSocketGroup="${curseIndex}"`);
    expect(xml).toMatch(
      /<Skill [^>]*label="元素要害" mainActiveSkill="2" mainActiveSkillCalcs="2">/,
    );
    expect(xml).toContain('level="21" nameSpec="Comet"');
    expect(xml).toContain('level="19" nameSpec="Temporal Chains"');
  });

  it.skipIf(!detectPobRuntime().engineReady)(
    "真实引擎将德瑞的毁灭算作主技能并返回完整伤害归因",
    async () => {
      const raw = JSON.parse(
        readFileSync(fixturePath("wegame/sample_blood_mage_97.json"), "utf8"),
      ) as { skillsDps: { skills_dps: { id: string; dps: string }[] } };
      raw.skillsDps.skills_dps[1] = {
        id: "triggered_curse_zone_hazard_explosion",
        dps: "20000000",
      };
      const parsed = parseWeGameSnapshot(JSON.stringify(raw));
      const { xml } = wegameToPobXml({
        ...parsed,
        buildId: "wegame_doedre_real",
        alias: null,
        sourceType: "wegame_file",
        importedAt: "2026-04-01T00:00:00.000Z",
      });
      const engine = createPobEngineFromRuntime();
      if (!engine) throw new Error("缺少 PoB2 引擎");
      try {
        const result = await engine.calcStats({ buildXml: xml, preset: "pinnacle_boss" });
        expect(result.combatDetails?.mainSkill).toBe("Dark Consequences");
        expect(result.combatDetails?.damageBreakdown?.hitDps ?? 0).toBeGreaterThan(0);
        expect(
          result.combatDetails?.skillBreakdown?.some(
            (s) => s.name === "Dark Consequences" && s.isMain,
          ),
        ).toBe(true);
      } finally {
        await engine.dispose();
      }
    },
    40000,
  );

  it("支持 1.0 新增职业 Shadow 与 Duelist 及其升华并解析副武器槽 TrapTool", () => {
    const raw = readFileSync(fixturePath("wegame/sample_martial_artist_79.json"), "utf8");
    const parsed = parseWeGameSnapshot(raw);
    const baseDetail = {
      ...parsed,
      buildId: "wegame_1_0_classes",
      alias: null,
      sourceType: "wegame_file" as const,
      importedAt: "2026-12-16T00:00:00.000Z",
    };

    const cases: readonly [string, string | null, string, string][] = [
      ["Shadow", null, 'className="Shadow"', 'ascendClassId="0"'],
      ["暗影", "潜行者", 'ascendancyInternalId="Shadow2"', 'ascendClassId="2"'],
      ["Shadow", "Assassin", 'ascendancyInternalId="Shadow1"', 'ascendClassId="1"'],
      ["Duelist", null, 'className="Duelist"', 'ascendClassId="0"'],
      ["决斗者", "武器大师", 'ascendancyInternalId="Duelist1"', 'ascendClassId="1"'],
      ["Duelist", "骑士", 'ascendancyInternalId="Duelist2"', 'ascendClassId="2"'],
    ];

    for (const [className, ascendancy, expectedClassAttr, expectedAscendAttr] of cases) {
      const { xml } = wegameToPobXml({
        ...baseDetail,
        className,
        ascendancy,
      });
      expect(xml).toContain(expectedClassAttr);
      expect(xml).toContain(expectedAscendAttr);
    }

    const { xml: trapXml, warnings } = wegameToPobXml({
      ...baseDetail,
      className: "Shadow",
      ascendancy: null,
      gear: [
        {
          slot: "Weapon 1 Swap",
          name: "篮式陷阱",
          baseType: "篮式陷阱",
          rarity: "normal",
          icon: null,
          itemLevel: 1,
          corrupted: false,
          requirements: [],
          implicitMods: [],
          explicitMods: [],
        },
      ],
    });
    expect(warnings.some((w) => w.includes("篮式陷阱"))).toBe(false);
    expect(trapXml).toContain("Trap");
  });

  it("1.0 高频宝石映射准确且「回旋之刃」主动攻击优先解析为 Whirling Blades 而非 Roll", () => {
    const dicts = loadWegameDicts();
    const activeCases: readonly [string, string][] = [
      ["回旋之刃", "Whirling Blades"],
      ["暗夜之刃", "Blade of Night"],
      ["黑暗之蚀", "Eclipse"],
      ["卡古兰残片", "Remnants of Kalguur"],
      ["饕餮虫群", "Ravenous Swarm"],
      ["诅咒光环", "Blasphemy"],
      ["维金化形", "Verisium Manifestations"],
    ];
    for (const [cn, expectedEn] of activeCases) {
      const resolved = resolveGem(dicts, cn, {
        support: false,
        icon: null,
        gemSkillIcon: null,
      });
      expect(resolved?.name, `${cn} -> ${expectedEn}`).toBe(expectedEn);
    }

    const supportCases: readonly [string, string][] = [
      ["剜除", "Excise"],
      ["斥退", "Repulsion"],
      ["穿刺", "Impale"],
    ];
    for (const [cn, expectedEn] of supportCases) {
      const resolved = resolveGem(dicts, cn, {
        support: true,
        icon: null,
        gemSkillIcon: null,
      });
      expect(resolved?.name, `${cn} -> ${expectedEn}`).toBe(expectedEn);
    }
  });

  it("换装草稿显式提供 explicitMods 时不混入旧 mods，runeMods 兜底翻译且不与 socketedRunes 双倍叠加", () => {
    const raw = readFileSync(fixturePath("wegame/sample_martial_artist_79.json"), "utf8");
    const parsed = parseWeGameSnapshot(raw);
    const baseDetail = {
      ...parsed,
      buildId: "wegame_1_0_draft_fixes",
      alias: null,
      sourceType: "wegame_file" as const,
      importedAt: "2026-12-20T00:00:00.000Z",
    };

    const { xml, warnings } = wegameToPobXml({
      ...baseDetail,
      className: "Shadow",
      ascendancy: "Assassin",
      gear: [
        {
          slot: "Weapon 1",
          name: "暗影匕首草稿",
          baseType: "午夜短剑",
          rarity: "rare",
          icon: null,
          itemLevel: 82,
          corrupted: false,
          requirements: [{ name: "等级", value: "78" }],
          implicitMods: ["暴击率提高 25%"],
          // 旧 mods 残留火焰抗性，换装草稿显式传入 explicitMods 时绝不能混入旧 mods
          mods: ["+35% 火焰抗性", "物理伤害提高 150%"],
          explicitMods: ["物理伤害提高 150%", "攻击速度提高 16%"],
          // socketedRunes 为空但 runeMods 非空（如 sim calc --draft-file 草稿），应兜底翻译写入 {rune}
          socketedRunes: [],
          runeMods: ["物理伤害提高 20%", "羁绊：周围友军伤害提高 10%"],
        },
        {
          slot: "Body Armour",
          name: "防双倍加抗胸甲",
          baseType: "恢弘盛装",
          rarity: "rare",
          icon: null,
          itemLevel: 82,
          corrupted: false,
          requirements: [],
          implicitMods: [],
          explicitMods: ["+90 最大生命"],
          socketedRunes: [
            {
              kind: "augment",
              name: "沙漠符文",
              icon: null,
              mods: ["+14% 火焰抗性"],
            },
          ],
          runeMods: ["+14% 火焰抗性"],
        },
      ],
    });

    expect(warnings.some((w) => w.includes("午夜短剑"))).toBe(false);
    expect(xml).toContain("Midnight Dirk");
    // 旧 mods 中的 +35% 火焰抗性不得泄漏进匕首
    expect(xml).not.toContain("+35% to Fire Resistance");
    // 兜底翻译的符文词缀写入 {rune}，且忽略羁绊行
    expect(xml).toContain("{rune}20% increased Physical Damage");
    expect(xml).not.toContain("羁绊");
    // 沙漠符文已通过 Rune: Desert Rune 还原，不得再额外写一行 {rune}+14% to Fire Resistance 导致双倍加抗
    expect(xml).toContain("Rune: Desert Rune");
    expect(xml).not.toContain("{rune}+14% to Fire Resistance");
  });

  it("mainSocketGroup 自动跳过卡古兰残片、光环与增益技能，优先选中回旋之刃并支持 mainSkillOverride", () => {
    const raw = readFileSync(fixturePath("wegame/sample_martial_artist_79.json"), "utf8");
    const parsed = parseWeGameSnapshot(raw);
    const detail = {
      ...parsed,
      buildId: "wegame_1_0_main_skill",
      alias: null,
      sourceType: "wegame_file" as const,
      importedAt: "2026-12-20T00:00:00.000Z",
      className: "暗影",
      ascendancy: "刺客",
      mainSkill: "卡古兰残片",
      ...(parsed.officialPanel !== undefined
        ? {
            officialPanel: {
              ...parsed.officialPanel,
              skillsDps: [
                { skillId: "dagger_strike", skillName: "匕首刺击", dps: 12000 },
                { skillId: "remnants_of_kalguur", skillName: "卡古兰残片", dps: 999999 },
                { skillId: "whirling_blades", skillName: "回旋之刃", dps: 185000 },
              ],
            },
          }
        : {}),
      skills: [
        {
          label: "卡古兰残片",
          enabled: true,
          mainSkill: "卡古兰残片",
          gems: [{ name: "卡古兰残片", level: 20, quality: 20, support: false, enabled: true }],
        },
        {
          label: "诅咒光环",
          enabled: true,
          mainSkill: "诅咒光环",
          gems: [{ name: "诅咒光环", level: 20, quality: 20, support: false, enabled: true }],
        },
        {
          label: "黑暗之蚀",
          enabled: true,
          mainSkill: "黑暗之蚀",
          gems: [{ name: "黑暗之蚀", level: 20, quality: 20, support: false, enabled: true }],
        },
        {
          label: "回旋之刃",
          enabled: true,
          mainSkill: "回旋之刃",
          gems: [
            { name: "回旋之刃", level: 20, quality: 20, support: false, enabled: true },
            { name: "穿刺", level: 1, quality: 0, support: true, enabled: true },
            { name: "剜除", level: 1, quality: 0, support: true, enabled: true },
          ],
        },
        {
          label: "暗夜之刃",
          enabled: true,
          mainSkill: "暗夜之刃",
          gems: [{ name: "暗夜之刃", level: 20, quality: 20, support: false, enabled: true }],
        },
      ],
    };

    const { xml } = wegameToPobXml(detail);
    expect(xml).toContain('mainSocketGroup="4"');
    expect(xml).toContain('nameSpec="Whirling Blades"');

    const { xml: overriddenXml } = wegameToPobXml(detail, { mainSkillOverride: "暗夜之刃" });
    expect(overriddenXml).toContain('mainSocketGroup="5"');
  });
});
