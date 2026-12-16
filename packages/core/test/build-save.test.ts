import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type BackpackItem,
  BuildSaveInputSchema,
  type GearSlot,
  type TreeJewel,
} from "@poe2-copilot/contracts";
import { BuildStore, createPoe2CoreService, parsePobXml } from "@poe2-copilot/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockPobEngineAdapter } from "../../pob-bridge/test/mock-adapter.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "poe2-save-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const ring: GearSlot = {
  slot: "Ring 1",
  name: "New Ring",
  baseType: "Ruby Ring",
  rarity: "rare",
  itemLevel: 80,
  corrupted: false,
  mods: ["+30 to maximum Life"],
  rawText: "Rarity: RARE\nNew Ring\nRuby Ring\nImplicits: 0\n+30 to maximum Life",
};
const jewelItem: GearSlot = {
  slot: "插槽 32763",
  name: "New Jewel",
  baseType: "Ruby",
  rarity: "rare",
  itemLevel: 80,
  corrupted: false,
  mods: ["+10% to Chaos Resistance"],
  rawText: "Rarity: RARE\nNew Jewel\nRuby\nImplicits: 0\n+10% to Chaos Resistance",
};
const jewel: TreeJewel = {
  socketName: "插槽 32763",
  jewelName: jewelItem.name,
  mods: jewelItem.mods ?? [],
  item: jewelItem,
  rarity: 2,
};
const packed: BackpackItem = {
  id: "pack-1",
  kind: "gear",
  item: ring,
  rawText: ring.rawText ?? "",
  source: "craft",
  createdAt: "2026-12-09T00:00:00Z",
};
const storedBackpack: BackpackItem[] = [
  packed,
  {
    ...packed,
    id: "pack-2",
    kind: "gem",
    source: "clipboard",
    rawText: "物品种类: 技能宝石\n稀有度: 宝石\n电球",
    item: {
      slot: "技能",
      name: "电球",
      baseType: null,
      rarity: "gem",
      itemLevel: null,
      corrupted: false,
    },
  },
  {
    ...packed,
    id: "pack-3",
    kind: "currency",
    source: "clipboard",
    rawText: "物品种类: 通货\n稀有度: 通货\n崇高石",
    item: {
      slot: "通货",
      name: "崇高石",
      baseType: null,
      rarity: "currency",
      itemLevel: null,
      corrupted: false,
    },
  },
];

it("角色选择独立保存，导出的 WeGame 角色可带着背包再次导入", async () => {
  const service = createPoe2CoreService({ dataDir: dir, pobEngine: null });
  try {
    const sampleFile = fileURLToPath(
      new URL("../../../fixtures/wegame/sample_martial_artist_79.json", import.meta.url),
    );
    const original = await service.buildImport({
      sourceType: "wegame_file",
      payload: sampleFile,
      alias: "玩家武僧",
    });
    const buildId = original.data?.build.buildId ?? "";
    expect(original.ok).toBe(true);
    expect((await service.buildSelect({ selection: "player", buildId })).ok).toBe(true);
    const fresh = await service.buildExport({ buildId, detail: "full" });
    expect(fresh.data?.bundle?.xml).toContain("<PathOfBuilding");
    const saved = await service.buildSave({
      buildId,
      mode: "overwrite",
      backpack: storedBackpack,
    });
    expect(saved.ok).toBe(true);

    const summary = await service.buildExport({ buildId });
    expect(summary.meta.truncated).toBe(true);
    expect(summary.data?.bundle).toBeUndefined();
    const exported = await service.buildExport({ buildId, detail: "full" });
    const bundle = exported.data?.bundle;
    expect(bundle?.character.backpack).toEqual(storedBackpack);
    expect(bundle?.character.officialPanel?.fireResist).toBe(58);
    expect(bundle?.character).not.toHaveProperty("buildId");
    const restored = await service.buildImport({
      sourceType: "character_bundle",
      payload: JSON.stringify(bundle),
    });
    expect(restored.ok).toBe(true);
    const restoredId = restored.data?.build.buildId ?? "";
    expect(restoredId).not.toBe(buildId);
    expect(restored.data?.build.alias).toBe("玩家武僧");
    expect(restored.data?.build.sourceType).toBe("wegame_file");
    expect(
      (await service.buildInspect({ buildId: restoredId, section: "backpack" })).data?.backpack,
    ).toEqual(storedBackpack);

    const reloaded = createPoe2CoreService({ dataDir: dir, pobEngine: null });
    expect((await reloaded.buildList()).data).toMatchObject({
      activeBuildId: restoredId,
      playerBuildId: buildId,
      totalCount: 2,
    });
    expect((await reloaded.buildSelect({ selection: "active", buildId })).ok).toBe(true);
    expect((await reloaded.buildSelect({ selection: "player", buildId: null })).ok).toBe(true);
    expect((await reloaded.buildList()).data).toMatchObject({
      activeBuildId: buildId,
      playerBuildId: null,
    });
    const missing = await reloaded.buildSelect({ selection: "player", buildId: "build_999" });
    expect(missing.error?.code).toBe("BUILD_NOT_FOUND");
    expect((await reloaded.buildList()).data?.playerBuildId).toBeNull();
    const invalid = await reloaded.buildImport({
      sourceType: "character_bundle",
      payload: JSON.stringify({ ...bundle, version: 987 }),
    });
    expect(invalid.error?.code).toBe("INVALID_INPUT");
    expect((await reloaded.buildList()).data?.totalCount).toBe(2);
    await reloaded.dispose();
  } finally {
    await service.dispose();
  }
});

it("可以把已保存的角色压缩成单行分享码并恢复到新的存档", async () => {
  const service = createPoe2CoreService({ dataDir: dir, pobEngine: null });
  try {
    const imported = await service.buildImport({
      sourceType: "xml_file",
      payload: fileURLToPath(new URL("../../../fixtures/pob2/sample_build.xml", import.meta.url)),
      alias: "分享的武僧",
    });
    expect(imported.ok).toBe(true);
    const buildId = imported.data?.build.buildId ?? "";
    expect((await service.buildSelect({ selection: "player", buildId })).ok).toBe(true);
    expect(
      (await service.buildSave({ buildId, mode: "overwrite", backpack: storedBackpack })).ok,
    ).toBe(true);
    const exported = await service.buildExport({ buildId, detail: "share" });
    const code = exported.data?.shareCode ?? "";
    expect(code).toMatch(/^POE2C1-[A-Za-z0-9_-]+$/);
    expect(exported.data?.bundle).toBeUndefined();
    const restored = await service.buildImport({
      sourceType: "character_code",
      payload: ` ${code.slice(0, 100)}\n${code.slice(100)} `,
    });
    expect(restored.ok).toBe(true);
    const restoredId = restored.data?.build.buildId ?? "";
    expect(restoredId).not.toBe(buildId);
    expect(restored.data?.build.alias).toBe("分享的武僧");
    expect(
      (await service.buildInspect({ buildId: restoredId, section: "backpack" })).data?.backpack,
    ).toEqual(storedBackpack);
    const broken = await service.buildImport({
      sourceType: "character_code",
      payload: code.slice(0, -8),
    });
    expect(broken.error?.code).toBe("INVALID_INPUT");
    expect((await service.buildList()).data).toMatchObject({
      totalCount: 2,
      playerBuildId: buildId,
    });
  } finally {
    await service.dispose();
  }
});

it("读取旧 PoB2 构筑时从原始 XML 恢复卡兰德之触的词缀", async () => {
  const store = new BuildStore(dir);
  const service = createPoe2CoreService({ dataDir: dir });
  try {
    const imported = await service.buildImport({
      sourceType: "xml_file",
      payload: fileURLToPath(
        new URL("../../../fixtures/pob2/kalandras_touch.xml", import.meta.url),
      ),
    });
    const buildId = imported.data?.build.buildId ?? "";
    const detail = await store.getDetail(buildId);
    if (detail === null) throw new Error("测试构筑导入失败");
    await store.updateDetail({
      ...detail,
      gear: detail.gear.map((item) =>
        item.slot === "Ring 2" ? { ...item, mods: [], explicitMods: [] } : item,
      ),
    });

    const inspected = await service.buildInspect({ buildId, section: "gear", slot: "Ring 2" });
    expect(inspected.data?.gear?.[0]?.explicitMods).toEqual(["Reflects opposite Ring"]);
  } finally {
    await service.dispose();
  }
});

it("另存已卸下一件装备的 WeGame 构筑时保留无改动的装备，即使契约改变字段顺序", async () => {
  const service = createPoe2CoreService({ dataDir: dir });
  try {
    const imported = await service.buildImport({
      sourceType: "wegame_file",
      payload: fileURLToPath(
        new URL("../../../fixtures/wegame/sample_martial_artist_79.json", import.meta.url),
      ),
    });
    expect(imported.ok).toBe(true);
    const buildId = imported.data?.build.buildId ?? "";
    const result = await service.buildInspect({ buildId, section: "gear", slot: "*" });
    const originalGear = result.data?.gear ?? [];
    const removed = originalGear.find((item) => item.slot === "Weapon");
    expect(removed).toBeDefined();
    const gear = originalGear.filter((item) => item !== removed);

    const saved = await service.buildSave(
      BuildSaveInputSchema.parse({ buildId, mode: "save_as", gear }),
    );
    expect(saved.ok, JSON.stringify(saved.error)).toBe(true);
    const store = new BuildStore(dir);
    expect((await store.getDetail(saved.data?.build.buildId ?? ""))?.gear).toEqual(gear);
    expect((await store.getDetail(buildId))?.gear).toEqual(originalGear);
  } finally {
    await service.dispose();
  }
});

describe.each([
  ["wegame_file", "wegame/sample_martial_artist_79.json"],
  ["xml_file", "pob2/sample_build.xml"],
] as const)("buildSave %s", (sourceType, fixture) => {
  it("persists editable gear, tree, jewels, backpack and uses saved XML for next simulation; save_as is independent", async () => {
    const engine = new MockPobEngineAdapter();
    const service = createPoe2CoreService({ dataDir: dir, pobEngine: engine });
    try {
      const imported = await service.buildImport({
        sourceType,
        payload: fileURLToPath(new URL(`../../../fixtures/${fixture}`, import.meta.url)),
      });
      expect(imported.ok).toBe(true);
      const buildId = imported.data?.build.buildId ?? "";
      const original = await new BuildStore(dir).getDetail(buildId);
      expect(original).not.toBeNull();
      const saved = await service.buildSave({
        buildId,
        mode: "overwrite",
        gear: [ring],
        treeHashes: [32763, 101],
        treeJewels: [jewel],
        backpack: storedBackpack,
      });
      expect(saved.ok, JSON.stringify(saved.error)).toBe(true);
      const reopened = new BuildStore(dir);
      const detail = await reopened.getDetail(buildId);
      expect(detail?.gear).toEqual([ring]);
      expect(detail?.tree.hashes).toEqual([32763, 101]);
      expect(detail?.tree.jewels).toEqual([jewel]);
      expect(detail?.backpack).toEqual(storedBackpack);
      expect(
        (await service.buildInspect({ buildId, section: "gear", slot: "*" })).data?.gear,
      ).toEqual([ring]);
      expect((await service.buildInspect({ buildId, section: "backpack" })).data?.backpack).toEqual(
        storedBackpack,
      );
      const xml = await readFile(join(dir, `${buildId}.xml`), "utf8");
      const parsed = parsePobXml(xml);
      expect(parsed.gear.map((item) => item.name)).toEqual(["New Ring"]);
      expect(parsed.tree.hashes).toEqual([32763, 101]);
      expect(parsed.tree.jewels?.map((item) => item.jewelName)).toEqual(["New Jewel"]);
      expect((await service.simCalcStats({ buildId, preset: "mapping" })).ok).toBe(true);
      expect(engine.calls.at(-1)?.request.buildXml).toBe(xml);
      const copy = await service.buildSave({
        buildId,
        mode: "save_as",
        alias: "New Plan",
        backpack: [],
        gear: [],
        treeHashes: [],
        treeJewels: [],
      });
      expect(copy.ok, JSON.stringify(copy.error)).toBe(true);
      const copyId = copy.data?.build.buildId ?? "";
      expect(copyId).not.toBe(buildId);
      expect(await reopened.getActiveBuildId()).toBe(copyId);
      expect((await reopened.getDetail(copyId))?.backpack).toEqual([]);
      expect((await reopened.getDetail(buildId))?.backpack).toEqual(storedBackpack);
      expect(await reopened.readRawXml(buildId)).toBe(xml);
      expect(parsePobXml((await reopened.readRawXml(copyId)) ?? "").gear).toEqual([]);
    } finally {
      await service.dispose();
    }
  });
});
