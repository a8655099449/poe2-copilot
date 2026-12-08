import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ClipboardReadLatestInput } from "@poe2-copilot/contracts";
import { createPoe2CoreService, encodePobCode, StaticClipboardProvider } from "@poe2-copilot/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = new URL("../../../fixtures/", import.meta.url);

function fixturePath(name: string): string {
  return fileURLToPath(new URL(name, ROOT));
}

function fixtureText(name: string): string {
  return readFileSync(fixturePath(name), "utf8");
}

interface Harness {
  service: ReturnType<typeof createPoe2CoreService>;
  clipboard: StaticClipboardProvider;
}

let tempDir: string;
let harness: Harness;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "poe2-copilot-"));
  const clipboard = new StaticClipboardProvider(null);
  harness = {
    clipboard,
    service: createPoe2CoreService({
      dataDir: tempDir,
      clipboard,
      now: () => 1_700_000_000_000,
      pobEngine: null,
    }),
  };
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

async function importFixture(alias?: string): Promise<string> {
  const result = await harness.service.buildImport({
    sourceType: "xml_file",
    payload: fixturePath("pob2/sample_build.xml"),
    ...(alias !== undefined ? { alias } : {}),
  });
  expect(result.ok).toBe(true);
  if (!result.ok || result.data === undefined) throw new Error("导入失败");
  return result.data.build.buildId;
}

describe("system_status", () => {
  it("引擎未就绪时返回 pobEngineReady=false 与明确提示", async () => {
    const result = await harness.service.systemStatus();
    expect(result.ok).toBe(true);
    if (!result.ok || result.data === undefined) throw new Error("unexpected");
    expect(result.data.realm).toBe("cn");
    expect(result.data.pobEngineReady).toBe(false);
    expect(result.data.pobVersion).toBeNull();
    expect(result.data.activeBuildId).toBeNull();
    expect(result.data.buildCount).toBe(0);
    expect(result.data.watcherCount).toBe(0);
    expect(result.data.tradeRateLimitState).toBeNull();
    expect(result.data.clipboard.provider).toBe("static");
    expect(result.meta.source).toBe("local_store");
    expect(result.hints?.some((hint) => hint.includes("system doctor"))).toBe(true);
  });
});

describe("build_import / build_list / build_inspect", () => {
  it("XML 文件导入 → 列表 → 分段检查", async () => {
    const buildId = await importFixture("测试构筑");
    expect(buildId).toBe("build_001");

    const list = await harness.service.buildList();
    expect(list.ok).toBe(true);
    if (!list.ok || list.data === undefined) throw new Error("unexpected");
    expect(list.data.totalCount).toBe(1);
    expect(list.data.activeBuildId).toBe("build_001");
    expect(list.data.builds[0]?.className).toBe("游侠");

    const summary = await harness.service.buildInspect({ buildId, section: "summary" });
    expect(summary.ok).toBe(true);
    if (!summary.ok || summary.data === undefined) throw new Error("unexpected");
    expect(summary.data.summary?.alias).toBe("测试构筑");
    expect(summary.data.summary?.mainSkill).toBe("闪电箭");

    const gear = await harness.service.buildInspect({ buildId, section: "gear" });
    if (!gear.ok || gear.data === undefined) throw new Error("unexpected");
    expect(gear.data.gear).toHaveLength(3);
    expect(gear.data.gear?.[0]?.mods).toBeUndefined();

    const slot = await harness.service.buildInspect({ buildId, section: "gear", slot: "Weapon 1" });
    if (!slot.ok || slot.data === undefined) throw new Error("unexpected");
    expect(slot.data.gear).toHaveLength(1);
    expect(slot.data.gear?.[0]?.mods?.length).toBeGreaterThan(0);

    const skills = await harness.service.buildInspect({ buildId, section: "skills" });
    if (!skills.ok || skills.data === undefined) throw new Error("unexpected");
    expect(skills.data.skills).toHaveLength(2);

    const tree = await harness.service.buildInspect({ buildId, section: "tree" });
    if (!tree.ok || tree.data === undefined) throw new Error("unexpected");
    expect(tree.data.tree?.allocatedNodeCount).toBe(5);

    const spirit = await harness.service.buildInspect({ buildId, section: "spirit" });
    if (!spirit.ok || spirit.data === undefined) throw new Error("unexpected");
    expect(spirit.data.spirit).toEqual({ used: null, max: null });
    expect(spirit.hints?.length).toBe(1);
  });

  it("defense 段在引擎未就绪时返回 ENGINE_UNAVAILABLE", async () => {
    const buildId = await importFixture();
    const result = await harness.service.buildInspect({ buildId, section: "defense" });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("ENGINE_UNAVAILABLE");
    expect(result.error?.retryable).toBe(true);
  });

  it("未知 buildId 返回 BUILD_NOT_FOUND", async () => {
    const result = await harness.service.buildInspect({ buildId: "build_999", section: "summary" });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("BUILD_NOT_FOUND");
  });

  it("raw_xml 与 pob_code 双通道导入得到一致角色", async () => {
    const xml = fixtureText("pob2/sample_build.xml");
    const raw = await harness.service.buildImport({ sourceType: "raw_xml", payload: xml });
    const coded = await harness.service.buildImport({
      sourceType: "pob_code",
      payload: encodePobCode(xml),
    });
    if (!raw.ok || !coded.ok || raw.data === undefined || coded.data === undefined) {
      throw new Error("unexpected");
    }
    expect(raw.data.build.buildId).toBe("build_001");
    expect(coded.data.build.buildId).toBe("build_002");
    expect(coded.data.characterSummary.characterName).toBe(raw.data.characterSummary.characterName);
  });

  it("pobb_url 与非法分享码映射为标准错误码", async () => {
    const url = await harness.service.buildImport({
      sourceType: "pobb_url",
      payload: "https://pobb.in/abc",
    });
    expect(url.error?.code).toBe("UNSUPPORTED_OPERATION");

    const badCode = await harness.service.buildImport({
      sourceType: "pob_code",
      payload: "这不是base64!!",
    });
    expect(badCode.error?.code).toBe("POB_PARSE_FAILED");

    const badFile = await harness.service.buildImport({
      sourceType: "xml_file",
      payload: join(tempDir, "missing.xml"),
    });
    expect(badFile.error?.code).toBe("POB_PARSE_FAILED");
    expect(badFile.error?.suggestedNextAction).toBeDefined();
  });
});

describe("clipboard_parse_text / clipboard_read_latest", () => {
  it("解析换界石文本并给出恐怖指数提示", async () => {
    const rawText = fixtureText("clipboard/04_waystone_t15.txt");
    const result = await harness.service.clipboardParseText({ rawText });
    expect(result.ok).toBe(true);
    if (!result.ok || result.data === undefined) throw new Error("unexpected");
    expect(result.data.item.waystone?.tier).toBe(15);
    expect(result.meta.source).toBe("static_parser");
    expect(result.hints?.[0]).toContain("dangerScore");
  });

  it("非 PoE2 文本返回 CLIPBOARD_NOT_POE2_ITEM", async () => {
    const result = await harness.service.clipboardParseText({
      rawText: fixtureText("clipboard/05_not_poe2_text.txt"),
    });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("CLIPBOARD_NOT_POE2_ITEM");
    expect(result.error?.retryable).toBe(false);
    expect(result.error?.suggestedNextAction).toBeDefined();
  });

  it("读取剪贴板并自动解析", async () => {
    harness.clipboard.setText(fixtureText("clipboard/04_waystone_t15.txt"));
    const input: ClipboardReadLatestInput = { autoParse: true, maxRawChars: 4000 };
    const result = await harness.service.clipboardReadLatest(input);
    if (!result.ok || result.data === undefined) throw new Error("unexpected");
    expect(result.data.parsed).toBe(true);
    expect(result.data.item?.waystone?.tier).toBe(15);
    expect(result.data.rawText).toBeNull();
  });

  it("autoParse=false 返回裁剪后的原文并标记 truncated", async () => {
    harness.clipboard.setText(fixtureText("clipboard/04_waystone_t15.txt"));
    const result = await harness.service.clipboardReadLatest({
      autoParse: false,
      maxRawChars: 100,
    });
    if (!result.ok || result.data === undefined) throw new Error("unexpected");
    expect(result.data.parsed).toBe(false);
    expect(result.data.rawText?.length).toBe(100);
    expect(result.meta.truncated).toBe(true);
  });

  it("空剪贴板返回 CLIPBOARD_READ_FAILED", async () => {
    const result = await harness.service.clipboardReadLatest({
      autoParse: true,
      maxRawChars: 4000,
    });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("CLIPBOARD_READ_FAILED");
  });
});
