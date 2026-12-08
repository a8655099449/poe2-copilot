import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { detectPobRuntime } from "../src/index.js";

let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "poe2-detect-"));
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

const LUAJIT_NAME = process.platform === "win32" ? "luajit.exe" : "luajit";

async function touch(path: string): Promise<string> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, "");
  return path;
}

async function makeLayout(): Promise<{ repoRoot: string; packageRoot: string }> {
  const repoRoot = join(tempDir, "repo");
  const packageRoot = join(repoRoot, "packages", "pob-bridge");
  await touch(join(repoRoot, "vendor", "luajit", LUAJIT_NAME));
  await mkdir(join(repoRoot, "vendor", "pob2"), { recursive: true });
  await touch(join(packageRoot, "lua", "headless_bridge.lua"));
  return { repoRoot, packageRoot };
}

describe("detectPobRuntime", () => {
  it("vendor 目录齐备时 engineReady 为 true 且 envFlags 为 false", () => {
    return makeLayout().then(({ repoRoot, packageRoot }) => {
      const detection = detectPobRuntime({ env: {}, repoRoot, packageRoot });
      expect(detection.engineReady).toBe(true);
      expect(detection.luajitPath).toBe(join(repoRoot, "vendor", "luajit", LUAJIT_NAME));
      expect(detection.pobDir).toBe(join(repoRoot, "vendor", "pob2"));
      expect(detection.bridgeScript).toBe(join(packageRoot, "lua", "headless_bridge.lua"));
      expect(detection.envFlags).toEqual({ POE2_LUAJIT_PATH: false, POE2_POB_DIR: false });
    });
  });

  it("缺少 PoB2 数据目录时诚实返回 engineReady=false", async () => {
    const { repoRoot, packageRoot } = await makeLayout();
    await rm(join(repoRoot, "vendor", "pob2"), { recursive: true, force: true });
    const detection = detectPobRuntime({ env: {}, repoRoot, packageRoot });
    expect(detection.engineReady).toBe(false);
    expect(detection.pobDir).toBeNull();
    expect(detection.luajitPath).not.toBeNull();
  });

  it("环境变量优先于 vendor 路径并标记 envFlags", async () => {
    const { repoRoot, packageRoot } = await makeLayout();
    const externalLuajit = await touch(join(tempDir, "external", LUAJIT_NAME));
    const externalPob = join(tempDir, "external-pob");
    await mkdir(externalPob, { recursive: true });
    const detection = detectPobRuntime({
      env: { POE2_LUAJIT_PATH: externalLuajit, POE2_POB_DIR: externalPob },
      repoRoot,
      packageRoot,
    });
    expect(detection.luajitPath).toBe(externalLuajit);
    expect(detection.pobDir).toBe(externalPob);
    expect(detection.envFlags).toEqual({ POE2_LUAJIT_PATH: true, POE2_POB_DIR: true });
    expect(detection.engineReady).toBe(true);
  });

  it("桥接脚本缺失时 engineReady=false", async () => {
    const { repoRoot, packageRoot } = await makeLayout();
    await rm(join(packageRoot, "lua", "headless_bridge.lua"));
    const detection = detectPobRuntime({ env: {}, repoRoot, packageRoot });
    expect(detection.engineReady).toBe(false);
    expect(detection.bridgeScript).toBeNull();
  });
});
