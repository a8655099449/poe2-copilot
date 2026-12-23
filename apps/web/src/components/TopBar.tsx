import type { DefensePanel, OfficialPanel } from "@poe2-copilot/contracts";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { BuildSimulation } from "../api/useBuildSimulation.js";
import { formatCombatValue, sourceLabel } from "../format.js";
import { characterDisplayName } from "../lib/character-display.js";
import { characterPortrait } from "../lib/character-portraits.js";
import { useLanguage } from "../lib/i18n.js";
import { loadTreeAssets, type TreeAssets } from "../lib/use-tree-data.js";
import type { BuildSummary } from "../types.js";
import {
  DetailIcon,
  SaveAsIcon,
  SaveIcon,
  ShieldHeartIcon,
  SwapIcon,
  SwordBurstIcon,
} from "./AnalysisIcons.js";
import { GameIcon } from "./GameIcon.js";

interface TopBarProps {
  inCharacterSelect: boolean;
  selected: BuildSummary | null;
  onCharacters(): void;
  refreshingWeGame?: boolean;
  onRefreshWeGame?(): void;
  dirty: boolean;
  saving: boolean;
  onSave(): void;
  onSaveAs(): void;
  official: OfficialPanel | null;
  defense: DefensePanel | null;
  pobEngineReady: boolean;
  usingDraft: boolean;
  simulation: BuildSimulation;
  onOpenDamage(): void;
  onOpenSurvival(): void;
  planCount?: number | undefined;
  activePlanProgress?: { bought: number; total: number } | null | undefined;
  exportingHtml?: boolean | undefined;
  onOpenPlanPanel?: (() => void) | undefined;
  onExportHtml?: (() => void) | undefined;
}

const overlay = (
  navigator as Navigator & { windowControlsOverlay?: EventTarget & { visible: boolean } }
).windowControlsOverlay;

function subscribeToWindowControls(onChange: () => void): () => void {
  overlay?.addEventListener("geometrychange", onChange);
  return () => overlay?.removeEventListener("geometrychange", onChange);
}

function windowControlsVisible(): boolean {
  return overlay?.visible ?? false;
}

function MiniPortrait({ portrait }: { portrait: ReturnType<typeof characterPortrait> }) {
  const [failedSprite, setFailedSprite] = useState<string | null>(null);
  const { sprite, fallbackUrl } = portrait;
  if (sprite && sprite.url !== failedSprite) {
    const { width, height, rect } = sprite;
    return (
      <span
        className="relative block size-8 shrink-0 overflow-hidden rounded-full border border-gold-dim/65 bg-black/70"
        aria-hidden="true"
      >
        <img
          alt=""
          src={sprite.url}
          onError={() => setFailedSprite(sprite.url)}
          className="absolute top-[41%] left-0 block h-auto max-w-none -translate-y-[41%]"
          style={{
            width: `${(width / rect.w) * 100}%`,
            transform: `translate(${(-rect.x / width) * 100}%, ${(-rect.y / height) * 100}%)`,
          }}
        />
      </span>
    );
  }
  return (
    <span
      className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-gold-dim/65 bg-black/70"
      aria-hidden="true"
    >
      <GameIcon
        sources={[fallbackUrl]}
        alt=""
        className="size-full object-cover object-[center_41%]"
        fallback={<img className="size-5 object-contain opacity-75" alt="" src="/app-logo.png" />}
      />
    </span>
  );
}

export function TopBar({
  inCharacterSelect,
  selected,
  onCharacters,
  refreshingWeGame = false,
  onRefreshWeGame,
  dirty,
  saving,
  onSave,
  onSaveAs,
  official,
  defense,
  pobEngineReady,
  usingDraft,
  simulation,
  onOpenDamage,
  onOpenSurvival,
  planCount = 0,
  activePlanProgress = null,
  exportingHtml = false,
  onOpenPlanPanel,
  onExportHtml,
}: TopBarProps) {
  const { t, game, language } = useLanguage();
  const [treeAssets, setTreeAssets] = useState<TreeAssets | null>(null);
  const headerRef = useRef<HTMLElement>(null);
  const showWindowControls = useSyncExternalStore(subscribeToWindowControls, windowControlsVisible);
  const desktopClass = showWindowControls ? " workspace-topbar-desktop" : "";

  useEffect(() => {
    const header = headerRef.current;
    if (!header) {
      document.documentElement.style.setProperty("--topbar-height", "0px");
      return;
    }
    const syncHeight = () => {
      const height = Math.ceil(header.getBoundingClientRect().height);
      document.documentElement.style.setProperty("--topbar-height", `${height}px`);
    };
    syncHeight();
    const observer = new ResizeObserver(syncHeight);
    observer.observe(header);
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (inCharacterSelect || selected === null) return;
    let active = true;
    void loadTreeAssets()
      .then((assets) => {
        if (active) setTreeAssets(assets);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [inCharacterSelect, selected]);

  if (inCharacterSelect) {
    return <header ref={headerRef} className={`workspace-topbar${desktopClass}`} />;
  }

  const showOfficialDps = !pobEngineReady && !usingDraft;
  const officialTopDps =
    official?.skillsDps.reduce((best, item) => Math.max(best, item.dps), 0) ?? null;
  const dpsValue = showOfficialDps
    ? officialTopDps !== null && officialTopDps > 0
      ? officialTopDps
      : null
    : (simulation.stats?.combatDetails?.dps ?? simulation.stats?.fullDps ?? null);

  const snapshot = usingDraft ? null : official;
  const lifeVal = simulation.stats?.characterStats?.life ?? snapshot?.life ?? null;
  const esVal = simulation.stats?.characterStats?.energyShield ?? snapshot?.energyShield ?? null;
  const poolTotal = lifeVal !== null || esVal !== null ? (lifeVal ?? 0) + (esVal ?? 0) : null;
  const ehpValue = defense?.ehp ?? poolTotal;
  const ehpLabel = defense?.ehp != null ? t("生存") : t("血盾");

  const resistGaps = (
    [
      ["fire", "maxFire"],
      ["cold", "maxCold"],
      ["lightning", "maxLightning"],
    ] as const
  ).filter(([k, maxK]) => {
    const v = defense?.resists[k] ?? snapshot?.[`${k}Resist`] ?? null;
    const cap = defense?.resists[maxK] ?? 75;
    return v !== null && cap !== null && v < cap;
  }).length;

  const portrait = selected
    ? characterPortrait(selected.className, selected.ascendancy, treeAssets)
    : null;
  const displayName = selected ? characterDisplayName(selected, game, language) : t("角色选择");

  return (
    <header
      ref={headerRef}
      className={`workspace-topbar sticky top-0 z-30 border-b border-gold-dim/35 bg-abyss/95 backdrop-blur-md shadow-[0_6px_20px_rgba(0,0,0,0.48)]${desktopClass}`}
    >
      <div className="mx-auto flex max-w-[1568px] flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-1.5 lg:min-h-15 lg:flex-nowrap lg:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            aria-label={t("切换角色")}
            title={t("点击切换角色")}
            onClick={onCharacters}
            className="group flex min-w-0 max-w-full cursor-pointer items-center gap-2.5 rounded-md border border-gold-dim/45 bg-gradient-to-b from-panel-2/95 to-black/75 px-2.5 py-1 text-left transition-colors hover:border-gold"
          >
            {portrait && <MiniPortrait portrait={portrait} />}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-xs font-semibold text-[#f3dfb4] group-hover:text-gold">
                  {displayName}
                </span>
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded border border-gold-dim/40 bg-gold/10 px-1.5 py-px text-[10px] font-medium text-gold">
                  <SwapIcon className="size-2.5" />
                  <span>{t("切换角色")}</span>
                </span>
              </div>
              {selected && (
                <div className="truncate text-[10px] text-slate-400">
                  Lv.{selected.level ?? "?"} · {game.className(selected.className) || t("未知职业")}
                  {selected.ascendancy ? ` · ${game.className(selected.ascendancy)}` : ""} ·{" "}
                  {sourceLabel(selected.sourceType)}
                </div>
              )}
            </div>
          </button>
          {selected?.sourceType === "wegame_share" && onRefreshWeGame && (
            <button
              type="button"
              disabled={refreshingWeGame || saving}
              aria-label={t("从 WeGame 刷新")}
              title={t("重新从 WeGame 同步该角色的装备、技能与天赋")}
              onClick={onRefreshWeGame}
              className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-gold-dim/45 bg-gradient-to-b from-panel-2/95 to-black/75 px-2.5 text-[11px] font-medium text-gold transition-colors hover:border-gold disabled:cursor-wait disabled:opacity-60"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className={`size-3.5${refreshingWeGame ? " animate-spin" : ""}`}
                aria-hidden="true"
              >
                <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                <path d="M3 3v5h5" />
                <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                <path d="M16 16h5v5" />
              </svg>
              <span>{refreshingWeGame ? t("同步中…") : t("刷新")}</span>
            </button>
          )}
        </div>

        {selected && (
          <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
            <div className="flex items-center gap-2 rounded-md border border-gold-dim/35 bg-black/50 px-2.5 py-1">
              <SwordBurstIcon className="size-3.5 shrink-0 text-gold" />
              <div className="flex items-baseline gap-1.5">
                <span className="text-[11px] text-[#b9aa8d]">{t("伤害")}</span>
                <strong className="text-xs font-semibold text-[#f0d299] tabular-nums">
                  {simulation.pending
                    ? "…"
                    : dpsValue === null
                      ? "—"
                      : formatCombatValue(dpsValue, language)}
                </strong>
              </div>
              <button
                type="button"
                className="inline-flex cursor-pointer items-center gap-1 rounded border border-gold-dim/45 bg-gold/10 px-1.5 py-0.5 text-[10px] font-medium text-gold transition-colors hover:border-gold hover:bg-gold/20"
                aria-label={t("打开伤害分析")}
                onClick={onOpenDamage}
              >
                <DetailIcon className="size-2.5" />
                <span>{t("伤害分析")}</span>
              </button>
            </div>

            <div className="flex items-center gap-2 rounded-md border border-gold-dim/35 bg-black/50 px-2.5 py-1">
              <ShieldHeartIcon className="size-3.5 shrink-0 text-good" />
              <div className="flex items-baseline gap-1.5">
                <span className="text-[11px] text-[#b9aa8d]">{ehpLabel}</span>
                <strong className="text-xs font-semibold text-good tabular-nums">
                  {simulation.pending
                    ? "…"
                    : ehpValue === null
                      ? "—"
                      : formatCombatValue(ehpValue, language)}
                </strong>
                {resistGaps > 0 && (
                  <span className="rounded bg-orange-950/75 px-1 py-px text-[9px] text-orange-300">
                    {t("缺抗")}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="inline-flex cursor-pointer items-center gap-1 rounded border border-good/40 bg-good/10 px-1.5 py-0.5 text-[10px] font-medium text-good transition-colors hover:border-good hover:bg-good/20"
                aria-label={t("打开生存分析")}
                onClick={onOpenSurvival}
              >
                <DetailIcon className="size-2.5" />
                <span>{t("生存分析")}</span>
              </button>
            </div>

            <div className="inline-flex items-center divide-x divide-gold-dim/35 overflow-hidden rounded-md border border-gold-dim/45 bg-black/55">
              <span
                role="status"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium ${
                  dirty ? "text-gold" : "text-slate-400"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`size-1.5 rounded-full ${dirty ? "bg-gold animate-pulse" : "bg-good/80"}`}
                />
                <span>{dirty ? t("未保存修改") : t("已保存")}</span>
              </span>
              <button
                type="button"
                disabled={saving || !dirty}
                onClick={onSave}
                className={`inline-flex cursor-pointer items-center gap-1 px-2.5 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  dirty
                    ? "bg-gold/15 text-gold hover:bg-gold/25"
                    : "text-slate-300 hover:bg-white/5 hover:text-gold"
                }`}
              >
                <SaveIcon className="size-3.5" />
                <span>{t("保存存档")}</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={onSaveAs}
                className="inline-flex cursor-pointer items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 transition-colors hover:bg-white/5 hover:text-gold disabled:cursor-not-allowed disabled:opacity-40"
              >
                <SaveAsIcon className="size-3.5" />
                <span>{t("另存为新方案")}</span>
              </button>
            </div>

            {onOpenPlanPanel && (
              <button
                type="button"
                onClick={onOpenPlanPanel}
                className={`inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  activePlanProgress !== null
                    ? "border-emerald-400/70 bg-emerald-950/60 text-emerald-200 hover:border-emerald-300"
                    : "border-gold-dim/45 bg-black/55 text-gold hover:border-gold hover:bg-gold/10"
                }`}
              >
                <span>
                  {activePlanProgress !== null
                    ? `${t("换装方案")} · ${activePlanProgress.bought}/${activePlanProgress.total}`
                    : planCount > 0
                      ? `${t("换装方案")} (${planCount})`
                      : t("换装方案")}
                </span>
              </button>
            )}

            {onExportHtml && (
              <button
                type="button"
                disabled={exportingHtml}
                onClick={onExportHtml}
                className="inline-flex h-[30px] cursor-pointer items-center gap-1 rounded-md border border-gold-dim/45 bg-black/55 px-2.5 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 transition-colors hover:border-gold hover:text-gold disabled:cursor-wait disabled:opacity-50"
              >
                <span>{exportingHtml ? t("正在导出…") : t("导出网页")}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
