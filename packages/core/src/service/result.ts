import type { ErrorCode, ToolError, ToolResult } from "@poe2-copilot/contracts";
import { ERROR_CATALOG, errResult } from "@poe2-copilot/contracts";
import { CoreError } from "../errors.js";

export type ToolSource = "static_parser" | "local_store" | "pob_engine";

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function buildToolError(code: ErrorCode, message: string): ToolError {
  const catalog = ERROR_CATALOG[code];
  return {
    code,
    message,
    retryable: catalog.retryable,
    suggestedNextAction: catalog.suggestedNextAction,
  };
}

/** 将可预期的 CoreError 映射为标准 ToolResult 错误信封；未知异常归入 INTERNAL_ERROR。 */
export function failureResult<T>(
  error: unknown,
  source: ToolSource,
  durationMs: number,
): ToolResult<T> {
  if (error instanceof CoreError) {
    return errResult(buildToolError(error.code, error.message), { source, durationMs });
  }
  return errResult(buildToolError("INTERNAL_ERROR", `未预期错误：${describeError(error)}`), {
    source,
    durationMs,
  });
}
