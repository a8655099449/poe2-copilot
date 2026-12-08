import { readFile } from "node:fs/promises";
import type {
  BuildDetail,
  BuildImportInput,
  BuildImportOutput,
  BuildInspectInput,
  BuildInspectOutput,
  BuildListOutput,
  DefensePanel,
  GearSlot,
  ToolResult,
} from "@poe2-copilot/contracts";
import { okResult } from "@poe2-copilot/contracts";
import { CoreError, PobParseError } from "../errors.js";
import { type ParsedPobBuild, parsePobXml } from "../parsers/pob2/parse-pob2.js";
import { decodePobCode } from "../parsers/pob2/pob-code.js";
import { type ParsedWeGameBuild, parseWeGameSnapshot } from "../parsers/wegame/parse-wegame.js";
import type { BuildStore } from "../store/build-store.js";
import { assessOfficialPanel } from "./official-panel-check.js";
import { describeError, failureResult } from "./result.js";

const GEAR_LIST_LIMIT = 20;
const SKILL_GROUP_LIMIT = 30;

export interface BuildServiceDeps {
  store: BuildStore;
  now: () => number;
  /** 由 core-service 注入；未就绪时 undefined，defense 段返回 ENGINE_UNAVAILABLE。 */
  loadDefensePanel?: (buildId: string) => Promise<DefensePanel>;
}

export interface BuildService {
  buildImport(input: BuildImportInput): Promise<ToolResult<BuildImportOutput>>;
  buildList(): Promise<ToolResult<BuildListOutput>>;
  buildInspect(input: BuildInspectInput): Promise<ToolResult<BuildInspectOutput>>;
}

type ImportSource = { kind: "pob_xml"; text: string } | { kind: "wegame_json"; text: string };

async function loadImportSource(input: BuildImportInput): Promise<ImportSource> {
  switch (input.sourceType) {
    case "pob_code":
      return { kind: "pob_xml", text: decodePobCode(input.payload) };
    case "raw_xml":
      return { kind: "pob_xml", text: input.payload };
    case "xml_file": {
      try {
        return { kind: "pob_xml", text: await readFile(input.payload, "utf8") };
      } catch (error) {
        throw new PobParseError(
          `无法读取 PoB2 XML 文件（${input.payload}）：${describeError(error)}`,
        );
      }
    }
    case "wegame_json":
      return { kind: "wegame_json", text: input.payload };
    case "wegame_file": {
      try {
        return { kind: "wegame_json", text: await readFile(input.payload, "utf8") };
      } catch (error) {
        throw new PobParseError(
          `无法读取 WeGame 快照文件（${input.payload}）：${describeError(error)}`,
        );
      }
    }
    case "pobb_url":
      throw new CoreError(
        "UNSUPPORTED_OPERATION",
        "pobb_url 需要联网拉取分享码，暂未开放；请改用 pob_code、xml_file、raw_xml 或 wegame_file",
      );
  }
}

type AnyParsedBuild = ParsedPobBuild | ParsedWeGameBuild;

function toDetail(
  parsed: AnyParsedBuild,
): Omit<BuildDetail, "buildId" | "alias" | "sourceType" | "importedAt"> {
  return {
    characterName: parsed.characterName,
    className: parsed.className,
    ascendancy: parsed.ascendancy,
    level: parsed.level,
    mainSkill: parsed.mainSkill,
    gear: parsed.gear,
    skills: parsed.skills,
    tree: parsed.tree,
    spirit: parsed.spirit,
    config: parsed.config,
    ...("officialPanel" in parsed ? { officialPanel: parsed.officialPanel } : {}),
  };
}

interface GearInspection {
  gear: GearSlot[];
  truncated: boolean;
  totalCount: number;
  hints: string[];
}

function inspectGear(detail: BuildDetail, slot: string | undefined): GearInspection {
  const filtered =
    slot === undefined
      ? detail.gear
      : detail.gear.filter((gearSlot) => gearSlot.slot.toLowerCase() === slot.toLowerCase());
  const truncated = filtered.length > GEAR_LIST_LIMIT;
  const sliced = filtered.slice(0, GEAR_LIST_LIMIT);
  const gear: GearSlot[] =
    slot !== undefined
      ? sliced
      : sliced.map((gearSlot) => ({
          slot: gearSlot.slot,
          name: gearSlot.name,
          baseType: gearSlot.baseType,
          rarity: gearSlot.rarity,
          itemLevel: gearSlot.itemLevel,
          corrupted: gearSlot.corrupted,
        }));
  const hints: string[] = [];
  if (truncated) {
    hints.push(
      `装备共 ${filtered.length} 件，仅返回前 ${GEAR_LIST_LIMIT} 件；用 --slot 展开单槽位完整词缀。`,
    );
  }
  return { gear, truncated, totalCount: filtered.length, hints };
}

export function createBuildService({
  store,
  now,
  loadDefensePanel,
}: BuildServiceDeps): BuildService {
  const elapsed = (startedAt: number): number => now() - startedAt;

  return {
    async buildImport(input: BuildImportInput): Promise<ToolResult<BuildImportOutput>> {
      const startedAt = now();
      try {
        const source = await loadImportSource(input);
        const parsed =
          source.kind === "wegame_json"
            ? parseWeGameSnapshot(source.text)
            : parsePobXml(source.text);
        const summary = await store.save({
          alias: input.alias ?? null,
          sourceType: input.sourceType,
          importedAt: new Date(now()).toISOString(),
          detail: toDetail(parsed),
          rawXml: source.text,
        });
        const hints =
          source.kind === "wegame_json"
            ? [
                '已导入国服 WeGame 角色快照：build_inspect(section="defense") 可直接使用官方面板（不含一击线 Max Hit）；安装 Headless PoB2 并导入 XML 后可解锁精确模拟。',
              ]
            : [
                "已设为 activeBuild。后续用 build_inspect 按 section 读取详情，避免整包 XML 撑爆上下文。",
              ];
        return okResult(
          {
            build: summary,
            characterSummary: summary,
            gearCount: parsed.gear.length,
            skillGroupCount: parsed.skills.length,
          },
          { source: "static_parser", durationMs: elapsed(startedAt) },
          hints,
        );
      } catch (error) {
        return failureResult(error, "static_parser", elapsed(startedAt));
      }
    },

    async buildList(): Promise<ToolResult<BuildListOutput>> {
      const startedAt = now();
      try {
        const builds = await store.list();
        const activeBuildId = await store.getActiveBuildId();
        return okResult(
          { activeBuildId, totalCount: builds.length, builds },
          { source: "local_store", durationMs: elapsed(startedAt) },
        );
      } catch (error) {
        return failureResult(error, "local_store", elapsed(startedAt));
      }
    },

    async buildInspect(input: BuildInspectInput): Promise<ToolResult<BuildInspectOutput>> {
      const startedAt = now();
      try {
        const detail = await store.getDetail(input.buildId);
        if (detail === null) {
          throw new CoreError("BUILD_NOT_FOUND", `buildId ${input.buildId} 不存在`);
        }
        const base = { buildId: input.buildId, section: input.section };
        const meta = { source: "local_store" as const, durationMs: elapsed(startedAt) };
        switch (input.section) {
          case "summary": {
            const summary = {
              buildId: detail.buildId,
              alias: detail.alias,
              characterName: detail.characterName,
              className: detail.className,
              ascendancy: detail.ascendancy,
              level: detail.level,
              mainSkill: detail.mainSkill,
              sourceType: detail.sourceType,
              importedAt: detail.importedAt,
            };
            return okResult(
              {
                ...base,
                summary,
                ...(detail.officialPanel !== undefined
                  ? { officialPanel: detail.officialPanel }
                  : {}),
              },
              meta,
            );
          }
          case "gear": {
            const inspection = inspectGear(detail, input.slot);
            return okResult(
              { ...base, gear: inspection.gear },
              {
                ...meta,
                truncated: inspection.truncated,
                totalCount: inspection.totalCount,
              },
              inspection.hints,
            );
          }
          case "skills": {
            const truncated = detail.skills.length > SKILL_GROUP_LIMIT;
            return okResult(
              { ...base, skills: detail.skills.slice(0, SKILL_GROUP_LIMIT) },
              { ...meta, truncated, totalCount: detail.skills.length },
            );
          }
          case "tree":
            return okResult({ ...base, tree: detail.tree }, meta);
          case "spirit":
            return okResult({ ...base, spirit: detail.spirit }, meta, [
              detail.officialPanel !== undefined
                ? "精魂上限取自 WeGame GetPanelAttr；当前已消耗精魂官方快照未提供。"
                : "PoB2 XML 精魂 used/max 的精确解析依赖 PoB2 引擎，静态解析暂返回 null。",
            ]);
          case "defense": {
            if (detail.officialPanel !== undefined) {
              const assessment = assessOfficialPanel(detail.officialPanel);
              return okResult(
                {
                  ...base,
                  officialPanel: detail.officialPanel,
                  vulnerabilities: assessment.vulnerabilities,
                },
                {
                  source: "local_store",
                  durationMs: meta.durationMs,
                  ...(assessment.vulnerabilities.length > 0
                    ? { totalCount: assessment.vulnerabilities.length }
                    : {}),
                },
                assessment.hints,
              );
            }
            if (loadDefensePanel === undefined) {
              throw new CoreError(
                "ENGINE_UNAVAILABLE",
                "防御面板（抗性/护甲/一击线）必须由 Headless PoB2 精确计算，当前引擎未就绪",
              );
            }
            const defense = await loadDefensePanel(input.buildId);
            return okResult(
              { ...base, defense },
              { source: "pob_engine", durationMs: meta.durationMs },
            );
          }
        }
      } catch (error) {
        return failureResult(error, "local_store", elapsed(startedAt));
      }
    },
  };
}
