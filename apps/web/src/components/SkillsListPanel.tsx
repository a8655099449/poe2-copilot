import type { SkillGem, SkillGroup } from "@poe2-copilot/contracts";
import type { MouseEvent } from "react";
import type { PackTarget } from "../lib/backpack.js";
import { useLanguage } from "../lib/i18n.js";
import { lookupGemIcon } from "../lib/poe2-cn-dict.js";
import { type SkillGroupRow, skillGroupRows } from "../lib/skill-groups.js";
import { GameIcon } from "./GameIcon.js";
import { GemTooltip } from "./GemTooltip.js";
import { ItemPopover, useItemPreview } from "./ItemPopover.js";
import { useTradeItemMenu } from "./TradeItemMenu.js";

interface SkillsListPanelProps {
  skills: SkillGroup[];
  mainSkill: string | null;
  onSelect(target: PackTarget): void;
  onRemove(group: number, gem: number): void;
  onSetMain?(group: number): void;
}

const SUPPORT_CENTERS = ["49.05%", "58.90%", "68.75%", "78.60%", "88.49%"] as const;

function gemLevel(gem: SkillGem): string {
  return gem.levelText ?? (gem.level !== null ? String(gem.level) : "?");
}

function GemSlot({
  gem,
  className,
  onShow,
  onHide,
  onToggle,
  onContextMenu,
}: {
  gem: SkillGem;
  className: string;
  onShow(gem: SkillGem, anchor: HTMLElement): void;
  onHide(): void;
  onToggle(gem: SkillGem, anchor: HTMLElement): void;
  onContextMenu(event: MouseEvent<HTMLButtonElement>): void;
}) {
  const { game } = useLanguage();
  const label = game.gem(gem.name);
  return (
    <button
      type="button"
      onMouseEnter={(event) => onShow(gem, event.currentTarget)}
      onMouseLeave={onHide}
      onFocus={(event) => onShow(gem, event.currentTarget)}
      onBlur={onHide}
      onClick={(event) => onToggle(gem, event.currentTarget)}
      onContextMenu={onContextMenu}
      aria-label={label}
      className={`flex cursor-pointer items-center justify-center overflow-hidden border bg-black/60 text-gold hover:border-gold focus-visible:border-gold ${className} ${gem.enabled ? "" : "opacity-45"}`}
    >
      <GameIcon
        sources={[gem.gemSkillIcon, gem.icon, lookupGemIcon(gem.name)]}
        alt=""
        className="h-full w-full object-contain"
        loading="lazy"
        fallback={
          <span aria-hidden="true" className="text-center text-[9px] leading-none font-semibold">
            {Array.from(label).slice(0, 2).join("")}
          </span>
        }
      />
    </button>
  );
}

export function SkillsListPanel({
  skills,
  mainSkill,
  onSelect,
  onRemove,
  onSetMain,
}: SkillsListPanelProps) {
  const { t, game } = useLanguage();
  const preview = useItemPreview<SkillGem>();
  const openMenu = useTradeItemMenu();
  const gemActions = { onShow: preview.show, onHide: preview.hide, onToggle: preview.toggle };
  const removeMenu = (group: number, index: number) => (event: MouseEvent<HTMLButtonElement>) => {
    preview.dismiss();
    openMenu(event, null, () => onRemove(group, index));
  };

  const { sections, primary: primaryRow, embeddedMainGemIndex } = skillGroupRows(skills, mainSkill);
  const embeddedGem =
    embeddedMainGemIndex !== null ? primaryRow?.group.gems[embeddedMainGemIndex] : undefined;
  const selectedSkill =
    embeddedGem?.name ?? primaryRow?.group.gems[primaryRow.primaryGemIndex]?.name ?? null;
  const renderRow = (row: SkillGroupRow) => {
    const { group, index: groupIndex, primaryGemIndex: primary } = row;
    const main = group.gems[primary];
    const supports = group.gems
      .map((gem, index) => ({ gem, index }))
      .filter(({ index }) => index !== primary);
    const mainName = main ? game.gem(main.name) : t("空技能槽");
    const isMainGroup = row === primaryRow;

    return (
      <div
        data-main-skill={isMainGroup || undefined}
        className={`poe-skill-row relative aspect-[1360/148] w-full overflow-hidden rounded border ${isMainGroup ? "border-gold/80 ring-1 ring-gold/25" : "border-gold-dim/35"} ${group.enabled ? "" : "opacity-55"}`}
      >
        <div className="absolute left-[2.8%] top-1/2 w-[30%] -translate-y-1/2">
          <div className="flex items-center gap-1">
            <span className="truncate text-[11px] font-medium text-[#e8d9b5]">{mainName}</span>
            {isMainGroup ? (
              <span className="shrink-0 rounded-sm bg-black/45 px-1 text-[9px] text-gold">
                {t("主技能")}
              </span>
            ) : (
              main &&
              onSetMain && (
                <button
                  type="button"
                  onClick={() => onSetMain(groupIndex)}
                  className="shrink-0 cursor-pointer rounded-sm border border-gold-dim/40 bg-black/45 px-1 text-[9px] text-slate-300 hover:border-gold hover:text-gold"
                >
                  {t("设为主技能")}
                </button>
              )
            )}
          </div>
          {main && (
            <div className="truncate text-[9px] text-slate-400">
              Lv.{gemLevel(main)}
              {main.quality !== null && main.quality > 0 ? ` · ${main.quality}%` : ""}
              {isMainGroup && embeddedGem ? ` · ${game.gem(embeddedGem.name)}` : ""}
            </div>
          )}
        </div>
        <div className="absolute top-1/2 left-[38.2%] aspect-square h-[62%] -translate-x-1/2 -translate-y-1/2">
          {main ? (
            <GemSlot
              gem={main}
              className="size-full rounded-full border-gold/75 p-px"
              {...gemActions}
              onContextMenu={removeMenu(groupIndex, primary)}
            />
          ) : (
            <button
              type="button"
              className="size-full rounded-full text-gold hover:bg-gold/15"
              aria-label={t("添加主动技能 · 第 {0} 组", groupIndex + 1)}
              onClick={() => onSelect({ kind: "gem", group: groupIndex, support: false })}
            >
              +
            </button>
          )}
        </div>
        {SUPPORT_CENTERS.map((center, index) => {
          const entry = supports[index];
          return (
            <div
              key={center}
              className="absolute top-1/2 aspect-square h-[58%] -translate-x-1/2 -translate-y-1/2"
              style={{ left: center }}
            >
              {entry ? (
                <GemSlot
                  gem={entry.gem}
                  className={`size-full rounded-full p-px ${
                    isMainGroup && entry.index === embeddedMainGemIndex
                      ? "border-gold/80 ring-1 ring-gold/35"
                      : "border-slate-500/40"
                  }`}
                  {...gemActions}
                  onContextMenu={removeMenu(groupIndex, entry.index)}
                />
              ) : (
                <button
                  type="button"
                  className="size-full rounded-full text-gold hover:bg-gold/15 disabled:opacity-40"
                  aria-label={t("添加辅助宝石 · 第 {0} 组第 {1} 槽", groupIndex + 1, index + 1)}
                  disabled={!main}
                  onClick={() => onSelect({ kind: "gem", group: groupIndex, support: true })}
                >
                  +
                </button>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <section
      className="poe-card-frame relative flex min-h-0 flex-col"
      aria-labelledby="skills-heading"
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-b border-gold-dim/35 px-2.5 pt-1 pb-1.5 text-xs font-semibold tracking-wider text-gold">
        <h2 id="skills-heading">
          {t("技能区")}
          {selectedSkill !== null && (
            <span className="ml-2 text-[11px] font-normal text-slate-400">
              {" "}
              {t("主技能")} <span className="text-gold">{game.gem(selectedSkill)}</span>
            </span>
          )}
        </h2>
        <span className="text-[11px] text-[#b9aa8d]">
          {sections.length} {t("组")}
        </span>
        <button
          type="button"
          className="poe-btn px-1.5! py-0.5!"
          onClick={() => onSelect({ kind: "gem", group: skills.length, support: false })}
        >
          {t("新建技能组")}
        </button>
      </div>

      <div
        className="min-h-0 max-h-72 space-y-2 overflow-y-auto px-2.5 pt-2 pb-1 lg:max-h-none"
        onScroll={preview.hide}
      >
        {skills.length === 0 && (
          <div className="py-12 text-center text-xs text-slate-500">{t("未解析到技能组")}</div>
        )}
        {sections.map(({ key, visible, alternatives }) => (
          <div key={key} className="space-y-1">
            {renderRow(visible)}
            {alternatives.length > 0 && (
              <details className="px-1 text-[10px] text-slate-400">
                <summary className="w-fit cursor-pointer rounded-sm px-1 py-0.5 text-gold hover:bg-gold/10">
                  {t("其他同名配置（{0}）", alternatives.length)}
                </summary>
                {alternatives.map((row) => (
                  <div key={row.index} className="mt-1">
                    {(row.group.slot || row.group.source) && (
                      <p className="px-1 py-0.5">
                        {row.group.slot
                          ? game.slot(row.group.slot)
                          : t(row.group.source?.startsWith("Tree:") ? "天赋授予" : "装备授予")}
                      </p>
                    )}
                    {renderRow(row)}
                  </div>
                ))}
              </details>
            )}
          </div>
        ))}
      </div>

      {preview.active !== null && (
        <ItemPopover
          anchor={preview.active.anchor}
          pinned={preview.pinned}
          label={t("技能宝石详情")}
          dismiss={preview.dismiss}
        >
          <GemTooltip gem={preview.active.item} />
        </ItemPopover>
      )}
    </section>
  );
}
