import type { OfficialPanel, SimCalcStatsOutput } from "@poe2-copilot/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errorText } from "../api/client.js";
import { formatDps, skillDisplayName } from "../format.js";

interface DpsPanelProps {
  official: OfficialPanel | null;
  pobEngineReady: boolean;
  isPob2Build: boolean;
  buildId: string;
  variant?: "embedded" | "banner";
}

interface DpsEntry {
  key: string;
  name: string;
  dps: number;
}

export function DpsPanel({
  official,
  pobEngineReady,
  isPob2Build,
  buildId,
  variant = "embedded",
}: DpsPanelProps) {
  const entries = useMemo<DpsEntry[]>(
    () =>
      [...(official?.skillsDps ?? [])]
        .filter((entry) => entry.dps > 0)
        .sort((a, b) => b.dps - a.dps)
        .slice(0, 3)
        .map((entry, index) => ({
          key: entry.skillId,
          name: skillDisplayName(entry.skillId, entry.skillName, index === 0),
          dps: entry.dps,
        })),
    [official],
  );
  const canUsePob = pobEngineReady && isPob2Build;
  const [pobDps, setPobDps] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    setBusy(true);
    setError(null);
    const result = await api.post<SimCalcStatsOutput>("/api/v1/sim/calc-stats", { buildId });
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    const fullDps = result.data?.fullDps ?? null;
    setPobDps(fullDps);
    if (fullDps === null) setError("PoB2 本次未返回 DPS（可能为辅助构筑或解析失败）。");
  }, [buildId]);

  useEffect(() => {
    setPobDps(null);
    setError(null);
    if (canUsePob) void refresh();
  }, [canUsePob, refresh]);

  const main = entries[0] ?? null;
  const maxDps = main?.dps ?? 0;

  const body = (
    <>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <div className="text-[10px] tracking-[0.25em] text-gold-dim">当前技能伤害 · DPS</div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2">
            {canUsePob ? (
              <span className="font-mono text-2xl font-semibold leading-none text-gold">
                {busy ? "计算中…" : `${formatDps(pobDps)} DPS`}
              </span>
            ) : main !== null ? (
              <>
                <span className="font-mono text-2xl font-semibold leading-none text-gold">
                  {formatDps(main.dps)} DPS
                </span>
                <span className="text-xs text-slate-300">{main.name}</span>
              </>
            ) : (
              <span className="text-sm text-slate-500">暂无伤害数据</span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {canUsePob && (
            <button
              type="button"
              className="poe-btn"
              disabled={busy}
              onClick={() => void refresh()}
            >
              {busy ? "刷新中…" : "刷新 PoB2 伤害"}
            </button>
          )}
          <span className="poe-chip">
            {canUsePob ? "Headless PoB2" : official !== null ? "WeGame 官方面板" : "无面板"}
          </span>
        </div>
      </div>

      {!canUsePob && entries.length > 0 && (
        <div className="mt-2 space-y-1">
          {entries.map((entry) => (
            <div key={`${entry.key}-${entry.name}`} className="flex items-center gap-2">
              <span className="w-24 shrink-0 truncate text-[10px] text-slate-400">
                {entry.name}
              </span>
              <span className="h-1.5 flex-1 overflow-hidden rounded bg-white/5">
                <span
                  className="block h-full rounded bg-gold/70"
                  style={{
                    width: `${maxDps === 0 ? 0 : Math.max(4, (entry.dps / maxDps) * 100)}%`,
                  }}
                />
              </span>
              <span className="w-20 shrink-0 text-right font-mono text-[10px] text-gold/90">
                {formatDps(entry.dps)}
              </span>
            </div>
          ))}
        </div>
      )}

      <p className="mt-2 text-[10px] leading-relaxed text-slate-500">
        {canUsePob
          ? "数据来源：Headless PoB2 引擎精确计算，改点或换装后点击刷新即重算。"
          : official !== null
            ? "数据来源：WeGame 官方面板（local_store，非本地模拟）；接入 PoB2 内核后支持改点 / 换装实时重算。"
            : "暂无伤害数据：导入 WeGame 快照后自动读取官方面板；接入 Headless PoB2 前绝不臆造数值。"}
      </p>
      {error !== null && <p className="mt-1 text-[10px] leading-relaxed text-ember">{error}</p>}
    </>
  );

  if (variant === "banner") {
    return <div className="poe-card px-4 py-3">{body}</div>;
  }
  return <div className="border-b border-gold-dim/20 px-4 py-3">{body}</div>;
}
