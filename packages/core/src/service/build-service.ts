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
import { extractPoeNinjaCharacterJson } from "../parsers/poe-ninja/fetch-ninja.js";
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
  /** wegame_share 直连拉取（测试可注入 Mock，离线运行）。 */
  fetchShare?: (input: string) => Promise<{ text: string; shareCode: string; failures: string[] }>;
  /** poe_ninja_url 直连拉取（测试可注入 Mock，离线运行）。 */
  fetchNinja?: (input: string) => Promise<{ xml: string }>;
}

export interface BuildService {
  buildImport(input: BuildImportInput): Promise<ToolResult<BuildImportOutput>>;
  buildList(): Promise<ToolResult<BuildListOutput>>;
  buildInspect(input: BuildInspectInput): Promise<ToolResult<BuildInspectOutput>>;
}

type ImportSource = {
  kind: "pob_xml" | "wegame_json";
  text: string;
  /** wegame_share 拉取时部分接口失败的降级说明。 */
  warnings?: string[];
};

async function loadImportSource(
  input: BuildImportInput,
  fetchShare: BuildServiceDeps["fetchShare"],
  fetchNinja: BuildServiceDeps["fetchNinja"],
): Promise<ImportSource> {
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
        "pobb_url 需要联网拉取分享码，暂未开放；请改用 pob_code、xml_file、raw_xml、wegame_file 或 wegame_share",
      );
    case "wegame_share": {
      if (fetchShare === undefined) {
        throw new CoreError(
          "UNSUPPORTED_OPERATION",
          "当前运行环境未启用 WeGame 分享链接直连；请改用 wegame_file / wegame_json 或安装完整依赖后重试",
        );
      }
      const share = await fetchShare(input.payload);
      return {
        kind: "wegame_json",
        text: share.text,
        ...(share.failures.length > 0 ? { warnings: share.failures } : {}),
      };
    }
    case "poe_ninja_json": {
      const extracted = extractPoeNinjaCharacterJson(input.payload);
      return { kind: "pob_xml", text: decodePobCode(extracted.pobCode) };
    }
    case "poe_ninja_file": {
      let raw: string;
      try {
        raw = await readFile(input.payload, "utf8");
      } catch (error) {
        throw new PobParseError(
          `无法读取 poe.ninja 文件（${input.payload}）：${describeError(error)}`,
        );
      }
      const extracted = extractPoeNinjaCharacterJson(raw);
      return { kind: "pob_xml", text: decodePobCode(extracted.pobCode) };
    }
    case "poe_ninja_url": {
      if (fetchNinja === undefined) {
        throw new CoreError(
          "UNSUPPORTED_OPERATION",
          "当前运行环境未启用 poe.ninja 链接直连；请改用 pob_code、poe_ninja_file 或 poe_ninja_json",
        );
      }
      const fetched = await fetchNinja(input.payload);
      return { kind: "pob_xml", text: fetched.xml };
    }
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
    ...(parsed.officialPanel !== undefined ? { officialPanel: parsed.officialPanel } : {}),
  };
}

async function maybeRefreshPobDetail(store: BuildStore, detail: BuildDetail): Promise<BuildDetail> {
  const isPobBacked =
    detail.sourceType === "pob_code" ||
    detail.sourceType === "raw_xml" ||
    detail.sourceType.startsWith("poe_ninja_");
  if (!isPobBacked) return detail;
  const needsTreeRefresh = detail.tree.hashes === undefined;
  const needsPanelRefresh = detail.officialPanel === undefined;
  const needsGearRefresh = detail.gear.some(
    (g) =>
      (g.baseType !== null && /^Unique ID:/i.test(g.baseType)) ||
      (g.mods ?? []).some((m) => /^LevelReq:/i.test(m) || m.includes("{enchant}")),
  );
  if (!needsTreeRefresh && !needsGearRefresh && !needsPanelRefresh) return detail;
  const rawXml = await store.readRawXml(detail.buildId);
  if (rawXml === null || !rawXml.includes("<PathOfBuilding")) return detail;
  try {
    const parsed = parsePobXml(rawXml);
    const hasBetterTree = needsTreeRefresh && (parsed.tree.hashes?.length ?? 0) > 0;
    const hasBetterGear =
      needsGearRefresh && parsed.gear.length >= detail.gear.length && parsed.gear.length > 0;
    const hasBetterPanel = needsPanelRefresh && parsed.officialPanel !== undefined;
    if (!hasBetterTree && !hasBetterGear && !hasBetterPanel) return detail;
    const updated: BuildDetail = {
      ...detail,
      ...(hasBetterGear ? { gear: parsed.gear } : {}),
      ...(hasBetterTree ? { tree: parsed.tree } : {}),
      ...(hasBetterPanel ? { officialPanel: parsed.officialPanel, spirit: parsed.spirit } : {}),
    };
    await store.updateDetail(updated);
    return updated;
  } catch {
    return detail;
  }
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
          ...(gearSlot.icon !== undefined ? { icon: gearSlot.icon } : {}),
          ...(gearSlot.runic === true ? { runic: true } : {}),
          ...(gearSlot.foil === true ? { foil: true } : {}),
          ...(gearSlot.slotIndex !== undefined && gearSlot.slotIndex !== null
            ? { slotIndex: gearSlot.slotIndex }
            : {}),
          ...(gearSlot.socketedRunes !== undefined
            ? {
                socketedRunes: gearSlot.socketedRunes.map((rune) => ({
                  name: rune.name,
                  icon: rune.icon,
                  mods: [],
                })),
              }
            : {}),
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
  fetchShare,
  fetchNinja,
}: BuildServiceDeps): BuildService {
  const elapsed = (startedAt: number): number => now() - startedAt;

  return {
    async buildImport(input: BuildImportInput): Promise<ToolResult<BuildImportOutput>> {
      const startedAt = now();
      try {
        const source = await loadImportSource(input, fetchShare, fetchNinja);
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
                ...(input.sourceType === "wegame_share"
                  ? [
                      "数据经 WeGame 分享链接匿名拉取（零 Cookie），导入前已剥离 openid / role_id 等账号标识。",
                    ]
                  : []),
                ...(source.warnings ?? []).map(
                  (failure) => `分享接口部分失败（快照仍可用）：${failure}`,
                ),
              ]
            : [
                "已设为 activeBuild。后续用 build_inspect 按 section 读取详情，避免整包 XML 撑爆上下文。",
                ...(input.sourceType.startsWith("poe_ninja_")
                  ? [
                      "该构筑来自国际服 poe.ninja（通过 pathOfBuildingExport 解码为 PoB2 XML），装备与技能名称当前保持英文原文。",
                    ]
                  : []),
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
        const stored = await store.getDetail(input.buildId);
        if (stored === null) {
          throw new CoreError("BUILD_NOT_FOUND", `buildId ${input.buildId} 不存在`);
        }
        const detail = await maybeRefreshPobDetail(store, stored);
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
