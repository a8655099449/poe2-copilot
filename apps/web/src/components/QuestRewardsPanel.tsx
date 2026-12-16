import { useEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "../lib/i18n.js";
import {
  matchQuestRewards,
  QUEST_POINT_CHAPTERS,
  QUEST_REWARD_CHAPTERS,
  summarizePassivePoints,
} from "../lib/quest-rewards.js";
import { CAMPAIGN_COMPLETE_LEVEL, type TreePointBudget } from "../lib/tree-graph.js";

interface QuestPointsDialogProps {
  open: boolean;
  onClose(): void;
  budget: TreePointBudget | null;
  buildLevel: number | null;
  unmappedCount?: number;
  progressPhrase?: string | null;
  campaignCompleted?: boolean;
  onToggleCampaignCompleted?: (next: boolean) => void;
}

const ASCENDANCY_POINT_TIERS: readonly { stage: string; desc: string; points: number }[] = [
  { stage: "第 1 阶升华", desc: "第 2 章 · 丝克玛试炼（或后续试炼）", points: 2 },
  { stage: "第 2 阶升华", desc: "第 3 章 · 混沌神殿（或丝克玛 2 层）", points: 2 },
  { stage: "第 3 阶升华", desc: "异界前置 / 丝克玛 3 层或 10 轮混沌试炼", points: 2 },
  { stage: "第 4 阶升华", desc: "高阶终极试炼（丝克玛 4 层 / 混沌试炼主宰）", points: 2 },
];

export function QuestPointsDialog({
  open,
  onClose,
  budget,
  buildLevel,
  unmappedCount = 0,
  progressPhrase = null,
  campaignCompleted = false,
  onToggleCampaignCompleted,
}: QuestPointsDialogProps) {
  const { t } = useLanguage();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialogRef.current;
    if (!element) return;
    if (open) {
      if (!element.open) element.showModal();
    } else if (element.open) {
      element.close();
    }
  }, [open]);

  const used = budget?.normalUsed ?? 0;
  const total = budget?.normalTotal ?? 0;
  const ascUsed = budget?.ascUsed ?? 0;
  const ascTotal = budget?.ascendancyTotal ?? 8;
  const { levelPoints, questPoints, weaponSetExtra, questCap } = summarizePassivePoints(
    total,
    buildLevel,
  );
  const ratio = total > 0 ? Math.min(100, (used / total) * 100) : 0;
  const overBudget = total > 0 && used > total;
  const isLeveling =
    buildLevel !== null &&
    buildLevel > 0 &&
    buildLevel < CAMPAIGN_COMPLETE_LEVEL &&
    !campaignCompleted;
  const showCampaignToggle =
    buildLevel !== null && buildLevel > 0 && buildLevel < CAMPAIGN_COMPLETE_LEVEL;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="quest-points-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => {
        if (event.target === dialogRef.current) onClose();
      }}
      className="poe-card-frame fixed inset-0 m-auto max-h-[86dvh] w-[calc(100%-1.5rem)] max-w-xl overflow-hidden text-slate-200 open:flex open:flex-col backdrop:bg-black/75"
    >
      <div className="poe-card-title justify-between bg-panel-2/90">
        <span id="quest-points-title">{t("天赋点数与剧情位置")}</span>
        <button type="button" className="poe-btn px-2! py-0.5!" onClick={onClose}>
          {t("关闭")}
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-abyss/95 p-4 text-xs">
        <div className="rounded border border-gold-dim/35 bg-black/45 p-3 text-center">
          <div
            className={`text-2xl font-bold tabular-nums ${
              overBudget ? "text-ember" : "text-[#f2d69b]"
            }`}
          >
            {used} / {total > 0 ? total : "—"}
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
            <div
              className={`h-full rounded-full transition-all ${
                overBudget ? "bg-ember" : "bg-good"
              }`}
              style={{ width: `${ratio}%` }}
            />
          </div>
          <p className="mt-2 text-[11px] text-slate-300">
            {buildLevel !== null && buildLevel > 0
              ? weaponSetExtra > 0
                ? t(
                    "{0} 点来自等级（Lv.{1}） + {2} 点来自剧情任务 + {3} 点双武器专精复用",
                    levelPoints,
                    buildLevel,
                    questPoints,
                    weaponSetExtra,
                  )
                : isLeveling
                  ? t(
                      "{0} 点来自等级（Lv.{1}） + {2} 点已识别剧情点（按已点天赋推算，满剧情上限 {3} 点）",
                      levelPoints,
                      buildLevel,
                      questPoints,
                      questCap,
                    )
                  : progressPhrase !== null &&
                      campaignCompleted &&
                      buildLevel < CAMPAIGN_COMPLETE_LEVEL
                    ? t(
                        "{0} 点来自等级（Lv.{1}） + {2} 点来自剧情任务（已识别终局进度：{3}）",
                        levelPoints,
                        buildLevel,
                        questPoints,
                        progressPhrase,
                      )
                    : t(
                        "{0} 点来自等级（Lv.{1}） + {2} 点来自剧情任务",
                        levelPoints,
                        buildLevel,
                        questPoints,
                      )
              : t("默认包含 {0} 点剧情任务天赋上限参考", questPoints)}
          </p>
          {unmappedCount > 0 && (
            <p className="mt-1 text-[10px] text-amber-200/90">
              {t(
                "图上已匹配 {0} 点 + 未收录新版本节点 {1} 点（快照共分配 {2} 点）。",
                used,
                unmappedCount,
                used + unmappedCount,
              )}
            </p>
          )}
          {showCampaignToggle && onToggleCampaignCompleted && (
            <div className="mt-2 flex items-center justify-center gap-2 text-[10px] text-slate-300">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-gold-dim/35 bg-black/50 px-2 py-0.5 hover:border-gold">
                <input
                  type="checkbox"
                  checked={campaignCompleted}
                  onChange={(event) => onToggleCampaignCompleted(event.target.checked)}
                  className="accent-[#d4af63]"
                />
                <span>{t("我已拿满 24 点剧情天赋（未满 65 级手动校准）")}</span>
              </label>
            </div>
          )}
          {weaponSetExtra > 0 && (
            <p className="mt-1 text-[10px] text-gold/85">
              {t(
                "双武器专精（武器组 I / II）可各自利用武器组点数分配，因此节点合计可超过 123 点。",
              )}
            </p>
          )}
          {budget !== null && (budget.weaponSet1Used > 0 || budget.weaponSet2Used > 0) && (
            <p className="mt-1 text-[11px] text-slate-300">
              {t(
                "当前分布：通用 {0} 点 + 武器组专精 {1} 点（武器组 I {2} · 武器组 II {3}）",
                budget.commonUsed,
                budget.weaponSetSharedUsed,
                budget.weaponSet1Used,
                budget.weaponSet2Used,
              )}
            </p>
          )}
        </div>

        <div>
          <h3 className="mb-2 border-b border-gold-dim/30 pb-1 text-xs font-semibold text-gold">
            {t("剧情任务天赋点位置")}
          </h3>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {QUEST_POINT_CHAPTERS.map((chapter) => (
              <section
                key={chapter.id}
                className="rounded border border-gold-dim/25 bg-black/35 p-2.5"
              >
                <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-[#dcba7d]">
                  <span>{t(chapter.title)}</span>
                  <span className="text-[10px] font-normal text-slate-400">
                    +{chapter.locations.reduce((sum, loc) => sum + loc.points, 0)} {t("点")}
                  </span>
                </div>
                <ul className="space-y-1.5">
                  {chapter.locations.map((loc) => (
                    <li
                      key={`${loc.areaEn}-${loc.targetEn}`}
                      className="flex items-start justify-between gap-2 text-[11px]"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-200">{t(loc.targetCn)}</div>
                        <div className="text-[10px] text-slate-400">
                          {t(loc.areaCn)} · {loc.areaEn}
                        </div>
                      </div>
                      <span className="shrink-0 rounded border border-good/35 bg-good/10 px-1.5 py-px text-[10px] font-medium text-good">
                        +{loc.points}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between border-b border-gold-dim/30 pb-1">
            <h3 className="text-xs font-semibold text-gold">{t("升华天赋点来源（共 8 点）")}</h3>
            <span className="text-[11px] text-slate-400">
              {t("当前已点 {0} / {1}", ascUsed, ascTotal)}
            </span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {ASCENDANCY_POINT_TIERS.map((tier) => (
              <div
                key={tier.stage}
                className="flex items-start justify-between gap-2 rounded border border-gold-dim/25 bg-black/35 px-2.5 py-2 text-[11px]"
              >
                <div className="min-w-0">
                  <div className="font-medium text-slate-200">{t(tier.stage)}</div>
                  <div className="text-[10px] text-slate-400">{t(tier.desc)}</div>
                </div>
                <span className="shrink-0 rounded border border-gold-dim/40 bg-gold/10 px-1.5 py-px text-[10px] font-medium text-gold">
                  +{tier.points}
                </span>
              </div>
            ))}
          </div>
        </div>

        <p className="text-[11px] leading-relaxed text-slate-500">
          {t(
            "说明：角色导入快照不包含单个支线任务完成状态及未分配天赋点；65 级以下按等级点数与超出等级的已点节点推算剧情点，以上展示全剧情可获取的天赋点位置参考。",
          )}
        </p>
      </div>
    </dialog>
  );
}

interface QuestRewardsSectionProps {
  rawQuestStats: readonly string[];
  sourceType?: string | null;
  officialSpirit?: number | null;
}

export function QuestRewardsSection({
  rawQuestStats,
  sourceType,
  officialSpirit,
}: QuestRewardsSectionProps) {
  const { t, language } = useLanguage();
  const [mode, setMode] = useState<"selected" | "all">("selected");

  const { hasData, matchedOptionIds, extraStats } = useMemo(
    () => matchQuestRewards(rawQuestStats),
    [rawQuestStats],
  );
  const isWeGame = sourceType?.startsWith("wegame_") ?? false;

  return (
    <section className="poe-card-frame" aria-labelledby="quest-rewards-heading">
      <div className="poe-card-title flex-wrap justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span id="quest-rewards-heading">{t("剧情永久奖励")}</span>
          <span className="poe-chip">
            {hasData
              ? t("已激活 {0} 项 / 导入 {1} 条", matchedOptionIds.size, rawQuestStats.length)
              : rawQuestStats.length > 0
                ? t("未返回奖励词条 · 仅展示图鉴")
                : t("未记录 · 仅展示图鉴")}
          </span>
        </div>
        <fieldset className="m-0 inline-flex overflow-hidden rounded border border-gold-dim/45 bg-black/55 p-0 text-[11px]">
          <legend className="sr-only">{t("剧情奖励显示模式")}</legend>
          <button
            type="button"
            className={`cursor-pointer px-2.5 py-1 transition-colors ${
              mode === "selected"
                ? "bg-gold/20 font-semibold text-gold"
                : "text-slate-400 hover:text-slate-200"
            }`}
            onClick={() => setMode("selected")}
          >
            {t("已选")}
          </button>
          <button
            type="button"
            className={`cursor-pointer border-l border-gold-dim/35 px-2.5 py-1 transition-colors ${
              mode === "all"
                ? "bg-gold/20 font-semibold text-gold"
                : "text-slate-400 hover:text-slate-200"
            }`}
            onClick={() => setMode("all")}
          >
            {t("全部")}
          </button>
        </fieldset>
      </div>

      <div className="space-y-3 p-4">
        {!hasData && (
          <div className="rounded border border-gold-dim/30 bg-black/40 px-3 py-2 text-[11px] leading-relaxed text-slate-300">
            {isWeGame ? (
              <>
                {rawQuestStats.length > 0
                  ? t(
                      "WeGame 接口当前未在 quest_stats 中返回永久剧情属性奖励（仅返回了毁面首领计数），以下暂无法自动勾选已选属性。",
                    )
                  : t("WeGame 接口当前未返回永久剧情属性奖励记录，以下暂无法自动勾选已选属性。")}
                {officialSpirit !== null &&
                  officialSpirit !== undefined &&
                  officialSpirit >= 30 && (
                    <span className="text-gold/90">
                      {" "}
                      {t(
                        "检测到官方面板精魂为 {0}（若装备无精魂加成，通常包含第 1 章迷雾之王 +30 精魂等剧情奖励）。",
                        Math.trunc(officialSpirit),
                      )}
                    </span>
                  )}
              </>
            ) : (
              t("当前构筑快照未记录具体剧情属性选择，可切换「全部」查看完整剧情奖励图鉴。")
            )}
          </div>
        )}
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {QUEST_REWARD_CHAPTERS.map((chapter) => (
            <section key={chapter.id} className="rounded border border-gold-dim/30 bg-black/40 p-3">
              <h3 className="mb-2 border-b border-gold-dim/25 pb-1 text-xs font-semibold text-[#dcba7d]">
                {t(chapter.title)}
              </h3>
              <ul className="space-y-2.5">
                {chapter.entries.map((entry) => {
                  const matchedOptions = entry.options.filter((opt) =>
                    matchedOptionIds.has(opt.id),
                  );
                  const visibleOptions =
                    mode === "all"
                      ? entry.options
                      : matchedOptions.length > 0
                        ? matchedOptions
                        : entry.kind === "fixed"
                          ? entry.options
                          : [];

                  return (
                    <li key={entry.id} className="border-l-2 border-gold-dim/30 pl-2.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                        <span className="truncate">
                          {language === "en"
                            ? `${entry.areaEn} · ${entry.targetEn}`
                            : `${entry.areaCn} · ${entry.targetCn}`}
                        </span>
                        {entry.kind === "choice" ? (
                          <span className="shrink-0 rounded border border-gold-dim/30 bg-black/50 px-1 py-px text-[9px] text-gold/80">
                            {t("多选")}
                          </span>
                        ) : matchedOptions.length > 0 ? (
                          <span className="shrink-0 text-[9px] text-good">✓</span>
                        ) : null}
                      </div>

                      {visibleOptions.length === 0 ? (
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {hasData ? t("未选择 / 未在快照记录") : t("未记录可选奖励")}
                        </div>
                      ) : (
                        <div className="mt-1 space-y-1">
                          {visibleOptions.map((opt) => {
                            const active = matchedOptionIds.has(opt.id);
                            return (
                              <div
                                key={opt.id}
                                className={
                                  mode === "all"
                                    ? `rounded px-1.5 py-0.5 ${
                                        active
                                          ? "border border-good/40 bg-good/10 text-slate-100"
                                          : "text-slate-400"
                                      }`
                                    : active
                                      ? "font-medium text-slate-100"
                                      : "text-slate-400"
                                }
                              >
                                {opt.lines.map((line) => (
                                  <div key={line} className="flex items-start gap-1.5 leading-snug">
                                    {mode === "all" && active && (
                                      <span className="text-good">✓</span>
                                    )}
                                    <span>{line}</span>
                                  </div>
                                ))}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>

        {extraStats.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 rounded border border-gold-dim/25 bg-black/35 px-3 py-2 text-[11px]">
            <span className="text-slate-400">{t("其他剧情记录：")}</span>
            {extraStats.map(({ label, count }) => (
              <span key={label} className="poe-chip">
                {label}
                {count > 1 ? ` ×${count}` : ""}
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
