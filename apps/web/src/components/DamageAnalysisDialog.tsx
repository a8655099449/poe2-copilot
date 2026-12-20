import type { OfficialPanel, WeaponSet } from "@poe2-copilot/contracts";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef } from "react";
import type { BuildSimulation } from "../api/useBuildSimulation.js";
import { formatCombatValue, skillDisplayName } from "../format.js";
import {
  AILMENT_ROWS,
  DAMAGE_TYPE_META,
  RATE_TYPE_LABELS,
  SKILL_TAG_LABELS,
} from "../lib/combat-display.js";
import { useLanguage } from "../lib/i18n.js";
import { lookupGemIcon } from "../lib/poe2-cn-dict.js";
import {
  AilmentIcon,
  CritIcon,
  DotIcon,
  ElementIcon,
  HitIcon,
  ManaOrbIcon,
  RateSpeedIcon,
  ShieldHeartIcon,
  SwordBurstIcon,
} from "./AnalysisIcons.js";
import { GameIcon } from "./GameIcon.js";
import { SimCoverageBanner } from "./SimCoverageBanner.js";

interface DamageAnalysisDialogProps {
  open: boolean;
  onClose(): void;
  weaponSet: WeaponSet;
  official: OfficialPanel | null;
  pobEngineReady: boolean;
  usingDraft: boolean;
  simulation: BuildSimulation;
  onRefresh(): void;
}

function MetricCard({
  icon,
  label,
  value,
  hint,
  accent,
}: {
  icon?: ReactNode;
  label: string;
  value: string;
  hint?: string | undefined;
  accent?: string | undefined;
}) {
  return (
    <div className="poe-card-frame poe-card-frame-compact min-w-0 p-2.5">
      <div className="flex items-center gap-1.5 text-[11px] text-[#b9aa8d]">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className={`mt-1 text-sm font-semibold tabular-nums ${accent ?? "text-[#f0d299]"}`}>
        {value}
      </div>
      {hint && <div className="mt-0.5 text-[11px] text-slate-400">{hint}</div>}
    </div>
  );
}

export function DamageAnalysisDialog({
  open,
  onClose,
  weaponSet,
  official,
  pobEngineReady,
  usingDraft,
  simulation,
  onRefresh,
}: DamageAnalysisDialogProps) {
  const { language, t, game } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open) {
      if (!element.open) element.showModal();
      content.current?.scrollTo({ top: 0 });
      title.current?.focus({ preventScroll: true });
    } else if (element.open) {
      element.close();
    }
  }, [open]);

  const officialEntries = useMemo(
    () =>
      [...(official?.skillsDps ?? [])]
        .filter((entry) => entry.dps > 0)
        .sort((a, b) => b.dps - a.dps)
        .map((entry, index) => ({
          key: `${entry.skillId}-${index}`,
          name: t(game.gem(skillDisplayName(entry.skillId, entry.skillName, index === 0))),
          dps: entry.dps,
        })),
    [official, game, t],
  );

  const { stats, pending, warnings, error } = simulation;
  const details = stats?.combatDetails;
  const breakdown = details?.damageBreakdown;
  const scaling = breakdown?.scaling;
  const skills = details?.skillBreakdown ?? [];
  const showOfficial = !pobEngineReady && !usingDraft;
  const officialTotal = officialEntries.reduce((sum, entry) => sum + entry.dps, 0);
  const dps = showOfficial
    ? (officialEntries[0]?.dps ?? null)
    : (details?.dps ?? stats?.fullDps ?? null);
  const used = stats?.weaponSetUsed;
  const usedLabel = (used ?? weaponSet) === 2 ? "II" : "I";
  const scopeLabel = showOfficial
    ? t("官方技能面板")
    : details?.dpsScope === "full"
      ? t("综合 DPS")
      : t("主技能 DPS");
  const timed = t(" / 秒");
  const rateLabel = t(scaling?.rateType ? (RATE_TYPE_LABELS[scaling.rateType] ?? "频率") : "频率");

  const hitValueText = details?.averageHitByWeapon
    ? `${game.integer(details.averageHitByWeapon.mainHand)} / ${game.integer(details.averageHitByWeapon.offHand)}`
    : details?.averageHit !== null && details?.averageHit !== undefined
      ? game.integer(details.averageHit)
      : "—";

  const critHint =
    details?.effectiveCritChance !== null && details?.effectiveCritChance !== undefined
      ? scaling?.critEffect !== null && scaling?.critEffect !== undefined
        ? t(
            "有效暴击率 {0}% · 期望 {1}x",
            details.effectiveCritChance.toFixed(1),
            scaling.critEffect.toFixed(2),
          )
        : t("有效暴击率 {0}%", details.effectiveCritChance.toFixed(1))
      : undefined;

  const incHint =
    scaling?.increasedPct !== null && scaling?.increasedPct !== undefined && scaling.dominantType
      ? scaling.increasedPct >= 400
        ? t(
            "{0}增伤池较高，More/暴伤/穿透收益通常更明显",
            t(DAMAGE_TYPE_META[scaling.dominantType].label),
          )
        : t("作用于{0}的线性增伤总和", t(DAMAGE_TYPE_META[scaling.dominantType].label))
      : undefined;

  const resValue =
    scaling?.enemyResistPct !== null && scaling?.enemyResistPct !== undefined
      ? scaling.penetrationPct !== null && scaling.penetrationPct !== undefined
        ? `${Math.round(scaling.enemyResistPct)}% / ${Math.round(scaling.penetrationPct)}%`
        : `${Math.round(scaling.enemyResistPct)}%`
      : "—";

  return (
    <dialog
      ref={dialog}
      aria-labelledby="damage-analysis-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="poe-card-frame fixed inset-0 m-auto max-h-[88dvh] w-[calc(100%-1.5rem)] max-w-3xl overflow-hidden text-slate-200 open:flex open:flex-col backdrop:bg-black/75"
    >
      <div className="poe-card-title shrink-0 flex-wrap justify-between gap-2 px-3">
        <div className="flex flex-wrap items-center gap-2">
          <SwordBurstIcon className="size-4 text-gold" />
          <h2 id="damage-analysis-title" ref={title} tabIndex={-1} className="outline-none">
            {t("伤害分析")}
          </h2>
          <span className="poe-chip text-gold">{scopeLabel}</span>
          <span className="poe-chip">{t("武器组 {0}", usedLabel)}</span>
        </div>
        <div className="flex items-center gap-1.5">
          {pobEngineReady && (
            <button type="button" className="poe-btn" disabled={pending} onClick={onRefresh}>
              {pending ? t("计算中…") : t("刷新")}
            </button>
          )}
          <button type="button" className="poe-btn" onClick={onClose}>
            {t("关闭")}
          </button>
        </div>
      </div>

      <div ref={content} className="min-h-0 space-y-3 overflow-y-auto p-3 text-xs">
        {error && (
          <p role="status" className="rounded border border-ember/50 bg-ember/10 p-2 text-ember">
            {t(error)}
          </p>
        )}

        <section className="poe-card-frame poe-card-frame-compact space-y-2.5 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-full border border-gold/60 bg-black/60 p-1">
                <GameIcon
                  sources={[
                    details?.mainSkill ? lookupGemIcon(details.mainSkill) : null,
                    officialEntries[0]?.name ? lookupGemIcon(officialEntries[0].name) : null,
                  ]}
                  alt=""
                  className="size-full object-contain"
                  fallback={<SwordBurstIcon className="size-5 text-gold" />}
                />
              </div>
              <div>
                <div className="text-[11px] text-[#b9aa8d]">
                  {t("当前计算主技能")}
                  {" · "}
                  <span className="font-medium text-[#eee4d1]">
                    {stats?.coverage?.activeMainSkill
                      ? game.gem(stats.coverage.activeMainSkill)
                      : details?.mainSkill
                        ? game.gem(details.mainSkill)
                        : (officialEntries[0]?.name ?? t("当前主技能"))}
                  </span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-baseline gap-2">
                  <strong className="text-2xl font-semibold text-[#f0d299] tabular-nums">
                    {dps === null ? "—" : formatCombatValue(dps, language)}
                  </strong>
                  <span className="text-[11px] text-slate-400">DPS</span>
                </div>
              </div>
            </div>
            {scaling && scaling.skillTags.length > 0 && (
              <div className="flex flex-wrap justify-end gap-1">
                {scaling.skillTags.map((tag) => (
                  <span key={tag} className="poe-chip">
                    {t(SKILL_TAG_LABELS[tag] ?? tag)}
                  </span>
                ))}
              </div>
            )}
          </div>

          {breakdown && breakdown.hitDps + breakdown.dotDps > 0 && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-300">
                <span className="inline-flex items-center gap-1">
                  <HitIcon className="size-3.5 text-gold" />
                  {t("直击输出")} {breakdown.hitSharePct.toFixed(1)}% ·{" "}
                  {formatCombatValue(breakdown.hitDps, language)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <DotIcon className="size-3.5 text-ember" />
                  {t("持续 / 异常")} {breakdown.dotSharePct.toFixed(1)}% ·{" "}
                  {formatCombatValue(breakdown.dotDps, language)}
                </span>
              </div>
              <div className="flex h-2 overflow-hidden rounded bg-white/10" aria-hidden="true">
                {breakdown.hitSharePct > 0 && (
                  <div
                    className="h-full bg-gold/85"
                    style={{ width: `${breakdown.hitSharePct}%` }}
                  />
                )}
                {breakdown.dotSharePct > 0 && (
                  <div
                    className="h-full bg-ember/85"
                    style={{ width: `${breakdown.dotSharePct}%` }}
                  />
                )}
              </div>
            </div>
          )}

          {!showOfficial && stats?.coverage && (
            <SimCoverageBanner
              coverage={stats.coverage}
              showMainSkill={false}
              className="border-t border-gold-dim/25 pt-2 text-[11px] text-[#c7bca9]"
            />
          )}
        </section>

        {skills.length > 0 && (
          <section className="poe-card-frame poe-card-frame-compact space-y-2 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-gold-dim/30 pb-1">
              <h3 className="text-[13px] font-semibold text-[#dcba7d]">
                {t("全技能伤害构成（{0} 项）", details?.skillBreakdownCount ?? skills.length)}
              </h3>
              <span className="text-[11px] text-[#b9aa8d]">
                {t("统计全部启用技能与触发技能，不依赖 FullDPS 勾选")}
              </span>
            </div>
            <div className="space-y-2">
              {skills.map((entry, index) => {
                const domMeta = entry.dominantType ? DAMAGE_TYPE_META[entry.dominantType] : null;
                return (
                  <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: 同名多技能配置需要下标稳定键。
                    key={`${entry.name}-${entry.triggeredBy ?? ""}-${index}`}
                    className="space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <GameIcon
                          sources={[lookupGemIcon(entry.name)]}
                          alt=""
                          className="size-4 shrink-0 rounded-full object-contain"
                          fallback={
                            entry.dominantType ? (
                              <ElementIcon
                                type={entry.dominantType}
                                className="size-3.5 shrink-0"
                              />
                            ) : (
                              <SwordBurstIcon className="size-3.5 shrink-0 text-gold" />
                            )
                          }
                        />
                        <span className="font-medium text-[#eee4d1]">{game.gem(entry.name)}</span>
                        {entry.isMain && (
                          <span className="poe-chip border-gold/60 text-gold">{t("主技能")}</span>
                        )}
                        {entry.triggeredBy && (
                          <span className="poe-chip">
                            {t("触发: {0}", game.gem(entry.triggeredBy))}
                          </span>
                        )}
                        {entry.isMinion && <span className="poe-chip">{t("召唤")}</span>}
                        {entry.includedInFullDps && (
                          <span className="poe-chip text-good">{t("计入综合DPS")}</span>
                        )}
                        {domMeta && entry.dominantType && (
                          <span
                            className={`inline-flex items-center gap-0.5 text-[11px] ${domMeta.textClass}`}
                          >
                            <ElementIcon type={entry.dominantType} className="size-3" />
                            {t(domMeta.label)}
                          </span>
                        )}
                      </div>
                      <div className="text-right tabular-nums">
                        <span className="font-semibold text-[#f0d299]">
                          {formatCombatValue(entry.dps, language)}
                        </span>
                        <span className="ml-1.5 text-[11px] text-slate-400">
                          {entry.sharePct.toFixed(1)}%
                        </span>
                      </div>
                    </div>
                    <div
                      className="flex h-1.5 overflow-hidden rounded bg-white/10"
                      aria-hidden="true"
                    >
                      <div
                        className={`h-full ${domMeta?.barClass ?? "bg-gold/75"}`}
                        style={{ width: `${Math.max(entry.sharePct, 1)}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-400 tabular-nums">
                      <span>
                        {t("直击")} {formatCombatValue(entry.hitDps, language)}
                      </span>
                      {entry.dotDps > 0 && (
                        <span>
                          {t("持续")} {formatCombatValue(entry.dotDps, language)}
                        </span>
                      )}
                      {entry.rate !== null && (
                        <span>
                          {t("频率")} {entry.rate.toFixed(2)}
                          {timed}
                        </span>
                      )}
                      {entry.critChance !== null && (
                        <span>
                          {t("暴击")} {entry.critChance.toFixed(1)}%
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {showOfficial && officialEntries.length > 0 && (
          <section className="poe-card-frame poe-card-frame-compact space-y-2 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-gold-dim/30 pb-1">
              <h3 className="text-[13px] font-semibold text-[#dcba7d]">{t("官方面板技能 DPS")}</h3>
              <span className="text-[11px] text-[#b9aa8d]">
                {t("PoB2 内核未就绪，暂无法拆解属性占比与乘区")}
              </span>
            </div>
            <div className="space-y-1.5">
              {officialEntries.map((entry) => {
                const pct = officialTotal > 0 ? (entry.dps / officialTotal) * 100 : 0;
                return (
                  <div key={entry.key} className="space-y-0.5">
                    <div className="flex justify-between gap-2">
                      <span className="text-[#eee4d1]">{entry.name}</span>
                      <span className="text-gold tabular-nums">
                        {formatCombatValue(entry.dps, language)} ({pct.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded bg-white/10" aria-hidden="true">
                      <div
                        className="h-full bg-gold/75"
                        style={{ width: `${Math.max(pct, 1)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {breakdown && (
          <section className="poe-card-frame poe-card-frame-compact space-y-3 p-3">
            <h3 className="flex items-center gap-1.5 border-b border-gold-dim/30 pb-1 text-[13px] font-semibold text-[#dcba7d]">
              <SwordBurstIcon className="size-3.5 text-gold" />
              <span>{t("主技能属性占比与乘区拆解")}</span>
            </h3>

            {breakdown.types.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex h-2.5 overflow-hidden rounded bg-white/10" aria-hidden="true">
                  {breakdown.types.map((entry) => (
                    <div
                      key={entry.type}
                      className={`h-full ${DAMAGE_TYPE_META[entry.type].barClass}`}
                      style={{ width: `${entry.sharePct}%` }}
                    />
                  ))}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                  {breakdown.types.map((entry) => {
                    const meta = DAMAGE_TYPE_META[entry.type];
                    return (
                      <div key={entry.type} className="flex items-center gap-1.5 tabular-nums">
                        <ElementIcon type={entry.type} className="size-3.5" />
                        <span className={`font-semibold ${meta.textClass}`}>{t(meta.label)}</span>
                        <span className="text-[#eee4d1]">{entry.sharePct.toFixed(1)}%</span>
                        <span className="text-slate-400">
                          ({t("均伤")} {game.integer(entry.averageHit)})
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <MetricCard
                icon={<HitIcon className="size-3.5 text-gold" />}
                label={details?.averageHitByWeapon ? t("主 / 副手平均击中") : t("平均单次击中伤害")}
                value={hitValueText}
                hint={
                  details?.hitChance !== null && details?.hitChance !== undefined
                    ? t("命中率 {0}%", details.hitChance.toFixed(1))
                    : undefined
                }
              />
              <MetricCard
                icon={<RateSpeedIcon className="size-3.5 text-cyan-300" />}
                label={rateLabel}
                value={
                  scaling?.rate !== null && scaling?.rate !== undefined
                    ? `${scaling.rate.toFixed(2)}${timed}`
                    : "—"
                }
              />
              <MetricCard
                icon={<CritIcon className="size-3.5 text-amber-300" />}
                label={t("暴击伤害倍率")}
                value={
                  scaling?.critMultiplier !== null && scaling?.critMultiplier !== undefined
                    ? `${Math.round(scaling.critMultiplier * 100)}%`
                    : "—"
                }
                hint={critHint}
              />
              <MetricCard
                icon={
                  scaling?.dominantType ? (
                    <ElementIcon type={scaling.dominantType} className="size-3.5" />
                  ) : (
                    <SwordBurstIcon className="size-3.5 text-gold" />
                  )
                }
                label={t("主导增伤池 (Inc)")}
                value={
                  scaling?.increasedPct !== null && scaling?.increasedPct !== undefined
                    ? `${Math.round(scaling.increasedPct)}%`
                    : "—"
                }
                hint={incHint}
              />
              <MetricCard
                icon={<SwordBurstIcon className="size-3.5 text-gold" />}
                label={t("主导独立乘区 (More)")}
                value={
                  scaling?.moreMultiplier !== null && scaling?.moreMultiplier !== undefined
                    ? `x${scaling.moreMultiplier.toFixed(2)}`
                    : "—"
                }
              />
              <MetricCard
                icon={<ShieldHeartIcon className="size-3.5 text-amber-200" />}
                label={t("敌人抗性 / 穿透")}
                value={resValue}
                hint={
                  scaling?.dominantType === "physical"
                    ? t("物理减伤按目标护甲与物理减免计算")
                    : undefined
                }
              />
            </div>
          </section>
        )}

        {details && (
          <div className="grid gap-2.5 sm:grid-cols-2">
            <section className="poe-card-frame poe-card-frame-compact space-y-1.5 p-3">
              <h3 className="flex items-center gap-1.5 border-b border-gold-dim/30 pb-1 text-[13px] font-semibold text-[#dcba7d]">
                <DotIcon className="size-3.5 text-ember" />
                <span>{t("异常伤害（DPS / 单次总伤害）")}</span>
              </h3>
              <dl className="space-y-1">
                {AILMENT_ROWS.map(([key, label]) => (
                  <div key={key} className="flex justify-between gap-2">
                    <dt className="inline-flex items-center gap-1.5 text-[#c7bca9]">
                      <AilmentIcon type={key} className="size-3.5" />
                      <span>{t(label)}</span>
                    </dt>
                    <dd className="font-medium text-[#eee4d1] tabular-nums">
                      {game.integer(details.ailments[key].dps)} /{" "}
                      {game.integer(details.ailments[key].damagePerApplication)}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
            <section className="poe-card-frame poe-card-frame-compact space-y-1.5 p-3">
              <h3 className="flex items-center gap-1.5 border-b border-gold-dim/30 pb-1 text-[13px] font-semibold text-[#dcba7d]">
                <ManaOrbIcon className="size-3.5 text-blue-400" />
                <span>{t("魔力续航 · 主技能")}</span>
              </h3>
              <dl className="space-y-1">
                <div className="flex justify-between gap-2">
                  <dt className="text-[#c7bca9]">{t("单次耗蓝")}</dt>
                  <dd className="font-medium text-[#eee4d1] tabular-nums">
                    {game.integer(details.mana.costPerUse)}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#c7bca9]">{t("每秒耗蓝（PoB2）")}</dt>
                  <dd className="font-medium text-[#eee4d1] tabular-nums">
                    {details.mana.sustainedCost === null
                      ? "—"
                      : `${game.integer(details.mana.sustainedCost)}${timed}`}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#c7bca9]">{t("回复 / 偷取 / 击回")}</dt>
                  <dd className="font-medium text-[#eee4d1] tabular-nums">
                    {[
                      details.mana.regenPerSecond,
                      details.mana.leechPerSecond,
                      details.mana.onHitPerSecond,
                    ]
                      .map((v) => game.integer(v))
                      .join(" / ")}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#c7bca9]">{t("魔力净变化（估算）")}</dt>
                  <dd
                    className={`font-semibold tabular-nums ${
                      details.mana.estimatedNetPerSecond === null
                        ? "text-[#eee4d1]"
                        : details.mana.estimatedNetPerSecond < 0
                          ? "text-ember"
                          : "text-good"
                    }`}
                  >
                    {details.mana.estimatedNetPerSecond === null
                      ? "—"
                      : `${details.mana.estimatedNetPerSecond > 0 ? "+" : ""}${game.integer(details.mana.estimatedNetPerSecond)}${timed}`}
                  </dd>
                </div>
              </dl>
            </section>
          </div>
        )}

        {warnings.length > 0 && (
          <details className="poe-card-frame poe-card-frame-compact p-2.5">
            <summary className="cursor-pointer font-semibold text-gold">
              {t("未支持或转换提示（{0}）", warnings.length)}
            </summary>
            <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11px] text-slate-300">
              {warnings.map((warning) => (
                <li key={warning}>{game.notice(warning)}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </dialog>
  );
}
