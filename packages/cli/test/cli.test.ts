import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPoe2CoreService, StaticClipboardProvider } from "@poe2-copilot/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type CliIo, runCli } from "../src/index.js";

interface Captured {
  io: CliIo;
  out: string[];
  err: string[];
}

let tempDir: string;
let clipboard: StaticClipboardProvider;
let captured: Captured;

function fixturePath(relative: string): string {
  return fileURLToPath(new URL(`../../../fixtures/${relative}`, import.meta.url));
}

async function fixtureText(relative: string): Promise<string> {
  return readFile(fixturePath(relative), "utf8");
}

function makeIo(): Captured {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (text) => out.push(text), err: (text) => err.push(text) } };
}

async function run(argv: string[]): Promise<number> {
  const service = createPoe2CoreService({ dataDir: tempDir, clipboard });
  return runCli(argv, { service, io: captured.io });
}

function lastJson(): unknown {
  const text = captured.out.at(-1) ?? "";
  return JSON.parse(text);
}

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "poe2-cli-"));
  clipboard = new StaticClipboardProvider(null);
  captured = makeIo();
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

describe("poe2 CLI --json", () => {
  it("system status --json 输出纯净 ToolResult JSON", async () => {
    const exitCode = await run(["system", "status", "--json"]);
    expect(exitCode).toBe(0);
    expect(captured.out).toHaveLength(1);
    const result = lastJson() as {
      ok: boolean;
      meta: { schemaVersion: string; source: string; durationMs: number };
      data: { pobEngineReady: boolean; realm: string };
    };
    expect(result.ok).toBe(true);
    expect(result.meta.schemaVersion).toBe("1.0");
    expect(result.meta.source).toBe("local_store");
    expect(typeof result.meta.durationMs).toBe("number");
    expect(result.data.pobEngineReady).toBe(false);
    expect(result.data.realm).toBe("cn");
  });

  it("build import → list → inspect 全链路 JSON 输出", async () => {
    expect(
      await run(["build", "import", "--file", fixturePath("pob2/sample_build.xml"), "--json"]),
    ).toBe(0);
    const imported = lastJson() as { ok: boolean; data: { build: { buildId: string } } };
    expect(imported.ok).toBe(true);
    const buildId = imported.data.build.buildId;
    expect(buildId).toBe("build_001");

    expect(await run(["build", "list", "--json"])).toBe(0);
    const listed = lastJson() as { data: { totalCount: number; activeBuildId: string } };
    expect(listed.data.totalCount).toBe(1);
    expect(listed.data.activeBuildId).toBe(buildId);

    expect(await run(["build", "inspect", "--build", buildId, "--section", "gear", "--json"])).toBe(
      0,
    );
    const inspected = lastJson() as { ok: boolean; data: { gear: unknown[]; section: string } };
    expect(inspected.ok).toBe(true);
    expect(inspected.data.section).toBe("gear");
    expect(inspected.data.gear).toHaveLength(3);
  });

  it("clipboard parse --file 解析 T15 换界石", async () => {
    expect(
      await run([
        "clipboard",
        "parse",
        "--file",
        fixturePath("clipboard/04_waystone_t15.txt"),
        "--json",
      ]),
    ).toBe(0);
    const result = lastJson() as {
      ok: boolean;
      data: { item: { kind: string; waystone: { tier: number; dangerTags: unknown[] } } };
      hints: string[];
    };
    expect(result.ok).toBe(true);
    expect(result.data.item.kind).toBe("waystone");
    expect(result.data.item.waystone.tier).toBe(15);
    expect(result.data.item.waystone.dangerTags).toHaveLength(8);
    expect(result.hints[0]).toContain("dangerScore");
  });

  it("clipboard read --raw 返回裁剪标记", async () => {
    clipboard.setText(await fixtureText("clipboard/04_waystone_t15.txt"));
    expect(await run(["clipboard", "read", "--raw", "--json"])).toBe(0);
    const result = lastJson() as { ok: boolean; data: { parsed: boolean; rawText: string } };
    expect(result.ok).toBe(true);
    expect(result.data.parsed).toBe(false);
    expect(result.data.rawText.length).toBeGreaterThan(0);
  });

  it("业务失败返回标准错误码且退出码为 1", async () => {
    expect(
      await run(["clipboard", "parse", "--text", "随便一段不是物品的中文文本内容", "--json"]),
    ).toBe(1);
    const result = lastJson() as {
      ok: boolean;
      error: { code: string; suggestedNextAction: string };
    };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("CLIPBOARD_NOT_POE2_ITEM");
    expect(result.error.suggestedNextAction.length).toBeGreaterThan(0);
  });

  it("入参校验失败返回 INVALID_INPUT", async () => {
    expect(
      await run(["build", "inspect", "--build", "build_001", "--section", "bogus", "--json"]),
    ).toBe(1);
    const result = lastJson() as { ok: boolean; error: { code: string } };
    expect(result.error.code).toBe("INVALID_INPUT");
  });

  it("--json 下文件不存在：stdout 仍为合法 ToolResult JSON", async () => {
    expect(await run(["clipboard", "parse", "--file", "not_exist_fixture.txt", "--json"])).toBe(1);
    expect(captured.err).toHaveLength(0);
    const result = lastJson() as { ok: boolean; error: { code: string; message: string } };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("INVALID_INPUT");
    expect(result.error.message).toContain("not_exist_fixture.txt");
  });

  it("--json 下缺少必要参数：stdout 输出 INVALID_INPUT", async () => {
    expect(await run(["build", "inspect", "--json"])).toBe(1);
    expect(captured.err).toHaveLength(0);
    const result = lastJson() as { ok: boolean; error: { code: string } };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("INVALID_INPUT");
  });

  it("--json 下未知命令：stdout 输出 INVALID_INPUT", async () => {
    expect(await run(["frobnicate", "now", "--json"])).toBe(1);
    expect(captured.err).toHaveLength(0);
    const result = lastJson() as { ok: boolean; error: { code: string; message: string } };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("INVALID_INPUT");
    expect(result.error.message).toContain("未知命令");
  });

  it("--json 下参数语法错误：stdout 输出 INVALID_INPUT", async () => {
    expect(await run(["build", "import", "--code", "--json"])).toBe(1);
    expect(captured.err).toHaveLength(0);
    const result = lastJson() as { ok: boolean; error: { code: string } };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("INVALID_INPUT");
  });
});

describe("poe2 CLI 人类输出与用法", () => {
  it("缺少必要参数且无 --json 时退出码 2 且写 stderr", async () => {
    expect(await run(["build", "import"])).toBe(2);
    expect(captured.err.join("\n")).toContain("命令错误");
    expect(captured.out).toHaveLength(0);
  });

  it("无 --json 时输出人类可读文本", async () => {
    expect(await run(["system", "status"])).toBe(0);
    expect(captured.out.join("\n")).toContain("pobEngineReady");
  });
});
