import type { DefensePanel, ToolMetaInput } from "@poe2-copilot/contracts";
import {
  type PobEngineAdapter,
  PobEngineError,
  type PobEngineStatus,
} from "@poe2-copilot/pob-bridge";
import { CoreError } from "../errors.js";
import type { BuildStore } from "../store/build-store.js";

export async function loadBuildXml(store: BuildStore, buildId: string): Promise<string> {
  const detail = await store.getDetail(buildId);
  if (detail === null) {
    throw new CoreError("BUILD_NOT_FOUND", `buildId ${buildId} 不存在`);
  }
  if (detail.sourceType === "wegame_file" || detail.sourceType === "wegame_json") {
    throw new CoreError(
      "UNSUPPORTED_OPERATION",
      'WeGame 官方快照不含 PoB2 模拟所需的完整 XML；请先用 build_inspect(section="defense") 做官方面板体检，或在 PoB2 中导出 XML 后再导入',
    );
  }
  const xml = await store.readRawXml(buildId);
  if (xml === null) {
    throw new CoreError("STORE_IO_ERROR", `buildId ${buildId} 的原始 PoB2 XML 缺失`);
  }
  return xml;
}

/** 引擎缺失返回 ENGINE_UNAVAILABLE；桥接层错误统一收口为 CoreError。 */
export async function callEngine<T>(
  engine: PobEngineAdapter | null,
  fn: (engine: PobEngineAdapter) => Promise<T>,
): Promise<T> {
  if (engine === null) {
    throw new CoreError(
      "ENGINE_UNAVAILABLE",
      "Headless PoB2 引擎未就绪：请运行 poe2 system doctor --json 检查 LuaJIT、PoB2 数据目录与桥接脚本",
    );
  }
  try {
    return await fn(engine);
  } catch (error) {
    if (error instanceof PobEngineError) throw new CoreError(error.code, error.message);
    throw error;
  }
}

export function toDefensePanel(panel: {
  ehp: number | null;
  maxHit: DefensePanel["maxHit"];
  resists: DefensePanel["resists"];
  spirit: DefensePanel["spirit"];
  recovery: DefensePanel["recovery"];
}): DefensePanel {
  return {
    ehp: panel.ehp,
    maxHit: panel.maxHit,
    resists: panel.resists,
    spirit: panel.spirit,
    recovery: panel.recovery,
  };
}

export function pctDelta(before: number | null, after: number | null): number | null {
  if (before === null || after === null || before === 0) return null;
  return Math.round(((after - before) / before) * 10_000) / 100;
}

export function diffOrNull(before: number | null, after: number | null): number | null {
  if (before === null || after === null) return null;
  return Math.round((after - before) * 100) / 100;
}

export function engineMeta(status: PobEngineStatus | null, durationMs: number): ToolMetaInput {
  return {
    source: "pob_engine",
    durationMs,
    ...(status !== null && status.version !== null ? { engineVersion: status.version } : {}),
  };
}
