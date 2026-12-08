import type { SkillGem, SkillGroup } from "@poe2-copilot/contracts";
import { type MouseEvent, useState } from "react";
import { GemTooltip } from "./GemTooltip.js";

interface SkillsListPanelProps {
  skills: SkillGroup[];
  mainSkill: string | null;
}

interface GemHover {
  gem: SkillGem;
  x: number;
  y: number;
}

const SUPPORT_CENTERS = ["49.05%", "58.90%", "68.75%", "78.60%", "88.49%"] as const;

function gemLevel(gem: SkillGem): string {
  if (gem.levelText !== null && gem.levelText !== undefined) return gem.levelText;
  return gem.level !== null ? String(gem.level) : "?";
}

function GemCircle({
  gem,
  main,
  onHover,
  onLeave,
}: {
  gem: SkillGem;
  main?: boolean;
  onHover(gem: SkillGem, event: MouseEvent<HTMLElement>): void;
  onLeave(): void;
}) {
  const icon = gem.gemSkillIcon ?? gem.icon ?? null;
  return (
    <button
      type="button"
      onMouseEnter={(event) => onHover(gem, event)}
      onMouseMove={(event) => onHover(gem, event)}
      onMouseLeave={onLeave}
      aria-label={gem.name}
      className={`relative flex h-full w-full cursor-pointer items-center justify-center overflow-hidden rounded-full border bg-black/55 transition-transform hover:scale-110 ${
        main ? "border-gold/75 shadow-[0_0_10px_rgba(200,168,107,0.45)]" : "border-slate-500/40"
      } ${gem.enabled ? "" : "opacity-40"}`}
    >
      {icon !== null ? (
        <img src={icon} alt={gem.name} className="h-[88%] w-[88%] object-contain" loading="lazy" />
      ) : (
        <span className={`text-xs ${main ? "text-gold" : "text-slate-500"}`}>◆</span>
      )}
    </button>
  );
}

export function SkillsListPanel({ skills, mainSkill }: SkillsListPanelProps) {
  const [hover, setHover] = useState<GemHover | null>(null);

  const showGem = (gem: SkillGem, event: MouseEvent<HTMLElement>): void => {
    const tooltipW = 310;
    const x =
      event.clientX + 16 + tooltipW > window.innerWidth
        ? Math.max(8, event.clientX - tooltipW - 12)
        : event.clientX + 16;
    const y = Math.max(8, Math.min(window.innerHeight - 320, event.clientY - 24));
    setHover({ gem, x, y });
  };

  return (
    <div className="wegame-msg-bg relative flex h-full flex-col">
      <div className="wegame-msg-inner flex h-full flex-col">
        <div className="mb-2.5 flex items-center justify-between border-b border-gold-dim/30 pb-2 text-xs font-semibold tracking-wider text-gold">
          <span>
            技能区
            {mainSkill !== null && (
              <span className="ml-2 text-[11px] font-normal text-slate-400">
                主技能 <span className="text-gold">{mainSkill}</span>
              </span>
            )}
          </span>
          <span className="poe-chip">{skills.length} 组</span>
        </div>

        <div className="max-h-[530px] flex-1 space-y-2 overflow-y-auto pr-1">
          {skills.length === 0 && (
            <div className="py-12 text-center text-xs text-slate-500">未解析到技能组</div>
          )}
          {skills.map((group, groupIndex) => {
            const main = group.gems.find((gem) => !gem.support) ?? group.gems[0];
            if (main === undefined) return null;
            const supports = group.gems.filter((gem) => gem !== main).slice(0, 5);
            const heroIcon = main.gemSkillIcon ?? main.icon ?? null;
            return (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: 快照不保证技能组 label 唯一
                key={`${group.label ?? "group"}-${groupIndex}`}
                className={`wegame-skill-row relative aspect-[1360/148] w-full overflow-hidden rounded border border-gold-dim/35 ${
                  group.enabled ? "" : "opacity-55"
                }`}
              >
                <button
                  type="button"
                  onMouseEnter={(event) => showGem(main, event)}
                  onMouseMove={(event) => showGem(main, event)}
                  onMouseLeave={() => setHover(null)}
                  aria-label={main.name}
                  className="absolute left-[1.9%] top-[12.5%] flex aspect-square h-[75%] cursor-pointer items-center justify-center overflow-hidden rounded border border-gold/45 bg-black/60 hover:border-gold"
                >
                  {heroIcon !== null ? (
                    <img
                      src={heroIcon}
                      alt={main.name}
                      className="h-full w-full object-contain"
                      loading="lazy"
                    />
                  ) : (
                    <span className="text-sm text-gold-dim">◆</span>
                  )}
                </button>

                <div className="pointer-events-none absolute left-[11.2%] top-1/2 w-[21%] -translate-y-1/2">
                  <div className="truncate text-[11px] font-medium text-[#e8d9b5]">{main.name}</div>
                  <div className="truncate text-[9px] text-slate-400">
                    Lv.{gemLevel(main)}
                    {main.quality !== null && main.quality > 0 ? ` · ${main.quality}%` : ""}
                  </div>
                </div>

                <div
                  className="absolute top-1/2 aspect-square h-[62%] -translate-x-1/2 -translate-y-1/2"
                  style={{ left: "38.2%" }}
                >
                  <GemCircle gem={main} main onHover={showGem} onLeave={() => setHover(null)} />
                </div>

                {supports.map((gem, index) => {
                  const left = SUPPORT_CENTERS[index];
                  if (left === undefined) return null;
                  return (
                    <div
                      // biome-ignore lint/suspicious/noArrayIndexKey: 同名辅助宝石可重复出现
                      key={`${gem.name}-${index}`}
                      className="absolute top-1/2 aspect-square h-[58%] -translate-x-1/2 -translate-y-1/2"
                      style={{ left }}
                    >
                      <GemCircle gem={gem} onHover={showGem} onLeave={() => setHover(null)} />
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        {hover !== null && (
          <div className="pointer-events-none fixed z-50" style={{ left: hover.x, top: hover.y }}>
            <GemTooltip gem={hover.gem} />
          </div>
        )}
      </div>
    </div>
  );
}
