import { ERROR_CATALOG, errResult, type ToolResult } from "@poe2-copilot/contracts";
import type { z } from "zod";

export function isLoopbackOrigin(origin?: string): boolean {
  if (origin === undefined) return true;
  try {
    const url = new URL(origin);
    return (
      url.origin === origin &&
      url.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

export function isAllowedOrigin(
  origin: string | undefined,
  options: {
    allowProxied?: boolean | undefined;
    host?: string | undefined;
    forwardedHost?: string | undefined;
  } = {},
): boolean {
  if (isLoopbackOrigin(origin)) return true;
  if (!options.allowProxied || origin === undefined) return false;
  try {
    const url = new URL(origin);
    if (url.origin !== origin || (url.protocol !== "https:" && url.protocol !== "http:")) {
      return false;
    }
    const candidates = [options.forwardedHost, options.host]
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
      .flatMap((value) => value.split(","))
      .map((value) => value.trim().toLowerCase());
    return candidates.includes(url.host.toLowerCase());
  } catch {
    return false;
  }
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export function invalidInput(message: string): ToolResult<never> {
  return errResult(
    {
      code: "INVALID_INPUT",
      message,
      retryable: ERROR_CATALOG.INVALID_INPUT.retryable,
      suggestedNextAction: ERROR_CATALOG.INVALID_INPUT.suggestedNextAction,
    },
    { source: "local_store", durationMs: 0 },
  );
}

export function internalError(error: unknown): ToolResult<never> {
  return errResult(
    {
      code: "INTERNAL_ERROR",
      message: `守护服务内部错误：${error instanceof Error ? error.message : String(error)}`,
      retryable: ERROR_CATALOG.INTERNAL_ERROR.retryable,
      suggestedNextAction: ERROR_CATALOG.INTERNAL_ERROR.suggestedNextAction,
    },
    { source: "local_store", durationMs: 0 },
  );
}

export type ParsedBody<T> = { ok: true; data: T } | { ok: false; result: ToolResult<never> };

/** 空 Body 视为 {}，非法 JSON 返回 INVALID_INPUT 信封（而不是 500 堆栈）。 */
export async function readJsonBody(request: Request): Promise<ParsedBody<unknown>> {
  const text = await request.text();
  if (text.trim().length === 0) return { ok: true, data: {} };
  try {
    return { ok: true, data: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, result: invalidInput("请求体不是合法 JSON") };
  }
}

export function parseWithSchema<T extends z.ZodTypeAny>(
  schema: T,
  value: unknown,
): ParsedBody<z.infer<T>> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return { ok: true, data: parsed.data };
  const detail = parsed.error.issues
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
  return { ok: false, result: invalidInput(`入参校验失败：${detail}`) };
}

/** 兜底捕获 service 的意外抛错，保证 HTTP 永远返回统一信封。 */
export async function runTool<T>(call: () => Promise<ToolResult<T>>): Promise<Response> {
  try {
    return jsonResponse(await call());
  } catch (error) {
    return jsonResponse(internalError(error), 500);
  }
}
