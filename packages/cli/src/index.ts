#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import type { ToolResult } from "@poe2-copilot/contracts";
import {
  AgentActivityHttpInputSchema,
  BuildDeleteInputSchema,
  BuildExportInputSchema,
  BuildImportInputSchema,
  BuildInspectInputSchema,
  BuildSaveInputSchema,
  BuildSelectInputSchema,
  ClipboardParseTextInputSchema,
  ClipboardReadLatestInputSchema,
  ERROR_CATALOG,
  errResult,
  ItemShareInputSchema,
  NinjaAnalyzeMetaInputSchema,
  NinjaImportHarInputSchema,
  okResult,
  SimCalcStatsInputSchema,
  SimDiagnoseDefenseInputSchema,
  SimDiffItemInputSchema,
  SimDiffTreeInputSchema,
  SimStatWeightsInputSchema,
  TradeBuildWeightedQueryInputSchema,
  TradeItemLinkInputSchema,
  TradeSearchAndRankInputSchema,
} from "@poe2-copilot/contracts";
import { createPoe2CoreService, type Poe2CoreService } from "@poe2-copilot/core";
import type { z } from "zod";
import { sendAgentActivity } from "./agent-activity.js";
import { ArgParseError, flagBool, flagString, type ParsedArgs, parseArgs } from "./args.js";
import { setupSkills } from "./setup.js";

const CLI_VERSION = "0.1.0";

const USAGE = `poe2 - PoE2 Copilot Agent-First CLI (realm: cn)

用法:
  poe2 setup --global [--json]
  poe2 system status [--json]
  poe2 system doctor [--json]
  poe2 ninja import-har --file <har> [--offset 0] [--limit 10] [--json]
  poe2 ninja analyze-meta --file <har> --search <searchId> [--section summary|rows|skills|items|keypassives|combinations|damageTypes] [--top 5] [--offset 0] [--json]
  poe2 build import --poe-ninja-file <har> --character <characterId> [--json]
  poe2 agent activity-report --file <活动参数JSON路径> [--json]
  poe2 build import (--code <分享码> | --file <xml路径> | --wegame-file <快照json路径> | --wegame-json <快照json> | --wegame-share <分享链接或share_code> | --poe-ninja-url <角色页链接> | --poe-ninja-file <json或har路径> | --poe-ninja-json <角色json或har> | --bundle-file <角色文件路径> | --share-code <角色分享码> | --share-code-file <分享码文本路径>) [--alias <名称>] [--json]
  poe2 build save --file <保存参数JSON路径> [--json]
  poe2 build export --build <buildId> [--full | --share] [--json]
  poe2 build player (--build <buildId> | --clear) [--json]
  poe2 build select (--build <buildId> | --clear) [--json]
  poe2 build delete --build <buildId> --confirm [--json]
  poe2 build list [--json]
  poe2 build inspect --build <buildId> [--section summary|gear|skills|defense|spirit|tree] [--slot <槽位|*>] [--json]
  poe2 clipboard parse (--text <文本> | --file <文本路径>) [--json]
  poe2 clipboard read [--raw] [--json]
  poe2 sim calc --build <buildId> [--preset mapping|pinnacle_boss] [--main-skill <技能名>] [--draft-file <JSON>] [--json]
  poe2 sim diagnose-defense --build <buildId> [--map-file <路径>] [--tier 15] [--json]
  poe2 sim stat-weights --build <buildId> [--metric dps|ehp|balanced] [--top 10] [--json]
  poe2 sim diff-item --build <buildId> --slot <槽位> (--text <物品文本> | --file <路径>) [--json]
  poe2 sim diff-tree --build <buildId> [--nodes <id1,id2,...>] [--add <id1,id2,...>] [--remove <id1,id2,...>] [--preset mapping|pinnacle_boss] [--json]
  poe2 item share (--code <物品代码> | --file <物品 JSON>) [--league <国服联赛>] [--affix-min-percent <0-100>] [--json]
  poe2 trade item-link [--name <暗金名称>] [--base <基底>] [--kind equipment|jewel] [--rarity <稀有度>] [--league <国服联赛>] [--affixes-file <词缀 JSON>] [--affix-min-percent <0-100>] [--json]
  poe2 trade query --build <buildId> --slot <槽位> [--league <联赛>] [--realm cn|intl|tw] [--max-price <div>] [--top 6] [--json]
  poe2 trade rank --build <buildId> --slot <槽位> [--league <联赛>] [--realm cn|intl|tw] [--max-price <div>] [--limit 10] [--preset mapping|pinnacle_boss] [--json]

说明:
  所有命令支持 --json，输出纯 ToolResult<T> JSON，stdout 不混入任何日志。
  sim_* 需要 Headless PoB2 引擎（luajit + PoB2 数据目录），未就绪时返回 ENGINE_UNAVAILABLE。
  trade query/rank 仅读取官方市集公开挂单并严格遵守官方限流；未配置国服 POESESSID 时自动降级为浏览器直达链接，绝不自动密语/买货。
  WeGame 快照（--wegame-file/--wegame-json）可直接用 build inspect --section defense 做官方面板体检。
  --wegame-share 支持粘贴 WeGame 分享链接（…/#/share/<code>）或纯 share_code，零 Cookie 匿名拉取。
  --raw 仅对 clipboard read 生效：不解析，直接返回裁剪后的原始剪贴板文本。`;

export interface CliIo {
  out(text: string): void;
  err(text: string): void;
}

const defaultIo: CliIo = {
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
};

class UsageError extends Error {}

function invalidInput(message: string, durationMs = 0): ToolResult<never> {
  const catalog = ERROR_CATALOG.INVALID_INPUT;
  return errResult(
    {
      code: "INVALID_INPUT",
      message,
      retryable: catalog.retryable,
      suggestedNextAction: catalog.suggestedNextAction,
    },
    { source: "local_store", durationMs },
  );
}

function validate<T extends z.ZodTypeAny>(
  schema: T,
  value: unknown,
): { ok: true; data: z.infer<T> } | { ok: false; result: ToolResult<never> } {
  const parsed = schema.safeParse(value);
  if (parsed.success) return { ok: true, data: parsed.data };
  const detail = parsed.error.issues
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
  return { ok: false, result: invalidInput(`入参校验失败：${detail}`) };
}

async function readTextFile(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    throw new UsageError(
      `无法读取文件 ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

type CommandResult = ToolResult<unknown>;

async function reportActivity(args: ParsedArgs): Promise<CommandResult> {
  const file = flagString(args, "file");
  if (!file) throw new UsageError("缺少 --file");
  const text = await readTextFile(file);
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new UsageError("AI 活动文件须包含合法 JSON");
  }
  const parsed = AgentActivityHttpInputSchema.safeParse(payload);
  return parsed.success ? sendAgentActivity(parsed.data) : invalidInput("AI 活动参数不符合契约");
}

function intFlag(args: ParsedArgs, name: string): number | undefined {
  const raw = flagString(args, name);
  if (raw === undefined) return undefined;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) throw new UsageError(`--${name} 需要整数，收到：${raw}`);
  return value;
}

function affixMinPercentFlag(args: ParsedArgs): number | undefined {
  const raw = flagString(args, "affix-min-percent");
  return raw === undefined ? undefined : raw.trim() ? Number(raw) : Number.NaN;
}

async function dispatch(args: ParsedArgs, service: Poe2CoreService): Promise<CommandResult> {
  const [group, action] = args.positionals;
  if (group === "setup" && flagBool(args, "global")) {
    const startedAt = Date.now();
    const setup = await setupSkills();
    return okResult(setup, { source: "local_store", durationMs: Date.now() - startedAt });
  }
  if (group === "system" && action === "status") {
    return service.systemStatus();
  }

  if (group === "system" && action === "doctor") {
    return service.systemDoctor();
  }

  if (group === "ninja" && action === "import-har") {
    const validated = validate(NinjaImportHarInputSchema, {
      filePath: flagString(args, "file"),
      offset: intFlag(args, "offset"),
      limit: intFlag(args, "limit"),
    });
    return validated.ok ? service.ninjaImportHar(validated.data) : validated.result;
  }
  if (group === "ninja" && action === "analyze-meta") {
    const validated = validate(NinjaAnalyzeMetaInputSchema, {
      filePath: flagString(args, "file"),
      searchId: flagString(args, "search"),
      section: flagString(args, "section"),
      offset: intFlag(args, "offset"),
      topN: intFlag(args, "top"),
    });
    return validated.ok ? service.ninjaAnalyzeMeta(validated.data) : validated.result;
  }
  if (group === "build" && action === "import") {
    const sources = {
      code: "pob_code",
      file: "xml_file",
      "wegame-file": "wegame_file",
      "wegame-json": "wegame_json",
      "wegame-share": "wegame_share",
      "poe-ninja-url": "poe_ninja_url",
      "poe-ninja-file": "poe_ninja_file",
      "poe-ninja-json": "poe_ninja_json",
      "bundle-file": "character_bundle",
      "share-code": "character_code",
      "share-code-file": "character_code",
    } as const;
    const provided = Object.entries(sources).flatMap(([flag, sourceType]) => {
      const value = flagString(args, flag);
      return value === undefined ? [] : [{ flag, sourceType, value }];
    });
    const [source] = provided;
    if (!source || provided.length !== 1)
      throw new UsageError(
        `请提供且仅提供 ${Object.keys(sources)
          .map((flag) => `--${flag}`)
          .join(" / ")} 之一`,
      );
    const alias = flagString(args, "alias");
    const { flag, sourceType, value } = source;
    const validated = validate(BuildImportInputSchema, {
      characterId: flagString(args, "character"),
      sourceType,
      payload:
        flag === "bundle-file" || flag === "share-code-file" ? await readTextFile(value) : value,
      alias,
    });
    if (!validated.ok) return validated.result;
    return service.buildImport(validated.data);
  }

  if (group === "build" && action === "save") {
    const file = flagString(args, "file");
    if (!file) throw new UsageError("缺少 --file");
    const payload: unknown = JSON.parse(await readTextFile(file));
    const validated = validate(BuildSaveInputSchema, payload);
    return validated.ok ? service.buildSave(validated.data) : validated.result;
  }

  if (group === "build" && action === "list") {
    return service.buildList();
  }

  if (group === "build" && action === "delete") {
    if (!flagBool(args, "confirm")) throw new UsageError("请确认删除角色后传入 --confirm");
    const validated = validate(BuildDeleteInputSchema, {
      buildId: flagString(args, "build"),
      confirm: true,
    });
    return validated.ok ? service.buildDelete(validated.data) : validated.result;
  }

  if (group === "build" && (action === "player" || action === "select")) {
    const buildId = flagString(args, "build");
    const clear = flagBool(args, "clear");
    if (clear === (buildId !== undefined))
      throw new UsageError("请提供 --build <buildId> 或 --clear");
    const validated = validate(BuildSelectInputSchema, {
      selection: action === "player" ? "player" : "active",
      buildId: clear ? null : buildId,
    });
    return validated.ok ? service.buildSelect(validated.data) : validated.result;
  }

  if (group === "build" && action === "export") {
    const full = flagBool(args, "full");
    const share = flagBool(args, "share");
    if (full && share) throw new UsageError("请在 --full 与 --share 中选择一种导出方式");
    const validated = validate(BuildExportInputSchema, {
      buildId: flagString(args, "build"),
      detail: share ? "share" : full ? "full" : "summary",
    });
    return validated.ok ? service.buildExport(validated.data) : validated.result;
  }

  if (group === "build" && action === "inspect") {
    const buildId = flagString(args, "build");
    if (buildId === undefined) throw new UsageError("缺少 --build <buildId>");
    const section = flagString(args, "section");
    const slot = flagString(args, "slot");
    const validated = validate(BuildInspectInputSchema, {
      buildId,
      ...(section !== undefined ? { section } : {}),
      ...(slot !== undefined ? { slot } : {}),
    });
    if (!validated.ok) return validated.result;
    return service.buildInspect(validated.data);
  }

  if (group === "clipboard" && action === "parse") {
    const text = flagString(args, "text");
    const file = flagString(args, "file");
    if ((text === undefined) === (file === undefined)) {
      throw new UsageError("请提供且仅提供 --text 或 --file 之一");
    }
    const rawText = text !== undefined ? text : await readTextFile(file ?? "");
    const validated = validate(ClipboardParseTextInputSchema, { rawText });
    if (!validated.ok) return validated.result;
    return service.clipboardParseText(validated.data);
  }

  if (group === "clipboard" && action === "read") {
    const validated = validate(ClipboardReadLatestInputSchema, {
      autoParse: !flagBool(args, "raw"),
    });
    if (!validated.ok) return validated.result;
    return service.clipboardReadLatest(validated.data);
  }

  if (group === "sim" && action === "calc") {
    const buildId = flagString(args, "build");
    if (buildId === undefined) throw new UsageError("缺少 --build <buildId>");
    const preset = flagString(args, "preset");
    const mainSkill = flagString(args, "main-skill");
    const draftFile = flagString(args, "draft-file");
    if (flagBool(args, "draft-file") && draftFile === undefined)
      throw new UsageError("缺少 --draft-file <JSON>");
    let draft = {};
    if (draftFile !== undefined) {
      const text = await readTextFile(draftFile);
      let payload: unknown;
      try {
        payload = JSON.parse(text);
      } catch {
        throw new UsageError("构筑草稿文件须包含合法 JSON");
      }
      const parsed = validate(
        SimCalcStatsInputSchema.pick({
          mainSkillOverride: true,
          nodesOverride: true,
          gearOverride: true,
          jewelsOverride: true,
          skillsOverride: true,
          weaponSetOverride: true,
        }).strict(),
        payload,
      );
      if (!parsed.ok) return parsed.result;
      draft = parsed.data;
    }
    const validated = validate(SimCalcStatsInputSchema, {
      ...draft,
      buildId,
      ...(preset !== undefined ? { preset } : {}),
      ...(mainSkill !== undefined ? { mainSkillOverride: mainSkill } : {}),
    });
    if (!validated.ok) return validated.result;
    return service.simCalcStats(validated.data);
  }

  if (group === "sim" && action === "diagnose-defense") {
    const buildId = flagString(args, "build");
    if (buildId === undefined) throw new UsageError("缺少 --build <buildId>");
    const mapFile = flagString(args, "map-file");
    const mapTextOrMods = mapFile !== undefined ? await readTextFile(mapFile) : undefined;
    const targetTier = intFlag(args, "tier");
    const validated = validate(SimDiagnoseDefenseInputSchema, {
      buildId,
      ...(mapTextOrMods !== undefined ? { mapTextOrMods } : {}),
      ...(targetTier !== undefined ? { targetTier } : {}),
    });
    if (!validated.ok) return validated.result;
    return service.simDiagnoseDefense(validated.data);
  }

  if (group === "sim" && action === "stat-weights") {
    const buildId = flagString(args, "build");
    if (buildId === undefined) throw new UsageError("缺少 --build <buildId>");
    const metric = flagString(args, "metric");
    const topN = intFlag(args, "top");
    const validated = validate(SimStatWeightsInputSchema, {
      buildId,
      ...(metric !== undefined ? { metric } : {}),
      ...(topN !== undefined ? { topN } : {}),
    });
    if (!validated.ok) return validated.result;
    return service.simStatWeights(validated.data);
  }

  if (group === "sim" && action === "diff-item") {
    const buildId = flagString(args, "build");
    if (buildId === undefined) throw new UsageError("缺少 --build <buildId>");
    const slot = flagString(args, "slot");
    if (slot === undefined) throw new UsageError("缺少 --slot <槽位>");
    const text = flagString(args, "text");
    const file = flagString(args, "file");
    if ((text === undefined) === (file === undefined)) {
      throw new UsageError("请提供且仅提供 --text 或 --file 之一");
    }
    const itemText = text !== undefined ? text : await readTextFile(file ?? "");
    const validated = validate(SimDiffItemInputSchema, { buildId, slot, itemText });
    if (!validated.ok) return validated.result;
    return service.simDiffItem(validated.data);
  }

  if (group === "sim" && action === "diff-tree") {
    const buildId = flagString(args, "build");
    if (buildId === undefined) throw new UsageError("缺少 --build <buildId>");
    const parseNodeIds = (raw: string | undefined, flag: string): number[] | undefined => {
      if (raw === undefined) return undefined;
      if (raw.trim().length === 0) return [];
      return raw.split(",").map((part) => {
        const value = Number(part.trim());
        if (!Number.isSafeInteger(value) || value <= 0) {
          throw new UsageError(`--${flag} 需要逗号分隔的正整数节点 ID，收到：${raw}`);
        }
        return value;
      });
    };
    const nodes = parseNodeIds(flagString(args, "nodes"), "nodes");
    const addNodes = parseNodeIds(flagString(args, "add"), "add");
    const removeNodes = parseNodeIds(flagString(args, "remove"), "remove");
    const preset = flagString(args, "preset");
    const validated = validate(SimDiffTreeInputSchema, {
      buildId,
      ...(nodes !== undefined ? { nodes } : {}),
      ...(addNodes !== undefined ? { addNodes } : {}),
      ...(removeNodes !== undefined ? { removeNodes } : {}),
      ...(preset !== undefined ? { preset } : {}),
    });
    if (!validated.ok) return validated.result;
    return service.simDiffTree(validated.data);
  }

  if (group === "item" && action === "share") {
    const code = flagString(args, "code");
    const path = flagString(args, "file");
    let item: unknown;
    if (path !== undefined) {
      const content = await readTextFile(path);
      try {
        item = JSON.parse(content);
      } catch {
        throw new UsageError("--file 需要合法的物品 JSON");
      }
    }
    const validated = validate(ItemShareInputSchema, {
      code,
      item,
      league: flagString(args, "league"),
      affixMinPercent: affixMinPercentFlag(args),
    });
    return validated.ok ? service.itemShare(validated.data) : validated.result;
  }

  if (group === "trade" && action === "item-link") {
    const affixesPath = flagString(args, "affixes-file");
    let affixes: unknown;
    if (affixesPath !== undefined) {
      const content = await readTextFile(affixesPath);
      try {
        affixes = JSON.parse(content);
      } catch {
        throw new UsageError("--affixes-file 需要合法的词缀 JSON");
      }
    }
    const validated = validate(TradeItemLinkInputSchema, {
      name: flagString(args, "name"),
      baseType: flagString(args, "base"),
      kind: flagString(args, "kind"),
      rarity: flagString(args, "rarity"),
      league: flagString(args, "league"),
      affixes,
      affixMinPercent: affixMinPercentFlag(args),
    });
    return validated.ok ? service.tradeItemLink(validated.data) : validated.result;
  }

  if (group === "trade" && (action === "query" || action === "rank")) {
    const buildId = flagString(args, "build");
    if (buildId === undefined) throw new UsageError("缺少 --build <buildId>");
    const slot = flagString(args, "slot");
    if (slot === undefined) throw new UsageError("缺少 --slot <槽位>");
    const league = flagString(args, "league");
    const realm = flagString(args, "realm");
    const maxPriceRaw = flagString(args, "max-price");
    let maxPriceDiv: number | undefined;
    if (maxPriceRaw !== undefined) {
      const value = Number(maxPriceRaw);
      if (!Number.isFinite(value))
        throw new UsageError(`--max-price 需要数字，收到：${maxPriceRaw}`);
      maxPriceDiv = value;
    }
    const topN = intFlag(args, "top");
    const shared = {
      buildId,
      slot,
      ...(league !== undefined ? { league } : {}),
      ...(realm !== undefined ? { realm } : {}),
      ...(maxPriceDiv !== undefined ? { maxPriceDiv } : {}),
      ...(topN !== undefined ? { topN } : {}),
    };
    if (action === "query") {
      const validated = validate(TradeBuildWeightedQueryInputSchema, shared);
      if (!validated.ok) return validated.result;
      return service.tradeBuildWeightedQuery(validated.data);
    }
    const exaltedRate = flagString(args, "exalted-per-divine");
    const chaosRate = flagString(args, "chaos-per-divine");
    const limit = intFlag(args, "limit");
    const preset = flagString(args, "preset");
    const validated = validate(TradeSearchAndRankInputSchema, {
      ...shared,
      ...(exaltedRate || chaosRate
        ? {
            currencyRates: {
              ...(exaltedRate ? { exaltedPerDivine: Number(exaltedRate) } : {}),
              ...(chaosRate ? { chaosPerDivine: Number(chaosRate) } : {}),
            },
          }
        : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(preset !== undefined ? { preset } : {}),
    });
    if (!validated.ok) return validated.result;
    return service.tradeSearchAndRank(validated.data);
  }

  throw new UsageError(`未知命令: ${args.positionals.join(" ") || "(空)"}`);
}

function formatHuman(result: CommandResult): string {
  if (!result.ok) {
    const error = result.error;
    const lines = [`✗ ${error?.code ?? "ERROR"}: ${error?.message ?? "未知错误"}`];
    if (error?.suggestedNextAction !== undefined) {
      lines.push(`  建议: ${error.suggestedNextAction}`);
    }
    return lines.join("\n");
  }
  const lines: string[] = [];
  if (result.hints !== undefined) {
    for (const hint of result.hints) lines.push(`ℹ ${hint}`);
  }
  lines.push(JSON.stringify(result.data, null, 2));
  return lines.join("\n");
}

export interface RunCliOptions {
  service?: Poe2CoreService;
  io?: CliIo;
}

export async function runCli(
  argv: readonly string[],
  options: RunCliOptions = {},
): Promise<number> {
  const io = options.io ?? defaultIo;
  // 必须在 parseArgs 之前探测：参数本身非法时也要保持 --json 的纯 JSON 契约。
  const jsonRequested = argv.some((token) => token === "--json" || token.startsWith("--json="));
  let args: ParsedArgs;
  try {
    args = parseArgs(argv);
  } catch (error) {
    if (error instanceof ArgParseError) {
      if (jsonRequested) {
        io.out(JSON.stringify(invalidInput(`参数错误: ${error.message}`), null, 2));
        return 1;
      }
      io.err(`参数错误: ${error.message}\n\n${USAGE}`);
      return 2;
    }
    throw error;
  }

  if (flagBool(args, "version")) {
    io.out(CLI_VERSION);
    return 0;
  }
  if (flagBool(args, "help")) {
    io.out(USAGE);
    return 0;
  }
  if (args.positionals.length === 0) {
    if (jsonRequested) {
      io.out(
        JSON.stringify(
          invalidInput("缺少命令，请指定 system/build/clipboard/sim/trade/agent"),
          null,
          2,
        ),
      );
      return 1;
    }
    io.out(USAGE);
    return 2;
  }

  const json = flagBool(args, "json");
  const ownsService = options.service === undefined;
  let service = options.service;

  let result: CommandResult;
  try {
    const [group, action] = args.positionals;
    if (group === "agent" && action === "activity-report") {
      result = await reportActivity(args);
    } else {
      service ??= createPoe2CoreService();
      result = await dispatch(args, service);
    }
  } catch (error) {
    if (error instanceof UsageError) {
      if (!jsonRequested) {
        io.err(`命令错误: ${error.message}\n\n${USAGE}`);
        return 2;
      }
      result = invalidInput(`命令错误: ${error.message}`);
    } else {
      result = errResult(
        {
          code: "INTERNAL_ERROR",
          message: error instanceof Error ? error.message : String(error),
          retryable: true,
          suggestedNextAction: ERROR_CATALOG.INTERNAL_ERROR.suggestedNextAction,
        },
        { source: "local_store", durationMs: 0 },
      );
    }
  } finally {
    if (ownsService) await service?.dispose();
  }

  if (json) {
    io.out(JSON.stringify(result, null, 2));
  } else {
    io.out(formatHuman(result));
  }
  return result.ok ? 0 : 1;
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      process.stderr.write(
        `致命错误: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
      );
      process.exitCode = 1;
    });
}
