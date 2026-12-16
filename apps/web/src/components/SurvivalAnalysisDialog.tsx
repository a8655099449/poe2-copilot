import type {
  CharacterStats,
  DamageType,
  DefensePanel,
  OfficialPanel,
  SpiritSummary,
  Vulnerability,
  WeaponSet,
} from "@poe2-copilot/contracts";
import type { ReactNode } from "react";
import { useEffect, useRef } from "react";
import type { BuildSimulation } from "../api/useBuildSimulation.js";
import { formatCombatValue, severityClass } from "../format.js";
import { useLanguage } from "../lib/i18n.js";
import {
  AlertRiskIcon,
  ArmourIcon,
  BlockIcon,
  ElementIcon,
  EnergyShieldIcon,
  EvasionIcon,
  LifeOrbIcon,
  ManaOrbIcon,
  RateSpeedIcon,
  ShieldHeartIcon,
  SpiritIcon,
} from "./AnalysisIcons.js";

interface SurvivalAnalysisDialogProps {
  open: boolean;
  onClose(): void;
  weaponSet: WeaponSet;
  official: OfficialPanel | null;
  defense: DefensePanel | null;
  spirit: SpiritSummary | null;
  characterStats?: CharacterStats | undefined;
  vulnerabilities: Vulnerability[];
  pobEngineReady: boolean;
  usingDraft: boolean;
  simulation: BuildSimulation;
  onRefresh(): void;
}

const RESIST_META: ReadonlyArray<{
  key: "fire" | "cold" | "lightning" | "chaos";
  maxKey: "maxFire" | "maxCold" | "maxLightning" | "maxChaos";
  type: DamageType;
  label: string;
  barClass: string;
}> = [
  { key: "fire", maxKey: "maxFire", type: "fire", label: "火焰", barClass: "bg-orange-400" },
  { key: "cold", maxKey: "maxCold", type: "cold", label: "冰霜", barClass: "bg-sky-400" },
  {
    key: "lightning",
    maxKey: "maxLightning",
    type: "lightning",
    label: "闪电",
    barClass: "bg-amber-300",
  },
  { key: "chaos", maxKey: "maxChaos", type: "chaos", label: "混沌", barClass: "bg-fuchsia-400" },
];

const MAX_HIT_META: ReadonlyArray<{
  key: "phys" | "fire" | "cold" | "lightning" | "chaos";
  type: DamageType;
  label: string;
  barClass: string;
}> = [
  { key: "phys", type: "physical", label: "物理", barClass: "bg-slate-300" },
  { key: "fire", type: "fire", label: "火焰", barClass: "bg-orange-400" },
  { key: "cold", type: "cold", label: "冰霜", barClass: "bg-sky-400" },
  { key: "lightning", type: "lightning", label: "闪电", barClass: "bg-amber-300" },
  { key: "chaos", type: "chaos", label: "混沌", barClass: "bg-fuchsia-400" },
];

function ResourceTile({
  icon,
  label,
  value,
  sub,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  sub?: string | undefined;
}) {
  return (
    <div className="poe-card-frame poe-card-frame-compact min-w-0 p-2.5">
      <div className="flex items-center gap-1.5 text-[11px] text-[#b9aa8d]">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1 text-sm font-semibold text-[#f0d299] tabular-nums">{value}</div>
      {sub && <div className="mt-0.5 truncate text-[10px] text-slate-400">{sub}</div>}
    </div>
  );
}

export function SurvivalAnalysisDialog({
  open,
  onClose,
  weaponSet,
  official,
  defense,
  spirit,
  characterStats,
  vulnerabilities,
  pobEngineReady,
  usingDraft,
  simulation,
  onRefresh,
}: SurvivalAnalysisDialogProps) {
  const { language, t, game } = useLanguage();
  const formatStat = (value: number | null | undefined) =>
    value == null || !Number.isFinite(value)
      ? "—"
      : value.toLocaleString(language, { maximumFractionDigits: 1 });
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

  const panel = characterStats ?? (usingDraft ? null : official);
  const snapshot = usingDraft ? null : official;
  const used = simulation.stats?.weaponSetUsed;
  const usedLabel = (used ?? weaponSet) === 2 ? "II" : "I";
  const sourceLabel = simulation.stats ? t("PoB2 模拟") : defense ? t("PoB2 基准") : t("官方面板");

  const resistValue = (key: "fire" | "cold" | "lightning" | "chaos") =>
    defense?.resists[key] ?? snapshot?.[`${key}Resist`] ?? null;

  const maxHits = MAX_HIT_META.map((entry) => ({
    ...entry,
    value: defense?.maxHit[entry.key] ?? null,
  }));
  const peakHit = maxHits.reduce((best, entry) => Math.max(best, entry.value ?? 0), 0);
  const poolTotal = (panel?.life ?? 0) + (panel?.energyShield ?? 0);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="survival-analysis-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="poe-card-frame fixed inset-0 m-auto max-h-[88dvh] w-[calc(100%-1.5rem)] max-w-3xl overflow-hidden text-slate-200 open:flex open:flex-col backdrop:bg-black/75"
    >
      <div className="poe-card-title shrink-0 flex-wrap justify-between gap-2 px-3">
        <div className="flex flex-wrap items-center gap-2">
          <ShieldHeartIcon className="size-4 text-good" />
          <h2 id="survival-analysis-title" ref={title} tabIndex={-1} className="outline-none">
            {t("生存分析")}
          </h2>
          <span className="poe-chip text-good">{sourceLabel}</span>
          <span className="poe-chip">{t("武器组 {0}", usedLabel)}</span>
        </div>
        <div className="flex items-center gap-1.5">
          {pobEngineReady && (
            <button
              type="button"
              className="poe-btn"
              disabled={simulation.pending}
              onClick={onRefresh}
            >
              {simulation.pending ? t("计算中…") : t("刷新")}
            </button>
          )}
          <button type="button" className="poe-btn" onClick={onClose}>
            {t("关闭")}
          </button>
        </div>
      </div>

      <div ref={content} className="min-h-0 space-y-3 overflow-y-auto p-3 text-xs">
        {simulation.error && (
          <p role="status" className="rounded border border-ember/50 bg-ember/10 p-2 text-ember">
            {t(simulation.error)}
          </p>
        )}

        <section className="poe-card-frame poe-card-frame-compact space-y-3 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-[11px] text-[#b9aa8d]">
                <ShieldHeartIcon className="size-3.5 text-good" />
                <span>{defense?.ehp != null ? t("有效生命值 (PoB2)") : t("基础血盾池")}</span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-2">
                <strong className="text-2xl font-semibold text-good tabular-nums">
                  {defense?.ehp != null
                    ? formatCombatValue(defense.ehp, language)
                    : poolTotal > 0
                      ? formatCombatValue(poolTotal, language)
                      : "—"}
                </strong>
                <span className="text-[11px] text-slate-400">
                  {defense?.ehp != null ? "EHP" : t("生命 + 护盾")}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {RESIST_META.map((item) => {
                const value = resistValue(item.key);
                const cap = defense?.resists[item.maxKey] ?? (item.key === "chaos" ? 75 : 75);
                const missing = value !== null && cap !== null && value < cap;
                return (
                  <span
                    key={item.key}
                    className={`poe-chip ${missing ? "border-orange-500/50 text-orange-200" : ""}`}
                  >
                    <ElementIcon type={item.type} className="size-3" />
                    <span>{t(item.label)}</span>
                    <span className="tabular-nums">{value === null ? "—" : `${value}%`}</span>
                  </span>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <ResourceTile
              icon={<LifeOrbIcon className="size-3.5 text-rose-400" />}
              label={t("生命值")}
              value={game.integer(panel?.life)}
              sub={
                defense?.recovery.lifePerSecond != null && defense.recovery.lifePerSecond > 0
                  ? `${t("生命再生")} ${formatStat(defense.recovery.lifePerSecond)}${t(" / 秒")}`
                  : undefined
              }
            />
            <ResourceTile
              icon={<EnergyShieldIcon className="size-3.5 text-sky-400" />}
              label={t("能量护盾")}
              value={game.integer(panel?.energyShield)}
              sub={
                defense?.recovery.esRechargePerSecond != null &&
                defense.recovery.esRechargePerSecond > 0
                  ? `${t("能量护盾充能")} ${formatStat(defense.recovery.esRechargePerSecond)}${t(" / 秒")}`
                  : undefined
              }
            />
            <ResourceTile
              icon={<SpiritIcon className="size-3.5 text-amber-300" />}
              label={t("精魂")}
              value={game.integer(defense?.spirit.max ?? snapshot?.spirit ?? spirit?.max)}
              sub={
                defense?.spirit.used != null
                  ? `${t("已占用")} ${game.integer(defense.spirit.used)}`
                  : undefined
              }
            />
            <ResourceTile
              icon={<ManaOrbIcon className="size-3.5 text-blue-400" />}
              label={t("魔力")}
              value={game.integer(panel?.mana)}
            />
          </div>
        </section>

        {defense && (
          <section className="poe-card-frame poe-card-frame-compact space-y-2 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-gold-dim/30 pb-1">
              <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-[#dcba7d]">
                <ArmourIcon className="size-3.5 text-slate-300" />
                <span>{t("PoB2 一击线")}</span>
              </h3>
              <span className="text-[11px] text-[#b9aa8d]">{t("T15 推荐基准线：8,000")}</span>
            </div>
            <div className="space-y-1.5">
              {maxHits.map((entry) => {
                const value = entry.value;
                const widthPct =
                  value !== null && peakHit > 0 ? Math.max((value / peakHit) * 100, 2) : 0;
                const low = value !== null && value < 8000;
                return (
                  <div key={entry.key} className="space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[#eee4d1]">
                        <ElementIcon type={entry.type} className="size-3.5" />
                        <span>{t(entry.label)}</span>
                        {low && (
                          <span className="rounded bg-orange-950/70 px-1 py-px text-[10px] text-orange-300">
                            {t("偏低")}
                          </span>
                        )}
                      </span>
                      <span
                        className={`font-semibold tabular-nums ${low ? "text-orange-300" : "text-[#f0d299]"}`}
                      >
                        {value === null ? "—" : game.integer(value)}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded bg-white/10" aria-hidden="true">
                      <div
                        className={`h-full ${entry.barClass}`}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <section className="grid gap-3 sm:grid-cols-2">
          <div className="poe-card-frame poe-card-frame-compact space-y-2 p-3">
            <h3 className="flex items-center gap-1.5 border-b border-gold-dim/30 pb-1 text-[13px] font-semibold text-[#dcba7d]">
              <ShieldHeartIcon className="size-3.5 text-gold" />
              <span>{t("抗性明细")}</span>
            </h3>
            <div className="space-y-2">
              {RESIST_META.map((item) => {
                const val = resistValue(item.key);
                const cap = defense?.resists[item.maxKey] ?? 75;
                const overcap = defense?.resists.overcap?.[item.key] ?? null;
                const fillPct =
                  val !== null && cap !== null && cap > 0
                    ? Math.min(Math.max((val / cap) * 100, 0), 100)
                    : 0;
                const gap = val !== null && cap !== null ? cap - val : 0;
                return (
                  <div key={item.key} className="space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[#eee4d1]">
                        <ElementIcon type={item.type} className="size-3.5" />
                        <span>{t(item.label)}</span>
                      </span>
                      <span className="tabular-nums text-slate-300">
                        <strong className={gap > 0 ? "text-orange-300" : "text-[#f0d299]"}>
                          {val === null ? "—" : `${val}%`}
                        </strong>
                        {cap !== null && <span className="text-slate-500"> / {cap}%</span>}
                        {overcap !== null && overcap > 0 && (
                          <span className="ml-1 text-[10px] text-good">+{overcap}%</span>
                        )}
                        {gap > 0 && (
                          <span className="ml-1 text-[10px] text-orange-300">
                            {t("差 {0}%", gap)}
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded bg-white/10" aria-hidden="true">
                      <div className={`h-full ${item.barClass}`} style={{ width: `${fillPct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="poe-card-frame poe-card-frame-compact space-y-2 p-3">
            <h3 className="flex items-center gap-1.5 border-b border-gold-dim/30 pb-1 text-[13px] font-semibold text-[#dcba7d]">
              <EvasionIcon className="size-3.5 text-emerald-300" />
              <span>{t("减伤与机动层")}</span>
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <ResourceTile
                icon={<ArmourIcon className="size-3.5 text-slate-300" />}
                label={t("护甲")}
                value={game.integer(panel?.armour)}
                sub={
                  panel?.physicalDamageReduction != null
                    ? `${t("物免")} ${formatStat(panel.physicalDamageReduction)}%`
                    : undefined
                }
              />
              <ResourceTile
                icon={<EvasionIcon className="size-3.5 text-emerald-300" />}
                label={t("闪避值")}
                value={game.integer(panel?.evasionRating)}
                sub={
                  panel?.evasionChance != null
                    ? `${t("闪避率")} ${formatStat(panel.evasionChance)}%`
                    : undefined
                }
              />
              <ResourceTile
                icon={<BlockIcon className="size-3.5 text-amber-200" />}
                label={t("格挡率")}
                value={panel?.blockChance != null ? `${formatStat(panel.blockChance)}%` : "—"}
              />
              <ResourceTile
                icon={<RateSpeedIcon className="size-3.5 text-cyan-300" />}
                label={t("移动速度")}
                value={panel?.movementSpeed != null ? `${formatStat(panel.movementSpeed)}%` : "—"}
              />
            </div>
          </div>
        </section>

        {defense && (
          <section className="poe-card-frame poe-card-frame-compact space-y-2 p-3">
            <h3 className="flex items-center gap-1.5 border-b border-gold-dim/30 pb-1 text-[13px] font-semibold text-[#dcba7d]">
              <LifeOrbIcon className="size-3.5 text-rose-400" />
              <span>{t("生存续航")}</span>
            </h3>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <ResourceTile
                icon={<LifeOrbIcon className="size-3.5 text-rose-400" />}
                label={t("生命再生")}
                value={`${formatStat(defense.recovery.lifePerSecond)}${t(" / 秒")}`}
                sub={
                  defense.recovery.lifeLeechPerSecond != null
                    ? `${t("生命偷取")} ${formatStat(defense.recovery.lifeLeechPerSecond)}${t(" / 秒")}`
                    : undefined
                }
              />
              <ResourceTile
                icon={<EnergyShieldIcon className="size-3.5 text-sky-400" />}
                label={t("能量护盾再生")}
                value={`${formatStat(defense.recovery.esPerSecond)}${t(" / 秒")}`}
                sub={
                  defense.recovery.esLeechPerSecond != null
                    ? `${t("能量护盾偷取")} ${formatStat(defense.recovery.esLeechPerSecond)}${t(" / 秒")}`
                    : undefined
                }
              />
              <ResourceTile
                icon={<LifeOrbIcon className="size-3.5 text-pink-300" />}
                label={t("击中回复")}
                value={`${formatStat(defense.recovery.lifeOnHit)} / ${formatStat(defense.recovery.esOnHit)}`}
                sub={t("生命 / 护盾 每次")}
              />
              <ResourceTile
                icon={<EnergyShieldIcon className="size-3.5 text-cyan-300" />}
                label={t("能量护盾充能")}
                value={`${formatStat(defense.recovery.esRechargePerSecond)}${t(" / 秒")}`}
                sub={
                  defense.recovery.esRechargeDelay != null
                    ? `${t("充能延迟")} ${formatStat(defense.recovery.esRechargeDelay)}${t(" 秒")}`
                    : undefined
                }
              />
            </div>
          </section>
        )}

        {vulnerabilities.length > 0 && (
          <section className="poe-card-frame poe-card-frame-compact space-y-2 p-3">
            <h3 className="flex items-center gap-1.5 border-b border-gold-dim/30 pb-1 text-[13px] font-semibold text-[#dcba7d]">
              <AlertRiskIcon className="size-3.5 text-orange-300" />
              <span>{t("生存风险诊断（{0}）", vulnerabilities.length)}</span>
            </h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {vulnerabilities.map((item) => (
                <div
                  key={`${item.code}-${item.label}`}
                  className="rounded border border-gold-dim/30 bg-black/35 p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#eee4d1]">{t(item.label)}</span>
                    <span className={`poe-chip shrink-0 ${severityClass(item.severity)}`}>
                      {game.severity(item.severity)}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-300">{t(item.detail)}</p>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </dialog>
  );
}
