import type { BuildSummary } from "@poe2-copilot/contracts";
import { ClipboardPanel } from "../components/ClipboardPanel.js";
import { Paperdoll } from "../components/Paperdoll.js";
import { StatsPanel } from "../components/StatsPanel.js";
import { severityClass, severityLabel, sourceLabel } from "../format.js";
import type { BuildViewData, DaemonEvent } from "../types.js";

interface OverviewViewProps {
  build: BuildSummary;
  data: BuildViewData;
  lastEvent: DaemonEvent | null;
  pobEngineReady: boolean;
}

const SEVERITY_ORDER = ["critical", "high", "medium", "low"] as const;

export function OverviewView({ build, data, lastEvent, pobEngineReady }: OverviewViewProps) {
  const official = data.officialPanel;
  const severityCounts = SEVERITY_ORDER.map((severity) => ({
    severity,
    count: data.vulnerabilities.filter((item) => item.severity === severity).length,
  })).filter((entry) => entry.count > 0);

  return (
    <div className="space-y-4">
      <div className="wegame-stage">
        <div className="wegame-stage-arch" />
        <div className="wegame-stage-base" />
        <div className="relative z-10 -mt-12 mb-4 flex flex-col items-center">
          <div className="wegame-banner text-sm">BD构成</div>
          <div className="mt-1.5 flex flex-wrap items-center justify-center gap-2 text-[11px]">
            <span className="font-semibold text-gold">
              {build.characterName ?? build.alias ?? "未命名角色"}
            </span>
            <span className="text-slate-400">
              {build.className ?? "未知职业"}
              {build.ascendancy !== null && (
                <span className="text-gold"> · {build.ascendancy}</span>
              )}
              <span className="ml-1 text-slate-500">Lv.{build.level ?? "?"}</span>
            </span>
            <span className="poe-chip">
              {sourceLabel(build.sourceType)} 数据 ·{" "}
              {official !== null
                ? "local_store"
                : data.defense !== null
                  ? "pob_engine"
                  : "static_parser"}
            </span>
          </div>
        </div>

        <div className="relative z-10 grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div>
            <Paperdoll buildId={build.buildId} gear={data.gear} />
            <p className="mt-2 text-center text-[10px] text-slate-400">
              悬停查看原版 Tooltip · 点击固定 · I / II 切换双武器 · 主技能{" "}
              <span className="text-gold">{build.mainSkill ?? "未识别"}</span>
            </p>
          </div>

          <div className="space-y-3">
            <StatsPanel
              official={official}
              defense={data.defense}
              spirit={data.spirit}
              buildId={build.buildId}
              pobEngineReady={pobEngineReady}
              isPob2Build={!build.sourceType.startsWith("wegame")}
            />
            <div className="poe-card">
              <div className="poe-card-title">体检提示</div>
              <ul className="space-y-1.5 p-3 text-[10px] leading-relaxed text-slate-400">
                {data.hints.length === 0 && <li>暂无额外提示。</li>}
                {data.hints.map((hint) => (
                  <li key={hint} className="flex gap-1.5">
                    <span className="text-gold-dim">◆</span>
                    <span>{hint}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded border border-gold-dim/30 bg-panel/70 px-3 py-2">
        <span className="text-[11px] font-semibold tracking-widest text-gold">T15 体检</span>
        <span className="poe-chip">隐患 {data.vulnerabilities.length}</span>
        {severityCounts.map((entry) => (
          <span
            key={entry.severity}
            className={`rounded border px-2 py-0.5 text-[10px] ${severityClass(entry.severity)}`}
          >
            {severityLabel(entry.severity)} {entry.count}
          </span>
        ))}
        <span className="ml-auto text-[10px] text-slate-500">
          静态面板不含一击线，精确结论以 Headless PoB2 sim_* 为准。
        </span>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          <div className="poe-card">
            <div className="poe-card-title justify-between">
              <span>猝死隐患清单</span>
              <span className="poe-chip">{data.vulnerabilities.length} 项</span>
            </div>
            <div className="grid gap-2 p-4 sm:grid-cols-2">
              {data.vulnerabilities.length === 0 && (
                <div className="text-[11px] leading-relaxed text-slate-500">
                  {official === null && data.defense === null
                    ? "尚无可诊断数据：请导入 WeGame 官方快照，或在安装 Headless PoB2 后执行 sim_diagnose_defense。"
                    : "静态体检未发现抗性 / 生命池短板；注意这不等于一击线达标。"}
                </div>
              )}
              {data.vulnerabilities.map((item) => (
                <div
                  key={`${item.code}-${item.label}`}
                  className={`rounded border px-3 py-2 text-[11px] ${severityClass(item.severity)}`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{item.label}</span>
                    <span className="rounded bg-black/30 px-1.5 py-0.5 text-[10px]">
                      {severityLabel(item.severity)}
                    </span>
                  </div>
                  <div className="mt-1 leading-relaxed opacity-90">{item.detail}</div>
                  {item.metric !== null && item.metric !== undefined && (
                    <div className="mt-1 opacity-70">
                      当前值：{item.metric}
                      {item.threshold !== null && item.threshold !== undefined
                        ? ` / 目标 ${item.threshold}`
                        : ""}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="poe-card">
            <div className="poe-card-title justify-between">
              <span>技能连法</span>
              <span className="poe-chip">{data.skills.length} 组</span>
            </div>
            <div className="grid gap-3 p-4 md:grid-cols-2">
              {data.skills.length === 0 && (
                <div className="text-[11px] text-slate-500">未解析到技能组</div>
              )}
              {data.skills.map((group, index) => (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: 快照不保证技能组 label 唯一
                  key={`${group.label ?? "group"}-${index}`}
                  className="rounded border border-gold-dim/20 bg-abyss/40 px-3 py-2"
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-xs font-medium ${group.enabled ? "text-gold" : "text-slate-500"}`}
                    >
                      {group.label ?? "未命名技能组"}
                    </span>
                    {group.mainSkill !== null && (
                      <span className="text-[10px] text-slate-500">主：{group.mainSkill}</span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {group.gems.map((gem, gemIndex) => (
                      <span
                        // biome-ignore lint/suspicious/noArrayIndexKey: 同名辅助宝石可重复出现
                        key={`${gem.name}-${gemIndex}`}
                        className={`rounded px-1.5 py-0.5 text-[10px] ${
                          gem.support ? "bg-slate-800/80 text-slate-400" : "bg-gold/10 text-gold"
                        }`}
                      >
                        {gem.name}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="min-h-[420px]">
          <ClipboardPanel lastEvent={lastEvent} />
        </div>
      </div>
    </div>
  );
}
