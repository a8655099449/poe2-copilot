import type {
  DefensePanel,
  SimCalcStatsInput,
  SimCalcStatsOutput,
  SimDiagnoseDefenseInput,
  SimDiagnoseDefenseOutput,
  SimDiffItemInput,
  SimDiffItemOutput,
  SimStatWeightsInput,
  SimStatWeightsOutput,
  SystemDoctorOutput,
  ToolResult,
} from "@poe2-copilot/contracts";
import { errResult, okResult } from "@poe2-copilot/contracts";
import type {
  PobEngineAdapter,
  PobEngineStatus,
  PobRuntimeDetection,
} from "@poe2-copilot/pob-bridge";
import { CoreError } from "../errors.js";
import type { BuildStore } from "../store/build-store.js";
import { buildToolError } from "./result.js";
import { analyzeDefense, parseMapModInput } from "./sim-defense.js";
import { createSystemDoctor } from "./sim-doctor.js";
import {
  callEngine,
  diffOrNull,
  engineMeta,
  loadBuildXml,
  pctDelta,
  toDefensePanel,
} from "./sim-shared.js";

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
  systemDoctor(): Promise<ToolResult<SystemDoctorOutput>>;
  /** 供 build_inspect(section="defense") 复用；未就绪时抛 ENGINE_UNAVAILABLE。 */
  loadDefensePanel(buildId: string): Promise<DefensePanel>;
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
        const xml = await loadBuildXml(store, input.buildId);
        const panel = await callEngine(engine, (active) =>
          active.calcStats({
            buildXml: xml,
            preset: input.preset,
            ...(input.mapMods !== undefined ? { mapMods: input.mapMods } : {}),
          }),
        );
        const status = await statusOf();
        return okResult(
          {
            buildId: input.buildId,
            preset: input.preset,
            fullDps: panel.fullDps,
            ...toDefensePanel(panel),
          },
          engineMeta(status, elapsed(startedAt)),
          input.mapMods !== undefined && input.mapMods.length > 0
            ? [`已叠加 ${input.mapMods.length} 条假设地图词缀，未污染已保存基准 Build。`]
            : [],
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
        const xml = await loadBuildXml(store, input.buildId);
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
          ],
        );
      } catch (error) {
        return failure(error, startedAt);
      }
    },

    async simStatWeights(input: SimStatWeightsInput): Promise<ToolResult<SimStatWeightsOutput>> {
      const startedAt = now();
      try {
        const xml = await loadBuildXml(store, input.buildId);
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
            totalCount: result.weights.length,
          },
          {
            ...engineMeta(status, elapsed(startedAt)),
            ...(weights.length < result.weights.length
              ? { truncated: true, totalCount: result.weights.length }
              : {}),
          },
          weights.length < result.weights.length
            ? [
                `共 ${result.weights.length} 条词缀权重，已按 topN=${input.topN} 裁剪；提高 --top 可展开更多。`,
              ]
            : [],
        );
      } catch (error) {
        return failure(error, startedAt);
      }
    },

    async simDiffItem(input: SimDiffItemInput): Promise<ToolResult<SimDiffItemOutput>> {
      const startedAt = now();
      try {
        const xml = await loadBuildXml(store, input.buildId);
        const result = await callEngine(engine, (active) =>
          active.diffItem({
            buildXml: xml,
            slot: input.slot,
            itemText: input.itemText,
            preset: input.preset,
          }),
        );
        const status = await statusOf();
        const { baseline, candidate } = result;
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
          },
          engineMeta(status, elapsed(startedAt)),
          [
            result.requirementBroken
              ? "换装后存在属性/精魂缺口，禁止只看 DPS 涨幅直接推荐。"
              : "换装后属性与精魂需求均满足。",
            "假设性对比在引擎临时副本内完成，未污染已保存基准 Build。",
          ],
        );
      } catch (error) {
        return failure(error, startedAt);
      }
    },

    systemDoctor,

    async loadDefensePanel(buildId: string): Promise<DefensePanel> {
      const xml = await loadBuildXml(store, buildId);
      const panel = await callEngine(engine, (active) =>
        active.calcStats({ buildXml: xml, preset: "mapping" }),
      );
      return toDefensePanel(panel);
    },
  };
}
