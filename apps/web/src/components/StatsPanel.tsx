import type {
  CharacterStats,
  CombatDetails,
  DefensePanel,
  OfficialPanel,
  SimCalcStatsOutput,
  SpiritSummary,
  UpgradePlan,
  WeaponSet,
} from "@poe2-copilot/contracts";
import { type ReactNode, useEffect, useState } from "react";
import type { BuildSimulation } from "../api/useBuildSimulation.js";
import { AILMENT_ROWS, DAMAGE_TYPE_META, RATE_TYPE_LABELS } from "../lib/combat-display.js";
import { useLanguage } from "../lib/i18n.js";
import { CombatStats } from "./CombatStats.js";

interface StatsPanelProps {
  weaponSet: WeaponSet;
  official: OfficialPanel | null;
  sourceType: string;
  hints: string[];
  defense: DefensePanel | null;
  spirit: SpiritSummary | null;
  characterStats?: CharacterStats | undefined;
  usingDraft: boolean;
  simulation: BuildSimulation;
  pobEngineReady: boolean;
  onRefreshSimulation(): void;
  onOpenDamageAnalysis(): void;
  onOpenSurvivalAnalysis(): void;
  activePlan?: UpgradePlan | null | undefined;
  onOpenPlanPanel?: (() => void) | undefined;
}

const RESISTS = [
  ["fire", "maxFire", "火焰", "text-orange-300"],
  ["cold", "maxCold", "冰霜", "text-sky-300"],
  ["lightning", "maxLightning", "闪电", "text-yellow-200"],
  ["chaos", "maxChaos", "混沌", "text-violet-300"],
] as const;
const CONTRIBUTION_LABELS: Readonly<Record<string, string>> = {
  "Best Bleed DPS": "综合流血 DPS",
  "Best Corr. Blood DPS": "综合腐化之血 DPS",
  "Best Ignite DPS": "综合点燃 DPS",
  "Best Burning Ground DPS": "综合燃烧地面 DPS",
  "Best Poison DPS": "综合中毒 DPS",
  "Best Caustic Ground DPS": "综合腐蚀地面 DPS",
  "Full Impale DPS": "综合穿刺 DPS",
  "Full Decay DPS": "综合腐化 DPS",
  "Full DoT DPS": "其他持续伤害 DPS",
  "Full Culling DPS": "终结贡献 DPS",
};

function Row({ label, value, suffix }: { label: ReactNode; value: ReactNode; suffix?: string }) {
  const { game } = useLanguage();
  return (
    <div className="flex min-h-6 items-baseline justify-between gap-3 py-0.5">
      <dt className="min-w-0 text-[#c7bca9]">{label}</dt>
      <dd className="min-w-0 text-right font-medium text-[#eee4d1] tabular-nums">
        {typeof value === "number" ? `${game.integer(value)}${suffix ?? ""}` : (value ?? "—")}
      </dd>
    </div>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-1 border-b border-gold-dim/35 pb-0.5 text-[13px] font-semibold text-[#dcba7d]">
        {label}
      </h3>
      <dl className="px-0.5 text-xs">{children}</dl>
    </section>
  );
}

function DetailedCombatStats({ details }: { details: CombatDetails }) {
  const { t, game } = useLanguage();
  const { mana, damageBreakdown } = details;
  const timed = t(" / 秒");
  const percent = (value: number | null) => (value === null ? "—" : `${game.integer(value)}%`);
  const scaling = damageBreakdown?.scaling;
  const rateLabel = scaling?.rateType ? (RATE_TYPE_LABELS[scaling.rateType] ?? "频率") : "频率";
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-x-5 gap-y-2.5">
      <div className="space-y-2.5">
        <Group label={t("主技能输出")}>
          <Row label={t("主技能")} value={details.mainSkill ? game.gem(details.mainSkill) : null} />
          {details.averageHitByWeapon ? (
            <>
              <Row label={t("主手平均击中伤害")} value={details.averageHitByWeapon.mainHand} />
              <Row label={t("副手平均击中伤害")} value={details.averageHitByWeapon.offHand} />
            </>
          ) : (
            <Row label={t("平均单次击中伤害")} value={details.averageHit} />
          )}
          {scaling?.rate !== null && scaling?.rate !== undefined && (
            <Row label={t(rateLabel)} value={`${scaling.rate.toFixed(2)}${timed}`} />
          )}
          <Row label={t("命中率")} value={details.hitChance} suffix="%" />
          <Row label={t("有效暴击率")} value={details.effectiveCritChance} suffix="%" />
          {scaling?.critMultiplier !== null && scaling?.critMultiplier !== undefined && (
            <Row label={t("暴击伤害倍率")} value={`${Math.round(scaling.critMultiplier * 100)}%`} />
          )}
          {damageBreakdown && damageBreakdown.types.length > 0 && (
            <Row
              label={t("伤害类型占比")}
              value={
                <span className="inline-flex flex-wrap justify-end gap-x-2 gap-y-0.5">
                  {damageBreakdown.types.map((entry) => {
                    const meta = DAMAGE_TYPE_META[entry.type];
                    return (
                      <span key={entry.type} className="whitespace-nowrap">
                        <span className={`mr-0.5 text-[10px] ${meta.textClass}`}>
                          {t(meta.label)}
                        </span>
                        <span>{entry.sharePct.toFixed(1)}%</span>
                      </span>
                    );
                  })}
                </span>
              }
            />
          )}
          {damageBreakdown && damageBreakdown.hitDps > 0 && damageBreakdown.dotDps > 0 && (
            <Row
              label={t("直击 / 持续占比")}
              value={`${damageBreakdown.hitSharePct.toFixed(1)}% / ${damageBreakdown.dotSharePct.toFixed(1)}%`}
            />
          )}
          {scaling?.increasedPct !== null && scaling?.increasedPct !== undefined && (
            <Row label={t("主导增伤池 (Inc)")} value={`${Math.round(scaling.increasedPct)}%`} />
          )}
          {scaling?.enemyResistPct !== null && scaling?.enemyResistPct !== undefined && (
            <Row
              label={t("敌人抗性 / 穿透")}
              value={
                scaling.penetrationPct !== null
                  ? `${Math.round(scaling.enemyResistPct)}% / ${Math.round(scaling.penetrationPct)}%`
                  : `${Math.round(scaling.enemyResistPct)}%`
              }
            />
          )}
          <dt className="mt-1 text-[10px] text-[#b9aa8d]">{t("异常伤害（DPS / 单次总伤害）")}</dt>
          <dd className="sr-only">{t("显示当前主技能的异常伤害。")}</dd>
          {AILMENT_ROWS.map(([key, label]) => (
            <Row
              key={key}
              label={t(label)}
              value={`${game.integer(details.ailments[key].dps)} / ${game.integer(details.ailments[key].damagePerApplication)}`}
            />
          ))}
        </Group>
        {details.skillBreakdown && details.skillBreakdown.length > 0 && (
          <details open={details.skillBreakdown.length > 1}>
            <summary className="cursor-pointer border-b border-gold-dim/35 pb-0.5 text-[13px] font-semibold text-[#dcba7d]">
              {t(
                "全技能伤害构成（{0} 项）",
                details.skillBreakdownCount ?? details.skillBreakdown.length,
              )}
            </summary>
            <dl className="px-0.5 text-xs">
              {details.skillBreakdown.map((entry, index) => (
                <Row
                  // biome-ignore lint/suspicious/noArrayIndexKey: 同名多技能配置需要下标稳定键。
                  key={`${entry.name}-${entry.triggeredBy ?? ""}-${index}`}
                  label={
                    <span>
                      <span>{game.gem(entry.name)}</span>
                      {entry.isMain && (
                        <span className="ml-1 text-[10px] text-gold">{t("[主]")}</span>
                      )}
                      {entry.triggeredBy && (
                        <span className="ml-1 text-[10px] text-[#b9aa8d]">
                          {t("触发: {0}", game.gem(entry.triggeredBy))}
                        </span>
                      )}
                    </span>
                  }
                  value={`${game.integer(entry.dps)} (${entry.sharePct.toFixed(1)}%)`}
                />
              ))}
            </dl>
          </details>
        )}
        {details.contributions.length > 0 && (
          <details>
            <summary className="cursor-pointer border-b border-gold-dim/35 pb-0.5 text-[13px] font-semibold text-[#dcba7d]">
              {t("综合 DPS 贡献（{0} 项）", details.contributionCount)}
            </summary>
            {details.contributionCount > details.contributions.length && (
              <p className="text-[11px] text-[#b9aa8d]">
                {t("仅显示伤害贡献最高的 {0} 项。", details.contributions.length)}
              </p>
            )}
            <dl className="px-0.5 text-xs">
              {details.contributions.map((entry, index) => (
                <Row
                  // biome-ignore lint/suspicious/noArrayIndexKey: 不同 PoB2 组件可返回相同名称和数值。
                  key={`${entry.name}-${entry.part ?? ""}-${index}`}
                  label={[
                    t(CONTRIBUTION_LABELS[entry.name] ?? game.gem(entry.name)),
                    entry.part ? t(game.gem(entry.part)) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  value={entry.dps}
                />
              ))}
            </dl>
          </details>
        )}
      </div>
      <Group label={t("魔力续航 · 主技能")}>
        <Row label={t("单次耗蓝")} value={mana.costPerUse} />
        {mana.percentCostPerUse !== null && mana.percentCostPerUse > 0 && (
          <Row label={t("单次百分比耗蓝")} value={percent(mana.percentCostPerUse)} />
        )}
        <Row label={t("每秒耗蓝（PoB2）")} value={mana.sustainedCost} suffix={timed} />
        {mana.percentSustainedCost !== null && mana.percentSustainedCost > 0 && (
          <Row label={t("每秒百分比耗蓝")} value={percent(mana.percentSustainedCost) + timed} />
        )}
        <Row label={t("魔力回复")} value={mana.regenPerSecond} suffix={timed} />
        <Row label={t("魔力偷取")} value={mana.leechPerSecond} suffix={timed} />
        <Row label={t("击中回复魔力")} value={mana.onHitPerSecond} suffix={timed} />
        <Row
          label={t("魔力净变化（估算）")}
          value={
            mana.estimatedNetPerSecond === null ? null : (
              <span className={mana.estimatedNetPerSecond < 0 ? "text-ember" : "text-good"}>
                {mana.estimatedNetPerSecond > 0 ? "+" : ""}
                {game.integer(mana.estimatedNetPerSecond)}
                {timed}
              </span>
            )
          }
        />
      </Group>
    </div>
  );
}

export function StatsPanel({
  weaponSet,
  official,
  sourceType,
  hints,
  defense,
  spirit,
  characterStats,
  usingDraft,
  simulation,
  pobEngineReady,
  onRefreshSimulation,
  onOpenDamageAnalysis,
  onOpenSurvivalAnalysis,
  activePlan,
  onOpenPlanPanel,
}: StatsPanelProps) {
  const { t, game } = useLanguage();
  const [planSide, setPlanSide] = useState<"after" | "before">("after");
  const activePlanId = activePlan?.planId ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: 切换方案时重置到换装后视图
  useEffect(() => {
    setPlanSide("after");
  }, [activePlanId]);

  const planStatsOverride: SimCalcStatsOutput | null = activePlan
    ? planSide === "after"
      ? (activePlan.afterStats ?? null)
      : (activePlan.beforeStats ?? null)
    : null;

  const effectiveSimulation: BuildSimulation =
    planStatsOverride !== null
      ? {
          pending: false,
          stats: planStatsOverride,
          error: "",
          warnings: planStatsOverride.engineWarnings ?? [],
        }
      : simulation;

  const effectiveUsingDraft =
    activePlan !== null ? planSide === "after" && planStatsOverride !== null : usingDraft;
  const effectiveDefense =
    planStatsOverride ?? effectiveSimulation.stats ?? (effectiveUsingDraft ? null : defense);
  const effectiveCharStats = planStatsOverride?.characterStats ?? characterStats;

  const panel = effectiveCharStats ?? (effectiveUsingDraft ? null : official);
  const snapshot = effectiveUsingDraft ? null : official;
  const resistance = (key: (typeof RESISTS)[number][0]): number | null =>
    effectiveDefense?.resists[key] ?? snapshot?.[`${key}Resist`] ?? null;
  const importSource = t(sourceType.startsWith("wegame_") ? "角色快照" : "导入面板");

  return (
    <section className="poe-card-frame flex min-h-0 flex-col" aria-labelledby="stats-heading">
      {activePlan && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-500/35 bg-emerald-950/25 px-2.5 py-1.5 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-semibold text-emerald-200">{activePlan.title}</span>
            {onOpenPlanPanel && (
              <button
                type="button"
                className="poe-btn px-1.5! py-0.5! whitespace-nowrap shrink-0"
                onClick={onOpenPlanPanel}
              >
                {t("购物清单")}
              </button>
            )}
          </div>
          <div
            role="group"
            aria-label={t("换装前后面板切换")}
            className="inline-flex items-center rounded border border-gold-dim/45 bg-black/55 p-0.5"
          >
            <button
              type="button"
              aria-pressed={planSide === "after"}
              onClick={() => setPlanSide("after")}
              className={`cursor-pointer rounded px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                planSide === "after"
                  ? "bg-emerald-500/25 text-emerald-200"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {t("换装后")}
            </button>
            <button
              type="button"
              aria-pressed={planSide === "before"}
              onClick={() => setPlanSide("before")}
              className={`cursor-pointer rounded px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                planSide === "before"
                  ? "bg-gold/20 text-gold"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {t("换装前")}
            </button>
          </div>
        </div>
      )}
      <CombatStats
        weaponSet={weaponSet}
        official={official}
        pobEngineReady={pobEngineReady || planStatsOverride !== null}
        usingDraft={effectiveUsingDraft}
        simulation={effectiveSimulation}
        onRefresh={onRefreshSimulation}
        onOpenDamageAnalysis={onOpenDamageAnalysis}
        onOpenSurvivalAnalysis={onOpenSurvivalAnalysis}
      />
      <div className="min-h-0 max-h-96 space-y-2.5 overflow-y-auto px-2.5 pt-2 pb-2.5 lg:max-h-none">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-x-5 gap-y-2.5">
          <div className="min-w-0 space-y-2.5">
            <Group label={t("基础属性")}>
              <Row
                label={t("力量 / 敏捷 / 智力")}
                value={[panel?.strength, panel?.dexterity, panel?.intelligence]
                  .map(game.integer)
                  .join(" / ")}
              />
              <Row label={t("移动速度")} value={panel?.movementSpeed} suffix="%" />
            </Group>
            <Group label={t("防御")}>
              <Row
                label={t("抗性")}
                value={
                  <span className="inline-flex flex-wrap justify-end gap-x-2 gap-y-0.5">
                    {RESISTS.map(([key, maxKey, label, color]) => {
                      const value = resistance(key);
                      const cap = effectiveDefense?.resists[maxKey];
                      const gap = value === null || cap == null ? 0 : cap - value;
                      return (
                        <span
                          key={key}
                          className="whitespace-nowrap"
                          title={
                            gap > 0
                              ? t("{0}抗性距上限 {1}% 差 {2} 个百分点", t(label), cap, gap)
                              : t("{0}抗性", t(label))
                          }
                        >
                          <span className={`mr-0.5 text-[10px] ${color}`}>{t(label)}</span>
                          <span className={gap > 0 ? "text-orange-200" : undefined}>
                            {value === null ? "—" : `${value}%`}
                          </span>
                        </span>
                      );
                    })}
                  </span>
                }
              />
              <Row label={t("护甲")} value={panel?.armour} />
              <Row label={t("物理伤害减免")} value={panel?.physicalDamageReduction} suffix="%" />
              <Row label={t("闪避值")} value={panel?.evasionRating} />
              <Row label={t("闪避率")} value={panel?.evasionChance} suffix="%" />
              <Row label={t("格挡率")} value={panel?.blockChance} suffix="%" />
            </Group>
          </div>
          <div className="min-w-0 space-y-2.5">
            <Group label={t("资源")}>
              <Row label={t("生命值")} value={panel?.life} />
              <Row label={t("能量护盾")} value={panel?.energyShield} />
              <Row
                label={t("精魂")}
                value={effectiveDefense?.spirit.max ?? snapshot?.spirit ?? spirit?.max}
              />
              <Row label={t("魔力")} value={panel?.mana} />
            </Group>
            <Group label={t("充能")}>
              <Row label={t("暴击球上限")} value={panel?.maxPowerCharges} />
              <Row label={t("狂怒球上限")} value={panel?.maxFrenzyCharges} />
              <Row label={t("耐力球上限")} value={panel?.maxEnduranceCharges} />
            </Group>
          </div>
        </div>
        {effectiveDefense && (
          <Group label={t("PoB2 一击线")}>
            <Row label={t("物理")} value={effectiveDefense.maxHit.phys} />
            <Row label={t("火焰")} value={effectiveDefense.maxHit.fire} />
            <Row label={t("冰霜")} value={effectiveDefense.maxHit.cold} />
            <Row label={t("闪电")} value={effectiveDefense.maxHit.lightning} />
            <Row label={t("混沌")} value={effectiveDefense.maxHit.chaos} />
          </Group>
        )}

        {effectiveDefense && (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-x-5 gap-y-2.5">
            <Group label={t("抗性（当前 / 上限 / 超上限余量）")}>
              {RESISTS.map(([key, maxKey, label]) => {
                const overcap = effectiveDefense.resists.overcap?.[key];
                const values = [resistance(key), effectiveDefense.resists[maxKey], overcap];
                return (
                  <Row
                    key={key}
                    label={t(label)}
                    value={values
                      .map((value, index) =>
                        value == null
                          ? "—"
                          : `${index === 2 && value > 0 ? "+" : ""}${game.integer(value)}%`,
                      )
                      .join(" / ")}
                  />
                );
              })}
            </Group>
            <Group label={t("生存续航")}>
              <Row
                label={t("生命再生")}
                value={effectiveDefense.recovery.lifePerSecond}
                suffix={t(" / 秒")}
              />
              <Row
                label={t("能量护盾再生")}
                value={effectiveDefense.recovery.esPerSecond}
                suffix={t(" / 秒")}
              />
              <Row
                label={t("生命偷取")}
                value={effectiveDefense.recovery.lifeLeechPerSecond}
                suffix={t(" / 秒")}
              />
              <Row
                label={t("能量护盾偷取")}
                value={effectiveDefense.recovery.esLeechPerSecond}
                suffix={t(" / 秒")}
              />
              <Row
                label={t("击中回复生命")}
                value={effectiveDefense.recovery.lifeOnHit}
                suffix={t(" / 次")}
              />
              <Row
                label={t("击中回复能量护盾")}
                value={effectiveDefense.recovery.esOnHit}
                suffix={t(" / 次")}
              />
              <Row
                label={t("能量护盾充能")}
                value={effectiveDefense.recovery.esRechargePerSecond}
                suffix={t(" / 秒")}
              />
              <Row
                label={t("护盾充能延迟")}
                value={effectiveDefense.recovery.esRechargeDelay}
                suffix={t(" 秒")}
              />
            </Group>
          </div>
        )}
        {effectiveSimulation.stats?.combatDetails && (
          <DetailedCombatStats details={effectiveSimulation.stats.combatDetails} />
        )}

        {(hints.length > 0 || (official !== null && effectiveDefense !== null)) && (
          <details className="border-t border-gold-dim/25 pt-1.5 text-[11px] text-[#b9aa8d]">
            <summary className="cursor-pointer text-gold">{t("数据来源与转换提示")}</summary>
            {official && effectiveDefense && (
              <p className="mt-1">
                {importSource}
                {t("抗性（火 / 冰 / 雷 / 混沌）")}{" "}
                {RESISTS.map(([key]) =>
                  official[`${key}Resist`] == null ? "—" : `${official[`${key}Resist`]}%`,
                ).join(" / ")}
              </p>
            )}
            <ul className="mt-1 space-y-0.5 break-words">
              {hints.map((hint) => (
                <li key={hint} title={hint}>
                  {game.notice(hint)}
                </li>
              ))}
            </ul>
          </details>
        )}
        {official === null && effectiveDefense === null && (
          <p className="text-[11px] text-[#b9aa8d]">{t("暂无可用的属性数据。")}</p>
        )}
      </div>
    </section>
  );
}
