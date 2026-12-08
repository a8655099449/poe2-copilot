import type { DefensePanel, OfficialPanel, SpiritSummary } from "@poe2-copilot/contracts";
import type { ReactNode } from "react";
import { formatInt } from "../format.js";
import { DpsPanel } from "./DpsPanel.js";

interface StatsPanelProps {
  official: OfficialPanel | null;
  defense: DefensePanel | null;
  spirit: SpiritSummary | null;
  buildId: string;
  pobEngineReady: boolean;
  isPob2Build: boolean;
}

const RESIST_CAP = 75;

function Row({
  label,
  value,
  suffix,
  warn,
}: {
  label: string;
  value: number | null;
  suffix?: string;
  warn?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2 border-b border-white/10 py-1 last:border-b-0">
      <span className="text-[11px] text-slate-300">{label}</span>
      <span
        className={`font-mono text-[11px] ${warn === true ? "font-semibold text-orange-300" : "text-slate-100"}`}
      >
        {value === null ? "—" : `${formatInt(value)}${suffix ?? ""}`}
      </span>
    </div>
  );
}

function ResistRow({ label, value }: { label: string; value: number | null }) {
  const gap = value === null ? null : RESIST_CAP - value;
  const warn = gap !== null && gap > 0;
  return (
    <div className="flex items-baseline justify-between gap-2 border-b border-white/10 py-1 last:border-b-0">
      <span className="text-[11px] text-slate-300">{label}</span>
      <span
        className={`font-mono text-[11px] ${warn ? "font-semibold text-orange-300" : "text-good"}`}
      >
        {value === null ? "—" : `${value}%`}
        {warn && gap !== null && <span className="ml-1 text-[9px] text-red-300">缺 {gap}</span>}
      </span>
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <div className="mb-1 mt-3 flex items-center gap-2 text-[10px] tracking-[0.25em] text-gold-dim first:mt-0">
      <span className="h-px flex-1 bg-gold-dim/25" />
      {children}
      <span className="h-px flex-1 bg-gold-dim/25" />
    </div>
  );
}

export function StatsPanel({
  official,
  defense,
  spirit,
  buildId,
  pobEngineReady,
  isPob2Build,
}: StatsPanelProps) {
  const hasOfficial = official !== null;
  const resist = (key: "fire" | "cold" | "lightning" | "chaos"): number | null =>
    official !== null ? official[`${key}Resist`] : (defense?.resists[key] ?? null);
  const spiritMax = official?.spirit ?? spirit?.max ?? defense?.spirit.max ?? null;

  return (
    <div className="wegame-msg-bg">
      <div className="wegame-msg-inner">
        <div className="mb-2 flex items-center justify-between border-b border-gold-dim/30 pb-2 text-xs font-semibold tracking-wider text-gold">
          <span>属性面板</span>
          <span className="poe-chip">{hasOfficial ? "WeGame 官方面板" : "PoB2 / 本地解析"}</span>
        </div>
        <DpsPanel
          official={official}
          pobEngineReady={pobEngineReady}
          isPob2Build={isPob2Build}
          buildId={buildId}
        />
        <div className="grid gap-x-5 pt-2 sm:grid-cols-2">
          <div>
            <SectionTitle>属性</SectionTitle>
            <Row label="力量" value={official?.strength ?? null} />
            <Row label="敏捷" value={official?.dexterity ?? null} />
            <Row label="智力" value={official?.intelligence ?? null} />
            <Row label="移动速度" value={official?.movementSpeed ?? null} suffix="%" />

            <SectionTitle>充能上限</SectionTitle>
            <Row label="暴击球" value={official?.maxPowerCharges ?? null} />
            <Row label="狂怒球" value={official?.maxFrenzyCharges ?? null} />
            <Row label="耐力球" value={official?.maxEnduranceCharges ?? null} />

            <SectionTitle>生命池</SectionTitle>
            <Row label="生命" value={official?.life ?? null} />
            <Row label="能量护盾" value={official?.energyShield ?? null} />
            <Row label="精魂" value={spiritMax} />
            <Row label="魔力" value={official?.mana ?? null} />
          </div>
          <div>
            <SectionTitle>防御</SectionTitle>
            <Row label="护甲" value={official?.armour ?? null} />
            <Row
              label="物理伤害减免"
              value={official?.physicalDamageReduction ?? null}
              suffix="%"
            />
            <Row label="闪避值" value={official?.evasionRating ?? null} />
            <Row label="闪避率" value={official?.evasionChance ?? null} suffix="%" />
            <Row label="格挡率" value={official?.blockChance ?? null} suffix="%" />
            {defense?.ehp !== null && defense?.ehp !== undefined && (
              <Row label="有效生命池 (PoB)" value={defense.ehp} />
            )}

            <SectionTitle>抗性 · 目标 {RESIST_CAP}%</SectionTitle>
            <ResistRow label="火焰抗性" value={resist("fire")} />
            <ResistRow label="冰霜抗性" value={resist("cold")} />
            <ResistRow label="闪电抗性" value={resist("lightning")} />
            <ResistRow label="混沌抗性" value={resist("chaos")} />
          </div>
        </div>
        {!hasOfficial && defense === null && (
          <p className="border-t border-gold-dim/20 px-4 py-2 text-[10px] leading-relaxed text-slate-500">
            该构筑无 WeGame 官方面板且 Headless PoB2 未就绪：护甲/闪避等精确数值不可用，绝不臆造。
          </p>
        )}
      </div>
    </div>
  );
}
