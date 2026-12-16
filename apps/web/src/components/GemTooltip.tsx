import type { SkillGem } from "@poe2-copilot/contracts";
import { useLanguage } from "../lib/i18n.js";

interface GemTooltipProps {
  gem: SkillGem;
}

function gemLevel(gem: SkillGem): string {
  if (gem.levelText !== null && gem.levelText !== undefined) return gem.levelText;
  return gem.level !== null ? String(gem.level) : "?";
}

/** 1:1 复刻 PoE 2 技能/辅助宝石悬浮 Tooltip。 */
export function GemTooltip({ gem }: GemTooltipProps) {
  const { t, game } = useLanguage();
  const lines = gem.descriptions ?? [];
  const gemName = game.gem(gem.name);
  return (
    <div className="w-full overflow-hidden rounded-sm border-2 border-[#394b4a] bg-[#0b0a08]/[0.97] text-[11px] shadow-[0_14px_44px_rgba(0,0,0,0.9),inset_0_0_0_1px_rgba(120,180,170,0.22)]">
      <div className="wegame-tooltip-cap wegame-tooltip-cap-default flex-col text-center">
        <div className="text-[13px] font-semibold leading-tight text-[#52c4b8]">{gemName}</div>
        {gemName !== gem.name && <div className="text-[10px] text-slate-400">{gem.name}</div>}
        <div className="mt-0.5 text-[10px] text-slate-300/90">
          {gem.support ? t("辅助宝石") : t("技能宝石")}
        </div>
      </div>

      <div className="px-3.5 py-2.5">
        <div className="flex items-center justify-between text-[10px] text-slate-400">
          <span>
            {t("等级：")}
            {gemLevel(gem)}
          </span>
          {gem.quality !== null && gem.quality > 0 && (
            <span className="text-[#8888FF]">
              {t("品质：+")}
              {gem.quality}%
            </span>
          )}
        </div>

        {lines.length > 0 && (
          <>
            <div className="wegame-line-adorn my-2" />
            <div className="space-y-1.5 leading-relaxed">
              {lines.map((line, index) => (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: 宝石描述行可重复
                  key={`${line}-${index}`}
                  className={
                    index === lines.length - 1 && lines.length > 1
                      ? "text-[#8888FF]"
                      : "text-[#c8b996]"
                  }
                >
                  {game.mod(line)}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
