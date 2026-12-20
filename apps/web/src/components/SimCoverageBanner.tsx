import type { SimCoverage } from "@poe2-copilot/contracts";
import { useState } from "react";
import { useLanguage } from "../lib/i18n.js";

interface SimCoverageBannerProps {
  coverage?: SimCoverage | undefined;
  mainSkillFallback?: string | null | undefined;
  showMainSkill?: boolean | undefined;
  className?: string | undefined;
}

export function SimCoverageBanner({
  coverage,
  mainSkillFallback,
  showMainSkill = true,
  className,
}: SimCoverageBannerProps) {
  const { t, game } = useLanguage();
  const [expanded, setExpanded] = useState(false);

  const rawMainSkill = coverage?.activeMainSkill ?? mainSkillFallback ?? null;
  const mainSkillLabel = rawMainSkill ? game.gem(rawMainSkill) : null;
  const hasUnmodeled =
    coverage !== undefined &&
    (!coverage.dpsReliable ||
      coverage.unmodeledSkills.length > 0 ||
      coverage.unmodeledItems.length > 0);

  if ((!showMainSkill || mainSkillLabel === null) && !hasUnmodeled) {
    return null;
  }

  return (
    <div
      className={
        className ??
        "border-t border-gold-dim/25 bg-black/20 px-2.5 py-1.5 text-[11px] text-[#c7bca9]"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        {showMainSkill && mainSkillLabel !== null && (
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="shrink-0 text-[#b9aa8d]">{t("当前计算主技能")}</span>
            <span aria-hidden="true" className="text-gold-dim">
              ·
            </span>
            <strong className="truncate font-semibold text-[#f0d299]" title={mainSkillLabel}>
              {mainSkillLabel}
            </strong>
          </div>
        )}
        {hasUnmodeled && coverage && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex min-w-0 cursor-pointer items-center gap-1 rounded border border-gold-dim/55 bg-abyss/80 px-2 py-0.5 text-[11px] font-medium text-gold transition-colors hover:border-gold hover:text-[#f5dfa9] focus-visible:outline-1 focus-visible:outline-gold"
          >
            <span className="truncate">
              {t(
                expanded
                  ? "部分 1.0 机制暂未建模（点击收起明细）"
                  : "部分 1.0 机制暂未建模（点击展开明细）",
              )}
            </span>
          </button>
        )}
      </div>

      {hasUnmodeled && expanded && coverage && (
        <div className="mt-1.5 max-h-36 space-y-1.5 overflow-y-auto border-t border-gold-dim/25 pt-1.5 pr-1 text-[11px] text-slate-300">
          <p className="text-[#b9aa8d]">
            {t("以下 1.0 联动或爆发机制暂未计入 PoB2 公式，当前面板仅反映已建模基础直伤与防御。")}
          </p>
          {coverage.unmodeledSkills.length > 0 && (
            <div>
              <div className="font-semibold text-[#e9cb91] tabular-nums">
                {t("暂未建模技能（{0}）", coverage.unmodeledSkills.length)}
              </div>
              <ul className="mt-0.5 list-disc space-y-0.5 pl-4">
                {coverage.unmodeledSkills.map((item) => (
                  <li key={item} className="break-words">
                    {game.notice(item)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {coverage.unmodeledItems.length > 0 && (
            <div>
              <div className="font-semibold text-[#e9cb91] tabular-nums">
                {t("暂未建模暗金 / 基底（{0}）", coverage.unmodeledItems.length)}
              </div>
              <ul className="mt-0.5 list-disc space-y-0.5 pl-4">
                {coverage.unmodeledItems.map((item) => (
                  <li key={item} className="break-words">
                    {game.notice(item)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {coverage.unmodeledMods.length > 0 && (
            <div>
              <div className="font-semibold text-[#e9cb91] tabular-nums">
                {t("未识别词缀（{0}）", coverage.unmodeledMods.length)}
              </div>
              <ul className="mt-0.5 list-disc space-y-0.5 pl-4">
                {coverage.unmodeledMods.map((mod) => (
                  <li key={mod} className="break-words">
                    {game.notice(mod)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {coverage.patchVersion && (
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[#b9aa8d] tabular-nums">
              <span>{t("1.0 增量数据层")}</span>
              <span aria-hidden="true">·</span>
              <span>{coverage.patchVersion}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
