import type { ToolResult } from "@poe2-copilot/contracts";
import {
  BuildImportInputSchema,
  BuildInspectInputSchema,
  BuildListInputSchema,
  ClipboardParseTextInputSchema,
  ClipboardReadLatestInputSchema,
  ERROR_CATALOG,
  errResult,
  SimCalcStatsInputSchema,
  SimDiagnoseDefenseInputSchema,
  SimDiffItemInputSchema,
  SimStatWeightsInputSchema,
  SystemDoctorInputSchema,
  SystemStatusInputSchema,
} from "@poe2-copilot/contracts";
import type { Poe2CoreService } from "@poe2-copilot/core";
import type { z } from "zod";

export type ToolName =
  | "system_status"
  | "system_doctor"
  | "build_import"
  | "build_list"
  | "build_inspect"
  | "clipboard_parse_text"
  | "clipboard_read_latest"
  | "sim_calc_stats"
  | "sim_diagnose_defense"
  | "sim_stat_weights"
  | "sim_diff_item";

export const TOOL_NAMES: readonly ToolName[] = [
  "system_status",
  "system_doctor",
  "build_import",
  "build_list",
  "build_inspect",
  "clipboard_parse_text",
  "clipboard_read_latest",
  "sim_calc_stats",
  "sim_diagnose_defense",
  "sim_stat_weights",
  "sim_diff_item",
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
      name: "system_doctor",
      title: "引擎环境诊断",
      description:
        "诊断 Headless PoB2 运行环境：luajit 路径、PoB2 数据目录、桥接脚本是否存在，以及子进程运行状态与重启次数；给出修复建议（如运行 scripts/setup-pob2.ps1）。",
      inputSchema: SystemDoctorInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(SystemDoctorInputSchema, args);
        return parsed.ok ? service.systemDoctor() : parsed.result;
      },
    },
    {
      name: "build_import",
      title: "导入 PoB2 构筑",
      description:
        "导入构筑：PoB2 分享码（pob_code）、本地 XML 路径（xml_file）、原始 XML（raw_xml）、国服 WeGame 角色数据（wegame_share / wegame_file / wegame_json），或国际服 poe.ninja 角色构筑（poe_ninja_url 角色页链接 / poe_ninja_file 本地 .json 或 .har 路径 / poe_ninja_json 原始角色 JSON 或 HAR 内容）。同样返回短 buildId 并设为 activeBuild。",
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
        "按 section 读取构筑详情（summary/gear/skills/tree/spirit），避免整包 XML 撑爆上下文；传 slot 可展开单槽位完整词缀。defense：PoB2 构筑依赖引擎（未就绪返回 ENGINE_UNAVAILABLE）；WeGame 快照构筑改为返回官方面板 officialPanel + 抗性/生命池静态体检（meta.source=local_store，不含一击线 Max Hit）。",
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
    {
      name: "sim_calc_stats",
      title: "精确计算 DPS/EHP/一击线",
      description:
        "调用 Headless PoB2 计算构筑核心面板：fullDps、ehp、maxHit（物理/三元素/混沌）、抗性上限、精神值与回复；preset 可选 mapping/pinnacle_boss，mapMods 可附加换界石词缀影响。",
      inputSchema: SimCalcStatsInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(SimCalcStatsInputSchema, args);
        return parsed.ok ? service.simCalcStats(parsed.data) : parsed.result;
      },
    },
    {
      name: "sim_diagnose_defense",
      title: "防御风险评估",
      description:
        "结合 PoB2 精确面板与国服换界石高危词缀静态标签，按目标层数（默认 T15）输出风险等级、防御漏洞列表（抗性未满、一击线不足、地图词缀压制等）与词缀危险度。",
      inputSchema: SimDiagnoseDefenseInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(SimDiagnoseDefenseInputSchema, args);
        return parsed.ok ? service.simDiagnoseDefense(parsed.data) : parsed.result;
      },
    },
    {
      name: "sim_stat_weights",
      title: "属性权重排序",
      description:
        "基于 PoB2 逐属性扰动计算核心属性（主属性/生命%/暴击等）对 metric（dps/ehp/balanced）的收益权重，返回 Top N 排序，用于指导装备词缀取舍。",
      inputSchema: SimStatWeightsInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(SimStatWeightsInputSchema, args);
        return parsed.ok ? service.simStatWeights(parsed.data) : parsed.result;
      },
    },
    {
      name: "sim_diff_item",
      title: "替换装备收益对比",
      description:
        "将候选物品文本套用到指定槽位做假设性模拟，返回 DPS/EHP/一击线/抗性/精神值增量，并检查属性需求是否被破坏；不污染当前基线构筑。",
      inputSchema: SimDiffItemInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(SimDiffItemInputSchema, args);
        return parsed.ok ? service.simDiffItem(parsed.data) : parsed.result;
      },
    },
  ];
}
