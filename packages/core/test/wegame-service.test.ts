import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPoe2CoreService, StaticClipboardProvider } from "@poe2-copilot/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = new URL("../../../fixtures/", import.meta.url);

function fixturePath(name: string): string {
  return fileURLToPath(new URL(name, ROOT));
}

let tempDir: string;
let service: ReturnType<typeof createPoe2CoreService>;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "poe2-wegame-"));
  service = createPoe2CoreService({
    dataDir: tempDir,
    clipboard: new StaticClipboardProvider(null),
    now: () => 1_700_000_000_000,
    pobEngine: null,
  });
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

async function importMartialArtist(): Promise<string> {
  const result = await service.buildImport({
    sourceType: "wegame_file",
    payload: fixturePath("wegame/sample_martial_artist_79.json"),
    alias: "武僧T15",
  });
  expect(result.ok).toBe(true);
  if (!result.ok || result.data === undefined) throw new Error("WeGame 快照导入失败");
  expect(result.meta.source).toBe("static_parser");
  expect(result.data.gearCount).toBe(14);
  expect(result.data.skillGroupCount).toBe(5);
  return result.data.build.buildId;
}

describe("WeGame 快照导入与官方面板体检", () => {
  it("wegame_file 导入后 build summary 与 list 均携带来源信息", async () => {
    const buildId = await importMartialArtist();
    expect(buildId).toBe("build_001");
    const list = await service.buildList();
    if (!list.ok || list.data === undefined) throw new Error("unexpected");
    expect(list.data.activeBuildId).toBe(buildId);
    expect(list.data.builds[0]?.sourceType).toBe("wegame_file");
    expect(list.data.builds[0]?.alias).toBe("武僧T15");
  });

  it("defense 段直接返回官方面板与抗性缺口（source=local_store，不含一击线）", async () => {
    const buildId = await importMartialArtist();
    const defense = await service.buildInspect({ buildId, section: "defense" });
    if (!defense.ok || defense.data === undefined) throw new Error("unexpected");
    expect(defense.meta.source).toBe("local_store");
    expect(defense.data.defense).toBeUndefined();
    expect(defense.data.officialPanel?.lightningResist).toBe(51);
    const codes = defense.data.vulnerabilities?.map((item) => item.code) ?? [];
    expect(codes).toContain("resist_below_cap");
    expect(codes).toContain("effective_life_low");
    expect(defense.hints?.some((hint) => hint.includes("不含一击线"))).toBe(true);
  });

  it("summary 携带 officialPanel，spirit 段使用官方面板精魂上限", async () => {
    const buildId = await importMartialArtist();
    const summary = await service.buildInspect({ buildId, section: "summary" });
    if (!summary.ok || summary.data === undefined) throw new Error("unexpected");
    expect(summary.data.summary?.mainSkill).toBe("终结掌");
    expect(summary.data.officialPanel?.skillsDps.length).toBe(4);

    const spirit = await service.buildInspect({ buildId, section: "spirit" });
    if (!spirit.ok || spirit.data === undefined) throw new Error("unexpected");
    expect(spirit.data.spirit).toEqual({ used: null, max: 146 });
  });

  it("gear 段按槽位展开符文词缀", async () => {
    const buildId = await importMartialArtist();
    const gear = await service.buildInspect({ buildId, section: "gear", slot: "weapon" });
    if (!gear.ok || gear.data === undefined) throw new Error("unexpected");
    const weapon = gear.data.gear?.[0];
    expect(weapon?.rarity).toBe("unique");
    expect(weapon?.runic).toBe(true);
    expect(weapon?.runeMods).toContain("物理伤害提高 36%");
  });

  it("wegame_json 原始字符串可导入；sim_* 对 WeGame 快照诚实拒绝", async () => {
    const raw = readFileSync(fixturePath("wegame/sample_blood_mage_97.json"), "utf8");
    const imported = await service.buildImport({ sourceType: "wegame_json", payload: raw });
    if (!imported.ok || imported.data === undefined) throw new Error("unexpected");
    expect(imported.data.build.buildId).toBe("build_001");

    const calc = await service.simCalcStats({ buildId: "build_001", preset: "mapping" });
    expect(calc.ok).toBe(false);
    expect(calc.error?.code).toBe("UNSUPPORTED_OPERATION");
    expect(calc.error?.message).toContain("WeGame");
  });

  it("非法 WeGame 快照返回 POB_PARSE_FAILED 而非裸异常", async () => {
    const result = await service.buildImport({
      sourceType: "wegame_json",
      payload: '{"schema":"x"}',
    });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("POB_PARSE_FAILED");
  });
});
