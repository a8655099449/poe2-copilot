import { join } from "node:path";
import { type DetectOptions, detectPobRuntime } from "./detect.js";
import { LuaJitPobProcessAdapter, type PobProcessOptions } from "./luajit-adapter.js";
import type { PobEngineAdapter } from "./types.js";

export interface CreateEngineOptions extends DetectOptions {
  /** 覆盖探测到的超时配置（测试用）。 */
  adapterOptions?: Pick<PobProcessOptions, "requestTimeoutMs" | "statWeightsTimeoutMs">;
}

/**
 * 生产默认工厂：仅在真实 luajit + PoB2 数据目录 + 桥接脚本三者齐备时创建适配器。
 * 任何缺项一律返回 null，由 core 诚实返回 ENGINE_UNAVAILABLE，绝不用 Mock 冒充。
 */
export function createPobEngineFromRuntime(
  options: CreateEngineOptions = {},
): PobEngineAdapter | null {
  const detection = detectPobRuntime(options);
  if (
    !detection.engineReady ||
    detection.luajitPath === null ||
    detection.pobDir === null ||
    detection.bridgeScript === null
  ) {
    return null;
  }
  return new LuaJitPobProcessAdapter({
    command: detection.luajitPath,
    bridgeScript: detection.bridgeScript,
    pobDir: detection.pobDir,
    // PoB2 的 dofile/require 均以 src 为根，必须在该目录下启动子进程。
    cwd: join(detection.pobDir, "src"),
    ...options.adapterOptions,
  });
}
