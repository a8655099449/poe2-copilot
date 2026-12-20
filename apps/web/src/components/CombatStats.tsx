import type { OfficialPanel, WeaponSet } from "@poe2-copilot/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import type { BuildSimulation } from "../api/useBuildSimulation.js";
import { formatCombatValue, skillDisplayName } from "../format.js";
import { useLanguage } from "../lib/i18n.js";
import { SimCoverageBanner } from "./SimCoverageBanner.js";

interface CombatStatsProps {
  weaponSet: WeaponSet;
  official: OfficialPanel | null;
  pobEngineReady: boolean;
  usingDraft: boolean;
  simulation: BuildSimulation;
  onRefresh: () => void;
  onOpenDamageAnalysis: () => void;
  onOpenSurvivalAnalysis: () => void;
}

interface DpsEntry {
  key: string;
  name: string;
  dps: number;
}

function CombatMetric({
  label,
  region,
  value,
  pending,
}: {
  label: string;
  region: string;
  value: number | null;
  pending: boolean;
}) {
  const { language, t, game } = useLanguage();
  const settled = useRef<number | null>(value);
  const drawn = useRef<number | null>(value);
  const [display, setDisplay] = useState({ value, delta: 0, offset: 0 });

  useEffect(() => {
    if (pending) return;
    const previous = settled.current;
    const from = drawn.current ?? previous;
    settled.current = value;
    const delta = value === null || previous === null ? 0 : value - previous;
    if (
      value === null ||
      from === null ||
      Math.abs(value - from) < 0.05 ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      drawn.current = value;
      setDisplay({ value, delta, offset: 0 });
      return;
    }

    const begin = performance.now();
    let frameId = 0;
    const roll = (now: number) => {
      const progress = Math.max(0, Math.min(1, (now - begin) / 520));
      const remaining = (1 - progress) ** 3;
      const current = value + (from - value) * remaining;
      drawn.current = current;
      setDisplay({ value: current, delta, offset: Math.sign(value - from) * remaining * 8 });
      if (progress < 1) frameId = requestAnimationFrame(roll);
    };
    frameId = requestAnimationFrame(roll);
    return () => cancelAnimationFrame(frameId);
  }, [pending, value]);

  const change = Math.abs(display.delta) >= 0.05 && !pending;
  const deltaText = `${display.delta > 0 ? "+" : "-"}${formatCombatValue(Math.abs(display.delta), language)}`;
  return (
    <section aria-label={region} className="min-w-0 px-2.5 py-1.5">
      <h3 className="text-[10px] font-semibold tracking-wide text-gold">{label}</h3>
      <div className="flex min-h-6 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <div
          className="overflow-hidden leading-none"
          title={value === null ? undefined : game.integer(value)}
        >
          <strong
            className="inline-block text-lg leading-6 font-semibold text-[#f0d299] tabular-nums"
            style={{ transform: `translateY(${display.offset}px)` }}
            aria-hidden="true"
          >
            {formatCombatValue(display.value, language)}
          </strong>
        </div>
        {change && (
          <span
            aria-hidden="true"
            className={`whitespace-nowrap text-[11px] leading-none font-semibold tabular-nums ${display.delta > 0 ? "text-good" : "text-ember"}`}
            title={`${display.delta > 0 ? "+" : "-"}${game.integer(Math.abs(display.delta))}`}
          >
            {deltaText}
          </span>
        )}
      </div>
      <span role="status" className="sr-only">
        {pending
          ? t("计算中…")
          : `${formatCombatValue(value, language)}${change ? ` ${deltaText}` : ""}`}
      </span>
    </section>
  );
}

export function CombatStats({
  weaponSet,
  official,
  pobEngineReady,
  usingDraft,
  simulation,
  onRefresh,
  onOpenDamageAnalysis,
  onOpenSurvivalAnalysis,
}: CombatStatsProps) {
  const { t, game } = useLanguage();
  const entries = useMemo<DpsEntry[]>(
    () =>
      [...(official?.skillsDps ?? [])]
        .filter((entry) => entry.dps > 0)
        .sort((a, b) => b.dps - a.dps)
        .slice(0, 3)
        .map((entry, index) => ({
          key: entry.skillId,
          name: t(game.gem(skillDisplayName(entry.skillId, entry.skillName, index === 0))),
          dps: entry.dps,
        })),
    [official, game, t],
  );
  const { stats, pending, warnings } = simulation;
  const used = stats?.weaponSetUsed;
  const otherSet = used !== undefined && used !== weaponSet;
  const usedLabel = used === 2 ? "II" : "I";
  const showOfficial = !pobEngineReady && !usingDraft;
  const main = entries[0] ?? null;
  const maxDps = main?.dps ?? 0;
  const details = stats?.combatDetails;
  const dpsScope = showOfficial ? null : details?.dpsScope;
  const dps = showOfficial ? (main?.dps ?? null) : (details?.dps ?? stats?.fullDps ?? null);
  const dpsLabel =
    dpsScope === "full" ? t("综合 DPS") : dpsScope === "main_skill" ? t("主技能 DPS") : "DPS";
  const source = showOfficial
    ? (main?.name ?? t("暂无伤害数据"))
    : t(usingDraft ? "PoB2 模拟 · 当前草稿" : "PoB2 模拟");
  const error =
    simulation.error ||
    (usingDraft && !pobEngineReady
      ? "计算草稿 DPS 需要 PoB2 引擎。"
      : stats !== null && dps === null
        ? "PoB2 本次未返回 DPS（可能为辅助构筑或解析失败）。"
        : "");

  return (
    <header className="shrink-0 border-b border-gold-dim/35">
      <div className="relative flex min-h-7 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-2.5 py-0.5">
        <h2 id="stats-heading" className="text-xs font-semibold text-[#e9cb91]">
          {t("属性面板")}
        </h2>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[10px] text-[#b9aa8d]">{pending ? t("计算中…") : source}</span>
          {used !== undefined && (
            <span className={otherSet ? "text-[10px] text-orange-300" : "text-[10px] text-gold"}>
              {t(otherSet ? "主技能使用武器组 {0}" : "武器组 {0}", usedLabel)}
            </span>
          )}
          {(pobEngineReady || entries.length > 0 || details !== undefined) && (
            <button
              type="button"
              className="poe-btn px-1.5! py-0.5!"
              aria-label={t("打开伤害分析")}
              onClick={onOpenDamageAnalysis}
            >
              {t("伤害分析")}
            </button>
          )}
          <button
            type="button"
            className="poe-btn px-1.5! py-0.5!"
            aria-label={t("打开生存分析")}
            onClick={onOpenSurvivalAnalysis}
          >
            {t("生存分析")}
          </button>
          {pobEngineReady && (
            <button
              type="button"
              className="poe-btn px-1.5! py-0.5!"
              aria-label={t("刷新 PoB2 伤害")}
              disabled={pending}
              onClick={onRefresh}
            >
              {t("刷新")}
            </button>
          )}
          {warnings.length > 0 && (
            <details className="text-[11px] text-[#b9aa8d]">
              <summary className="cursor-pointer text-gold" aria-label={t("引擎及转换提示")}>
                {t("提示（")}
                {warnings.length}）
              </summary>
              <ul className="absolute right-0 z-30 mt-1 max-h-44 w-72 max-w-[65vw] space-y-0.5 overflow-y-auto rounded border border-gold-dim/60 bg-abyss p-2 text-left break-words shadow-lg">
                {warnings.map((warning) => (
                  <li key={warning} title={warning}>
                    {game.notice(warning)}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {showOfficial && entries.length > 1 && (
            <details className="mt-1 text-[11px] text-slate-300">
              <summary className="cursor-pointer text-gold">{t("技能伤害明细")}</summary>
              <div className="absolute right-0 z-30 mt-1 w-56 max-w-[65vw] space-y-1.5 rounded border border-gold-dim/60 bg-abyss p-2 text-left shadow-lg">
                {entries.map((entry) => (
                  <div key={`${entry.key}-${entry.name}`}>
                    <div className="flex flex-wrap justify-between gap-x-2">
                      <span>{entry.name}</span>
                      <span className="text-gold tabular-nums">{game.dps(entry.dps)}</span>
                    </div>
                    <div className="mt-0.5 h-0.5 rounded bg-white/10" aria-hidden="true">
                      <div
                        className="h-full rounded bg-gold/70"
                        style={{ width: `${(entry.dps / maxDps) * 100}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      </div>
      <div className="grid grid-cols-2 divide-x divide-gold-dim/30 border-t border-gold-dim/25 bg-black/25">
        <CombatMetric
          key={showOfficial ? "official" : (dpsScope ?? "engine")}
          label={dpsLabel}
          region={t("每秒伤害")}
          value={dps}
          pending={pending}
        />
        <CombatMetric
          label={t("有效生命值")}
          region={t("有效生命值")}
          value={stats?.ehp ?? null}
          pending={pending}
        />
      </div>
      {!showOfficial && stats !== null && (
        <SimCoverageBanner
          coverage={stats.coverage}
          mainSkillFallback={details?.mainSkill ?? null}
        />
      )}
      {error && (
        <p
          role="status"
          className="px-2.5 py-1 whitespace-pre-wrap break-words text-[11px] text-orange-300"
        >
          {t(error)}
        </p>
      )}
    </header>
  );
}
