import { expect, it, vi } from "vitest";
import { packagedEngineOptions } from "../src/packaged-engine.js";

it("打包时引擎工厂和诊断共同使用 asar 外部桥接脚本目录", () => {
  const bridge = {
    createPobEngineFromRuntime: vi.fn(() => null),
    detectPobRuntime: vi.fn(() => ({
      luajitPath: null,
      pobDir: null,
      bridgeScript: "resources/vendor/bridge/lua/headless_bridge.lua",
      engineReady: false,
      envFlags: { POE2_LUAJIT_PATH: false, POE2_POB_DIR: false },
      checked: [],
    })),
  };
  const packageRoot = "resources/vendor/bridge";
  const options = packagedEngineOptions(bridge, packageRoot);
  expect(options.pobEngine).toBeNull();
  expect(bridge.createPobEngineFromRuntime).toHaveBeenCalledWith({ packageRoot });
  expect(options.detectRuntime?.().bridgeScript).toBe(`${packageRoot}/lua/headless_bridge.lua`);
  expect(bridge.detectPobRuntime).toHaveBeenCalledWith({ packageRoot });
});
