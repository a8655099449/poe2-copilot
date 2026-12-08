import { z } from "zod";
import { ErrorCodeSchema } from "./errors.js";

export const SCHEMA_VERSION = "1.0" as const;
export const SchemaVersionSchema = z.literal(SCHEMA_VERSION);

export const TOOL_META_SOURCES = [
  "pob_engine",
  "static_parser",
  "trade_api",
  "local_store",
] as const;
export const ToolMetaSourceSchema = z.enum(TOOL_META_SOURCES);
export type ToolMetaSource = (typeof TOOL_META_SOURCES)[number];

export const ToolMetaSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  source: ToolMetaSourceSchema,
  engineVersion: z.string().optional(),
  durationMs: z.number().nonnegative(),
  truncated: z.boolean().optional(),
  totalCount: z.number().int().nonnegative().optional(),
});
export type ToolMeta = z.infer<typeof ToolMetaSchema>;

export const ToolErrorSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string().min(1),
  retryable: z.boolean(),
  retryAfterMs: z.number().int().nonnegative().optional(),
  suggestedNextAction: z.string().optional(),
});
export type ToolError = z.infer<typeof ToolErrorSchema>;

/**
 * 统一响应信封：MCP Tool、CLI --json、HTTP 全部复用同一结构。
 */
export interface ToolResult<T> {
  ok: boolean;
  data?: T;
  error?: ToolError;
  meta: ToolMeta;
  hints?: string[];
}

export interface ToolMetaInput {
  source: ToolMetaSource;
  durationMs: number;
  engineVersion?: string;
  truncated?: boolean;
  totalCount?: number;
}

export interface ToolErrorInput {
  retryable?: boolean;
  retryAfterMs?: number;
  suggestedNextAction?: string;
}

export function buildToolMeta(input: ToolMetaInput): ToolMeta {
  const meta: ToolMeta = {
    schemaVersion: SCHEMA_VERSION,
    source: input.source,
    durationMs: Math.max(0, Math.round(input.durationMs)),
  };
  if (input.engineVersion !== undefined) meta.engineVersion = input.engineVersion;
  if (input.truncated !== undefined) meta.truncated = input.truncated;
  if (input.totalCount !== undefined) meta.totalCount = input.totalCount;
  return meta;
}

export function okResult<T>(
  data: T,
  meta: ToolMetaInput,
  hints?: readonly string[],
): ToolResult<T> {
  const result: ToolResult<T> = { ok: true, data, meta: buildToolMeta(meta) };
  if (hints !== undefined && hints.length > 0) result.hints = [...hints];
  return result;
}

export function errResult(error: ToolError, meta: ToolMetaInput): ToolResult<never> {
  return { ok: false, error, meta: buildToolMeta(meta) };
}

export function toolResultSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    ok: z.boolean(),
    data: dataSchema.optional(),
    error: ToolErrorSchema.optional(),
    meta: ToolMetaSchema,
    hints: z.array(z.string()).optional(),
  });
}
