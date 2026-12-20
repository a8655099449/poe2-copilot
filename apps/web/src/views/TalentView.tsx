import type { ItemRarity, TreeJewel, TreeSummary } from "@poe2-copilot/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AssetPacksController } from "../api/useAssetPacks.js";
import type { BuildSimulation } from "../api/useBuildSimulation.js";
import { GameIcon } from "../components/GameIcon.js";
import { ItemPopover, useItemPreview } from "../components/ItemPopover.js";
import { QuestPointsDialog, QuestRewardsSection } from "../components/QuestRewardsPanel.js";
import { type CanvasJewelInfo, TalentCanvas } from "../components/TalentCanvas.js";
import { useTradeItemMenu } from "../components/TradeItemMenu.js";
import { useLanguage } from "../lib/i18n.js";
import { estimateModTier } from "../lib/mod-tier.js";
import { translateModLine } from "../lib/poe2-cn-dict.js";
import {
  allocatedJewelSockets,
  canAllocatePath,
  computeTreePointBudget,
  createTreeGraph,
  isCampaignCompletedProgress,
  jewelRadiusHint,
  jewelSocketId,
  removableBranch,
  shortestAllocationPath,
  validateTreeRoute,
} from "../lib/tree-graph.js";
import { computeTreeStats, type TreeStatsSummary } from "../lib/tree-stats.js";
import {
  loadTreeAssets,
  resetTreeAssetsCache,
  type TreeAssets,
  TreeAssetsMissingError,
} from "../lib/use-tree-data.js";
import type { TreePreview } from "../types.js";

interface TalentViewProps {
  tree: TreeSummary | null;
  buildId: string;
  buildLevel: number | null;
  sourceType?: string | null;
  progressPhrase?: string | null;
  officialSpirit?: number | null;
  ascendancy: string | null;
  pobEngineReady: boolean;
  baselineSimulation: BuildSimulation;
  simulation: BuildSimulation;
  usingDraft: boolean;
  refreshSimulation(): void;
  preview: TreePreview | null;
  onDismissPreview: () => void;
  onSelectJewel: (slot: string) => void;
  draftHashes: number[] | null;
  onHashesChange: (hashes: number[] | null, removed: TreeJewel[]) => void;
  draftJewels: TreeJewel[];
  onRemoveJewel: (jewel: TreeJewel) => void;
  assetPacks?: AssetPacksController;
}

const JEWEL_RARITY_BORDER: Partial<Record<ItemRarity, string>> = {
  normal: "border-slate-500/70",
  magic: "border-[#8888FF]/80 shadow-[0_0_8px_rgba(136,136,255,0.35)]",
  rare: "border-[#FFFF77]/80 shadow-[0_0_8px_rgba(255,255,119,0.3)]",
  unique: "border-[#AF6025] shadow-[0_0_10px_rgba(175,96,37,0.45)]",
};

const JEWEL_RARITY_TEXT: Partial<Record<ItemRarity, string>> = {
  magic: "text-[#8888FF]",
  rare: "text-[#FFFF77]",
  unique: "text-[#AF6025]",
};

const JEWEL_RARITIES = ["normal", "magic", "rare", "unique"] as const;

function jewelForTrade(jewel: TreeJewel) {
  return {
    slot: jewel.socketName,
    itemLevel: null,
    corrupted: false,
    ...jewel.item,
    kind: "jewel" as const,
    name: jewel.jewelName,
    baseType: jewel.item?.baseType ?? null,
    rarity: jewel.item?.rarity ?? JEWEL_RARITIES[jewel.rarity ?? -1] ?? "unknown",
    mods: jewel.item?.mods ?? jewel.mods,
  };
}

function JewelBar({
  jewels,
  onHighlight,
  onLocate,
  onCraft,
  onRemove,
  emptySockets,
  onSelectEmpty,
}: {
  jewels: TreeJewel[];
  onHighlight: (jewel: TreeJewel | null) => void;
  onLocate: (jewel: TreeJewel) => void;
  onCraft: (jewel: TreeJewel) => void;
  onRemove: (jewel: TreeJewel) => void;
  emptySockets: number[];
  onSelectEmpty: (id: number) => void;
}) {
  const { t, game } = useLanguage();
  const openTradeMenu = useTradeItemMenu();
  const preview = useItemPreview<TreeJewel>();
  const active = preview.active?.item ?? null;
  const activeDisplay = active === null ? null : game.jewel(active);
  useEffect(() => {
    onHighlight(active);
  }, [active, onHighlight]);
  if (jewels.length === 0 && emptySockets.length === 0) {
    return (
      <div className="poe-card-frame poe-card-frame-compact mt-2 ml-auto w-fit px-2 py-1.5 text-[11px] text-slate-400">
        {t("珠宝 · 0")}
      </div>
    );
  }
  return (
    <div className="relative z-20 mt-2 ml-auto w-fit max-w-full">
      <div className="relative">
        {preview.active !== null && active !== null && activeDisplay !== null && (
          <ItemPopover
            anchor={preview.active.anchor}
            label={t("珠宝详情")}
            pinned={preview.pinned}
            dismiss={preview.dismiss}
            onContextMenu={(event) =>
              openTradeMenu(event, jewelForTrade(active), () => {
                onRemove(active);
                preview.dismiss();
              })
            }
          >
            <div className="poe-card-frame poe-card-frame-compact p-2 text-[10px]">
              <div className="flex flex-wrap items-center justify-between gap-2 pr-7">
                <div className="min-w-0">
                  <span
                    className={`text-[11px] font-semibold ${
                      JEWEL_RARITY_TEXT[activeDisplay.rarity] ?? "text-slate-300"
                    }`}
                  >
                    {activeDisplay.title}
                  </span>
                  {activeDisplay.subtitle !== null && (
                    <div className="break-words text-slate-400">{activeDisplay.subtitle}</div>
                  )}
                </div>
                <span className="text-slate-500">{game.socket(active.socketName)}</span>
              </div>
              <ul className="mt-1 space-y-0.5 text-[#8888FF]">
                {active.mods.length === 0 && (
                  <li className="text-slate-400">{t("该珠宝未记录词缀。")}</li>
                )}
                {active.mods.map((mod) => {
                  const displayMod = game.mod(mod);
                  const badge =
                    activeDisplay.rarity !== "unique"
                      ? estimateModTier(translateModLine(mod), "jewel")
                      : null;
                  return (
                    <li key={mod} className="flex items-baseline justify-between gap-2">
                      <span>{displayMod}</span>
                      {badge !== null && (
                        <span
                          title={t("按国服常见珠宝数值区间静态参考")}
                          className={`shrink-0 rounded border px-1 text-[9px] font-semibold ${badge.tone}`}
                        >
                          {badge.tier}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
              {preview.pinned && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button type="button" className="poe-btn" onClick={() => onLocate(active)}>
                    {t("定位插槽")}
                  </button>
                  <button
                    type="button"
                    className="poe-btn-gold"
                    onClick={() => {
                      preview.dismiss();
                      onCraft(active);
                    }}
                  >
                    {t("从背包替换")}
                  </button>
                  <button
                    type="button"
                    className="poe-btn"
                    onClick={() => {
                      onRemove(active);
                      preview.dismiss();
                    }}
                  >
                    {t("卸下进背包")}
                  </button>
                </div>
              )}
            </div>
          </ItemPopover>
        )}
        <div className="poe-card-frame poe-card-frame-compact flex flex-wrap items-center gap-1.5 px-2 py-1.5">
          <span className="mr-1 text-[9px] tracking-widest text-gold-dim">{t("珠宝")}</span>
          {emptySockets.map((id) => (
            <button
              key={id}
              type="button"
              className="poe-btn size-8 px-0! py-0!"
              aria-label={t("从背包镶嵌珠宝 · 插槽 {0}", id)}
              onClick={() => onSelectEmpty(id)}
            >
              +
            </button>
          ))}
          {jewels.map((jewel) => {
            const { title, rarity, icons } = game.jewel(jewel);
            return (
              <button
                key={jewel.socketName}
                type="button"
                className={`h-8 w-8 overflow-hidden rounded border bg-black/60 transition-transform hover:scale-110 ${
                  JEWEL_RARITY_BORDER[rarity] ?? JEWEL_RARITY_BORDER.normal
                } ${active?.socketName === jewel.socketName ? "ring-2 ring-gold/80" : ""}`}
                onMouseEnter={(event) => preview.show(jewel, event.currentTarget)}
                onMouseLeave={preview.hide}
                aria-label={t("{0} · {1} · 点击定位", title, game.socket(jewel.socketName))}
                onContextMenu={(event) => {
                  preview.dismiss();
                  openTradeMenu(event, jewelForTrade(jewel), () => onRemove(jewel));
                }}
                onFocus={(event) => preview.show(jewel, event.currentTarget)}
                onBlur={preview.hide}
                onClick={(event) => {
                  preview.toggle(jewel, event.currentTarget);
                  onLocate(jewel);
                }}
              >
                <GameIcon
                  sources={icons}
                  alt=""
                  className="h-full w-full object-contain"
                  loading="lazy"
                  fallback={
                    <span className="flex h-full w-full items-center justify-center text-[10px] text-gold-dim">
                      ◆
                    </span>
                  }
                />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function TreeStatsPanel({
  stats,
  original,
  changed,
}: {
  stats: TreeStatsSummary | null;
  original: TreeStatsSummary | null;
  changed: boolean;
}) {
  const { t, game } = useLanguage();
  const [open, setOpen] = useState(true);
  const visibleBuckets = (stats?.buckets ?? []).filter((bucket) => bucket.entries.length > 0);
  return (
    <div className="poe-card-frame">
      <button
        type="button"
        className="poe-card-title w-full flex-wrap justify-between text-left"
        onClick={() => setOpen((value) => !value)}
      >
        <span>{t("天赋总计属性加成 · 天赋树累加统计")}</span>
        <span className="flex items-center gap-2">
          <span className="poe-chip">
            {stats?.countedLineCount ?? 0} {t("条")}
          </span>
          <span className="text-slate-500">{open ? t("收起 ▲") : t("展开 ▼")}</span>
        </span>
      </button>
      {open && (
        <div className="space-y-3 p-4">
          {stats === null && (
            <div className="text-[11px] text-slate-500">{t("尚未加载天赋树数据。")}</div>
          )}
          {stats !== null && visibleBuckets.length === 0 && (
            <div className="text-[11px] text-slate-500">
              {t("已点亮节点没有可累加的数值属性。")}
            </div>
          )}
          {visibleBuckets.map((bucket) => (
            <div key={bucket.key}>
              <div className="mb-1 text-[10px] font-semibold tracking-widest text-gold-dim">
                {t(bucket.label)}
              </div>
              <div className="flex flex-wrap gap-1">
                {bucket.entries.map((entry) => {
                  const template = entry.text.replace(/-?\d+(?:\.\d+)?/g, "#");
                  const previous = original?.buckets
                    .find((b) => b.key === bucket.key)
                    ?.entries.find((e) => e.text.replace(/-?\d+(?:\.\d+)?/g, "#") === template);
                  const different = changed && previous?.text !== entry.text;
                  return (
                    <span
                      key={entry.text}
                      className={different ? "poe-chip border-gold/60 text-gold" : "poe-chip"}
                    >
                      {different && (
                        <span className="text-slate-500">
                          {previous ? game.mod(previous.text) : t("新增")} →{" "}
                        </span>
                      )}
                      {game.mod(entry.text)}
                      {entry.count > 1 && <span className="text-slate-500"> ×{entry.count}</span>}
                    </span>
                  );
                })}
              </div>
            </div>
          ))}
          {changed && original !== null && stats !== null && (
            <div className="flex flex-wrap gap-1">
              {original.buckets
                .flatMap((b) => b.entries)
                .filter(
                  (entry) =>
                    !stats.buckets
                      .flatMap((b) => b.entries)
                      .some(
                        (e) =>
                          e.text.replace(/-?\d+(?:\.\d+)?/g, "#") ===
                          entry.text.replace(/-?\d+(?:\.\d+)?/g, "#"),
                      ),
                )
                .map((entry) => (
                  <span key={entry.text} className="poe-chip text-ember">
                    {t("移除：")} {game.mod(entry.text)}
                  </span>
                ))}
            </div>
          )}
          {stats !== null && stats.uncounted.length > 0 && (
            <div>
              <div className="mb-1 text-[10px] font-semibold tracking-widest text-slate-600">
                {t("无法数值化（单列，不计入求和）")}
              </div>
              <div className="flex flex-wrap gap-1">
                {stats.uncounted.slice(0, 24).map((entry) => (
                  <span key={entry.text} className="poe-chip text-slate-500">
                    {game.mod(entry.text)}
                  </span>
                ))}
              </div>
            </div>
          )}
          <p className="text-[10px] leading-relaxed text-slate-500">
            {t(
              "说明：仅对「单个数值」的词缀按模板自动求和（构筑 skill_overrides 优先，其次天赋树中文词缀，并含剧情永久奖励）；多数值或纯机制词缀无法相加，单独列出。",
            )}
          </p>
        </div>
      )}
    </div>
  );
}

function TreeSimulation({
  baseline,
  current,
  changed,
  ready,
  onRefresh,
  assetPacks,
}: {
  baseline: BuildSimulation;
  current: BuildSimulation;
  changed: boolean;
  ready: boolean;
  onRefresh: () => void;
  assetPacks?: AssetPacksController | undefined;
}) {
  const { t, game, language } = useLanguage();
  const base = baseline.stats;
  const next = current.stats;
  const errors = [...new Set([baseline.error, current.error].filter(Boolean))];
  const pobPack = assetPacks?.getPack("pack-pob2") ?? null;
  const pobDownloading = pobPack?.state === "downloading" || pobPack?.state === "verifying";
  const metrics = [
    ["DPS", base?.fullDps, next?.fullDps, ""],
    ["EHP", base?.ehp, next?.ehp, ""],
    ["火抗", base?.resists.fire, next?.resists.fire, "%"],
    ["冰抗", base?.resists.cold, next?.resists.cold, "%"],
    ["电抗", base?.resists.lightning, next?.resists.lightning, "%"],
    ["混抗", base?.resists.chaos, next?.resists.chaos, "%"],
  ] as const;
  const fmt = (value: number | null | undefined, unit: string): string =>
    value == null ? "—" : `${value.toLocaleString(language, { maximumFractionDigits: 2 })}${unit}`;
  return (
    <div className="poe-card-frame">
      <div className="poe-card-title flex-wrap justify-between gap-2">
        <span>{t("PoB2 构筑对比 · 已保存 → 当前草稿")}</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {!ready && assetPacks !== undefined && (
            <button
              type="button"
              className="poe-btn-gold text-xs"
              disabled={pobDownloading}
              onClick={() => void assetPacks.install("pack-pob2")}
            >
              {pobDownloading
                ? `${t("下载 PoB2 引擎中")} ${pobPack?.progressPct ?? 0}%`
                : t("下载 PoB2 引擎包 (~7.3 MB)")}
            </button>
          )}
          <span className="poe-chip">
            {!ready
              ? t("引擎未就绪")
              : current.pending || baseline.pending
                ? t("计算中…")
                : changed
                  ? t("临时模拟")
                  : t("原构筑")}
          </span>
        </div>
      </div>
      <div className="grid gap-2 p-3 sm:grid-cols-3 lg:grid-cols-6">
        {metrics.map(([label, before, after, unit]) => {
          const diff = before == null || after == null ? null : after - before;
          return (
            <div key={label} className="poe-card-frame poe-card-frame-compact p-2 text-xs">
              <div className="text-slate-500">{t(label)}</div>
              <div className="text-slate-300">
                {fmt(before, unit)} → {fmt(after, unit)}
              </div>
              {diff !== null && changed && (
                <div
                  className={diff > 0 ? "text-good" : diff < 0 ? "text-ember" : "text-slate-500"}
                >
                  {diff > 0 ? "+" : ""}
                  {fmt(diff, unit === "%" ? ` ${t("个百分点")}` : "")}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {errors.length > 0 && (
        <div className="px-3 pb-2 text-xs text-ember whitespace-pre-wrap break-words">
          {errors.map((message) => t(message)).join("\n")}{" "}
          <button type="button" className="poe-btn" onClick={onRefresh}>
            {t("重试")}
          </button>
        </div>
      )}
      {[...new Set([...baseline.warnings, ...current.warnings])].map((warning) => (
        <p key={warning} title={warning} className="px-3 pb-1 text-[10px] text-orange-300">
          {game.notice(warning)}
        </p>
      ))}
    </div>
  );
}

export function TalentView(props: TalentViewProps) {
  // 构筑或 AI 指令 seq 变化即重建沙盒，重复推荐也重新同步节点和模拟。
  const preview = props.preview?.buildId === props.buildId ? props.preview : null;
  return (
    <TalentSandbox
      key={`${props.buildId}:${preview?.seq ?? "manual"}`}
      {...props}
      preview={preview}
    />
  );
}

const EMPTY_HASHES: number[] = [];
const EMPTY_OVERRIDES: NonNullable<TreeSummary["skillOverrides"]> = [];
const EMPTY_QUEST: string[] = [];

function TalentSandbox({
  tree,
  buildId,
  buildLevel,
  sourceType,
  officialSpirit,
  ascendancy,
  pobEngineReady,
  baselineSimulation,
  simulation,
  usingDraft,
  refreshSimulation,
  preview,
  onDismissPreview,
  onSelectJewel,
  draftHashes,
  onHashesChange,
  draftJewels,
  onRemoveJewel,
  progressPhrase,
  assetPacks,
}: TalentViewProps) {
  const { t, game } = useLanguage();
  const originalHashes = tree?.hashes ?? EMPTY_HASHES;
  const weaponSet1Hashes = tree?.weaponSet1Hashes ?? EMPTY_HASHES;
  const weaponSet2Hashes = tree?.weaponSet2Hashes ?? EMPTY_HASHES;
  const overrides = tree?.skillOverrides ?? EMPTY_OVERRIDES;
  const rawQuestStats = tree?.questStats ?? EMPTY_QUEST;
  const questStats = useMemo(() => rawQuestStats.map(translateModLine), [rawQuestStats]);
  const jewels = draftJewels;
  const currentHashes = draftHashes ?? originalHashes;
  const hashes = preview?.nodes ?? currentHashes;
  const [editError, setEditError] = useState("");
  const [highlightedJewel, setHighlightedJewel] = useState<number | null>(null);
  const [focusJewel, setFocusJewel] = useState<{ id: number; revision: number } | null>(null);
  const [questPointsOpen, setQuestPointsOpen] = useState(false);
  const autoCampaignCompleted = isCampaignCompletedProgress(progressPhrase);
  const [manualCampaignCompleted, setManualCampaignCompleted] = useState<boolean | null>(() => {
    try {
      const saved = window.localStorage.getItem(`poe2:campaign-complete:${buildId}`);
      if (saved === "1") return true;
      if (saved === "0") return false;
      return null;
    } catch {
      return null;
    }
  });
  const campaignCompleted = manualCampaignCompleted ?? autoCampaignCompleted;
  const toggleCampaignCompleted = useCallback(
    (next: boolean) => {
      setManualCampaignCompleted(next);
      try {
        window.localStorage.setItem(`poe2:campaign-complete:${buildId}`, next ? "1" : "0");
      } catch {
        // 忽略受限环境存储失败
      }
    },
    [buildId],
  );
  const [pendingBranchRemove, setPendingBranchRemove] = useState<{
    targetId: number;
    nodes: number[];
    jewelCount: number;
  } | null>(null);
  const branchConfirmRef = useRef<HTMLDialogElement>(null);
  const specialisationCount = tree?.specialisationCount ?? null;

  useEffect(() => {
    const element = branchConfirmRef.current;
    if (!element) return;
    if (pendingBranchRemove !== null) {
      if (!element.open) element.showModal();
    } else if (element.open) {
      element.close();
    }
  }, [pendingBranchRemove]);

  const [assets, setAssets] = useState<TreeAssets | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [treePackMissing, setTreePackMissing] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const treeImportInputRef = useRef<HTMLInputElement>(null);
  const treePackStatus = assetPacks?.getPack("pack-tree") ?? null;

  useEffect(() => {
    let cancelled = false;
    if (reloadToken > 0) {
      resetTreeAssetsCache();
    }
    setLoading(true);
    setLoadError(null);
    loadTreeAssets()
      .then((data) => {
        if (cancelled) return;
        setAssets(data);
        setTreePackMissing(false);
        if (data === null) setLoadError("天赋树数据解析失败。");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof TreeAssetsMissingError) {
          setTreePackMissing(true);
          setLoadError(null);
          return;
        }
        setLoadError(error instanceof Error ? error.message : "天赋树加载失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  useEffect(() => {
    if (treePackMissing && treePackStatus?.state === "installed") {
      setReloadToken((value) => value + 1);
    }
  }, [treePackMissing, treePackStatus?.state]);

  const budget = useMemo(
    () =>
      assets
        ? computeTreePointBudget(
            assets.layout,
            buildLevel,
            originalHashes,
            currentHashes,
            specialisationCount,
            ascendancy,
            weaponSet1Hashes,
            weaponSet2Hashes,
            campaignCompleted,
          )
        : null,
    [
      assets,
      buildLevel,
      originalHashes,
      currentHashes,
      specialisationCount,
      ascendancy,
      weaponSet1Hashes,
      weaponSet2Hashes,
      campaignCompleted,
    ],
  );
  const unmappedCount = useMemo(() => {
    if (!assets) return 0;
    let missing = 0;
    for (const id of new Set(hashes)) {
      if (!assets.layout.nodes.has(id)) missing++;
    }
    return missing;
  }, [assets, hashes]);
  const activeAscendancyId = budget?.activeAscendancyId ?? null;
  const previewBudget = useMemo(
    () =>
      assets && preview
        ? computeTreePointBudget(
            assets.layout,
            buildLevel,
            originalHashes,
            preview.nodes,
            specialisationCount,
            ascendancy,
            weaponSet1Hashes,
            weaponSet2Hashes,
            campaignCompleted,
          )
        : null,
    [
      assets,
      preview,
      buildLevel,
      originalHashes,
      specialisationCount,
      ascendancy,
      weaponSet1Hashes,
      weaponSet2Hashes,
      campaignCompleted,
    ],
  );
  const graph = useMemo(
    () => (assets ? createTreeGraph(assets.layout, originalHashes, activeAscendancyId) : null),
    [assets, originalHashes, activeAscendancyId],
  );
  const routeError =
    preview === null
      ? null
      : assets
        ? validateTreeRoute(
            assets.layout,
            buildLevel,
            originalHashes,
            currentHashes,
            preview.nodes,
            ascendancy,
            weaponSet1Hashes,
            weaponSet2Hashes,
            campaignCompleted,
          )
        : "等待天赋树加载后校验推荐路线。";
  const allocated = useMemo(() => new Set(hashes), [hashes]);
  const originalAllocated = useMemo(() => new Set(originalHashes), [originalHashes]);
  const added = hashes.filter((id) => !originalAllocated.has(id)).length;
  const removed = originalHashes.filter((id) => !allocated.has(id)).length;
  const changed = added + removed > 0;
  const jewelIds = useMemo(
    () =>
      new Set(
        jewels.flatMap((jewel) => {
          const id = assets ? jewelSocketId(jewel.socketName, assets.layout) : null;
          return id === null ? [] : [id];
        }),
      ),
    [assets, jewels],
  );
  const jewelsBySocketId = useMemo(() => {
    const result = new Map<number, CanvasJewelInfo>();
    if (!assets) return result;
    for (const jewel of jewels) {
      const id = jewelSocketId(jewel.socketName, assets.layout);
      if (id === null) continue;
      const display = game.jewel(jewel);
      result.set(id, {
        title: display.title,
        subtitle: display.subtitle,
        rarity: display.rarity,
        socketName: jewel.socketName,
        mods: jewel.mods,
      });
    }
    return result;
  }, [assets, jewels, game]);
  const jewelRadii = useMemo(() => {
    const result = new Map<number, ReturnType<typeof jewelRadiusHint>>();
    if (!assets) return result;
    for (const jewel of jewels) {
      const id = jewelSocketId(jewel.socketName, assets.layout);
      if (id !== null) result.set(id, jewelRadiusHint(jewel.mods));
    }
    return result;
  }, [assets, jewels]);
  const resolveJewel = useCallback(
    (jewel: TreeJewel | null) =>
      jewel && assets ? jewelSocketId(jewel.socketName, assets.layout) : null,
    [assets],
  );
  const highlightJewel = useCallback(
    (jewel: TreeJewel | null) => setHighlightedJewel(resolveJewel(jewel)),
    [resolveJewel],
  );
  const locateJewel = (jewel: TreeJewel): void => {
    const id = resolveJewel(jewel);
    if (id === null) {
      setEditError("未能匹配该珠宝插槽的节点 ID。");
      return;
    }
    setFocusJewel((old) => ({ id, revision: (old?.revision ?? 0) + 1 }));
  };
  const previewPath = useCallback(
    (id: number) =>
      graph && preview === null ? shortestAllocationPath(graph, allocated, id) : null,
    [graph, allocated, preview],
  );
  const previewRemoval = useCallback(
    (id: number) => (graph && preview === null ? removableBranch(graph, allocated, id) : null),
    [graph, allocated, preview],
  );
  const allocationError = useCallback(
    (id: number, path: readonly number[] | null): string | null => {
      if (!assets || !budget || preview !== null || allocated.has(id)) return null;
      const node = assets.layout.nodes.get(id);
      if (!node || node.isClassStart || node.isAscendancyStart) return null;
      return (
        canAllocatePath(budget, assets.layout, path ?? [id]) ??
        (path === null ? "此节点无法从当前构筑连通。" : null)
      );
    },
    [assets, budget, preview, allocated],
  );
  const setDraftHashes = (next: number[] | null) => {
    const allocatedNext = new Set(next ?? originalHashes);
    const allocatedCurrent = new Set(currentHashes);
    const removed = jewels.filter((jewel) => {
      const id = resolveJewel(jewel);
      return id !== null && allocatedCurrent.has(id) && !allocatedNext.has(id);
    });
    onHashesChange(next, removed);
  };
  const toggleNode = (id: number, removeSocket: boolean): void => {
    if (!graph || !assets || !budget) return;
    setEditError("");
    if (preview !== null) {
      setEditError("请先采用推荐路线或退出预览，再编辑天赋。");
      return;
    }
    if (allocated.has(id)) {
      if (assets.layout.nodes.get(id)?.isJewelSocket && !removeSocket) {
        onSelectJewel(`插槽 ${id}`);
        return;
      }
      const branch = removableBranch(graph, allocated, id);
      if (branch === null) {
        setEditError("无法取消这个节点：该节点为职业/升华起点，或未与起点连通。");
        return;
      }
      if (branch.length === 1) {
        setDraftHashes(hashes.filter((n) => n !== id));
        return;
      }
      const jewelCount = jewels.filter((jewel) => {
        const socketId = resolveJewel(jewel);
        return socketId !== null && branch.includes(socketId);
      }).length;
      setPendingBranchRemove({ targetId: id, nodes: branch, jewelCount });
      return;
    }
    const path = previewPath(id);
    const error = allocationError(id, path);
    if (error !== null) {
      setEditError(error);
      return;
    }
    if (!path) {
      setEditError("此节点无法从当前构筑连通。");
      return;
    }
    setDraftHashes([...new Set([...hashes, ...path])]);
  };
  const originalStats = useMemo(
    () =>
      assets && tree
        ? computeTreeStats({
            hashes: originalHashes,
            nodes: assets.layout.nodes,
            overrides,
            questStats,
          })
        : null,
    [assets, tree, originalHashes, overrides, questStats],
  );

  const treeStats = useMemo<TreeStatsSummary | null>(() => {
    if (tree === null || assets === null) return null;
    return computeTreeStats({
      hashes,
      nodes: assets.layout.nodes,
      overrides,
      questStats,
    });
  }, [assets, hashes, overrides, questStats, tree]);

  return (
    <div className="space-y-4">
      {preview !== null && (
        <div className="poe-card-frame poe-card-frame-compact px-3 py-2 text-xs text-cyan-200">
          {t("AI 推荐路线 ·")} {preview.summary ?? t("{0} 个节点", preview.nodes.length)}{" "}
          {t("· 临时预览，未修改存档")}{" "}
          <button
            type="button"
            className="poe-btn"
            disabled={routeError !== null}
            onClick={() => {
              if (routeError !== null) {
                setEditError(routeError);
                return;
              }
              setDraftHashes([...new Set(preview.nodes)]);
            }}
          >
            {t("采用推荐路线")}
          </button>
          <button type="button" className="poe-btn" onClick={onDismissPreview}>
            {t("退出预览")}
          </button>
          {previewBudget !== null && (
            <p className="mt-1">
              {t("推荐路线：普通")} {previewBudget.normalUsed} / {previewBudget.normalTotal}{" "}
              {t("· 升华")} {previewBudget.ascUsed} / {previewBudget.ascendancyTotal}
            </p>
          )}
          {routeError !== null && (
            <p role="status" className="mt-1 text-ember">
              {routeError}
            </p>
          )}
        </div>
      )}
      <div className="space-y-4">
        <div className="min-w-0">
          <div className="poe-card-frame relative">
            <div className="poe-card-title flex-wrap justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h2>{t("天赋星图")}</h2>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {budget !== null && (
                  <>
                    <button
                      type="button"
                      onClick={() => setQuestPointsOpen(true)}
                      title={t("点击查看天赋点数构成与剧情任务位置")}
                      className={`poe-chip cursor-pointer transition-colors hover:border-gold ${
                        budget.normalRemaining < 0
                          ? "text-ember"
                          : budget.normalRemaining > 0
                            ? "text-good"
                            : "text-slate-100"
                      }`}
                    >
                      <span>
                        {preview !== null ? t("当前方案 · ") : ""}
                        {budget.normalRemaining !== 0
                          ? t(
                              "天赋点 {0}/{1}（剩 {2}）",
                              budget.normalUsed,
                              budget.normalTotal,
                              budget.normalRemaining,
                            )
                          : t("天赋点 {0}/{1}", budget.normalUsed, budget.normalTotal)}
                      </span>
                      <span className="rounded border border-gold-dim/40 bg-black/40 px-1 text-[9px] leading-tight text-gold/85">
                        {t("剧情来源")}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuestPointsOpen(true)}
                      title={t("点击查看升华天赋点来源（共 8 点）")}
                      className={`poe-chip cursor-pointer transition-colors hover:border-gold ${
                        budget.ascRemaining < 0 ? "text-ember" : "text-gold"
                      }`}
                    >
                      {t("升华 {0}/{1}", budget.ascUsed, budget.ascendancyTotal)}
                      {activeAscendancyId === null ? t(" · 未选择") : ""}
                    </button>
                  </>
                )}
                {unmappedCount > 0 && (
                  <span
                    className="poe-chip border-amber-500/40 text-amber-200/90"
                    title={t(
                      "快照中有 {0} 个节点 ID 暂未收录到本地天赋树字典（通常为新版本线上热更节点），图上暂无法显示。",
                      unmappedCount,
                    )}
                  >
                    {t("未收录节点 {0}", unmappedCount)}
                  </span>
                )}
                {jewels.length > 0 && (
                  <span className="poe-chip">
                    {t("珠宝")} {jewels.length}
                  </span>
                )}
                {budget !== null && (budget.weaponSet1Used > 0 || budget.weaponSet2Used > 0) && (
                  <span className="poe-chip">
                    <span>{t("双武器")}</span>
                    <span className="inline-flex items-center gap-1 text-[#fca5a5]">
                      <span className="size-1.5 rounded-full bg-[#E05245]" />
                      I:{budget.weaponSet1Used}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[#7dd3fc]">
                      <span className="size-1.5 rounded-full bg-[#38BDF8]" />
                      II:{budget.weaponSet2Used}
                    </span>
                  </span>
                )}
                {changed && (
                  <>
                    <span className="poe-chip text-gold">
                      {t("沙盒 +")}
                      {added} / -{removed}
                    </span>
                    <button
                      type="button"
                      className="poe-btn"
                      disabled={preview !== null}
                      onClick={() => {
                        setDraftHashes(null);
                        setEditError("");
                      }}
                    >
                      {t("重置回原构筑")}
                    </button>
                  </>
                )}
              </div>
            </div>
            <div className="relative p-1.5 sm:p-3">
              {tree === null ? (
                <div className="flex h-[620px] items-center justify-center text-[11px] text-slate-500">
                  {t("尚未加载天赋数据，请先导入构筑。")}
                </div>
              ) : treePackMissing ? (
                <div className="flex h-[460px] items-center justify-center p-4">
                  <div className="poe-card-frame max-w-md space-y-3 bg-abyss/90 p-5 text-center text-xs">
                    <h3 className="text-sm font-semibold text-gold">
                      {t("尚未下载天赋星图资源包")}
                    </h3>
                    <p className="leading-relaxed text-slate-300">
                      {t(
                        "为将客户端安装包压缩至 2~4 MB，星图节点坐标与 22 张高清雪碧图（约 7.5 MB）已拆为按需懒加载子包，一次下载并经 SHA-256 校验后永久离线可用。",
                      )}
                    </p>
                    {treePackStatus &&
                      (treePackStatus.state === "downloading" ||
                        treePackStatus.state === "verifying") && (
                        <div className="space-y-1 text-left">
                          <div className="h-2 w-full overflow-hidden rounded bg-slate-800">
                            <div
                              className="h-full bg-gold transition-all duration-150"
                              style={{ width: `${Math.max(4, treePackStatus.progressPct)}%` }}
                            />
                          </div>
                          <div className="flex justify-between text-[11px] text-slate-400">
                            <span>
                              {treePackStatus.state === "verifying"
                                ? t("正在校验 SHA-256 并原子解包…")
                                : `${t("下载中")} ${treePackStatus.progressPct}%`}
                            </span>
                            <span>
                              {(treePackStatus.receivedBytes / (1024 * 1024)).toFixed(1)} /{" "}
                              {(treePackStatus.totalBytes / (1024 * 1024)).toFixed(1)} MB
                            </span>
                          </div>
                        </div>
                      )}
                    {treePackStatus?.error && (
                      <p className="text-[11px] text-ember">{t(treePackStatus.error)}</p>
                    )}
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        className="poe-btn-gold"
                        disabled={
                          treePackStatus?.state === "downloading" ||
                          treePackStatus?.state === "verifying"
                        }
                        onClick={() => {
                          if (!assetPacks) return;
                          void assetPacks.install("pack-tree").then((ok) => {
                            if (ok) {
                              resetTreeAssetsCache();
                              setReloadToken((value) => value + 1);
                            }
                          });
                        }}
                      >
                        {t("一键下载星图资源包（~7.5 MB）")}
                      </button>
                      {assetPacks !== undefined && (
                        <>
                          <input
                            ref={treeImportInputRef}
                            type="file"
                            accept=".tar.gz,.tgz,application/gzip"
                            className="sr-only"
                            aria-label={t("导入天赋星图离线资源包")}
                            onChange={(event) => {
                              const file = event.currentTarget.files?.[0];
                              event.currentTarget.value = "";
                              if (!file) return;
                              void assetPacks.importArchive("pack-tree", file).then((ok) => {
                                if (ok) {
                                  resetTreeAssetsCache();
                                  setReloadToken((value) => value + 1);
                                }
                              });
                            }}
                          />
                          <button
                            type="button"
                            className="poe-btn"
                            onClick={() => treeImportInputRef.current?.click()}
                          >
                            {t("导入离线包 (.tar.gz)")}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <TalentCanvas
                  layout={assets?.layout ?? null}
                  sprites={assets?.sprites ?? null}
                  loading={loading}
                  hashes={hashes}
                  weaponSet1Hashes={weaponSet1Hashes}
                  weaponSet2Hashes={weaponSet2Hashes}
                  overrides={overrides}
                  specialisationCount={specialisationCount}
                  originalHashes={originalHashes}
                  activeAscendancyId={activeAscendancyId}
                  roots={graph?.roots}
                  initialFocusHashes={preview?.nodes ?? null}
                  jewelIds={jewelIds}
                  jewelRadii={jewelRadii}
                  jewelsBySocketId={jewelsBySocketId}
                  highlightedJewel={highlightedJewel}
                  focusJewel={focusJewel}
                  previewPath={previewPath}
                  previewRemoval={previewRemoval}
                  allocationError={allocationError}
                  onToggleNode={toggleNode}
                />
              )}
              <JewelBar
                jewels={jewels}
                emptySockets={
                  assets && preview === null
                    ? allocatedJewelSockets(assets.layout, currentHashes).filter(
                        (id) => !jewelIds.has(id),
                      )
                    : []
                }
                onSelectEmpty={(id) => onSelectJewel(`插槽 ${id}`)}
                onHighlight={highlightJewel}
                onLocate={locateJewel}
                onRemove={onRemoveJewel}
                onCraft={(jewel) => {
                  const id = resolveJewel(jewel);
                  if (id !== null) onSelectJewel(`插槽 ${id}`);
                  else setEditError("未能匹配珠宝插槽，无法替换。");
                }}
              />
              {editError && (
                <p role="status" className="mt-2 text-xs text-ember">
                  {t(editError)}
                </p>
              )}
              <p className="mt-3 text-[10px] leading-relaxed text-slate-500">
                {t("坐标 / 连线 / 图标来自国服天赋树数据（")}
                {assets?.layout.nodes.size ?? "—"} {t("节点 /")}{" "}
                {assets?.layout.edges.length ?? "—"}{" "}
                {t(
                  "连线），悬停名称与词缀为纯中文（自选五维属性优先）。青色为已镶嵌珠宝，实线圈为已知基础半径，虚线圈仅定位示意（快照未提供半径类型）；悬停天赋预览最短路径，点击临时加点。",
                )}
                {loadError !== null && <span className="text-ember"> {t(loadError)}</span>}
              </p>
            </div>
          </div>
        </div>

        <TreeSimulation
          baseline={baselineSimulation}
          current={simulation}
          changed={usingDraft}
          ready={pobEngineReady}
          onRefresh={refreshSimulation}
          assetPacks={assetPacks}
        />
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
          <TreeStatsPanel stats={treeStats} original={originalStats} changed={changed} />
          <div className="space-y-4">
            <div className="poe-card-frame">
              <div className="poe-card-title flex-wrap justify-between">
                <span title={t("过路五维属性小点（+5 力量/敏捷/智慧）及局部词缀覆写记录")}>
                  {t("自选属性小点")}
                </span>
                <span className="poe-chip">
                  {overrides.length} {t("个")}
                </span>
              </div>
              <div className="max-h-80 space-y-1.5 overflow-y-auto p-4">
                {overrides.length === 0 && (
                  <div className="text-[11px] text-slate-500">
                    {t("该构筑没有自选属性或覆写节点记录。")}
                  </div>
                )}
                {overrides.map((entry) => (
                  <div
                    key={entry.nodeId}
                    className="poe-card-frame poe-card-frame-compact px-2.5 py-1.5"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-300">
                        {entry.name ? game.mod(entry.name) : t("未命名节点")}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">#{entry.nodeId}</span>
                    </div>
                    {entry.stats.length > 0 && (
                      <div className="mt-0.5 text-[10px] text-gold/80">
                        {entry.stats.map(game.mod).join(" · ")}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
        <QuestRewardsSection
          rawQuestStats={rawQuestStats}
          sourceType={sourceType ?? null}
          officialSpirit={officialSpirit ?? null}
        />
      </div>

      <QuestPointsDialog
        open={questPointsOpen}
        onClose={() => setQuestPointsOpen(false)}
        budget={budget}
        buildLevel={buildLevel}
        unmappedCount={unmappedCount}
        progressPhrase={progressPhrase ?? null}
        campaignCompleted={campaignCompleted}
        onToggleCampaignCompleted={toggleCampaignCompleted}
      />

      <dialog
        ref={branchConfirmRef}
        aria-labelledby="branch-remove-title"
        onCancel={(event) => {
          event.preventDefault();
          setPendingBranchRemove(null);
        }}
        onMouseDown={(event) => {
          if (event.target === branchConfirmRef.current) setPendingBranchRemove(null);
        }}
        className="poe-card-frame fixed inset-0 m-auto max-h-[82dvh] w-[calc(100%-1.5rem)] max-w-md overflow-hidden text-slate-200 backdrop:bg-black/75"
      >
        {pendingBranchRemove !== null &&
          (() => {
            const targetNode = assets?.layout.nodes.get(pendingBranchRemove.targetId);
            const notableNames: string[] = [];
            let smallCount = 0;
            for (const nodeId of pendingBranchRemove.nodes) {
              const node = assets?.layout.nodes.get(nodeId);
              if (!node) {
                smallCount++;
                continue;
              }
              if (
                node.isKeystone ||
                node.isNotable ||
                node.isJewelSocket ||
                nodeId === pendingBranchRemove.targetId
              ) {
                notableNames.push(node.name || `#${nodeId}`);
              } else {
                smallCount++;
              }
            }
            const targetName = targetNode?.name || `#${pendingBranchRemove.targetId}`;
            const removeSet = new Set(pendingBranchRemove.nodes);
            return (
              <>
                <div className="poe-card-title justify-between bg-panel-2/90">
                  <span id="branch-remove-title">{t("确认取消整条天赋分支")}</span>
                  <button
                    type="button"
                    className="poe-btn px-2! py-0.5!"
                    onClick={() => setPendingBranchRemove(null)}
                  >
                    {t("取消")}
                  </button>
                </div>
                <div className="space-y-3 bg-abyss/95 p-4 text-xs">
                  <p className="leading-relaxed text-slate-200">
                    {t(
                      "取消「{0}」会断开下游连接，将一并取消共 {1} 个已分配天赋节点：",
                      targetName,
                      pendingBranchRemove.nodes.length,
                    )}
                  </p>
                  <div className="max-h-40 space-y-1 overflow-y-auto rounded border border-gold-dim/30 bg-black/45 p-2.5 text-[11px]">
                    {notableNames.slice(0, 10).map((name) => (
                      <div key={name} className="flex items-center gap-1.5 text-gold">
                        <span>◆</span>
                        <span className="truncate">{name}</span>
                      </div>
                    ))}
                    {notableNames.length > 10 && (
                      <div className="text-slate-400">
                        {t("…及其他 {0} 个核心/大点", notableNames.length - 10)}
                      </div>
                    )}
                    {smallCount > 0 && (
                      <div className="text-slate-400">
                        {t("包含 {0} 个普通连接节点", smallCount)}
                      </div>
                    )}
                  </div>
                  {pendingBranchRemove.jewelCount > 0 && (
                    <p className="rounded border border-orange-500/40 bg-orange-950/35 px-2.5 py-1.5 text-[11px] text-orange-200">
                      {t(
                        "注意：该分支包含 {0} 颗已镶嵌珠宝，确认后将自动卸下并放回角色背包。",
                        pendingBranchRemove.jewelCount,
                      )}
                    </p>
                  )}
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      className="poe-btn"
                      onClick={() => setPendingBranchRemove(null)}
                    >
                      {t("保留")}
                    </button>
                    <button
                      type="button"
                      className="poe-btn-gold"
                      onClick={() => {
                        setDraftHashes(hashes.filter((n) => !removeSet.has(n)));
                        setPendingBranchRemove(null);
                      }}
                    >
                      {t("确认取消（{0} 点）", pendingBranchRemove.nodes.length)}
                    </button>
                  </div>
                </div>
              </>
            );
          })()}
      </dialog>
    </div>
  );
}
