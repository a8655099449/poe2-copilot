#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import type { ToolResult } from "@poe2-copilot/contracts";
import {
  BuildImportInputSchema,
  BuildInspectInputSchema,
  ClipboardParseTextInputSchema,
  ClipboardReadLatestInputSchema,
  ERROR_CATALOG,
  errResult,
  SimCalcStatsInputSchema,
  SimDiagnoseDefenseInputSchema,
  SimDiffItemInputSchema,
  SimStatWeightsInputSchema,
} from "@poe2-copilot/contracts";
import { createPoe2CoreService, type Poe2CoreService } from "@poe2-copilot/core";
import type { z } from "zod";
import { ArgParseError, flagBool, flagString, type ParsedArgs, parseArgs } from "./args.js";

const CLI_VERSION = "0.1.0";

const USAGE = `poe2 - PoE2 Copilot Agent-First CLI (realm: cn)

用法:
  poe2 system status [--json]
  poe2 system doctor [--json]
  poe2 build import (--code <分享码> | --file <xml路径> | --wegame-file <快照json路径> | --wegame-json <快照json> | --wegame-share <分享链接或share_code> | --poe-ninja-url <角色页链接> | --poe-ninja-file <json或har路径> | --poe-ninja-json <角色json或har>) [--alias <名称>] [--json]
  poe2 build list [--json]
  poe2 build inspect --build <buildId> [--section summary|gear|skills|defense|spirit|tree] [--slot <槽位>] [--json]
  poe2 clipboard parse (--text <文本> | --file <文本路径>) [--json]
  poe2 clipboard read [--raw] [--json]
  poe2 sim calc --build <buildId> [--preset mapping|pinnacle_boss] [--json]
  poe2 sim diagnose-defense --build <buildId> [--map-file <路径>] [--tier 15] [--json]
  poe2 sim stat-weights --build <buildId> [--metric dps|ehp|balanced] [--top 10] [--json]
  poe2 sim diff-item --build <buildId> --slot <槽位> (--text <物品文本> | --file <路径>) [--json]

说明:
  所有命令支持 --json，输出纯 ToolResult<T> JSON，stdout 不混入任何日志。
  sim_* 需要 Headless PoB2 引擎（luajit + PoB2 数据目录），未就绪时返回 ENGINE_UNAVAILABLE。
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

function intFlag(args: ParsedArgs, name: string): number | undefined {
  const raw = flagString(args, name);
  if (raw === undefined) return undefined;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) throw new UsageError(`--${name} 需要整数，收到：${raw}`);
  return value;
}

async function dispatch(args: ParsedArgs, service: Poe2CoreService): Promise<CommandResult> {
  const [group, action] = args.positionals;
  if (group === "system" && action === "status") {
    return service.systemStatus();
  }

  if (group === "system" && action === "doctor") {
    return service.systemDoctor();
  }

  if (group === "build" && action === "import") {
    const code = flagString(args, "code");
    const file = flagString(args, "file");
    const wegameFile = flagString(args, "wegame-file");
    const wegameJson = flagString(args, "wegame-json");
    const wegameShare = flagString(args, "wegame-share");
    const poeNinjaUrl = flagString(args, "poe-ninja-url");
    const poeNinjaFile = flagString(args, "poe-ninja-file");
    const poeNinjaJson = flagString(args, "poe-ninja-json");
    const provided = [
      code,
      file,
      wegameFile,
      wegameJson,
      wegameShare,
      poeNinjaUrl,
      poeNinjaFile,
      poeNinjaJson,
    ].filter((value) => value !== undefined).length;
    if (provided !== 1) {
      throw new UsageError(
        "请提供且仅提供 --code / --file / --wegame-file / --wegame-json / --wegame-share / --poe-ninja-url / --poe-ninja-file / --poe-ninja-json 之一",
      );
    }
    const alias = flagString(args, "alias");
    const aliasPart = alias !== undefined ? { alias } : {};
    const input =
      code !== undefined
        ? { sourceType: "pob_code" as const, payload: code, ...aliasPart }
        : file !== undefined
          ? { sourceType: "xml_file" as const, payload: file, ...aliasPart }
          : wegameFile !== undefined
            ? { sourceType: "wegame_file" as const, payload: wegameFile, ...aliasPart }
            : wegameShare !== undefined
              ? { sourceType: "wegame_share" as const, payload: wegameShare, ...aliasPart }
              : poeNinjaUrl !== undefined
                ? { sourceType: "poe_ninja_url" as const, payload: poeNinjaUrl, ...aliasPart }
                : poeNinjaFile !== undefined
                  ? { sourceType: "poe_ninja_file" as const, payload: poeNinjaFile, ...aliasPart }
                  : poeNinjaJson !== undefined
                    ? { sourceType: "poe_ninja_json" as const, payload: poeNinjaJson, ...aliasPart }
                    : {
                        sourceType: "wegame_json" as const,
                        payload: wegameJson ?? "",
                        ...aliasPart,
                      };
    const validated = validate(BuildImportInputSchema, input);
    if (!validated.ok) return validated.result;
    return service.buildImport(validated.data);
  }

  if (group === "build" && action === "list") {
    return service.buildList();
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
    const validated = validate(SimCalcStatsInputSchema, {
      buildId,
      ...(preset !== undefined ? { preset } : {}),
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
      io.out(JSON.stringify(invalidInput("缺少命令，请指定 system/build/clipboard/sim"), null, 2));
      return 1;
    }
    io.out(USAGE);
    return 2;
  }

  const json = flagBool(args, "json");
  const service = options.service ?? createPoe2CoreService();

  let result: CommandResult;
  try {
    result = await dispatch(args, service);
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
