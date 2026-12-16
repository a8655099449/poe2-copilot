import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  detectPobRuntime,
  EngineRestartedError,
  EngineUnavailableError,
  LuaJitPobProcessAdapter,
  PobEngineError,
  type PobProcessOptions,
} from "../src/index.js";

const FAKE_BRIDGE = fileURLToPath(new URL("./fixtures/fake-bridge.mjs", import.meta.url));

let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "poe2-bridge-"));
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

function makeAdapter(overrides: Partial<PobProcessOptions> = {}): LuaJitPobProcessAdapter {
  return new LuaJitPobProcessAdapter({
    command: process.execPath,
    bridgeScript: FAKE_BRIDGE,
    requestTimeoutMs: 2000,
    ...overrides,
  });
}

describe("LuaJitPobProcessAdapter 协议", () => {
  it.skipIf(!detectPobRuntime().engineReady)(
    "真实 LuaJIT 从绝对 src 路径加载并跳过缺失的描述模块",
    async () => {
      const runtime = detectPobRuntime();
      if (!runtime.luajitPath || !runtime.bridgeScript) throw new Error("缺少真实运行时");
      const pobDir = join(tempDir, "pob");
      const src = join(pobDir, "src");
      await mkdir(src, { recursive: true });
      await writeFile(
        join(src, "_SimpleGraphic.def.lua"),
        `
      function LoadModule(name) return assert(loadfile(name .. ".lua"))() end
      function PLoadModule(name)
        local ok, result = pcall(LoadModule, name)
        if not ok then return result end
        return nil, result
      end
    `,
      );
      await writeFile(join(src, "Required.lua"), "return 'loaded'");
      await writeFile(
        join(src, "HeadlessWrapper.lua"),
        `
      dofile("_SimpleGraphic.def.lua")
      assert(LoadModule("Required") == "loaded")
      assert(type(LoadModule("Data/StatDescriptions/missing")) == "table")
      assert(PLoadModule("Data/StatDescriptions/missing") ~= nil)
      assert(not pcall(LoadModule, "MissingRequired"))
      APP_VERSION = "loader-test"
    `,
      );
      const adapter = new LuaJitPobProcessAdapter({
        command: runtime.luajitPath,
        bridgeScript: runtime.bridgeScript,
        pobDir,
        cwd: tempDir,
      });
      try {
        expect(await adapter.getStatus()).toMatchObject({ running: true, version: "loader-test" });
      } finally {
        await adapter.dispose();
      }
    },
  );
  it("并发预热与相同模拟合并请求，缓存区分 XML、预设、地图和候选物品", async () => {
    const log = join(tempDir, "calls.log");
    const adapter = makeAdapter({ env: { FAKE_CALL_LOG: log } });
    const request = { buildXml: "<Build/>", preset: "mapping" as const };
    const diffRequest = { ...request, slot: "Jewel 32763", itemText: "Ruby" };
    try {
      const [, first, second] = await Promise.all([
        adapter.getStatus(),
        adapter.calcStats(request),
        adapter.calcStats(request),
      ]);
      expect(first).toEqual(second);
      first.resists.fire = 0;
      expect((await adapter.calcStats(request)).resists.fire).toBe(75);
      await adapter.calcStats({ ...request, preset: "pinnacle_boss" });
      await adapter.calcStats({ ...request, mapMods: ["test"] });
      await adapter.calcStats({ ...request, buildXml: "<Build nodes='1'/>" });
      await Promise.all([adapter.diffItem(diffRequest), adapter.diffItem(diffRequest)]);
      await adapter.diffItem({ ...diffRequest, itemText: "Emerald" });
      const calls = (await readFile(log, "utf8")).trim().split("\n");
      expect(calls.filter((method) => method === "warmup")).toHaveLength(1);
      expect(calls.filter((method) => method === "ping")).toHaveLength(1);
      expect(calls.filter((method) => method === "calc_stats")).toHaveLength(4);
      expect(calls.filter((method) => method === "diff_item")).toHaveLength(2);
    } finally {
      await adapter.dispose();
    }
  });
  it("ping 后 calc_stats 返回面板，并记录引擎版本", async () => {
    const adapter = makeAdapter();
    try {
      const panel = await adapter.calcStats({ buildXml: "<PathOfBuilding/>", preset: "mapping" });
      expect(panel.fullDps).toBe(1_000_000);
      expect(panel.ehp).toBe(6000);
      expect(panel.maxHit.phys).toBe(3000);
      const status = await adapter.getStatus();
      expect(status.running).toBe(true);
      expect(status.version).toBe("fake-pob-0.9.0");
      expect(status.restarts).toBe(0);
    } finally {
      await adapter.dispose();
    }
  });

  it("diff_item / stat_weights 走独立超时并校验结构", async () => {
    const adapter = makeAdapter({ statWeightsTimeoutMs: 5000 });
    try {
      const diff = await adapter.diffItem({
        buildXml: "<PathOfBuilding/>",
        slot: "Weapon 1",
        itemText: "测试物品",
        preset: "mapping",
      });
      expect(diff.requirementBroken).toBe(true);
      expect(diff.attributeShortfalls[0]?.attribute).toBe("strength");

      const weights = await adapter.calcStatWeights({
        buildXml: "<PathOfBuilding/>",
        metric: "dps",
      });
      expect(weights.weights[0]?.stat).toBe("生命%");
    } finally {
      await adapter.dispose();
    }
  });

  it("引擎返回业务错误时映射为标准错误码", async () => {
    const adapter = makeAdapter();
    try {
      await expect(
        adapter.calcStats({ buildXml: "ERR:POB_PARSE_FAILED", preset: "mapping" }),
      ).rejects.toMatchObject({ code: "POB_PARSE_FAILED", retryable: false });
    } finally {
      await adapter.dispose();
    }
  });

  it("引擎输出非 JSON 时按协议异常熔断", async () => {
    const adapter = makeAdapter({
      env: { ...process.env, FAKE_BEHAVIOR: "garbage" },
    });
    try {
      const error = await adapter
        .calcStats({ buildXml: "<PathOfBuilding/>", preset: "mapping" })
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(PobEngineError);
      expect((error as PobEngineError).code).toBe("ENGINE_UNAVAILABLE");
      expect((error as PobEngineError).message).toContain("PoB2 引擎返回数据异常");
    } finally {
      await adapter.dispose();
    }
  });

  it("请求超时立即熔断重启并返回 ENGINE_RESTARTED", async () => {
    const adapter = makeAdapter({
      requestTimeoutMs: 150,
      env: { ...process.env, FAKE_BEHAVIOR: "slow" },
    });
    try {
      const error = await adapter
        .calcStats({ buildXml: "<PathOfBuilding/>", preset: "mapping" })
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(EngineRestartedError);
      expect((error as PobEngineError).code).toBe("ENGINE_RESTARTED");
      expect((error as PobEngineError).retryable).toBe(true);
      const status = await adapter.getStatus();
      expect(status.running).toBe(false);
      expect(status.restarts).toBeGreaterThanOrEqual(1);
    } finally {
      await adapter.dispose();
    }
  });

  it("子进程崩溃后下一次调用自动拉起干净实例", async () => {
    const marker = join(tempDir, "crash-once.marker");
    const adapter = makeAdapter({
      env: {
        ...process.env,
        FAKE_BEHAVIOR: "crash_once",
        FAKE_CRASH_MARKER: marker,
      },
    });
    try {
      const firstError = await adapter
        .calcStats({ buildXml: "<PathOfBuilding/>", preset: "mapping" })
        .catch((caught: unknown) => caught);
      expect(firstError).toBeInstanceOf(EngineRestartedError);

      const panel = await adapter.calcStats({ buildXml: "<PathOfBuilding/>", preset: "mapping" });
      expect(panel.fullDps).toBe(1_000_000);
      const status = await adapter.getStatus();
      expect(status.running).toBe(true);
      expect(status.restarts).toBe(1);
    } finally {
      await adapter.dispose();
    }
  });

  it("dispose 后拒绝后续请求并返回 ENGINE_UNAVAILABLE", async () => {
    const adapter = makeAdapter();
    await adapter.dispose();
    const error = await adapter
      .calcStats({ buildXml: "<PathOfBuilding/>", preset: "mapping" })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(EngineUnavailableError);
    expect((error as PobEngineError).code).toBe("ENGINE_UNAVAILABLE");
  });
});
