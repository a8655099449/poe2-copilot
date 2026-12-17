import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createPoe2CoreService, StaticClipboardProvider } from "../src/index.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

test("core service parses Chinese T15 waystone clipboard with danger score", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "poe2-node-test-"));
  const service = createPoe2CoreService({
    dataDir,
    pobEngine: null,
    clipboard: new StaticClipboardProvider(null),
  });
  try {
    const rawText = readFileSync(join(repoRoot, "fixtures/clipboard/04_waystone_t15.txt"), "utf8");
    const parsed = await service.clipboardParseText({ rawText });
    assert.equal(parsed.ok, true);
    assert.equal(parsed.data?.item.kind, "waystone");
    assert.equal(parsed.data?.item.waystone?.tier, 15);
    assert.ok((parsed.data?.item.waystone?.dangerScore ?? 0) > 0);
  } finally {
    await service.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("core service imports WeGame sample build and inspects gear and tree", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "poe2-node-test-build-"));
  const service = createPoe2CoreService({
    dataDir,
    pobEngine: null,
    clipboard: new StaticClipboardProvider(null),
  });
  try {
    const payload = readFileSync(
      join(repoRoot, "fixtures/wegame/sample_martial_artist_79.json"),
      "utf8",
    );
    const imported = await service.buildImport({
      sourceType: "wegame_json",
      payload,
      alias: "武僧验收角色",
    });
    assert.equal(imported.ok, true);
    assert.equal(imported.data?.gearCount, 14);
    const buildId = imported.data?.build.buildId ?? "";
    assert.ok(buildId.startsWith("build_"));

    const tree = await service.buildInspect({ buildId, section: "tree" });
    assert.equal(tree.ok, true);
    assert.equal(tree.data?.tree?.hashes.length, 107);
  } finally {
    await service.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});
