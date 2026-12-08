import type { ToolResult } from "@poe2-copilot/contracts";
import {
  BuildImportInputSchema,
  BuildInspectInputSchema,
  BuildListInputSchema,
  ClipboardParseTextInputSchema,
  ClipboardReadLatestInputSchema,
  ERROR_CATALOG,
  errResult,
  SystemStatusInputSchema,
} from "@poe2-copilot/contracts";
import type { Poe2CoreService } from "@poe2-copilot/core";
import type { z } from "zod";

export type ToolName =
  | "system_status"
  | "build_import"
  | "build_list"
  | "build_inspect"
  | "clipboard_parse_text"
  | "clipboard_read_latest";

export const TOOL_NAMES: readonly ToolName[] = [
  "system_status",
  "build_import",
  "build_list",
  "build_inspect",
  "clipboard_parse_text",
  "clipboard_read_latest",
];

export interface ToolDefinition {
  readonly name: ToolName;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: z.AnyZodObject;
  readonly handler: (args: unknown) => Promise<ToolResult<unknown>>;
}

function invalidInput(message: string): ToolResult<never> {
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

function parseArgs<T extends z.ZodTypeAny>(
  schema: T,
  args: unknown,
): { ok: true; data: z.infer<T> } | { ok: false; result: ToolResult<never> } {
  const parsed = schema.safeParse(args ?? {});
  if (parsed.success) return { ok: true, data: parsed.data };
  const detail = parsed.error.issues
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
  return { ok: false, result: invalidInput(`入参校验失败：${detail}`) };
}

export function createToolDefinitions(service: Poe2CoreService): readonly ToolDefinition[] {
  return [
    {
      name: "system_status",
      title: "系统状态自检",
      description:
        "检查 PoE2 Copilot 底座状态：PoB2 引擎是否就绪、当前 activeBuild、剪贴板通道可用性与数据目录。Agent 开场必调。",
      inputSchema: SystemStatusInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(SystemStatusInputSchema, args);
        return parsed.ok ? service.systemStatus() : parsed.result;
      },
    },
    {
      name: "build_import",
      title: "导入 PoB2 构筑",
      description:
        "从 PoB2 分享码（pob_code）、本地 XML 文件路径（xml_file）或原始 XML（raw_xml）导入角色，返回短 buildId。导入后设为 activeBuild。",
      inputSchema: BuildImportInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(BuildImportInputSchema, args);
        return parsed.ok ? service.buildImport(parsed.data) : parsed.result;
      },
    },
    {
      name: "build_list",
      title: "列出已导入构筑",
      description: "列出本地已导入的构筑摘要与当前 activeBuildId。",
      inputSchema: BuildListInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(BuildListInputSchema, args);
        return parsed.ok ? service.buildList() : parsed.result;
      },
    },
    {
      name: "build_inspect",
      title: "分段读取构筑详情",
      description:
        "按 section 读取构筑详情（summary/gear/skills/tree/spirit），避免整包 XML 撑爆上下文；传 slot 可展开单槽位完整词缀。defense 依赖 PoB2 引擎，M1.2 前返回 ENGINE_UNAVAILABLE。",
      inputSchema: BuildInspectInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(BuildInspectInputSchema, args);
        return parsed.ok ? service.buildInspect(parsed.data) : parsed.result;
      },
    },
    {
      name: "clipboard_parse_text",
      title: "解析国服物品文本",
      description:
        "解析国服 PoE 2 Ctrl+C 物品/换界石/宝石纯文本，返回结构化词缀；换界石额外返回高危词缀静态标签与 dangerScore。",
      inputSchema: ClipboardParseTextInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(ClipboardParseTextInputSchema, args);
        return parsed.ok ? service.clipboardParseText(parsed.data) : parsed.result;
      },
    },
    {
      name: "clipboard_read_latest",
      title: "读取并解析剪贴板",
      description:
        "读取 Windows 剪贴板最新文本并解析为结构化物品；autoParse=false 时仅返回裁剪后的原始文本。",
      inputSchema: ClipboardReadLatestInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(ClipboardReadLatestInputSchema, args);
        return parsed.ok ? service.clipboardReadLatest(parsed.data) : parsed.result;
      },
    },
  ];
}
