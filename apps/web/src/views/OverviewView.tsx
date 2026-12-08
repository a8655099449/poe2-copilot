import type { BuildSummary } from "@poe2-copilot/contracts";
import { formatDps, formatInt, severityClass, severityLabel, sourceLabel } from "../format.js";
import type { BuildViewData } from "../types.js";

interface OverviewViewProps {
  build: BuildSummary;
  data: BuildViewData;
}

const RESIST_CAP = 75;

interface ResistRow {
  key: string;
  label: string;
  value: number | null;
}

function MetricCard({
  label,
  value,
  unit,
}: {
  label: string;
  value: number | null;
  unit?: string;
}) {
  return (
    <div className="rounded border border-gold-dim/20 bg-abyss/50 px-3 py-2.5">
      <div className="text-[10px] tracking-widest text-slate-500">{label}</div>
      <div className="mt-1 text-lg font-semibold text-slate-100">
        {formatInt(value)}
        {unit !== undefined && value !== null && (
          <span className="ml-1 text-[10px] font-normal text-slate-500">{unit}</span>
        )}
      </div>
    </div>
  );
}

function ResistBar({ row }: { row: ResistRow }) {
  const value = row.value;
  const gap = value === null ? null : RESIST_CAP - value;
  const pct = value === null ? 0 : Math.max(0, Math.min(100, (value / RESIST_CAP) * 100));
  const tone =
    value === null
      ? "bg-slate-700"
      : gap !== null && gap >= 20
        ? "bg-red-500"
        : gap !== null && gap > 0
          ? "bg-orange-400"
          : "bg-good";
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-[11px]">
        <span className="text-slate-400">{row.label}</span>
        <span
          className={
            value === null
              ? "text-slate-600"
              : gap !== null && gap > 0
                ? "font-semibold text-orange-300"
                : "font-semibold text-good"
          }
        >
          {value === null ? "—" : `${value}%`}
          {gap !== null && gap > 0 && <span className="ml-1 text-red-300">缺 {gap}%</span>}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded bg-slate-800">
        <div className={`h-full ${tone}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function OverviewView({ build, data }: OverviewViewProps) {
  const official = data.officialPanel;
  const resists: ResistRow[] = official
    ? [
        { key: "fire", label: "火焰抗性", value: official.fireResist },
        { key: "cold", label: "冰霜抗性", value: official.coldResist },
        { key: "lightning", label: "闪电抗性", value: official.lightningResist },
        { key: "chaos", label: "混沌抗性", value: official.chaosResist },
      ]
    : data.defense
      ? [
          { key: "fire", label: "火焰抗性", value: data.defense.resists.fire },
          { key: "cold", label: "冰霜抗性", value: data.defense.resists.cold },
          { key: "lightning", label: "闪电抗性", value: data.defense.resists.lightning },
          { key: "chaos", label: "混沌抗性", value: data.defense.resists.chaos },
        ]
      : [
          { key: "fire", label: "火焰抗性", value: null },
          { key: "cold", label: "冰霜抗性", value: null },
          { key: "lightning", label: "闪电抗性", value: null },
          { key: "chaos", label: "混沌抗性", value: null },
        ];

  const skillsDps = official?.skillsDps ?? [];
  const topDps = [...skillsDps].sort((a, b) => b.dps - a.dps).slice(0, 8);
  const effectiveLife =
    official === null || (official.life === null && official.energyShield === null)
      ? null
      : (official.life ?? 0) + (official.energyShield ?? 0);

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <div className="poe-card">
          <div className="poe-card-title justify-between">
            <span>角色概览</span>
            <span className="poe-chip">
              {sourceLabel(build.sourceType)} 数据 · meta.source ={" "}
              {official !== null
                ? "local_store"
                : data.defense !== null
                  ? "pob_engine"
                  : "static_parser"}
            </span>
          </div>
          <div className="grid gap-3 p-4 sm:grid-cols-2">
            <div className="space-y-1 text-xs text-slate-400">
              <div className="text-base font-semibold text-slate-100">
                {build.characterName ?? build.alias ?? "未命名角色"}
              </div>
              <div>
                {build.className ?? "未知职业"}
                {build.ascendancy !== null && (
                  <span className="text-gold"> · {build.ascendancy}</span>
                )}
              </div>
              <div>
                等级 <span className="text-slate-200">{build.level ?? "?"}</span> · 主技能{" "}
                <span className="text-gold">{build.mainSkill ?? "未识别"}</span>
              </div>
              <div className="text-[11px] text-slate-500">
                有效生命池（生命 + 护盾）：{formatInt(effectiveLife)}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <MetricCard label="生命" value={official?.life ?? null} />
              <MetricCard label="能量护盾" value={official?.energyShield ?? null} />
              <MetricCard label="魔力" value={official?.mana ?? null} />
              <MetricCard label="精魂上限" value={official?.spirit ?? data.spirit?.max ?? null} />
            </div>
          </div>
          <div className="border-t border-gold-dim/20 px-4 py-3">
            <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
              {resists.map((row) => (
                <ResistBar key={row.key} row={row} />
              ))}
            </div>
            {official === null && data.defense === null && (
              <p className="mt-3 text-[10px] text-slate-500">
                当前构筑未提供官方面板，且 Headless PoB2
                未就绪：抗性等精确防御数值不可用，绝不臆造。
              </p>
            )}
          </div>
        </div>

        <div className="poe-card">
          <div className="poe-card-title justify-between">
            <span>技能组与官方 DPS</span>
            <span className="poe-chip">{data.skills.length} 组</span>
          </div>
          <div className="grid gap-4 p-4 md:grid-cols-2">
            <div className="space-y-2">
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
            <div>
              <div className="mb-1 text-[10px] tracking-widest text-slate-500">
                官方面板技能 DPS
              </div>
              {topDps.length === 0 ? (
                <div className="text-[11px] text-slate-500">
                  仅 WeGame 官方快照携带技能 DPS；PoB2 构筑请通过 sim_calc_stats 获取精确值。
                </div>
              ) : (
                <div className="space-y-1">
                  {topDps.map((entry) => (
                    <div
                      key={entry.skillId}
                      className="flex items-center justify-between text-[11px]"
                    >
                      <span
                        className={entry.skillName !== null ? "text-slate-300" : "text-slate-500"}
                      >
                        {entry.skillName ?? `${entry.skillId}（未关联官方中文名）`}
                      </span>
                      <span className="font-mono text-gold">{formatDps(entry.dps)}</span>
                    </div>
                  ))}
                  <div className="pt-1 text-[10px] text-slate-500">
                    来源：WeGame GetSkillDps 官方面板（meta.source = local_store），非本地模拟。
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <div className="poe-card">
          <div className="poe-card-title justify-between">
            <span>T15 猝死隐患清单</span>
            <span className="poe-chip">{data.vulnerabilities.length} 项</span>
          </div>
          <div className="space-y-2 p-4">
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
          <div className="poe-card-title">体检提示</div>
          <ul className="space-y-2 p-4 text-[11px] leading-relaxed text-slate-400">
            {data.hints.length === 0 && <li>暂无额外提示。</li>}
            {data.hints.map((hint) => (
              <li key={hint} className="flex gap-2">
                <span className="text-gold-dim">◆</span>
                <span>{hint}</span>
              </li>
            ))}
            <li className="flex gap-2 border-t border-gold-dim/20 pt-2 text-slate-500">
              <span className="text-gold-dim">◆</span>
              <span>
                静态面板不含一击线（Max Hit）与怪物词缀叠加，精确结论以 Headless PoB2 sim_* 为准。
              </span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
