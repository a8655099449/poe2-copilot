import type { BuildSummary, SystemStatusOutput } from "@poe2-copilot/contracts";
import { sourceLabel } from "../format.js";

interface TopBarProps {
  status: SystemStatusOutput | null;
  builds: BuildSummary[];
  selectedId: string | null;
  onSelect(id: string): void;
  wsConnected: boolean;
  onOpenImport(): void;
  onCopyMcp(): void;
  copying: boolean;
}

export function TopBar({
  status,
  builds,
  selectedId,
  onSelect,
  wsConnected,
  onOpenImport,
  onCopyMcp,
  copying,
}: TopBarProps) {
  const engineReady = status?.pobEngineReady ?? false;

  return (
    <header className="sticky top-0 z-30 border-b border-gold-dim/30 bg-abyss/90 backdrop-blur">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-3 px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded border border-gold/60 bg-gold/10 text-lg font-black text-gold">
            2
          </div>
          <div>
            <div className="text-sm font-bold tracking-[0.2em] text-gold">{"POE2 // COPILOT"}</div>
            <div className="text-[11px] tracking-widest text-slate-500">
              国服战术副屏 · 确定性计算底座
            </div>
          </div>
        </div>

        <div className="ml-2 min-w-[260px] flex-1">
          {builds.length > 0 ? (
            <select
              value={selectedId ?? ""}
              onChange={(event) => onSelect(event.target.value)}
              className="poe-input max-w-md cursor-pointer"
            >
              {builds.map((build) => (
                <option key={build.buildId} value={build.buildId}>
                  {build.characterName ?? build.alias ?? build.buildId} · Lv
                  {build.level ?? "?"} · {sourceLabel(build.sourceType)}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-xs text-slate-500">尚未导入任何角色</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`poe-chip ${
              engineReady ? "border-good/50 text-good" : "border-gold-dim/50 text-slate-400"
            }`}
            title={
              engineReady
                ? "Headless PoB2 已就绪，sim_* 结果可视为权威数值"
                : "未探测到 Headless PoB2：防御/伤害仅展示官方快照静态数据"
            }
          >
            <span className={`h-1.5 w-1.5 rounded-full ${engineReady ? "bg-good" : "bg-gold"}`} />
            {engineReady ? "PoB2 已就绪" : "静态模式"}
          </span>
          <span className="poe-chip" title="WebSocket 实时通道">
            <span
              className={`h-1.5 w-1.5 rounded-full ${wsConnected ? "bg-good" : "bg-red-500"}`}
            />
            {wsConnected ? "实时连接" : "连接断开"}
          </span>
          <button type="button" className="poe-btn" onClick={onCopyMcp} disabled={copying}>
            {copying ? "复制中..." : "复制 MCP 配置"}
          </button>
          <button type="button" className="poe-btn-gold" onClick={onOpenImport}>
            导入角色
          </button>
        </div>
      </div>
    </header>
  );
}
