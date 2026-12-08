import type { BuildSummary } from "@poe2-copilot/contracts";
import { ClipboardPanel } from "../components/ClipboardPanel.js";
import { Paperdoll } from "../components/Paperdoll.js";
import { SkillsListPanel } from "../components/SkillsListPanel.js";
import { StatsPanel } from "../components/StatsPanel.js";
import { severityClass, severityLabel, sourceLabel } from "../format.js";
import { translateClass } from "../lib/poe2-cn-dict.js";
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
      {/* 统一 BD 构成舞台：上排 装备区 + 技能区，下排 属性面板 + T15体检/剪贴板 */}
      <div className="wegame-stage">
        <div className="wegame-stage-arch" />
        <div className="wegame-stage-base" />
        <div className="relative z-10 -mt-12 mb-4 flex flex-col items-center">
          <div className="wegame-banner text-sm text-[#f4deb0]">BD构成</div>
          <div className="mt-1.5 flex flex-wrap items-center justify-center gap-2 text-[11px]">
            <span className="font-semibold text-gold">
              {build.characterName ?? build.alias ?? "未命名角色"}
            </span>
            <span className="text-slate-400">
              {build.className !== null ? translateClass(build.className) : "未知职业"}
              {build.ascendancy !== null && (
                <span className="text-gold"> · {translateClass(build.ascendancy)}</span>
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

        {/* 第一排：左侧装备区 + 右侧技能区 */}
        <div className="relative z-10 grid items-stretch gap-4 xl:grid-cols-[minmax(0,1.22fr)_minmax(0,0.98fr)]">
          <div className="flex flex-col justify-between">
            <Paperdoll buildId={build.buildId} gear={data.gear} />
            <p className="mt-2 text-center text-[10px] text-slate-400">
              悬停装备查看原版 Tooltip · 点击固定 · I / II 切换双武器 · 主技能{" "}
              <span className="text-gold">{build.mainSkill ?? "未识别"}</span>
            </p>
          </div>

          <SkillsListPanel skills={data.skills} mainSkill={build.mainSkill} />
        </div>

        {/* 第二排：左侧属性面板 + 右侧 T15 体检与剪贴板鉴宝 */}
        <div className="relative z-10 mt-4 grid items-start gap-4 xl:grid-cols-[minmax(0,1.22fr)_minmax(0,0.98fr)]">
          <StatsPanel
            official={official}
            defense={data.defense}
            spirit={data.spirit}
            buildId={build.buildId}
            pobEngineReady={pobEngineReady}
            isPob2Build={!build.sourceType.startsWith("wegame")}
          />

          <div className="space-y-4">
            <div className="wegame-msg-bg">
              <div className="wegame-msg-inner">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-gold-dim/30 pb-2">
                  <span className="text-xs font-semibold tracking-wider text-gold">
                    T15 猝死体检
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="poe-chip">隐患 {data.vulnerabilities.length}</span>
                    {severityCounts.map((entry) => (
                      <span
                        key={entry.severity}
                        className={`rounded border px-2 py-0.5 text-[10px] ${severityClass(entry.severity)}`}
                      >
                        {severityLabel(entry.severity)} {entry.count}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {data.vulnerabilities.length === 0 && (
                    <div className="col-span-full py-2 text-[11px] leading-relaxed text-slate-400">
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
                        <div className="mt-1 opacity-80">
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
            </div>

            <div className="min-h-[300px]">
              <ClipboardPanel lastEvent={lastEvent} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
