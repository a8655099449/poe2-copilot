import type { TreeSummary } from "@poe2-copilot/contracts";
import { useEffect, useState } from "react";
import { TalentCanvas } from "../components/TalentCanvas.js";
import type { TreeLayout } from "../lib/tree-layout.js";
import { loadTreeLayout } from "../lib/use-tree-data.js";

interface TalentViewProps {
  tree: TreeSummary | null;
}

export function TalentView({ tree }: TalentViewProps) {
  const hashes = tree?.hashes ?? [];
  const overrides = tree?.skillOverrides ?? [];
  const questStats = tree?.questStats ?? [];
  const jewels = tree?.jewels ?? [];
  const specialisationCount = tree?.specialisationCount ?? null;

  const [layout, setLayout] = useState<TreeLayout | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [jewelsOpen, setJewelsOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loadTreeLayout()
      .then((data) => {
        if (!cancelled) {
          setLayout(data);
          if (data === null) setLoadError("官方 tree.json 解析失败。");
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : "天赋树加载失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
      <div className="poe-card relative">
        <div className="poe-card-title flex-wrap justify-between gap-2">
          <span>天赋星图 · 官方坐标</span>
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
              layout={layout}
              loading={loading}
              hashes={hashes}
              overrides={overrides}
              specialisationCount={specialisationCount}
            />
          )}
          <button
            type="button"
            className="poe-btn-gold absolute right-6 top-8 z-20 shadow-[0_6px_20px_rgba(0,0,0,0.55)]"
            onClick={() => setJewelsOpen((open) => !open)}
          >
            珠宝页 · {jewels.length}
          </button>
          {jewelsOpen && (
            <div className="absolute bottom-3 right-3 top-8 z-10 flex w-[300px] flex-col rounded border border-magic/40 bg-abyss/95 shadow-[0_10px_36px_rgba(0,0,0,0.65)]">
              <div className="flex items-center justify-between border-b border-magic/25 px-3 py-2 text-xs font-semibold text-magic">
                <span>珠宝抽屉</span>
                <button
                  type="button"
                  className="text-slate-500 hover:text-gold"
                  onClick={() => setJewelsOpen(false)}
                >
                  收起 ✕
                </button>
              </div>
              <div className="flex-1 space-y-2 overflow-y-auto p-3">
                {jewels.length === 0 && (
                  <div className="text-[11px] text-slate-500">该构筑未镶嵌珠宝。</div>
                )}
                {jewels.map((jewel) => (
                  <div
                    key={jewel.socketName}
                    className="rounded border border-magic/30 bg-panel/70 px-2.5 py-1.5"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-magic">{jewel.jewelName}</span>
                      <span className="text-[10px] text-slate-500">{jewel.socketName}</span>
                    </div>
                    <ul className="mt-0.5 space-y-0.5 text-[10px] text-slate-400">
                      {jewel.mods.map((mod) => (
                        <li key={mod}>{mod}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          )}
          <p className="mt-3 text-[10px] leading-relaxed text-slate-500">
            坐标来自官方 PoE 2 0.5 tree.json（{layout?.nodes.size ?? "—"} 节点 /{" "}
            {layout?.edges.length ?? "—"} 连线，官方英文名；中文优先取 WeGame skill_overrides）。
            {loadError !== null && <span className="text-ember"> {loadError}</span>}
          </p>
        </div>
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
  );
}
