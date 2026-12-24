import type { ToolResult } from "@poe2-copilot/contracts";
import {
  AgentActivityReportInputSchema,
  BuildDeleteInputSchema,
  BuildExportInputSchema,
  BuildImportInputSchema,
  BuildInspectInputSchema,
  BuildListInputSchema,
  BuildSaveInputSchema,
  BuildSelectInputSchema,
  ClipboardParseTextInputSchema,
  ClipboardReadLatestInputSchema,
  ERROR_CATALOG,
  errResult,
  ItemShareInputSchema,
  NinjaAnalyzeMetaInputSchema,
  NinjaImportHarInputSchema,
  PlanCreateInputSchema,
  PlanExportHtmlInputSchema,
  PlanGetInputSchema,
  PlanListInputSchema,
  SimCalcStatsInputSchema,
  SimDiagnoseDefenseInputSchema,
  SimDiffItemInputSchema,
  SimDiffTreeInputSchema,
  SimStatWeightsInputSchema,
  SystemDoctorInputSchema,
  SystemStatusInputSchema,
  TradeBuildWeightedQueryInputSchema,
  TradeItemLinkInputSchema,
  TradeLookupStatsInputSchema,
  TradeSearchAndRankInputSchema,
  TradeSearchItemsInputSchema,
  UiFocusViewInputSchema,
  UiPreviewItemInputSchema,
  UiPreviewPlanInputSchema,
  UiPreviewTreeInputSchema,
} from "@poe2-copilot/contracts";
import type { Poe2CoreService } from "@poe2-copilot/core";
import type { z } from "zod";
import { type DaemonClient, daemonUnavailable } from "./daemon-client.js";

export type ToolName =
  | "system_status"
  | "system_doctor"
  | "ninja_import_har"
  | "ninja_analyze_meta"
  | "build_import"
  | "build_save"
  | "build_export"
  | "build_select"
  | "build_delete"
  | "build_list"
  | "build_inspect"
  | "clipboard_parse_text"
  | "clipboard_read_latest"
  | "sim_calc_stats"
  | "sim_diagnose_defense"
  | "sim_stat_weights"
  | "sim_diff_item"
  | "sim_diff_tree"
  | "item_share"
  | "trade_item_link"
  | "trade_build_weighted_query"
  | "trade_search_and_rank"
  | "trade_lookup_stats"
  | "trade_search_items"
  | "plan_create"
  | "plan_list"
  | "plan_get"
  | "plan_export_html"
  | "ui_focus_view"
  | "ui_preview_tree"
  | "ui_preview_item"
  | "ui_preview_plan"
  | "agent_activity_report";

export const TOOL_NAMES: readonly ToolName[] = [
  "system_status",
  "system_doctor",
  "ninja_import_har",
  "ninja_analyze_meta",
  "build_import",
  "build_save",
  "build_export",
  "build_select",
  "build_delete",
  "build_list",
  "build_inspect",
  "clipboard_parse_text",
  "clipboard_read_latest",
  "sim_calc_stats",
  "sim_diagnose_defense",
  "sim_stat_weights",
  "sim_diff_item",
  "sim_diff_tree",
  "item_share",
  "trade_item_link",
  "trade_build_weighted_query",
  "trade_search_and_rank",
  "trade_lookup_stats",
  "trade_search_items",
  "plan_create",
  "plan_list",
  "plan_get",
  "plan_export_html",
  "ui_focus_view",
  "ui_preview_tree",
  "ui_preview_item",
  "ui_preview_plan",
  "agent_activity_report",
];

export interface ToolDefinition {
  readonly name: ToolName;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: z.AnyZodObject;
  readonly validateSchema?: z.ZodTypeAny;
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

export function createToolDefinitions(
  service: Poe2CoreService | undefined,
  daemon?: DaemonClient,
  clientName?: () => string | undefined,
): readonly ToolDefinition[] {
  const local = () => {
    if (!service) throw new Error("Local service unavailable");
    return service;
  };
  const business: ToolDefinition[] = [
    {
      name: "system_status",
      title: "系统状态自检",
      description:
        "检查 PoE2 Copilot 底座状态：PoB2 引擎是否就绪、当前 activeBuild、剪贴板通道可用性与数据目录。Agent 开场必调。",
      inputSchema: SystemStatusInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(SystemStatusInputSchema, args);
        return parsed.ok ? local().systemStatus() : parsed.result;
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
        return parsed.ok ? local().systemDoctor() : parsed.result;
      },
    },
    {
      name: "ninja_import_har",
      title: "读取忍者网 HAR",
      description:
        "只读本机 HAR，返回脱敏榜单、角色编号和关联行。filePath 为本地文件路径，offset、limit 分页。不会创建或选中角色。",
      inputSchema: NinjaImportHarInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(NinjaImportHarInputSchema, args);
        return parsed.ok ? local().ninjaImportHar(parsed.data) : parsed.result;
      },
    },
    {
      name: "ninja_analyze_meta",
      title: "统计忍者网流派",
      description:
        "使用同一 filePath 和 searchId 离线统计。默认返回摘要，section 可查 rows、skills、keypassives、items、weaponmode、combinations、damageTypes 等，按 topN 和 offset 翻页。请区分全量、返回行和 DPS 有效行。",
      inputSchema: NinjaAnalyzeMetaInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(NinjaAnalyzeMetaInputSchema, args);
        return parsed.ok ? local().ninjaAnalyzeMeta(parsed.data) : parsed.result;
      },
    },
    {
      name: "build_import",
      title: "导入角色构筑",
      description:
        "导入构筑：PoB2 分享码（pob_code）、本地 XML 路径（xml_file）、原始 XML（raw_xml）、国服 WeGame 角色数据（wegame_share / wegame_file / wegame_json）、poe.ninja 角色数据（poe_ninja_url / poe_ninja_file / poe_ninja_json）、角色文件 JSON（character_bundle）或 PoE2 Copilot 角色分享码（character_code）。多角色 HAR 请传 ninja_import_har 返回的 characterId。保存并选中构筑，返回 build.buildId。",
      inputSchema: BuildImportInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(BuildImportInputSchema, args);
        return parsed.ok ? local().buildImport(parsed.data) : parsed.result;
      },
    },
    {
      name: "build_save",
      title: "保存构筑",
      description:
        "覆盖保存或另存构筑，更新装备、天赋、珠宝及背包。activeWeaponSet 保存当前武器组（1 或 2）。",
      inputSchema: BuildSaveInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(BuildSaveInputSchema, args);
        return parsed.ok ? local().buildSave(parsed.data) : parsed.result;
      },
    },
    {
      name: "build_export",
      title: "导出角色",
      description:
        "默认返回已保存的角色摘要。detail=full 返回完整角色文件，detail=share 返回可通过 character_code 重新导入的单行分享码。",
      inputSchema: BuildExportInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(BuildExportInputSchema, args);
        return parsed.ok ? local().buildExport(parsed.data) : parsed.result;
      },
    },
    {
      name: "build_select",
      title: "选择角色或标记玩家角色",
      description:
        "用 selection=active 切换当前构筑，或用 selection=player 指定唯一的玩家角色。传 buildId=null 清除该选择。",
      inputSchema: BuildSelectInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(BuildSelectInputSchema, args);
        return parsed.ok ? local().buildSelect(parsed.data) : parsed.result;
      },
    },
    {
      name: "build_delete",
      title: "删除角色",
      description:
        "永久删除指定的本地角色存档。必须先获得玩家对该角色的明确确认，再传 confirm=true。",
      inputSchema: BuildDeleteInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(BuildDeleteInputSchema, args);
        return parsed.ok ? local().buildDelete(parsed.data) : parsed.result;
      },
    },
    {
      name: "build_list",
      title: "列出已导入构筑",
      description: "列出本地构筑摘要、当前 activeBuildId 与玩家角色 playerBuildId。",
      inputSchema: BuildListInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(BuildListInputSchema, args);
        return parsed.ok ? local().buildList() : parsed.result;
      },
    },
    {
      name: "build_inspect",
      title: "分段读取构筑详情",
      description:
        '按 section 读取构筑详情。gear 可按 slot 读单槽位；skills 标记 PoB2 主技能组 isMain，并保留同名配置。gear 或 skills 传 slot="*" 可读取完整列表。defense 在引擎就绪时返回 PoB2 防御计算，并在 WeGame 快照可用时附带官方面板。',
      inputSchema: BuildInspectInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(BuildInspectInputSchema, args);
        return parsed.ok ? local().buildInspect(parsed.data) : parsed.result;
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
        return parsed.ok ? local().clipboardParseText(parsed.data) : parsed.result;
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
        return parsed.ok ? local().clipboardReadLatest(parsed.data) : parsed.result;
      },
    },
    {
      name: "sim_calc_stats",
      title: "精确计算 DPS/EHP/一击线",
      description:
        "调用 Headless PoB2 计算 DPS、角色属性、EHP、一击线、抗性、精魂和回复。mainSkillOverride 可临时指定本次计算的主技能（支持国服中文或 PoB2 英文名）。combatDetails 细分主技能击中、有效暴击、异常伤害、综合 DPS 贡献、魔力续航，以及 damageBreakdown（五系伤害占比、直击/持续占比与频率/暴伤/Inc/More/穿透等乘区）与 skillBreakdown（全部启用技能及触发技能的真实 DPS 分布）。coverage 返回当前计算主技能、1.0 暂未建模技能/暗金/词缀清单、patchVersion 与 dpsReliable 置信标志。nodesOverride、gearOverride、jewelsOverride、skillsOverride 可用完整列表覆盖草稿数据，weaponSetOverride 可临时切换武器组（1 或 2）。weaponSetUsed 返回主技能实际使用的武器组。mapMods 可附加换界石词缀。",
      inputSchema: SimCalcStatsInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(SimCalcStatsInputSchema, args);
        return parsed.ok ? local().simCalcStats(parsed.data) : parsed.result;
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
        return parsed.ok ? local().simDiagnoseDefense(parsed.data) : parsed.result;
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
        return parsed.ok ? local().simStatWeights(parsed.data) : parsed.result;
      },
    },
    {
      name: "sim_diff_item",
      title: "替换装备收益对比",
      description:
        "将候选物品文本套用到指定槽位做假设性模拟，返回 DPS/EHP/一击线/抗性/精神值增量、coverage 覆盖率报告（标注 1.0 暂未建模联动机制与置信度），并检查属性需求是否被破坏；不污染当前基线构筑。",
      inputSchema: SimDiffItemInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(SimDiffItemInputSchema, args);
        return parsed.ok ? local().simDiffItem(parsed.data) : parsed.result;
      },
    },
    {
      name: "sim_diff_tree",
      title: "模拟点天赋收益对比",
      description:
        "基于已有构筑的当前天赋树，传入 addNodes / removeNodes 增量调整节点（或传 nodes 完整节点集合），通过 Headless PoB2 计算点前与点后的 DPS、EHP、一击线、血量/护盾/魔力/精魂、抗性与属性变化；不会修改已保存构筑，结果包含 finalNodes 供 ui_preview_tree 或 build_save 继续使用。",
      inputSchema: SimDiffTreeInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(SimDiffTreeInputSchema, args);
        return parsed.ok ? local().simDiffTree(parsed.data) : parsed.result;
      },
    },
    {
      name: "item_share",
      title: "生成或解析物品分享码",
      description:
        "传入 item 生成分享码，或传入 code 读取装备、珠宝属性及国服集市链接。可用 league 指定国服联赛。",
      inputSchema: ItemShareInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(ItemShareInputSchema, args);
        return parsed.ok ? local().itemShare(parsed.data) : parsed.result;
      },
    },
    {
      name: "trade_item_link",
      title: "生成国服装备或珠宝集市链接",
      description:
        "生成国服一口价搜索链接，预填已识别词缀，基底和增幅器默认关闭。affixMinPercent 默认 80，取值 0–100；0 只要求存在已勾选的词缀。",
      inputSchema: TradeItemLinkInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(TradeItemLinkInputSchema, args);
        return parsed.ok ? local().tradeItemLink(parsed.data) : parsed.result;
      },
    },
    {
      name: "trade_build_weighted_query",
      title: "生成市集加权查询",
      description:
        "把 PoB2 属性权重换算为官方市集 Weighted Sum Query（强制 status=securable 一口价），可选价格上限；返回查询条件、已核实 statId 权重与可直接打开的市集链接。未授权/限流时降级为 L0 网页链接，绝不绕过限流。",
      inputSchema: TradeBuildWeightedQueryInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(TradeBuildWeightedQueryInputSchema, args);
        return parsed.ok ? local().tradeBuildWeightedQuery(parsed.data) : parsed.result;
      },
    },
    {
      name: "trade_search_and_rank",
      title: "市集挂单捡漏排名",
      description:
        "限流合规检索官方市集挂单（默认 10 条），逐件送入内置 PoB2 做假设换装模拟，按 DPS/EHP 收益与属性/抗性约束排序，返回捡漏候选卡片与市集直达链接；只读公开数据，永不自动密语或买货。",
      inputSchema: TradeSearchAndRankInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(TradeSearchAndRankInputSchema, args);
        return parsed.ok ? local().tradeSearchAndRank(parsed.data) : parsed.result;
      },
    },
    {
      name: "trade_lookup_stats",
      title: "国服官方词缀 ID 查表",
      description:
        "按中文关键词快速检索国服 PoE2 官方市集词缀 ID（支持同义词扩展与 explicit/implicit/fractured/rune/enchant 分组过滤），供 trade_search_items 精确组装 statGroups。",
      inputSchema: TradeLookupStatsInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(TradeLookupStatsInputSchema, args);
        return parsed.ok
          ? daemonUnavailable("请连接运行中的 PoE2 Copilot 守护服务执行词缀查询。")
          : parsed.result;
      },
    },
    {
      name: "trade_search_items",
      title: "结构化低价升序淘漏与 PoB2 试穿",
      description:
        "按槽位、一口价预算与多组词缀条件执行国服市集低价升序检索（强制 status=securable 与官方限流），可选送入 Headless PoB2 批量计算换装 DPS/EHP 差值并在本地零额外请求生成 H4sI... 单品直达链接。",
      inputSchema: TradeSearchItemsInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(TradeSearchItemsInputSchema, args);
        return parsed.ok
          ? daemonUnavailable("请连接运行中的 PoE2 Copilot 守护服务执行结构化淘漏检索。")
          : parsed.result;
      },
    },
    {
      name: "plan_create",
      title: "创建或更新换装方案",
      description:
        "保存多部位换装方案（包含新装备、被替换旧装、价格、直达链接、购物状态与可选天赋调整），并在引擎就绪时自动通过 Headless PoB2 联算换装前后完整面板对比。",
      inputSchema: PlanCreateInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(PlanCreateInputSchema, args);
        return parsed.ok
          ? daemonUnavailable("请连接运行中的 PoE2 Copilot 守护服务管理换装方案。")
          : parsed.result;
      },
    },
    {
      name: "plan_list",
      title: "列出换装方案",
      description: "列出本地保存的换装方案摘要与购物完成进度，可按 buildId 过滤特定角色。",
      inputSchema: PlanListInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(PlanListInputSchema, args);
        return parsed.ok
          ? daemonUnavailable("请连接运行中的 PoE2 Copilot 守护服务管理换装方案。")
          : parsed.result;
      },
    },
    {
      name: "plan_get",
      title: "读取换装方案详情",
      description:
        "按 planId 读取完整换装方案（含各部位新旧装备词缀、备选链接及换装前后 PoB2 面板）。",
      inputSchema: PlanGetInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(PlanGetInputSchema, args);
        return parsed.ok
          ? daemonUnavailable("请连接运行中的 PoE2 Copilot 守护服务管理换装方案。")
          : parsed.result;
      },
    },
    {
      name: "plan_export_html",
      title: "导出 1:1 独立离线换装网页",
      description:
        "将指定换装方案（planId）或当前角色快照（buildId）导出为零外部依赖的独立单文件 .html 工作台，含纸娃娃绿光新装、词缀对比、退换旧装背包、换装前后属性切换与本地记忆购物清单。",
      inputSchema: PlanExportHtmlInputSchema.innerType(),
      validateSchema: PlanExportHtmlInputSchema,
      handler: async (args) => {
        const parsed = parseArgs(PlanExportHtmlInputSchema, args);
        return parsed.ok
          ? daemonUnavailable("请连接运行中的 PoE2 Copilot 守护服务导出离线 HTML。")
          : parsed.result;
      },
    },
  ];
  const proxied = daemon
    ? business.map(
        (tool): ToolDefinition => ({
          ...tool,
          handler: async (args) => {
            const parsed = parseArgs(tool.validateSchema ?? tool.inputSchema, args);
            if (!parsed.ok) return parsed.result;
            const name = tool.name;
            if (
              name === "ui_focus_view" ||
              name === "ui_preview_tree" ||
              name === "ui_preview_item" ||
              name === "ui_preview_plan" ||
              name === "agent_activity_report"
            )
              return invalidInput("Invalid business tool");
            return daemon.invoke(name, parsed.data as Record<string, unknown>);
          },
        }),
      )
    : business;

  const uiTools = [
    {
      name: "ui_focus_view",
      type: "focus_view",
      title: "切换客户端视图",
      description: "打开指定构筑的概览或天赋视图，可携带提示消息。",
      inputSchema: UiFocusViewInputSchema,
    },
    {
      name: "ui_preview_tree",
      type: "preview_tree",
      title: "预览天赋方案",
      description: "在桌面客户端沙盒预览指定天赋节点，不修改已保存构筑。",
      inputSchema: UiPreviewTreeInputSchema,
    },
    {
      name: "ui_preview_item",
      type: "preview_item",
      title: "预览候选装备",
      description: "在桌面客户端预览候选装备及模拟收益，不修改已保存构筑。",
      inputSchema: UiPreviewItemInputSchema,
    },
    {
      name: "ui_preview_plan",
      type: "preview_plan",
      title: "预览多部位绿光换装方案",
      description: "在桌面客户端唤起指定换装方案的纸娃娃绿光新装预览与购物清单抽屉。",
      inputSchema: UiPreviewPlanInputSchema,
    },
  ] as const;
  return [
    ...proxied,
    ...uiTools.map(
      (tool): ToolDefinition => ({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        handler: async (args) => {
          const parsed = parseArgs(tool.inputSchema, args);
          if (!parsed.ok) return parsed.result;
          return daemon
            ? daemon.request("/api/v1/ui/action", "POST", { ...parsed.data, type: tool.type })
            : daemonUnavailable();
        },
      }),
    ),
    {
      name: "agent_activity_report",
      title: "上报 AI 活动",
      description:
        "将玩家可见的分析摘要实时推送到客户端「AI 活动」。开始时发送 plan，关键进展发送 progress，最后发送 result 或 error。同一任务复用 taskId 和 task。MCP 服务自动记录工具调用，无需重复上报常规工具动作。只发送简短摘要，避免私有推理、凭证和原始日志。",
      inputSchema: AgentActivityReportInputSchema,
      handler: async (args) => {
        const parsed = AgentActivityReportInputSchema.safeParse(args);
        if (!parsed.success) return invalidInput("AI 活动参数不符合契约");
        return daemon
          ? daemon.reportActivity({
              ...parsed.data,
              clientName: clientName?.()?.trim().slice(0, 80) || "MCP",
            })
          : daemonUnavailable();
      },
    },
  ];
}
