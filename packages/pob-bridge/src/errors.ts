import type { ErrorCode } from "@poe2-copilot/contracts";

/** 桥接层可预期错误：core 直接映射为 ToolResult.error，不裸抛异常堆栈。 */
export class PobEngineError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;

  constructor(code: ErrorCode, message: string, retryable = true) {
    super(message);
    this.name = "PobEngineError";
    this.code = code;
    this.retryable = retryable;
  }
}

export type EngineRestartReason = "crash" | "timeout";

export class EngineRestartedError extends PobEngineError {
  readonly reason: EngineRestartReason;

  constructor(message: string, reason: EngineRestartReason = "crash") {
    super("ENGINE_RESTARTED", message, true);
    this.name = "EngineRestartedError";
    this.reason = reason;
  }
}

export class EngineUnavailableError extends PobEngineError {
  constructor(message: string) {
    super("ENGINE_UNAVAILABLE", message, true);
    this.name = "EngineUnavailableError";
  }
}

export class EngineProtocolError extends PobEngineError {
  constructor(message: string) {
    super("ENGINE_UNAVAILABLE", `PoB2 引擎返回数据异常：${message}`, true);
    this.name = "EngineProtocolError";
  }
}
