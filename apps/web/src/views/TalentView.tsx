import type { TreeSummary } from "@poe2-copilot/contracts";
import { TalentCanvas } from "../components/TalentCanvas.js";

interface TalentViewProps {
  tree: TreeSummary | null;
}

export function TalentView({ tree }: TalentViewProps) {
  const hashes = tree?.hashes ?? [];
  const overrides = tree?.skillOverrides ?? [];
  const questStats = tree?.questStats ?? [];
  const jewels = tree?.jewels ?? [];
  const specialisationCount = tree?.specialisationCount ?? null;

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
      <div className="poe-card">
        <div className="poe-card-title flex-wrap justify-between gap-2">
          <span>天赋星图</span>
          <div className="flex flex-wrap gap-1">
            <span className="poe-chip">已点亮 {hashes.length}</span>
            <span className="poe-chip">属性改写 {overrides.length}</span>
            <span className="poe-chip">珠宝 {tree?.jewelCount ?? jewels.length}</span>
            <span className="poe-chip">
              双武器专精 {specialisationCount ?? "—"}
              {specialisationCount === 0 ? "（快照为空）" : ""}
            </span>
          </div>
        </div>
        <div className="p-4">
          {tree === null ? (
            <div className="flex h-[440px] items-center justify-center text-[11px] text-slate-500">
              尚未加载天赋数据。
            </div>
          ) : (
            <TalentCanvas hashes={hashes} overrides={overrides} />
          )}
          <p className="mt-3 text-[10px] leading-relaxed text-slate-500">
            数据来源：WeGame 快照 talent_tree.hashes / skill_overrides / quest_stats（真实数据）。
            当前快照不含 Path of Building 官方 tree.json
            的节点坐标，因此使用确定性星环布局展示节点分布，
            <span className="text-gold"> 这仅是可视化布局，不代表游戏内天赋树真实位置。</span>
          </p>
        </div>
      </div>

      <div className="space-y-4">
        <div className="poe-card">
          <div className="poe-card-title justify-between">
            <span>属性改写节点</span>
            <span className="poe-chip">{overrides.length} 个</span>
          </div>
          <div className="max-h-56 space-y-1.5 overflow-y-auto p-4">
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
          <ul className="max-h-48 space-y-1 overflow-y-auto p-4 text-[11px] text-slate-300">
            {questStats.length === 0 && <li className="text-slate-500">未记录 quest_stats。</li>}
            {questStats.map((stat) => (
              <li key={stat} className="flex gap-2">
                <span className="text-gold-dim">◆</span>
                <span>{stat}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="poe-card">
          <div className="poe-card-title justify-between">
            <span>珠宝抽屉</span>
            <span className="poe-chip">{jewels.length} 颗</span>
          </div>
          <div className="max-h-64 space-y-2 overflow-y-auto p-4">
            {jewels.length === 0 && (
              <div className="text-[11px] text-slate-500">该构筑未镶嵌珠宝。</div>
            )}
            {jewels.map((jewel) => (
              <div
                key={jewel.socketName}
                className="rounded border border-magic/30 bg-abyss/40 px-2.5 py-1.5"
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
      </div>
    </div>
  );
}
