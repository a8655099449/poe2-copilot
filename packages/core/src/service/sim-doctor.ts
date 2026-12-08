import type { SystemDoctorOutput, ToolResult } from "@poe2-copilot/contracts";
import { errResult, okResult } from "@poe2-copilot/contracts";
import {
  detectPobRuntime,
  type PobEngineAdapter,
  type PobRuntimeDetection,
} from "@poe2-copilot/pob-bridge";
import { CoreError } from "../errors.js";
import { buildToolError } from "./result.js";

export interface SystemDoctorDeps {
  engine: PobEngineAdapter | null;
  now: () => number;
  detectRuntime?: () => PobRuntimeDetection;
}

export function createSystemDoctor({
  engine,
  now,
  detectRuntime = detectPobRuntime,
}: SystemDoctorDeps): () => Promise<ToolResult<SystemDoctorOutput>> {
  return async () => {
    const startedAt = now();
    try {
      const detection = detectRuntime();
      const status = engine === null ? null : await engine.getStatus();
      const hints: string[] = [];
      if (detection.luajitPath === null) {
        hints.push(
          "未找到 LuaJIT：请设置 POE2_LUAJIT_PATH，或运行 powershell -File scripts/setup-pob2.ps1 查看安装指引。",
        );
      }
      if (detection.pobDir === null) {
        hints.push(
          "未找到 PoB2 数据目录：请设置 POE2_POB_DIR，或将 PathOfBuilding-PoE2 克隆到 vendor/pob2。",
        );
      }
      if (detection.bridgeScript === null) {
        hints.push("未找到 packages/pob-bridge/lua/headless_bridge.lua，请确认安装包完整。");
      }
      if (detection.engineReady) {
        hints.push("运行环境齐备；首次 sim_* 调用会按需拉起 LuaJIT 子进程。");
      }
      return okResult(
        {
          engineReady: detection.engineReady,
          runtime: {
            luajit: { available: detection.luajitPath !== null, path: detection.luajitPath },
            pobDir: { available: detection.pobDir !== null, path: detection.pobDir },
            bridgeScript: {
              available: detection.bridgeScript !== null,
              path: detection.bridgeScript,
            },
          },
          env: {
            POE2_LUAJIT_PATH: detection.envFlags.POE2_LUAJIT_PATH,
            POE2_POB_DIR: detection.envFlags.POE2_POB_DIR,
          },
          engine: {
            running: status?.running ?? false,
            version: status?.version ?? null,
            restarts: status?.restarts ?? 0,
          },
          hints,
        },
        { source: "local_store", durationMs: now() - startedAt },
      );
    } catch (error) {
      return errResult(
        buildToolError(
          error instanceof CoreError ? error.code : "INTERNAL_ERROR",
          error instanceof Error ? error.message : String(error),
        ),
        { source: "local_store", durationMs: now() - startedAt },
      );
    }
  };
}
