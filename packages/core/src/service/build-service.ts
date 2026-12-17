import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import type {
  BuildDeleteInput,
  BuildDeleteOutput,
  BuildDetail,
  BuildExportInput,
  BuildExportOutput,
  BuildImportInput,
  BuildImportOutput,
  BuildInspectInput,
  BuildInspectOutput,
  BuildListOutput,
  BuildSaveInput,
  BuildSaveOutput,
  BuildSelectInput,
  BuildSelectOutput,
  DefensePanel,
  GearSlot,
  ToolResult,
} from "@poe2-copilot/contracts";
import {
  CHARACTER_BUNDLE_FORMAT,
  CharacterBundleSchema,
  okResult,
  TradeItemLinkInputSchema,
} from "@poe2-copilot/contracts";
import { CoreError, PobParseError } from "../errors.js";
import {
  type ParsedPobBuild,
  POB_RING_REFLECTION_MOD_RE,
  parsePobXml,
  refreshPobGearDisplay,
} from "../parsers/pob2/parse-pob2.js";
import { decodePobCode } from "../parsers/pob2/pob-code.js";
import {
  extractPoeNinjaCharacterJson,
  type PoeNinjaFetchResult,
} from "../parsers/poe-ninja/fetch-ninja.js";
import { readNinjaFile } from "../parsers/poe-ninja/har.js";
import { type ParsedWeGameBuild, parseWeGameSnapshot } from "../parsers/wegame/parse-wegame.js";
import type { BuildStore } from "../store/build-store.js";
import { updateBuildXml } from "./build-xml.js";
import { encodeCharacterShare, unpackCharacterShare } from "./character-share.js";
import { assessOfficialPanel } from "./official-panel-check.js";
import { describeError, failureResult } from "./result.js";
import { analyzeDefense } from "./sim-defense.js";
import { loadBuildXml } from "./sim-shared.js";
import { wegameToPobXml } from "./wegame-pob-xml.js";

const GEAR_LIST_LIMIT = 20;
const SKILL_GROUP_LIMIT = 30;

export interface BuildServiceDeps {
  store: BuildStore;
  now: () => number;
  /** 由 core-service 注入；未就绪时 undefined，defense 段返回 ENGINE_UNAVAILABLE。 */
  loadDefensePanel?: (buildId: string) => Promise<{ defense: DefensePanel; hints: string[] }>;
  /** wegame_share 直连拉取（测试可注入 Mock，离线运行）。 */
  fetchShare?: (input: string) => Promise<{ text: string; shareCode: string; failures: string[] }>;
  /** poe_ninja_url 直连拉取（测试可注入 Mock，离线运行）。 */
  fetchNinja?: (input: string) => Promise<Pick<PoeNinjaFetchResult, "xml" | "characterName">>;
}

export interface BuildService {
  buildImport(input: BuildImportInput): Promise<ToolResult<BuildImportOutput>>;
  buildSave(input: BuildSaveInput): Promise<ToolResult<BuildSaveOutput>>;
  buildExport(input: BuildExportInput): Promise<ToolResult<BuildExportOutput>>;
  buildSelect(input: BuildSelectInput): Promise<ToolResult<BuildSelectOutput>>;
  buildDelete(input: BuildDeleteInput): Promise<ToolResult<BuildDeleteOutput>>;
  buildList(): Promise<ToolResult<BuildListOutput>>;
  buildInspect(input: BuildInspectInput): Promise<ToolResult<BuildInspectOutput>>;
}

type ImportSource = {
  kind: "pob_xml" | "wegame_json";
  text: string;
  characterName?: string | null;
  /** wegame_share 拉取时部分接口失败的降级说明。 */
  warnings?: string[];
};

async function loadImportSource(
  input: {
    sourceType: BuildDetail["sourceType"];
    payload: string;
    characterId: string | undefined;
  },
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
    case "poe_ninja_json":
    case "poe_ninja_file": {
      const raw =
        input.sourceType === "poe_ninja_file" ? await readNinjaFile(input.payload) : input.payload;
      const extracted = extractPoeNinjaCharacterJson(raw, input.characterId);
      return {
        kind: "pob_xml",
        text: decodePobCode(extracted.pobCode),
        characterName: extracted.characterName,
      };
    }
    case "poe_ninja_url": {
      if (fetchNinja === undefined) {
        throw new CoreError(
          "UNSUPPORTED_OPERATION",
          "当前运行环境未启用 poe.ninja 链接直连；请改用 pob_code、poe_ninja_file 或 poe_ninja_json",
        );
      }
      const fetched = await fetchNinja(input.payload);
      return { kind: "pob_xml", text: fetched.xml, characterName: fetched.characterName };
    }
  }
}

function readCharacterBundle(payload: string) {
  let data: unknown;
  try {
    data = JSON.parse(payload);
  } catch {
    throw new CoreError("INVALID_INPUT", "角色文件不是有效的 JSON");
  }
  const result = CharacterBundleSchema.safeParse(data);
  if (!result.success) throw new CoreError("INVALID_INPUT", "角色文件内容不完整，或版本暂不支持");
  const { activeWeaponSet } = parsePobXml(result.data.xml);
  const { character } = result.data;
  return {
    ...result.data,
    character: {
      ...character,
      gear: refreshPobGearDisplay(character.gear),
      activeWeaponSet,
    },
  };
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
    ...("activeWeaponSet" in parsed ? { activeWeaponSet: parsed.activeWeaponSet } : {}),
    skills: parsed.skills,
    tree: parsed.tree,
    spirit: parsed.spirit,
    config: parsed.config,
    ...(parsed.officialPanel !== undefined ? { officialPanel: parsed.officialPanel } : {}),
  };
}

async function maybeRefreshPobDetail(
  store: BuildStore,
  detail: BuildDetail,
  refreshSkills = false,
): Promise<BuildDetail> {
  if (detail.sourceType.startsWith("wegame_")) {
    if (!detail.userSaved) {
      const raw = await store.readRawXml(detail.buildId);
      return raw === null ? detail : { ...detail, ...parseWeGameSnapshot(raw) };
    }
    if (detail.activeWeaponSet !== undefined) return detail;
  }
  const isPobBacked =
    detail.sourceType === "pob_code" ||
    detail.sourceType === "raw_xml" ||
    detail.sourceType === "xml_file" ||
    detail.sourceType.startsWith("poe_ninja_") ||
    (detail.userSaved && detail.sourceType.startsWith("wegame_"));
  if (!isPobBacked) return detail;
  const displayDetail = { ...detail, gear: refreshPobGearDisplay(detail.gear) };
  const needsQuestRefresh = detail.tree.questStats === undefined;
  const needsWeaponSetRefresh = detail.activeWeaponSet === undefined;
  const needsWeaponSetTreeRefresh =
    detail.tree.weaponSet1Hashes === undefined &&
    detail.tree.weaponSet2Hashes === undefined &&
    detail.tree.specialisationCount === undefined;
  const needsTreeRefresh = !detail.userSaved && detail.tree.hashes === undefined;
  const needsPanelRefresh = !detail.userSaved && detail.officialPanel === undefined;
  const needsSkillRefresh =
    refreshSkills && detail.skills.some((group) => group.pobIndex === undefined);
  const needsGearRefresh =
    !detail.userSaved &&
    detail.gear.some(
      (g) =>
        g.rawText === undefined ||
        (g.baseType !== null && /^Unique ID:/i.test(g.baseType)) ||
        (g.mods ?? []).some((m) => /^LevelReq:/i.test(m) || m.includes("{enchant}")) ||
        (g.rarity === "unique" &&
          POB_RING_REFLECTION_MOD_RE.test(g.rawText) &&
          !(g.mods ?? g.explicitMods ?? []).some((mod) => POB_RING_REFLECTION_MOD_RE.test(mod))),
    );
  if (
    !needsQuestRefresh &&
    !needsWeaponSetRefresh &&
    !needsWeaponSetTreeRefresh &&
    !needsTreeRefresh &&
    !needsGearRefresh &&
    !needsPanelRefresh &&
    !needsSkillRefresh
  )
    return displayDetail;
  const rawXml = await store.readRawXml(detail.buildId);
  if (rawXml === null || !rawXml.includes("<PathOfBuilding")) return displayDetail;
  try {
    const parsed = parsePobXml(rawXml);
    const hasBetterTree = needsTreeRefresh && (parsed.tree.hashes?.length ?? 0) > 0;
    const hasBetterGear =
      needsGearRefresh && parsed.gear.length >= detail.gear.length && parsed.gear.length > 0;
    const hasBetterPanel = needsPanelRefresh && parsed.officialPanel !== undefined;
    const hasBetterSkills = needsSkillRefresh && parsed.skills.length > 0;
    const hasBetterWeaponSetTree =
      needsWeaponSetTreeRefresh &&
      ((parsed.tree.weaponSet1Hashes?.length ?? 0) > 0 ||
        (parsed.tree.weaponSet2Hashes?.length ?? 0) > 0);
    if (
      !needsQuestRefresh &&
      !needsWeaponSetRefresh &&
      !hasBetterWeaponSetTree &&
      !hasBetterTree &&
      !hasBetterGear &&
      !hasBetterPanel &&
      !hasBetterSkills
    )
      return displayDetail;
    const nextTree = hasBetterTree
      ? parsed.tree
      : {
          ...detail.tree,
          ...(needsQuestRefresh ? { questStats: parsed.tree.questStats ?? [] } : {}),
          ...(hasBetterWeaponSetTree
            ? {
                ...(parsed.tree.weaponSet1Hashes
                  ? { weaponSet1Hashes: parsed.tree.weaponSet1Hashes }
                  : {}),
                ...(parsed.tree.weaponSet2Hashes
                  ? { weaponSet2Hashes: parsed.tree.weaponSet2Hashes }
                  : {}),
                ...(parsed.tree.specialisationCount !== undefined
                  ? { specialisationCount: parsed.tree.specialisationCount }
                  : {}),
              }
            : {}),
        };
    const updated: BuildDetail = {
      ...displayDetail,
      ...(needsWeaponSetRefresh ? { activeWeaponSet: parsed.activeWeaponSet } : {}),
      ...(hasBetterGear ? { gear: parsed.gear } : {}),
      ...(hasBetterSkills ? { skills: parsed.skills, mainSkill: parsed.mainSkill } : {}),
      tree: nextTree,
      ...(hasBetterPanel ? { officialPanel: parsed.officialPanel, spirit: parsed.spirit } : {}),
    };
    if (!detail.userSaved) await store.updateDetail(updated);
    return updated;
  } catch {
    return displayDetail;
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
    slot === undefined || slot === "*"
      ? detail.gear
      : detail.gear.filter((gearSlot) => gearSlot.slot.toLowerCase() === slot.toLowerCase());
  const truncated = slot !== "*" && filtered.length > GEAR_LIST_LIMIT;
  const sliced = slot === "*" ? filtered : filtered.slice(0, GEAR_LIST_LIMIT);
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
        if (
          input.characterId &&
          input.sourceType !== "poe_ninja_file" &&
          input.sourceType !== "poe_ninja_json"
        )
          throw new CoreError("INVALID_INPUT", "characterId 仅适用于忍者网 HAR");
        if (input.sourceType === "character_bundle" || input.sourceType === "character_code") {
          const payload =
            input.sourceType === "character_code"
              ? unpackCharacterShare(input.payload)
              : input.payload;
          const { character, xml } = readCharacterBundle(payload);
          const build = await store.save({
            alias: input.alias ?? character.alias,
            sourceType: character.sourceType,
            importedAt: new Date(startedAt).toISOString(),
            detail: { ...character, userSaved: true },
            rawXml: xml,
          });
          return okResult(
            {
              build,
              characterSummary: build,
              gearCount: character.gear.length,
              skillGroupCount: character.skills.length,
            },
            { source: "local_store", durationMs: elapsed(startedAt) },
          );
        }
        const source = await loadImportSource(
          { sourceType: input.sourceType, payload: input.payload, characterId: input.characterId },
          fetchShare,
          fetchNinja,
        );
        const parsed =
          source.kind === "wegame_json"
            ? parseWeGameSnapshot(source.text)
            : parsePobXml(source.text);
        const summary = await store.save({
          alias: input.alias ?? null,
          sourceType: input.sourceType,
          importedAt: new Date(now()).toISOString(),
          detail: {
            ...toDetail(parsed),
            characterName: source.characterName ?? parsed.characterName,
          },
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

    async buildSave(input): Promise<ToolResult<BuildSaveOutput>> {
      const startedAt = now();
      try {
        const stored = await store.getDetail(input.buildId);
        if (!stored) throw new CoreError("BUILD_NOT_FOUND", `buildId ${input.buildId} 不存在`);
        const current = await maybeRefreshPobDetail(store, stored, input.skills !== undefined);
        const {
          xml,
          detail: engineDetail,
          engineWarnings,
        } = await loadBuildXml(store, input.buildId);
        const previousWeaponSet = current.activeWeaponSet ?? engineDetail.activeWeaponSet;
        const activeWeaponSet = input.activeWeaponSet ?? previousWeaponSet;
        const detail: BuildDetail = {
          ...current,
          userSaved: true,
          alias: input.alias === undefined ? current.alias : input.alias,
          gear: input.gear ?? current.gear,
          ...(activeWeaponSet !== undefined ? { activeWeaponSet } : {}),
          skills: input.skills ?? current.skills,
          mainSkill: input.skills
            ? input.skills.find(
                (group) =>
                  group.enabled &&
                  (group.mainSkill === current.mainSkill ||
                    group.gems.some((gem) => gem.enabled && gem.name === current.mainSkill)),
              )
              ? current.mainSkill
              : (input.skills.find((group) => group.enabled && group.mainSkill !== null)
                  ?.mainSkill ?? null)
            : current.mainSkill,
          backpack: input.backpack ?? current.backpack ?? [],
          tree: {
            ...current.tree,
            ...(input.treeHashes !== undefined
              ? { hashes: input.treeHashes, allocatedNodeCount: input.treeHashes.length }
              : {}),
            ...(input.treeJewels !== undefined
              ? { jewels: input.treeJewels, jewelCount: input.treeJewels.length }
              : {}),
          },
        };
        if (
          !isDeepStrictEqual(current.gear, detail.gear) ||
          !isDeepStrictEqual(current.skills, detail.skills) ||
          previousWeaponSet !== activeWeaponSet ||
          !isDeepStrictEqual(current.tree.hashes ?? [], detail.tree.hashes ?? []) ||
          !isDeepStrictEqual(current.tree.jewels ?? [], detail.tree.jewels ?? [])
        ) {
          delete detail.officialPanel;
          detail.spirit = { used: null, max: null };
        }
        const warnings = [...engineWarnings];
        const updated = updateBuildXml(xml, current, detail, input, warnings);
        detail.xmlWarnings = [...new Set(warnings)];
        const build =
          input.mode === "save_as"
            ? await store.save({
                alias: detail.alias,
                sourceType: detail.sourceType,
                importedAt: new Date(now()).toISOString(),
                detail,
                rawXml: updated,
              })
            : await store.overwrite(detail, updated);
        return okResult(
          { build },
          { source: "local_store", durationMs: elapsed(startedAt) },
          detail.xmlWarnings.slice(0, 5),
        );
      } catch (error) {
        return failureResult(error, "local_store", elapsed(startedAt));
      }
    },

    async buildExport(input): Promise<ToolResult<BuildExportOutput>> {
      const startedAt = now();
      try {
        const snapshot = await store.readSnapshot(
          input.buildId,
          input.detail === "full" || input.detail === "share",
        );
        if (!snapshot) throw new CoreError("BUILD_NOT_FOUND", `buildId ${input.buildId} 不存在`);
        const { build, detail, raw } = snapshot;
        const meta = { source: "local_store" as const, durationMs: elapsed(startedAt) };
        if (detail === null || raw === null) {
          return okResult({ build }, { ...meta, truncated: true }, [
            "传入 detail=full 可导出角色文件，传入 detail=share 可生成角色分享码。",
          ]);
        }

        const fromSnapshot = detail.sourceType.startsWith("wegame_") && !detail.userSaved;
        const current = fromSnapshot ? { ...detail, ...parseWeGameSnapshot(raw) } : detail;
        const converted = fromSnapshot ? wegameToPobXml(current) : null;
        const bundle = CharacterBundleSchema.safeParse({
          format: CHARACTER_BUNDLE_FORMAT,
          version: 1,
          character: { ...current, xmlWarnings: converted?.warnings ?? current.xmlWarnings },
          xml: converted?.xml ?? raw,
        });
        if (!bundle.success) throw new CoreError("STORE_IO_ERROR", "角色数据格式无法导出");
        const data =
          input.detail === "share"
            ? { build, shareCode: encodeCharacterShare(bundle.data) }
            : { build, bundle: bundle.data };
        return okResult(data, { ...meta, durationMs: elapsed(startedAt) });
      } catch (error) {
        return failureResult(error, "local_store", elapsed(startedAt));
      }
    },

    async buildSelect({ buildId, selection }): Promise<ToolResult<BuildSelectOutput>> {
      const startedAt = now();
      try {
        const field = selection === "active" ? "activeBuildId" : "playerBuildId";
        if (!(await store.selectBuild(field, buildId)))
          throw new CoreError("BUILD_NOT_FOUND", `buildId ${buildId} 不存在`);
        return okResult(
          { selection, buildId },
          { source: "local_store", durationMs: elapsed(startedAt) },
        );
      } catch (error) {
        return failureResult(error, "local_store", elapsed(startedAt));
      }
    },

    async buildList(): Promise<ToolResult<BuildListOutput>> {
      const startedAt = now();
      try {
        const roster = await store.getRoster();
        return okResult(
          { ...roster, totalCount: roster.builds.length },
          { source: "local_store", durationMs: elapsed(startedAt) },
        );
      } catch (error) {
        return failureResult(error, "local_store", elapsed(startedAt));
      }
    },

    async buildDelete(input): Promise<ToolResult<BuildDeleteOutput>> {
      const startedAt = now();
      try {
        if (input.confirm !== true) throw new CoreError("INVALID_INPUT", "请确认删除角色");
        const result = await store.deleteBuild(input.buildId);
        if (!result) throw new CoreError("BUILD_NOT_FOUND", `buildId ${input.buildId} 不存在`);
        return okResult(
          result.deleted,
          { source: "local_store", durationMs: elapsed(startedAt) },
          result.filesRemoved ? [] : ["角色已从列表移除，磁盘上的存档文件可能仍保留。"],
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
        const detail = await maybeRefreshPobDetail(
          store,
          stored,
          input.section === "skills" || input.section === "summary",
        );
        const base = { buildId: input.buildId, section: input.section };
        const meta = { source: "local_store" as const, durationMs: elapsed(startedAt) };
        switch (input.section) {
          case "summary": {
            let activeWeaponSet = detail.activeWeaponSet;
            if (
              activeWeaponSet === undefined &&
              detail.sourceType.startsWith("wegame_") &&
              !detail.userSaved
            ) {
              try {
                activeWeaponSet = wegameToPobXml(detail).activeWeaponSet;
              } catch (error) {
                if (!(error instanceof CoreError)) throw error;
              }
            }
            const cnLeague =
              detail.sourceType.startsWith("wegame_") && detail.config.league !== undefined
                ? TradeItemLinkInputSchema.shape.league.safeParse(detail.config.league)
                : null;
            const progressPhrase =
              detail.config.progressPhrase !== undefined ? detail.config.progressPhrase.trim() : "";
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
                ...(activeWeaponSet !== undefined ? { activeWeaponSet } : {}),
                ...(cnLeague?.success ? { cnLeague: cnLeague.data } : {}),
                ...(progressPhrase.length > 0 ? { progressPhrase } : {}),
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
            const truncated = input.slot !== "*" && detail.skills.length > SKILL_GROUP_LIMIT;
            return okResult(
              {
                ...base,
                skills: truncated ? detail.skills.slice(0, SKILL_GROUP_LIMIT) : detail.skills,
              },
              { ...meta, truncated, totalCount: detail.skills.length },
            );
          }
          case "backpack":
            return okResult({ ...base, backpack: detail.backpack ?? [] }, meta);
          case "tree":
            return okResult({ ...base, tree: detail.tree }, meta);
          case "spirit":
            return okResult({ ...base, spirit: detail.spirit }, meta, [
              detail.officialPanel !== undefined
                ? "精魂上限取自角色快照官方面板；当前已消耗精魂官方快照未提供。"
                : "PoB2 XML 精魂 used/max 的精确解析依赖 PoB2 引擎，静态解析暂返回 null。",
            ]);
          case "defense": {
            if (loadDefensePanel !== undefined) {
              try {
                const { defense, hints } = await loadDefensePanel(input.buildId);
                const analysis = analyzeDefense({
                  baseline: defense,
                  withMapMods: null,
                  dangerTags: [],
                  targetTier: 15,
                });
                return okResult(
                  {
                    ...base,
                    defense,
                    vulnerabilities: analysis.vulnerabilities,
                    ...(detail.officialPanel ? { officialPanel: detail.officialPanel } : {}),
                  },
                  { source: "pob_engine", durationMs: elapsed(startedAt) },
                  hints,
                );
              } catch (error) {
                if (detail.officialPanel === undefined) throw error;
              }
            }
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
                [...assessment.hints, "PoB2 防御面板未就绪，当前为导入静态面板，不含 EHP/一击线。"],
              );
            }
            if (loadDefensePanel === undefined) {
              throw new CoreError(
                "ENGINE_UNAVAILABLE",
                "防御面板（抗性/护甲/一击线）必须由 Headless PoB2 精确计算，当前引擎未就绪",
              );
            }
            throw new CoreError("ENGINE_UNAVAILABLE", "PoB2 防御面板不可用");
          }
        }
      } catch (error) {
        return failureResult(error, "local_store", elapsed(startedAt));
      }
    },
  };
}
