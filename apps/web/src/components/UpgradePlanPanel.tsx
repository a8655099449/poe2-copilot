import type {
  PlanItemStatus,
  PlanSlotChange,
  PlanSummary,
  UpgradePlan,
} from "@poe2-copilot/contracts";
import { useEffect, useRef, useState } from "react";
import { openExternalUrl } from "../api/openExternal.js";
import { formatCombatValue } from "../format.js";
import { useLanguage } from "../lib/i18n.js";
import { equipmentSlotLabel } from "../lib/upgrade-plan.js";

interface UpgradePlanPanelProps {
  open: boolean;
  onClose(): void;
  plans: PlanSummary[];
  activePlan: UpgradePlan | null;
  busy: boolean;
  onSelectPlan(planId: string): void;
  onClearPreview(): void;
  onToggleItemStatus(slot: string, nextStatus: PlanItemStatus): void;
  onOpenBargainForSlot(slot: string): void;
  onExportHtml(planId: string): void;
  onApplyToBuild(planId: string, onlyBought: boolean): void;
  onDeletePlan(planId: string): void;
}

function collectMods(item: PlanSlotChange["newItem"]): string[] {
  const lines: string[] = [];
  for (const mod of item.enchantMods ?? []) lines.push(`[附魔] ${mod}`);
  for (const mod of item.runeMods ?? []) lines.push(`[符文] ${mod}`);
  for (const mod of item.implicitMods ?? []) lines.push(`[基底] ${mod}`);
  const explicits = item.explicitMods && item.explicitMods.length > 0 ? item.explicitMods : [];
  if (explicits.length > 0) {
    lines.push(...explicits);
  } else {
    for (const mod of item.mods ?? []) lines.push(mod);
  }
  return lines;
}

function extractDps(stats: UpgradePlan["afterStats"]): number | null {
  if (!stats) return null;
  return stats.combatDetails?.dps ?? stats.fullDps ?? null;
}

function formatDeltaPct(before: number | null, after: number | null): string | null {
  if (before === null || after === null || before <= 0) return null;
  const pct = ((after - before) / before) * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
}

export function UpgradePlanPanel({
  open,
  onClose,
  plans,
  activePlan,
  busy,
  onSelectPlan,
  onClearPreview,
  onToggleItemStatus,
  onOpenBargainForSlot,
  onExportHtml,
  onApplyToBuild,
  onDeletePlan,
}: UpgradePlanPanelProps) {
  const { t, language } = useLanguage();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
      setConfirmDeleteId(null);
    }
  }, [open]);

  const dpsBefore = extractDps(activePlan?.beforeStats);
  const dpsAfter = extractDps(activePlan?.afterStats);
  const dpsDelta = formatDeltaPct(dpsBefore, dpsAfter);

  const ehpBefore = activePlan?.beforeStats?.ehp ?? null;
  const ehpAfter = activePlan?.afterStats?.ehp ?? null;
  const ehpDelta = formatDeltaPct(ehpBefore, ehpAfter);

  const boughtCount =
    activePlan?.slotChanges.filter((change) => change.status === "bought").length ?? 0;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="upgrade-plan-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="poe-card-frame fixed inset-0 m-auto max-h-[88dvh] w-[calc(100%-1.5rem)] max-w-4xl overflow-hidden text-slate-200 open:flex open:flex-col backdrop:bg-black/75"
    >
      <div className="poe-card-title shrink-0 flex-wrap justify-between gap-2 px-3.5 py-2">
        <div className="flex items-center gap-2">
          <h2 id="upgrade-plan-dialog-title" className="text-sm font-semibold text-gold">
            {t("换装方案工作台")}
          </h2>
          {activePlan && (
            <span className="text-xs text-good tabular-nums">
              {t("已购")} {boughtCount} / {activePlan.slotChanges.length}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {activePlan && (
            <>
              <button
                type="button"
                className="poe-btn-gold whitespace-nowrap shrink-0"
                disabled={busy}
                onClick={() => onExportHtml(activePlan.planId)}
              >
                {t("导出离线网页 (.html)")}
              </button>
              <button
                type="button"
                className="poe-btn whitespace-nowrap shrink-0"
                disabled={busy}
                onClick={onClearPreview}
              >
                {t("退出方案预览")}
              </button>
            </>
          )}
          <button
            type="button"
            className="poe-btn whitespace-nowrap shrink-0"
            onClick={onClose}
          >
            {t("关闭")}
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gold-dim/30 pb-3">
          <label className="flex min-w-0 flex-1 items-center gap-2">
            <span className="shrink-0 font-semibold text-gold">{t("当前角色方案")}</span>
            <select
              aria-label={t("选择换装方案")}
              className="poe-input min-w-0 max-w-md flex-1"
              disabled={plans.length === 0 || busy}
              value={activePlan?.planId ?? ""}
              onChange={(event) => {
                const nextId = event.currentTarget.value;
                if (nextId) onSelectPlan(nextId);
              }}
            >
              {plans.length === 0 ? (
                <option value="">{t("暂无已保存方案")}</option>
              ) : (
                <>
                  {activePlan === null && <option value="">{t("点击选择要预览的方案…")}</option>}
                  {plans.map((summary) => (
                    <option key={summary.planId} value={summary.planId}>
                      {summary.title}（{summary.boughtCount}/{summary.slotCount} {t("已购")}
                      {summary.budgetLabel ? ` · ${summary.budgetLabel}` : ""}）
                    </option>
                  ))}
                </>
              )}
            </select>
          </label>
          <button
            type="button"
            className="poe-btn whitespace-nowrap shrink-0"
            onClick={() => {
              onClose();
              onOpenBargainForSlot("Helmet");
            }}
          >
            {t("去市集低价淘漏新装备")}
          </button>
        </div>

        {activePlan === null ? (
          <div className="space-y-2 py-8 text-center text-slate-400">
            <p className="text-sm text-slate-200">{t("当前未激活换装方案预览")}</p>
            <p>
              {plans.length > 0
                ? t("可从上方下拉框选择已有方案在纸娃娃上开启绿光预览，或右键任意装备槽位发起低价淘漏。")
                : t(
                    "右键角色纸娃娃上的任意装备槽位选择「按当前缺口淘漏」，或让 AI 通过 MCP 生成方案后，即可在此勾选购物清单与一键导出离线 HTML。",
                  )}
            </p>
          </div>
        ) : (
          <div className="space-y-3.5">
            <div className="space-y-1.5 border-b border-gold-dim/25 pb-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#f3dfb4]">{activePlan.title}</h3>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                  {activePlan.budgetLabel && (
                    <span>
                      {t("预算")}：{activePlan.budgetLabel}
                    </span>
                  )}
                  {activePlan.anointRecommendation && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-gold">
                        {t("推荐涂油")}：{activePlan.anointRecommendation}
                      </span>
                    </>
                  )}
                </div>
              </div>
              {activePlan.summary && (
                <p className="leading-relaxed text-slate-300">{activePlan.summary}</p>
              )}

              {(dpsAfter !== null || ehpAfter !== null) && (
                <div className="mt-2 grid gap-2 border-t border-gold-dim/20 pt-2.5 sm:grid-cols-2">
                  <div className="flex items-baseline justify-between gap-2 rounded bg-black/40 px-3 py-2">
                    <span className="text-slate-400">{t("PoB2 实测伤害（前 → 后）")}</span>
                    <span className="font-semibold text-[#f0d299] tabular-nums">
                      {dpsBefore === null ? "—" : formatCombatValue(dpsBefore, language)} →{" "}
                      {dpsAfter === null ? "—" : formatCombatValue(dpsAfter, language)}
                      {dpsDelta && (
                        <span
                          className={`ml-1.5 ${dpsDelta.startsWith("-") ? "text-ember" : "text-good"}`}
                        >
                          ({dpsDelta})
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2 rounded bg-black/40 px-3 py-2">
                    <span className="text-slate-400">{t("PoB2 有效生命（前 → 后）")}</span>
                    <span className="font-semibold text-good tabular-nums">
                      {ehpBefore === null ? "—" : formatCombatValue(ehpBefore, language)} →{" "}
                      {ehpAfter === null ? "—" : formatCombatValue(ehpAfter, language)}
                      {ehpDelta && (
                        <span
                          className={`ml-1.5 ${ehpDelta.startsWith("-") ? "text-ember" : "text-good"}`}
                        >
                          ({ehpDelta})
                        </span>
                      )}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-gold">
                  {t("换装购物清单（勾选已购后可一键写入角色存档）")}
                </h4>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {activePlan.slotChanges.length} {t("个更换部位")}
                </span>
              </div>

              {activePlan.slotChanges.map((change) => {
                const isBought = change.status === "bought";
                const newMods = collectMods(change.newItem);
                const oldMods = change.replacedItem ? collectMods(change.replacedItem) : [];
                return (
                  <div
                    key={change.slot}
                    className={`rounded border p-3 transition-colors ${
                      isBought
                        ? "border-emerald-500/45 bg-emerald-950/15"
                        : "border-gold-dim/40 bg-black/35"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          aria-pressed={isBought}
                          onClick={() =>
                            onToggleItemStatus(change.slot, isBought ? "pending" : "bought")
                          }
                          className={`cursor-pointer rounded border px-2.5 py-1 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                            isBought
                              ? "border-emerald-400/70 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30"
                              : "border-gold-dim/55 bg-black/60 text-slate-200 hover:border-gold hover:text-gold"
                          }`}
                        >
                          {isBought ? t("✓ 已购入") : t("标记已购")}
                        </button>
                        <span className="font-semibold text-gold">
                          {t(equipmentSlotLabel(change.slot))}
                        </span>
                        <span className="font-medium text-[#f3dfb4]">
                          {change.newItem.name}
                          {change.newItem.baseType &&
                          change.newItem.baseType !== change.newItem.name
                            ? ` · ${change.newItem.baseType}`
                            : ""}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {change.priceLabel && (
                          <span className="font-semibold text-gold tabular-nums">
                            {change.priceLabel}
                          </span>
                        )}
                        {change.seller && (
                          <span className="text-[11px] text-slate-400">@{change.seller}</span>
                        )}
                        <button
                          type="button"
                          className="poe-btn whitespace-nowrap shrink-0"
                          onClick={() => {
                            onClose();
                            onOpenBargainForSlot(change.slot);
                          }}
                        >
                          {t("重新淘漏")}
                        </button>
                        {change.tradeUrl && (
                          <a
                            href={change.tradeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="poe-btn-gold whitespace-nowrap shrink-0 no-underline"
                            onClick={(event) => {
                              event.preventDefault();
                              if (change.tradeUrl) void openExternalUrl(change.tradeUrl);
                            }}
                          >
                            {t("去国服市集直达 ↗")}
                          </a>
                        )}
                      </div>
                    </div>

                    {change.tierNote && (
                      <p className="mt-1.5 text-[11px] text-emerald-300/90">{change.tierNote}</p>
                    )}

                    <div className="mt-2 grid gap-2.5 border-t border-white/10 pt-2 sm:grid-cols-2">
                      <div>
                        <p className="mb-1 text-[11px] font-semibold text-emerald-300">
                          {t("新装词缀")}
                        </p>
                        <ul className="space-y-0.5 text-[11px] text-slate-200">
                          {newMods.length === 0 ? (
                            <li className="text-slate-500">{t("无显式词缀文本")}</li>
                          ) : (
                            newMods.slice(0, 8).map((line, idx) => (
                              // biome-ignore lint/suspicious/noArrayIndexKey: 相同词缀行可能重复
                              <li key={`${line}-${idx}`}>{line}</li>
                            ))
                          )}
                        </ul>
                      </div>
                      <div>
                        <p className="mb-1 text-[11px] font-semibold text-slate-400">
                          {change.replacedItem
                            ? `${t("退换旧装")}：${change.replacedItem.name}`
                            : t("原槽位为空")}
                        </p>
                        {oldMods.length > 0 && (
                          <ul className="space-y-0.5 text-[11px] text-slate-400">
                            {oldMods.slice(0, 8).map((line, idx) => (
                              // biome-ignore lint/suspicious/noArrayIndexKey: 相同词缀行可能重复
                              <li key={`${line}-${idx}`}>{line}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>

                    {change.backups.length > 0 && (
                      <details className="mt-2 border-t border-white/10 pt-1.5">
                        <summary className="cursor-pointer text-[11px] text-gold">
                          {t("备选在售单品")}（{change.backups.length}）
                        </summary>
                        <ul className="mt-1.5 space-y-1">
                          {change.backups.map((backup, idx) => (
                            <li
                              // biome-ignore lint/suspicious/noArrayIndexKey: 备选条目无独立 ID
                              key={`${backup.title}-${idx}`}
                              className="flex flex-wrap items-center justify-between gap-2 rounded bg-black/40 px-2.5 py-1.5 text-[11px]"
                            >
                              <div className="min-w-0">
                                <span className="text-slate-200">{backup.title}</span>
                                {backup.priceLabel && (
                                  <span className="ml-2 text-gold tabular-nums">
                                    {backup.priceLabel}
                                  </span>
                                )}
                                {backup.note && (
                                  <span className="ml-2 text-slate-400">{backup.note}</span>
                                )}
                              </div>
                              {backup.tradeUrl && (
                                <a
                                  href={backup.tradeUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-gold hover:underline whitespace-nowrap shrink-0"
                                  onClick={(event) => {
                                    event.preventDefault();
                                    if (backup.tradeUrl) void openExternalUrl(backup.tradeUrl);
                                  }}
                                >
                                  {t("直达 ↗")}
                                </a>
                              )}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                );
              })}
            </div>

            {activePlan.notes.length > 0 && (
              <div className="space-y-1 border-t border-gold-dim/25 pt-2.5">
                <h4 className="text-xs font-semibold text-gold">{t("换装注意事项")}</h4>
                <ul className="list-disc space-y-1 pl-4 text-slate-300">
                  {activePlan.notes.map((note, idx) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: 说明条目顺序固定
                    <li key={`${idx}-${note.slice(0, 16)}`}>{note}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gold-dim/30 pt-3">
              <div className="flex flex-wrap items-center gap-2">
                {confirmDeleteId === activePlan.planId ? (
                  <>
                    <span className="text-ember">{t("确定永久删除此换装方案？")}</span>
                    <button
                      type="button"
                      className="poe-btn text-ember whitespace-nowrap shrink-0"
                      disabled={busy}
                      onClick={() => {
                        setConfirmDeleteId(null);
                        onDeletePlan(activePlan.planId);
                      }}
                    >
                      {t("确认删除")}
                    </button>
                    <button
                      type="button"
                      className="poe-btn whitespace-nowrap shrink-0"
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      {t("取消")}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="poe-btn whitespace-nowrap shrink-0"
                    disabled={busy}
                    onClick={() => setConfirmDeleteId(activePlan.planId)}
                  >
                    {t("删除当前方案")}
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="poe-btn whitespace-nowrap shrink-0"
                  disabled={busy || boughtCount === 0}
                  onClick={() => onApplyToBuild(activePlan.planId, true)}
                >
                  {t("仅将已购装备写入角色")}（{boughtCount}）
                </button>
                <button
                  type="button"
                  className="poe-btn-gold whitespace-nowrap shrink-0"
                  disabled={busy || activePlan.slotChanges.length === 0}
                  onClick={() => onApplyToBuild(activePlan.planId, false)}
                >
                  {t("全部应用到角色（旧装入背包）")}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}
