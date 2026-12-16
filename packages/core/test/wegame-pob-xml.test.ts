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
});
