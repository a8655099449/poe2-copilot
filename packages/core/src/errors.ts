import type { ErrorCode } from "@poe2-copilot/contracts";

/** core 内部可预期失败：由 Service 门面映射为 ToolResult.error，绝不裸抛给适配层。 */
export class CoreError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = "CoreError";
    this.code = code;
  }
}

export class ClipboardParseError extends CoreError {
  constructor(message: string) {
    super("CLIPBOARD_NOT_POE2_ITEM", message);
    this.name = "ClipboardParseError";
  }
}

export class PobParseError extends CoreError {
  constructor(message: string) {
    super("POB_PARSE_FAILED", message);
    this.name = "PobParseError";
  }
}

export class StoreIoError extends CoreError {
  constructor(message: string) {
    super("STORE_IO_ERROR", message);
    this.name = "StoreIoError";
  }
}

export class ClipboardReadError extends CoreError {
  constructor(message: string) {
    super("CLIPBOARD_READ_FAILED", message);
    this.name = "ClipboardReadError";
  }
}
