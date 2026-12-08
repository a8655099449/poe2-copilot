import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GearSlot } from "@poe2-copilot/contracts";
import { BuildStore, createPoe2CoreService } from "@poe2-copilot/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "poe2-store-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function gearSlots(count: number): GearSlot[] {
  return Array.from({ length: count }, (_, index) => ({
    slot: `Slot ${index + 1}`,
    name: `装备 ${index + 1}`,
    baseType: "测试底材",
    rarity: "rare" as const,
    itemLevel: 80,
    corrupted: false,
    mods: ["+10 最大生命"],
  }));
}

function detail(overrides: { characterName?: string; gearCount?: number } = {}) {
  return {
    characterName: overrides.characterName ?? "测试角色",
    className: "游侠",
    ascendancy: "寻路者",
    level: 90,
    mainSkill: "闪电箭",
    gear: gearSlots(overrides.gearCount ?? 3),
    skills: [
      {
        label: "主技能",
        enabled: true,
        mainSkill: "闪电箭",
        gems: [{ name: "闪电箭", level: 20, quality: 20, support: false, enabled: true }],
      },
    ],
    tree: { allocatedNodeCount: 100, keystoneCount: null, masteryEffectCount: null },
    spirit: { used: null, max: null },
    config: { banditChoice: "None" },
  };
}

describe("BuildStore", () => {
  it("分配短 ID、持久化 index/detail/xml 并跨实例重载", async () => {
    const store = new BuildStore(dir);
    const first = await store.save({
      alias: null,
      sourceType: "raw_xml",
      importedAt: "2026-12-08T00:00:00.000Z",
      detail: detail(),
      rawXml: "<PathOfBuilding />",
    });
    expect(first.buildId).toBe("build_001");
    expect(await store.getActiveBuildId()).toBe("build_001");

    const reloaded = new BuildStore(dir);
    const list = await reloaded.list();
    expect(list).toHaveLength(1);
    expect(await reloaded.getDetail("build_001")).not.toBeNull();
    expect(await reloaded.readRawXml("build_001")).toBe("<PathOfBuilding />");

    const second = await reloaded.save({
      alias: "二号",
      sourceType: "pob_code",
      importedAt: "2026-12-08T01:00:00.000Z",
      detail: detail({ characterName: "第二角色" }),
      rawXml: "<PathOfBuilding />",
    });
    expect(second.buildId).toBe("build_002");
    expect(await reloaded.getActiveBuildId()).toBe("build_002");
  });

  it("大装备列表在 inspect 时按 20 条裁剪并标记 totalCount", async () => {
    const service = createPoe2CoreService({ dataDir: dir });
    const importResult = await service.buildImport({
      sourceType: "raw_xml",
      payload:
        '<?xml version="1.0"?><PathOfBuilding><Build level="90" className="游侠" /></PathOfBuilding>',
    });
    expect(importResult.ok).toBe(true);
    if (!importResult.ok || importResult.data === undefined) throw new Error("unexpected");
    const buildId = importResult.data.build.buildId;

    // 直接覆写仓储详情，模拟超长装备列表。
    const store = new BuildStore(dir);
    const existing = await store.getDetail(buildId);
    if (existing === null) throw new Error("detail 缺失");
    const { writeFile } = await import("node:fs/promises");
    await writeFile(
      join(dir, `${buildId}.json`),
      JSON.stringify({ ...existing, gear: gearSlots(25) }),
      "utf8",
    );

    const gear = await service.buildInspect({ buildId, section: "gear" });
    if (!gear.ok || gear.data === undefined) throw new Error("unexpected");
    expect(gear.data.gear).toHaveLength(20);
    expect(gear.meta.truncated).toBe(true);
    expect(gear.meta.totalCount).toBe(25);
    expect(gear.hints?.[0]).toContain("25");

    const slot = await service.buildInspect({ buildId, section: "gear", slot: "Slot 1" });
    if (!slot.ok || slot.data === undefined) throw new Error("unexpected");
    expect(slot.data.gear).toHaveLength(1);
    expect(slot.data.gear?.[0]?.mods).toEqual(["+10 最大生命"]);
  });
});
