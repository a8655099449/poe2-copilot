import type { OfficialPanel, TreeJewel, TreeSummary } from "@poe2-copilot/contracts";
import { useEffect, useMemo, useState } from "react";
import { DpsPanel } from "../components/DpsPanel.js";
import { TalentCanvas } from "../components/TalentCanvas.js";
import { estimateModTier } from "../lib/mod-tier.js";
import { lookupItemIcon, translateItemName, translateModLine } from "../lib/poe2-cn-dict.js";
import { computeTreeStats, type TreeStatsSummary } from "../lib/tree-stats.js";
import { loadTreeAssets, type TreeAssets } from "../lib/use-tree-data.js";

interface TalentViewProps {
  tree: TreeSummary | null;
  official: OfficialPanel | null;
  buildId: string;
  pobEngineReady: boolean;
  isPob2Build: boolean;
}

const JEWEL_RARITY_BORDER: Readonly<Record<number, string>> = {
  0: "border-slate-500/70",
  1: "border-[#8888FF]/80 shadow-[0_0_8px_rgba(136,136,255,0.35)]",
  2: "border-[#FFFF77]/80 shadow-[0_0_8px_rgba(255,255,119,0.3)]",
  3: "border-[#AF6025] shadow-[0_0_10px_rgba(175,96,37,0.45)]",
};

const JEWEL_RARITY_TEXT: Readonly<Record<number, string>> = {
  0: "text-slate-300",
  1: "text-[#8888FF]",
  2: "text-[#FFFF77]",
  3: "text-[#AF6025]",
};

function JewelBar({ jewels }: { jewels: TreeJewel[] }) {
  const [hovered, setHovered] = useState<TreeJewel | null>(null);
  const [pinned, setPinned] = useState<TreeJewel | null>(null);
  const active = pinned ?? hovered;
  if (jewels.length === 0) {
    return (
      <div className="absolute bottom-3 right-3 z-20">
        <span className="poe-chip text-slate-500">珠宝 · 0</span>
      </div>
    );
  }
  return (
    <div className="absolute bottom-3 right-3 z-20 flex items-end gap-2">
      <div className="relative">
        {active !== null && (
          <div className="absolute bottom-full right-0 mb-2 w-[300px] rounded border border-gold-dim/50 bg-abyss/97 px-3 py-2 text-[10px] shadow-[0_10px_36px_rgba(0,0,0,0.7)]">
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-[11px] font-semibold ${
                  JEWEL_RARITY_TEXT[active.rarity ?? 0] ?? "text-slate-300"
                }`}
              >
                {translateItemName(active.jewelName, active.rarity === 3 ? "unique" : undefined)}
              </span>
              <span className="text-slate-500">{active.socketName}</span>
            </div>
            <ul className="mt-1 space-y-0.5 text-[#8888FF]">
              {active.mods.length === 0 && <li className="text-slate-400">该珠宝未记录词缀。</li>}
              {active.mods.map((mod) => {
                const displayMod = translateModLine(mod);
                const badge =
                  (active.rarity ?? 0) !== 3 ? estimateModTier(displayMod, "jewel") : null;
                return (
                  <li key={mod} className="flex items-baseline justify-between gap-2">
                    <span>{displayMod}</span>
                    {badge !== null && (
                      <span
                        title="按国服常见珠宝数值区间静态参考"
                        className={`shrink-0 rounded border px-1 text-[9px] font-semibold ${badge.tone}`}
                      >
                        {badge.tier}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        <div className="flex items-center gap-1.5 rounded border border-gold-dim/50 bg-abyss/90 px-2 py-1.5 shadow-[0_6px_20px_rgba(0,0,0,0.55)]">
          <span className="mr-1 text-[9px] tracking-widest text-gold-dim">珠宝</span>
          {jewels.map((jewel) => {
            const rarity = jewel.rarity ?? 0;
            const jewelTitle = translateItemName(
              jewel.jewelName,
              rarity === 3 ? "unique" : undefined,
            );
            const resolvedIcon =
              jewel.icon !== null && jewel.icon !== undefined
                ? jewel.icon
                : lookupItemIcon(jewel.jewelName, null, rarity === 3 ? "unique" : undefined);
            return (
              <button
                key={jewel.socketName}
                type="button"
                className={`h-8 w-8 overflow-hidden rounded border bg-black/60 transition-transform hover:scale-110 ${
                  JEWEL_RARITY_BORDER[rarity] ?? JEWEL_RARITY_BORDER[0]
                } ${active?.socketName === jewel.socketName ? "ring-2 ring-gold/80" : ""}`}
                onMouseEnter={() => setHovered(jewel)}
                onMouseLeave={() => setHovered(null)}
                onClick={() => setPinned((current) => (current === jewel ? null : jewel))}
              >
                {resolvedIcon !== null ? (
                  <img
                    src={resolvedIcon}
                    alt={jewelTitle}
                    className="h-full w-full object-contain"
                    loading="lazy"
                  />
                ) : (
                  <span className="flex h-full w-full items-center justify-center text-[10px] text-gold-dim">
                    ◆
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function TreeStatsPanel({ stats }: { stats: TreeStatsSummary | null }) {
  const [open, setOpen] = useState(true);
  const visibleBuckets = (stats?.buckets ?? []).filter((bucket) => bucket.entries.length > 0);
  return (
    <div className="poe-card">
      <button
        type="button"
        className="poe-card-title w-full justify-between text-left"
        onClick={() => setOpen((value) => !value)}
      >
        <span>天赋总计属性加成 · 天赋树累加统计</span>
        <span className="flex items-center gap-2">
          <span className="poe-chip">{stats?.countedLineCount ?? 0} 条</span>
          <span className="text-slate-500">{open ? "收起 ▲" : "展开 ▼"}</span>
        </span>
      </button>
      {open && (
        <div className="space-y-3 p-4">
          {stats === null && <div className="text-[11px] text-slate-500">尚未加载天赋树数据。</div>}
          {stats !== null && visibleBuckets.length === 0 && (
            <div className="text-[11px] text-slate-500">已点亮节点没有可累加的数值属性。</div>
          )}
          {visibleBuckets.map((bucket) => (
            <div key={bucket.key}>
              <div className="mb-1 text-[10px] font-semibold tracking-widest text-gold-dim">
                {bucket.label}
              </div>
              <div className="flex flex-wrap gap-1">
                {bucket.entries.map((entry) => (
                  <span key={entry.text} className="poe-chip">
                    {entry.text}
                    {entry.count > 1 && <span className="text-slate-500"> ×{entry.count}</span>}
                  </span>
                ))}
              </div>
            </div>
          ))}
          {stats !== null && stats.uncounted.length > 0 && (
            <div>
              <div className="mb-1 text-[10px] font-semibold tracking-widest text-slate-600">
                无法数值化（单列，不计入求和）
              </div>
              <div className="flex flex-wrap gap-1">
                {stats.uncounted.slice(0, 24).map((entry) => (
                  <span key={entry.text} className="poe-chip text-slate-500">
                    {entry.text}
                  </span>
                ))}
              </div>
            </div>
          )}
          <p className="text-[10px] leading-relaxed text-slate-500">
            说明：仅对「单个数值」的词缀按模板自动求和（构筑 skill_overrides 优先，其次
            wegame_tree.json 中文 stats，并含剧情永久奖励）；多数值或纯机制词缀无法相加，单独列出。
          </p>
        </div>
      )}
    </div>
  );
}

export function TalentView({
  tree,
  official,
  buildId,
  pobEngineReady,
  isPob2Build,
}: TalentViewProps) {
  const hashes = tree?.hashes ?? [];
  const overrides = tree?.skillOverrides ?? [];
  const questStats = tree?.questStats ?? [];
  const jewels = tree?.jewels ?? [];
  const specialisationCount = tree?.specialisationCount ?? null;

  const [assets, setAssets] = useState<TreeAssets | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loadTreeAssets()
      .then((data) => {
        if (cancelled) return;
        setAssets(data);
        if (data === null) setLoadError("wegame_tree.json 解析失败。");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : "天赋树加载失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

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
      <DpsPanel
        official={official}
        pobEngineReady={pobEngineReady}
        isPob2Build={isPob2Build}
        buildId={buildId}
        variant="banner"
      />

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <div className="poe-card relative">
            <div className="poe-card-title flex-wrap justify-between gap-2">
              <span>天赋星图 · WeGame 官方坐标</span>
              <div className="flex flex-wrap gap-1">
                <span className="poe-chip">已点亮 {hashes.length}</span>
                <span className="poe-chip">属性改写 {overrides.length}</span>
                <span className="poe-chip">珠宝 {tree?.jewelCount ?? jewels.length}</span>
                <span className="poe-chip">双武器专精 {specialisationCount ?? "—"}</span>
              </div>
            </div>
            <div className="relative p-3">
              {tree === null ? (
                <div className="flex h-[620px] items-center justify-center text-[11px] text-slate-500">
                  尚未加载天赋数据，请先导入构筑。
                </div>
              ) : (
                <TalentCanvas
                  layout={assets?.layout ?? null}
                  sprites={assets?.sprites ?? null}
                  loading={loading}
                  hashes={hashes}
                  overrides={overrides}
                  specialisationCount={specialisationCount}
                />
              )}
              <JewelBar jewels={jewels} />
              <p className="mt-3 text-[10px] leading-relaxed text-slate-500">
                坐标 / 连线 / 图标来自 WeGame 国服 wegame_tree.json（
                {assets?.layout.nodes.size ?? "—"} 节点 / {assets?.layout.edges.length ?? "—"}{" "}
                连线），悬停名称与词缀为纯中文（构筑 skill_overrides 优先）。
                {loadError !== null && <span className="text-ember"> {loadError}</span>}
              </p>
            </div>
          </div>

          <TreeStatsPanel stats={treeStats} />
        </div>

        <div className="space-y-4">
          <div className="poe-card">
            <div className="poe-card-title justify-between">
              <span>属性改写节点</span>
              <span className="poe-chip">{overrides.length} 个</span>
            </div>
            <div className="max-h-64 space-y-1.5 overflow-y-auto p-4">
              {overrides.length === 0 && (
                <div className="text-[11px] text-slate-500">该构筑没有 skill_overrides 记录。</div>
              )}
              {overrides.map((entry) => (
                <div
                  key={entry.nodeId}
                  className="rounded border border-gold-dim/20 bg-abyss/40 px-2.5 py-1.5"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-300">{entry.name ?? "未命名节点"}</span>
                    <span className="font-mono text-[10px] text-slate-500">#{entry.nodeId}</span>
                  </div>
                  {entry.stats.length > 0 && (
                    <div className="mt-0.5 text-[10px] text-gold/80">{entry.stats.join(" · ")}</div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="poe-card">
            <div className="poe-card-title justify-between">
              <span>剧情永久奖励</span>
              <span className="poe-chip">{questStats.length} 项</span>
            </div>
            <ul className="max-h-56 space-y-1 overflow-y-auto p-4 text-[11px] text-slate-300">
              {questStats.length === 0 && <li className="text-slate-500">未记录 quest_stats。</li>}
              {questStats.map((stat) => (
                <li key={stat} className="flex gap-2">
                  <span className="text-gold-dim">◆</span>
                  <span>{stat}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
