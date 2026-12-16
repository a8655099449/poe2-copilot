import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { NinjaAnalyzeMetaOutputSchema, NinjaImportHarOutputSchema } from "@poe2-copilot/contracts";
import {
  createPoe2CoreService,
  extractPoeNinjaPageState,
  parsePoeNinjaCharacterUrl,
} from "@poe2-copilot/core";
import { describe, expect, it } from "vitest";

const filePath = fileURLToPath(
  new URL("../../../fixtures/poe-ninja/leaderboard.json", import.meta.url),
);
const harText = readFileSync(filePath, "utf8");
const input = { filePath, searchId: "search_1" };
const service = createPoe2CoreService({
  pobEngine: null,
  tradeClient: null,
  fetch: async () => {
    throw Error("unexpected network");
  },
});

describe("忍者网离线研究", () => {
  it("从同一版本榜单关联多份详情，输出不含身份或分享码", async () => {
    const result = await service.ninjaImportHar({ filePath });
    expect(result.ok).toBe(true);
    expect(NinjaImportHarOutputSchema.safeParse(result.data).success).toBe(true);
    expect(result.data).toMatchObject({
      searchCount: 1,
      characterCount: 2,
      skipped: 0,
      searches: [
        {
          matched: 10,
          rows: 2,
          dpsReported: 1,
          dpsMissing: 1,
          life: { median: 1950.5 },
          energyShield: { median: 150 },
        },
      ],
      characters: [
        { characterId: "character_1", links: [{ row: 1 }] },
        { characterId: "character_2", links: [{ row: 2 }] },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(
      /FixtureA|ExampleTwo|pathOfBuildingExport|leaderboard.json/,
    );
    const page = await service.ninjaImportHar({ filePath, limit: 1, offset: 1 });
    expect(page.meta.truncated).toBe(true);
    expect(page.data?.characters[0]?.characterId).toBe("character_2");
  });
  it("区分全量、行与有伤害记录的分母，技能去重，按版本解析词典", async () => {
    const result = await service.ninjaAnalyzeMeta({ ...input, topN: 1 });
    expect(NinjaAnalyzeMetaOutputSchema.safeParse(result.data).success).toBe(true);
    expect(result.meta.truncated).toBe(true);
    const g = result.data?.groups;
    expect(g?.skills).toMatchObject({
      scope: "matches",
      denominator: 10,
      entries: [{ id: 1, name: "Earthshatter", nameSource: "dictionary", count: 7, percent: 70 }],
    });
    expect(g?.combinations).toMatchObject({
      scope: "rows",
      denominator: 2,
      entries: [{ id: "1+2", count: 1, percent: 50 }],
    });
    expect(g?.dpsSkills).toMatchObject({
      scope: "reportedDps",
      denominator: 1,
      entries: [{ id: 1, count: 1, percent: 100 }],
    });
    expect(g?.damageTypes?.entries[0]?.name).toBe("物理");
    const changed = await service.ninjaAnalyzeMeta({
      searchId: "search_1",
      harText: harText.replace("a".repeat(40), "c".repeat(40)),
    });
    expect(changed.data?.groups.skills?.entries[0]?.name).toBeNull();
    const rows = await service.ninjaAnalyzeMeta({ ...input, section: "rows", offset: 1, topN: 1 });
    expect(rows.data?.rows).toEqual([
      expect.objectContaining({ row: 2, dps: null, dpsSkill: null, skills: [1], keypassives: [] }),
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/FixtureB|ExampleTwo/);
  });
  it("拒绝仿冒域名、损坏的响应、未知搜索和无效文件，不泄露原文", async () => {
    const invalid = await service.ninjaImportHar({
      harText: harText.replaceAll("poe.ninja/", "poe.ninja.example/"),
    });
    expect(invalid.error?.code).toBe("NINJA_HAR_INVALID");
    const malformed = await service.ninjaImportHar({
      harText: harText.replace(/"text": "[^"]+"/, '"text": "////"'),
    });
    expect(malformed.data).toMatchObject({ searchCount: 0, skipped: 1, characterCount: 2 });
    expect((await service.ninjaAnalyzeMeta({ filePath, searchId: "search_42" })).error?.code).toBe(
      "INVALID_INPUT",
    );
    const bad = await service.ninjaImportHar({ harText: "bad private-data" });
    expect(bad.error?.suggestedNextAction).toBeTruthy();
    expect(JSON.stringify(bad)).not.toContain("private-data");
  });
  it("解析带语言前缀的角色页和 snapshotName", () => {
    expect(
      parsePoeNinjaCharacterUrl("https://poe.ninja/zh-tw/poe2/builds/demo/character/test/demo")
        .league,
    ).toBe("demo");
    expect(
      extractPoeNinjaPageState(
        `{"version":[0,"${"f".repeat(64)}"],"snapshotName":[0,"sample-league"]}`,
      ).overview,
    ).toBe("sample-league");
  });
});
