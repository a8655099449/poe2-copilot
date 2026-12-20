import type {
  DefensePanel,
  SimCalcStatsInput,
  SimCalcStatsOutput,
  SimDiagnoseDefenseInput,
  SimDiagnoseDefenseOutput,
  SimDiffItemInput,
  SimDiffItemOutput,
  SimDiffTreeInput,
  SimDiffTreeOutput,
  SimStatWeightsInput,
  SimStatWeightsOutput,
  SimTreeSnapshot,
  SystemDoctorOutput,
  ToolResult,
} from "@poe2-copilot/contracts";
import { errResult, okResult } from "@poe2-copilot/contracts";
import type {
  CalcStatsResult,
  PobEngineAdapter,
  PobEngineStatus,
  PobRuntimeDetection,
} from "@poe2-copilot/pob-bridge";
import { CoreError } from "../errors.js";
import { parseCnClipboardText } from "../parsers/cn-clipboard/parse-clipboard.js";
import type { BuildStore } from "../store/build-store.js";
import { updateBuildXml } from "./build-xml.js";
import { looksLikeCnClipboardText, parsedItemToPobText } from "./item-text.js";
import { buildToolError } from "./result.js";
import { buildSimCoverage, type SimCoverageCandidateItem } from "./sim-coverage.js";
import { analyzeDefense, parseMapModInput } from "./sim-defense.js";
import { createSystemDoctor } from "./sim-doctor.js";
import {
  callEngine,
  diffOrNull,
  engineMeta,
  extractTreeNodes,
  loadBuildXml,
  overrideTreeNodes,
  pctDelta,
  toDefensePanel,
} from "./sim-shared.js";
import { loadWegameDicts, resolveGem } from "./wegame-dict.js";
import { parsedJewelToPobText } from "./wegame-pob-xml.js";

export interface SimServiceDeps {
  store: BuildStore;
  engine: PobEngineAdapter | null;
  now: () => number;
  detectRuntime?: () => PobRuntimeDetection;
}

export interface SimService {
  simCalcStats(input: SimCalcStatsInput): Promise<ToolResult<SimCalcStatsOutput>>;
  simDiagnoseDefense(input: SimDiagnoseDefenseInput): Promise<ToolResult<SimDiagnoseDefenseOutput>>;
  simStatWeights(input: SimStatWeightsInput): Promise<ToolResult<SimStatWeightsOutput>>;
  simDiffItem(input: SimDiffItemInput): Promise<ToolResult<SimDiffItemOutput>>;
  simDiffTree(input: SimDiffTreeInput): Promise<ToolResult<SimDiffTreeOutput>>;
  systemDoctor(): Promise<ToolResult<SystemDoctorOutput>>;
  /** 供 build_inspect(section="defense") 复用；未就绪时抛 ENGINE_UNAVAILABLE。 */
  loadDefensePanel(buildId: string): Promise<{ defense: DefensePanel; hints: string[] }>;
}

export function createSimService(deps: SimServiceDeps): SimService {
  const { store, engine, now } = deps;
  const elapsed = (startedAt: number): number => now() - startedAt;

  const statusOf = async (): Promise<PobEngineStatus | null> =>
    engine === null ? null : await engine.getStatus();

  const failure = (error: unknown, startedAt: number): ToolResult<never> =>
    errResult(
      buildToolError(
        error instanceof CoreError ? error.code : "INTERNAL_ERROR",
        error instanceof Error ? error.message : String(error),
      ),
      { source: "pob_engine", durationMs: elapsed(startedAt) },
    );

  const systemDoctor = createSystemDoctor({
    engine,
    now,
    ...(deps.detectRuntime !== undefined ? { detectRuntime: deps.detectRuntime } : {}),
  });

  return {
    async simCalcStats(input: SimCalcStatsInput): Promise<ToolResult<SimCalcStatsOutput>> {
      const startedAt = now();
      try {
        const rawMainSkillOverride = input.mainSkillOverride?.trim();
        const resolvedMainSkillOverride =
          rawMainSkillOverride !== undefined && rawMainSkillOverride.length > 0
            ? (resolveGem(loadWegameDicts(), rawMainSkillOverride, {
                support: false,
                icon: null,
                gemSkillIcon: null,
              })?.name ?? rawMainSkillOverride)
            : undefined;
        const { xml, detail, hints, engineWarnings } = await loadBuildXml(
          store,
          input.buildId,
          rawMainSkillOverride !== undefined
            ? { mainSkillOverride: rawMainSkillOverride }
            : undefined,
        );
        const { gearOverride, jewelsOverride, nodesOverride, skillsOverride, weaponSetOverride } =
          input;
        const warnings = [...engineWarnings];
        const gear = gearOverride?.map((item) => ({ ...item }));
        const effectiveDetail = {
          ...detail,
          gear: gear ?? detail.gear,
          skills: skillsOverride ?? detail.skills,
          tree:
            jewelsOverride === undefined ? detail.tree : { ...detail.tree, jewels: jewelsOverride },
        };
        const withItems = updateBuildXml(
          xml,
          detail,
          effectiveDetail,
          {
            gear,
            treeJewels: jewelsOverride,
            skills: skillsOverride,
            activeWeaponSet: weaponSetOverride,
          },
          warnings,
        );
        const panel = await callEngine(engine, (active) =>
          active.calcStats({
            buildXml:
              nodesOverride === undefined ? withItems : overrideTreeNodes(withItems, nodesOverride),
            preset: input.preset,
            ...(input.mapMods !== undefined ? { mapMods: input.mapMods } : {}),
            ...(resolvedMainSkillOverride !== undefined
              ? { mainSkillOverride: resolvedMainSkillOverride }
              : {}),
          }),
        );
        const mergedWarnings = [...new Set([...warnings, ...(panel.engineWarnings ?? [])])];
        const coverage = buildSimCoverage({
          detail: effectiveDetail,
          panel,
          warnings: mergedWarnings,
        });
        const status = await statusOf();
        return okResult(
          {
            buildId: input.buildId,
            preset: input.preset,
            fullDps: panel.fullDps,
            ...(panel.weaponSetUsed !== undefined ? { weaponSetUsed: panel.weaponSetUsed } : {}),
            ...(panel.characterStats ? { characterStats: panel.characterStats } : {}),
            ...(panel.combatDetails ? { combatDetails: panel.combatDetails } : {}),
            engineWarnings: mergedWarnings,
            coverage,
            ...toDefensePanel(panel),
          },
          engineMeta(status, elapsed(startedAt)),
          [
            ...(input.mapMods !== undefined && input.mapMods.length > 0
              ? [`已叠加 ${input.mapMods.length} 条假设地图词缀，未污染已保存基准 Build。`]
              : []),
            ...(!coverage.dpsReliable &&
            (coverage.unmodeledSkills.length > 0 || coverage.unmodeledItems.length > 0)
              ? [
                  `当前构筑包含 ${coverage.unmodeledSkills.length + coverage.unmodeledItems.length} 项 PoB2 暂未完整建模的 1.0 技能/暗金联动机制（详见 coverage），面板仅反映已建模基础直伤/防御。`,
                ]
              : []),
            ...hints,
            ...(nodesOverride !== undefined ||
            gearOverride !== undefined ||
            jewelsOverride !== undefined ||
            skillsOverride !== undefined ||
            weaponSetOverride !== undefined ||
            rawMainSkillOverride !== undefined
              ? ["已按临时构筑草稿重新计算，已保存构筑保持原样。"]
              : []),
          ],
        );
      } catch (error) {
        return failure(error, startedAt);
      }
    },

    async simDiagnoseDefense(
      input: SimDiagnoseDefenseInput,
    ): Promise<ToolResult<SimDiagnoseDefenseOutput>> {
      const startedAt = now();
      try {
        const { xml, hints, engineWarnings } = await loadBuildXml(store, input.buildId);
        const mapInfo = parseMapModInput(input.mapTextOrMods);
        const baseline = await callEngine(engine, (active) =>
          active.calcStats({ buildXml: xml, preset: "mapping" }),
        );
        const withMapMods =
          mapInfo.mods.length > 0
            ? await callEngine(engine, (active) =>
                active.calcStats({
                  buildXml: xml,
                  preset: "mapping",
                  mapMods: mapInfo.mods,
                }),
              )
            : null;
        const analysis = analyzeDefense({
          baseline: toDefensePanel(baseline),
          withMapMods: withMapMods === null ? null : toDefensePanel(withMapMods),
          dangerTags: mapInfo.dangerTags,
          targetTier: input.targetTier,
        });
        const status = await statusOf();
        return okResult(
          {
            buildId: input.buildId,
            targetTier: input.targetTier,
            riskLevel: analysis.riskLevel,
            vulnerabilities: analysis.vulnerabilities,
            baseline: toDefensePanel(baseline),
            withMapMods: withMapMods === null ? null : toDefensePanel(withMapMods),
            waystoneDangerTags: [...mapInfo.dangerTags],
            waystoneDangerScore: mapInfo.dangerScore,
            mapMods: [...mapInfo.mods],
          },
          engineMeta(status, elapsed(startedAt)),
          [
            `风险等级 ${analysis.riskLevel}，共 ${analysis.vulnerabilities.length} 项防御短板；换界石静态恐怖指数 dangerScore=${mapInfo.dangerScore}。`,
            ...hints,
            ...engineWarnings,
            ...(baseline.engineWarnings ?? []),
          ],
        );
      } catch (error) {
        return failure(error, startedAt);
      }
    },

    async simStatWeights(input: SimStatWeightsInput): Promise<ToolResult<SimStatWeightsOutput>> {
      const startedAt = now();
      try {
        const { xml, hints, engineWarnings } = await loadBuildXml(store, input.buildId);
        const result = await callEngine(engine, (active) =>
          active.calcStatWeights({ buildXml: xml, metric: input.metric }),
        );
        const status = await statusOf();
        const weights = result.weights.slice(0, input.topN);
        return okResult(
          {
            buildId: input.buildId,
            metric: input.metric,
            baseline: result.baseline,
            weights,
            engineWarnings: [...new Set([...engineWarnings, ...(result.engineWarnings ?? [])])],
            totalCount: result.weights.length,
          },
          {
            ...engineMeta(status, elapsed(startedAt)),
            ...(weights.length < result.weights.length
              ? { truncated: true, totalCount: result.weights.length }
              : {}),
          },
          [
            ...(weights.length < result.weights.length
              ? [
                  `共 ${result.weights.length} 条词缀权重，已按 topN=${input.topN} 裁剪；提高 --top 可展开更多。`,
                ]
              : []),
            ...hints,
          ],
        );
      } catch (error) {
        return failure(error, startedAt);
      }
    },

    async simDiffItem(input: SimDiffItemInput): Promise<ToolResult<SimDiffItemOutput>> {
      const startedAt = now();
      try {
        const { xml, detail, hints, engineWarnings } = await loadBuildXml(store, input.buildId);
        const candidateWarnings: string[] = [];
        const extraCandidateItems: SimCoverageCandidateItem[] = [];
        const jewelId = /^(?:Jewel|插槽)\s+(\d+)$/.exec(input.slot.trim())?.[1];
        const slot = jewelId === undefined ? input.slot : `Jewel ${Number(jewelId)}`;
        const convert = (item: Parameters<typeof parsedItemToPobText>[0]) =>
          jewelId === undefined ? parsedItemToPobText(item, slot) : parsedJewelToPobText(item);
        let itemText: string;
        if (input.item !== undefined) {
          extraCandidateItems.push({
            name: input.item.name,
            baseType: input.item.baseType,
            rawText: input.item.rawText,
          });
          const built = convert(input.item);
          candidateWarnings.push(...built.warnings);
          itemText = built.text;
        } else if (input.itemText !== undefined) {
          if (looksLikeCnClipboardText(input.itemText)) {
            const parsedCandidate = parseCnClipboardText(input.itemText);
            extraCandidateItems.push({
              name: parsedCandidate.name,
              baseType: parsedCandidate.baseType,
              rawText: input.itemText,
            });
            const built = convert(parsedCandidate);
            candidateWarnings.push(...built.warnings);
            itemText = built.text;
          } else {
            extraCandidateItems.push({ rawText: input.itemText });
            itemText = input.itemText;
          }
        } else {
          throw new CoreError("INVALID_INPUT", "diff_item 需要 itemText 或 item 之一");
        }
        if (itemText.length === 0) {
          throw new CoreError(
            "INVALID_INPUT",
            candidateWarnings.at(-1) ?? "候选物品无法转换为 PoB2 物品文本",
          );
        }
        const result = await callEngine(engine, (active) =>
          active.diffItem({
            buildXml: xml,
            slot,
            itemText,
            preset: input.preset,
          }),
        );
        const status = await statusOf();
        const { baseline, candidate } = result;
        const mergedWarnings = [
          ...new Set([
            ...engineWarnings,
            ...candidateWarnings,
            ...(baseline.engineWarnings ?? []),
            ...(candidate.engineWarnings ?? []),
          ]),
        ];
        const coverage = buildSimCoverage({
          detail,
          panel: candidate,
          warnings: mergedWarnings,
          extraItems: extraCandidateItems,
        });
        return okResult(
          {
            buildId: input.buildId,
            slot: input.slot,
            preset: input.preset,
            dpsDeltaPct: pctDelta(baseline.fullDps, candidate.fullDps),
            ehpDeltaPct: pctDelta(baseline.ehp, candidate.ehp),
            maxHitDelta: {
              phys: diffOrNull(baseline.maxHit.phys, candidate.maxHit.phys),
              fire: diffOrNull(baseline.maxHit.fire, candidate.maxHit.fire),
              cold: diffOrNull(baseline.maxHit.cold, candidate.maxHit.cold),
              lightning: diffOrNull(baseline.maxHit.lightning, candidate.maxHit.lightning),
              chaos: diffOrNull(baseline.maxHit.chaos, candidate.maxHit.chaos),
            },
            resistDelta: {
              fire: diffOrNull(baseline.resists.fire, candidate.resists.fire),
              cold: diffOrNull(baseline.resists.cold, candidate.resists.cold),
              lightning: diffOrNull(baseline.resists.lightning, candidate.resists.lightning),
              chaos: diffOrNull(baseline.resists.chaos, candidate.resists.chaos),
            },
            attributeShortfalls: result.attributeShortfalls,
            spiritDelta: diffOrNull(baseline.spirit.used, candidate.spirit.used),
            requirementBroken: result.requirementBroken,
            engineWarnings: mergedWarnings,
            coverage,
          },
          engineMeta(status, elapsed(startedAt)),
          [
            result.requirementBroken
              ? "换装后存在属性/精魂缺口，禁止只看 DPS 涨幅直接推荐。"
              : "换装后属性与精魂需求均满足。",
            "假设性对比在引擎临时副本内完成，未污染已保存基准 Build。",
            ...candidateWarnings,
            ...hints,
          ],
        );
      } catch (error) {
        return failure(error, startedAt);
      }
    },

    async simDiffTree(input: SimDiffTreeInput): Promise<ToolResult<SimDiffTreeOutput>> {
      const startedAt = now();
      try {
        if (
          input.nodes === undefined &&
          input.addNodes === undefined &&
          input.removeNodes === undefined
        ) {
          throw new CoreError(
            "INVALID_INPUT",
            "sim_diff_tree 至少需要提供 nodes、addNodes 或 removeNodes 之一",
          );
        }
        const { xml, hints, engineWarnings } = await loadBuildXml(store, input.buildId);
        const baselineNodes = extractTreeNodes(xml);
        const baselineSet = new Set(baselineNodes);
        const finalNodes = (() => {
          if (input.nodes !== undefined) return [...new Set(input.nodes)];
          const next = new Set(baselineNodes);
          for (const id of input.removeNodes ?? []) next.delete(id);
          for (const id of input.addNodes ?? []) next.add(id);
          return [...next];
        })();
        const finalSet = new Set(finalNodes);
        const addedNodes = finalNodes.filter((id) => !baselineSet.has(id));
        const removedNodes = baselineNodes.filter((id) => !finalSet.has(id));
        const mapArgs = input.mapMods !== undefined ? { mapMods: input.mapMods } : {};

        const baselinePanel = await callEngine(engine, (active) =>
          active.calcStats({ buildXml: xml, preset: input.preset, ...mapArgs }),
        );
        const candidatePanel =
          addedNodes.length === 0 && removedNodes.length === 0
            ? baselinePanel
            : await callEngine(engine, (active) =>
                active.calcStats({
                  buildXml: overrideTreeNodes(xml, finalNodes),
                  preset: input.preset,
                  ...mapArgs,
                }),
              );
        const status = await statusOf();
        const toSnapshot = (panel: CalcStatsResult): SimTreeSnapshot => ({
          fullDps: panel.fullDps,
          ehp: panel.ehp,
          life: panel.characterStats?.life ?? null,
          energyShield: panel.characterStats?.energyShield ?? null,
          mana: panel.characterStats?.mana ?? null,
          spirit: panel.spirit,
          resists: panel.resists,
          maxHit: panel.maxHit,
          ...(panel.characterStats !== undefined ? { characterStats: panel.characterStats } : {}),
        });
        return okResult(
          {
            buildId: input.buildId,
            preset: input.preset,
            baselineNodeCount: baselineNodes.length,
            candidateNodeCount: finalNodes.length,
            netNodeDelta: finalNodes.length - baselineNodes.length,
            addedNodes,
            removedNodes,
            finalNodes,
            dpsDeltaPct: pctDelta(baselinePanel.fullDps, candidatePanel.fullDps),
            ehpDeltaPct: pctDelta(baselinePanel.ehp, candidatePanel.ehp),
            lifeDelta: diffOrNull(
              baselinePanel.characterStats?.life ?? null,
              candidatePanel.characterStats?.life ?? null,
            ),
            energyShieldDelta: diffOrNull(
              baselinePanel.characterStats?.energyShield ?? null,
              candidatePanel.characterStats?.energyShield ?? null,
            ),
            manaDelta: diffOrNull(
              baselinePanel.characterStats?.mana ?? null,
              candidatePanel.characterStats?.mana ?? null,
            ),
            spiritDelta: diffOrNull(baselinePanel.spirit.max, candidatePanel.spirit.max),
            maxHitDelta: {
              phys: diffOrNull(baselinePanel.maxHit.phys, candidatePanel.maxHit.phys),
              fire: diffOrNull(baselinePanel.maxHit.fire, candidatePanel.maxHit.fire),
              cold: diffOrNull(baselinePanel.maxHit.cold, candidatePanel.maxHit.cold),
              lightning: diffOrNull(
                baselinePanel.maxHit.lightning,
                candidatePanel.maxHit.lightning,
              ),
              chaos: diffOrNull(baselinePanel.maxHit.chaos, candidatePanel.maxHit.chaos),
            },
            resistDelta: {
              fire: diffOrNull(baselinePanel.resists.fire, candidatePanel.resists.fire),
              cold: diffOrNull(baselinePanel.resists.cold, candidatePanel.resists.cold),
              lightning: diffOrNull(
                baselinePanel.resists.lightning,
                candidatePanel.resists.lightning,
              ),
              chaos: diffOrNull(baselinePanel.resists.chaos, candidatePanel.resists.chaos),
            },
            baseline: toSnapshot(baselinePanel),
            candidate: toSnapshot(candidatePanel),
            engineWarnings: [
              ...new Set([
                ...engineWarnings,
                ...(baselinePanel.engineWarnings ?? []),
                ...(candidatePanel.engineWarnings ?? []),
              ]),
            ],
          },
          engineMeta(status, elapsed(startedAt)),
          [
            `假设性点天赋对比在引擎临时副本内完成（+${addedNodes.length} / -${removedNodes.length}），未修改已保存构筑。`,
            "如需在客户端高亮预览该加点路径可调用 ui_preview_tree，如需持久化请调用 build_save。",
            ...hints,
          ],
        );
      } catch (error) {
        return failure(error, startedAt);
      }
    },

    systemDoctor,

    async loadDefensePanel(buildId: string): Promise<{ defense: DefensePanel; hints: string[] }> {
      const { xml, hints, engineWarnings } = await loadBuildXml(store, buildId);
      const panel = await callEngine(engine, (active) =>
        active.calcStats({ buildXml: xml, preset: "mapping" }),
      );
      return {
        defense: toDefensePanel(panel),
        hints: [...new Set([...hints, ...engineWarnings, ...(panel.engineWarnings ?? [])])],
      };
    },
  };
}
