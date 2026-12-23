import type {
  DefensePanel,
  OfficialPanel,
  TradePriceCurrency,
  TradeSearchCandidate,
  TradeSearchItemsOutput,
  TradeStatCatalogEntry,
} from "@poe2-copilot/contracts";
import { useEffect, useRef, useState } from "react";
import { errorText, lookupTradeStats, searchTradeItems } from "../api/client.js";
import { openExternalUrl } from "../api/openExternal.js";
import { EQUIPMENT_SLOTS } from "../lib/item-builder.js";
import { useLanguage } from "../lib/i18n.js";
import {
  type BargainFilterDraft,
  canonicalEquipmentSlot,
  deriveBargainDefaultFilters,
  equipmentSlotLabel,
  formatTradePrice,
} from "../lib/upgrade-plan.js";

interface BargainSearchModalProps {
  open: boolean;
  initialSlot: string | null;
  buildId: string;
  league: string;
  defense: DefensePanel | null;
  official: OfficialPanel | null;
  onClose(): void;
  onOpenSettings(): void;
  onAddToPlan(slot: string, candidate: TradeSearchCandidate, budgetLabel: string): Promise<void>;
}

const BUDGET_PRESETS: ReadonlyArray<{
  label: string;
  maxPrice: number;
  currency: TradePriceCurrency;
}> = [
  { label: "100 崇高石", maxPrice: 100, currency: "exalted" },
  { label: "300 崇高石", maxPrice: 300, currency: "exalted" },
  { label: "1 神圣石", maxPrice: 1, currency: "divine" },
  { label: "5 神圣石", maxPrice: 5, currency: "divine" },
];

interface FilterRow extends BargainFilterDraft {
  rowId: string;
  statId?: string;
}

let nextRowCounter = 1;
function makeRow(draft: BargainFilterDraft): FilterRow {
  nextRowCounter += 1;
  return {
    rowId: `row_${nextRowCounter}`,
    query: draft.query,
    ...(draft.min !== undefined ? { min: draft.min } : {}),
  };
}

function formatSignedPct(value: number | null | undefined): string {
  if (value == null) return "—";
  return `${value >= 0 ? "+" : ""}${value.toFixed(1)}%`;
}

export function BargainSearchModal({
  open,
  initialSlot,
  buildId,
  league,
  defense,
  official,
  onClose,
  onOpenSettings,
  onAddToPlan,
}: BargainSearchModalProps) {
  const { t } = useLanguage();
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [slot, setSlot] = useState<string>(() => canonicalEquipmentSlot(initialSlot ?? "Helmet"));
  const [maxPriceText, setMaxPriceText] = useState("100");
  const [currency, setCurrency] = useState<TradePriceCurrency>("exalted");
  const [rows, setRows] = useState<FilterRow[]>([]);
  const [searching, setSearching] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TradeSearchItemsOutput | null>(null);
  const [hints, setHints] = useState<string[]>([]);
  const [statSuggestions, setStatSuggestions] = useState<{
    rowId: string;
    entries: TradeStatCatalogEntry[];
  } | null>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const targetSlot = canonicalEquipmentSlot(initialSlot ?? "Helmet");
    setSlot(targetSlot);
    setRows(deriveBargainDefaultFilters(targetSlot, defense, official).map(makeRow));
    setResult(null);
    setError(null);
    setHints([]);
    setStatSuggestions(null);
  }, [open, initialSlot, defense, official]);

  const handleSlotChange = (nextSlot: string) => {
    const canonical = canonicalEquipmentSlot(nextSlot);
    setSlot(canonical);
    setRows(deriveBargainDefaultFilters(canonical, defense, official).map(makeRow));
    setResult(null);
    setError(null);
  };

  const runStatLookup = async (rowId: string, query: string) => {
    const trimmed = query.trim();
    if (!trimmed) {
      setStatSuggestions(null);
      return;
    }
    const res = await lookupTradeStats({ query: trimmed, slot, limit: 6 });
    if (res.ok && res.data) {
      setStatSuggestions({ rowId, entries: res.data.entries });
    }
  };

  const runSearch = async () => {
    setSearching(true);
    setError(null);
    setStatSuggestions(null);
    const parsedPrice = Number(maxPriceText.trim());
    const maxPrice = Number.isFinite(parsedPrice) && parsedPrice > 0 ? parsedPrice : undefined;
    const activeFilters = rows
      .filter((r) => r.query.trim().length > 0 || (r.statId && r.statId.length > 0))
      .map((r) => ({
        ...(r.statId ? { statId: r.statId } : { query: r.query.trim() }),
        ...(r.min !== undefined && Number.isFinite(r.min) ? { min: r.min } : {}),
      }));

    const res = await searchTradeItems({
      league,
      realm: "cn",
      slot,
      ...(maxPrice !== undefined ? { maxPrice } : {}),
      priceCurrency: currency,
      statGroups:
        activeFilters.length > 0
          ? [
              {
                type: "and",
                filters: activeFilters,
              },
            ]
          : [],
      sort: "price_asc",
      limit: 8,
      simulateWithBuildId: buildId,
      simulateSlot: slot,
      preset: "mapping",
      buildDirectLinks: true,
      verifyDirectLinks: false,
    });
    setSearching(false);
    if (!res.ok || !res.data) {
      setError(errorText(res));
      setResult(null);
      return;
    }
    setResult(res.data);
    setHints(res.hints ?? []);
  };

  const budgetLabel = (() => {
    const parsed = Number(maxPriceText.trim());
    if (!Number.isFinite(parsed) || parsed <= 0) return "不限预算";
    const unit =
      currency === "divine"
        ? "神圣石"
        : currency === "chaos"
          ? "混沌石"
          : currency === "exalted_equivalent"
            ? "崇高折算"
            : "崇高石";
    return `单部位 ≤ ${parsed} ${unit}`;
  })();

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="bargain-search-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="poe-card-frame fixed inset-0 m-auto max-h-[88dvh] w-[calc(100%-1.5rem)] max-w-4xl overflow-hidden text-slate-200 open:flex open:flex-col backdrop:bg-black/75"
    >
      <div className="poe-card-title shrink-0 flex-wrap justify-between gap-2 px-3.5 py-2">
        <div className="flex items-center gap-2">
          <h2 id="bargain-search-dialog-title" className="text-sm font-semibold text-gold">
            {t("国服市集低价淘漏（按价格升序 + PoB2 试穿）")}
          </h2>
          <span className="text-xs text-slate-400">{league}</span>
        </div>
        <button type="button" className="poe-btn whitespace-nowrap shrink-0" onClick={onClose}>
          {t("关闭")}
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-3.5 text-xs">
        <form
          className="space-y-3 border-b border-gold-dim/30 pb-3.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!searching) void runSearch();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
            <label className="space-y-1">
              <span className="block font-semibold text-gold">{t("目标槽位")}</span>
              <select
                aria-label={t("淘漏目标槽位")}
                className="poe-input w-full"
                value={slot}
                onChange={(event) => handleSlotChange(event.currentTarget.value)}
              >
                {EQUIPMENT_SLOTS.map(([slotId, cnName]) => (
                  <option key={slotId} value={slotId}>
                    {t(cnName)}（{slotId}）
                  </option>
                ))}
              </select>
            </label>

            <div className="space-y-1">
              <span className="block font-semibold text-gold">{t("预算上限（一口价可买）")}</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {BUDGET_PRESETS.map((preset) => {
                  const active =
                    Number(maxPriceText) === preset.maxPrice && currency === preset.currency;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setMaxPriceText(String(preset.maxPrice));
                        setCurrency(preset.currency);
                      }}
                      className={
                        active
                          ? "poe-btn-gold whitespace-nowrap shrink-0"
                          : "poe-btn whitespace-nowrap shrink-0"
                      }
                    >
                      {t(preset.label)}
                    </button>
                  );
                })}
                <input
                  type="number"
                  min={1}
                  step="any"
                  aria-label={t("自定义最高价格")}
                  className="poe-input w-24 tabular-nums"
                  value={maxPriceText}
                  onChange={(event) => setMaxPriceText(event.currentTarget.value)}
                  placeholder={t("上限")}
                />
                <select
                  aria-label={t("价格通货单位")}
                  className="poe-input w-28"
                  value={currency}
                  onChange={(event) =>
                    setCurrency(event.currentTarget.value as TradePriceCurrency)
                  }
                >
                  <option value="exalted">{t("崇高石")}</option>
                  <option value="divine">{t("神圣石")}</option>
                  <option value="chaos">{t("混沌石")}</option>
                  <option value="exalted_equivalent">{t("崇高折算")}</option>
                </select>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-gold">
                {t("刚需词缀条件（支持中文关键词，自动匹配国服官方 statId）")}
              </span>
              <button
                type="button"
                className="poe-btn whitespace-nowrap shrink-0"
                onClick={() => setRows((prev) => [...prev, makeRow({ query: "" })])}
              >
                {t("+ 添加词缀条件")}
              </button>
            </div>

            {rows.length === 0 && (
              <p className="text-slate-400">{t("未设词缀筛选，将直接按槽位类别与最低价格搜索。")}</p>
            )}

            <div className="space-y-1.5">
              {rows.map((row) => (
                <div key={row.rowId} className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      aria-label={t("词缀关键词")}
                      className="poe-input min-w-44 flex-1"
                      placeholder={t("例如：最大生命、冰霜抗性、移动速度、攻击速度")}
                      value={row.query}
                      onChange={(event) => {
                        const val = event.currentTarget.value;
                        setRows((prev) =>
                          prev.map((item) => {
                            if (item.rowId !== row.rowId) return item;
                            const { statId: _dropped, ...rest } = item;
                            return { ...rest, query: val };
                          }),
                        );
                      }}
                    />
                    <input
                      type="number"
                      step="any"
                      aria-label={t("词缀最小数值")}
                      className="poe-input w-24 tabular-nums"
                      placeholder={t("最小值")}
                      value={row.min ?? ""}
                      onChange={(event) => {
                        const raw = event.currentTarget.value;
                        const num = Number(raw);
                        setRows((prev) =>
                          prev.map((item) => {
                            if (item.rowId !== row.rowId) return item;
                            const { min: _oldMin, ...rest } = item;
                            return raw.trim() !== "" && Number.isFinite(num)
                              ? { ...rest, min: num }
                              : rest;
                          }),
                        );
                      }}
                    />
                    <button
                      type="button"
                      className="poe-btn whitespace-nowrap shrink-0"
                      onClick={() => void runStatLookup(row.rowId, row.query)}
                    >
                      {t("查词典")}
                    </button>
                    <button
                      type="button"
                      className="poe-btn whitespace-nowrap shrink-0"
                      aria-label={t("移除词缀条件 {0}", row.query || row.rowId)}
                      onClick={() => {
                        setRows((prev) => prev.filter((item) => item.rowId !== row.rowId));
                        if (statSuggestions?.rowId === row.rowId) setStatSuggestions(null);
                      }}
                    >
                      {t("删除")}
                    </button>
                  </div>
                  {row.statId && (
                    <p className="font-mono text-[10px] text-emerald-300">
                      {t("已锁定官方 ID")}：{row.statId}
                    </p>
                  )}
                  {statSuggestions?.rowId === row.rowId && (
                    <div className="flex flex-wrap gap-1.5 rounded border border-gold-dim/35 bg-black/55 p-2">
                      {statSuggestions.entries.length === 0 ? (
                        <span className="text-[11px] text-slate-400">
                          {t("未查到匹配的官方词缀")}
                        </span>
                      ) : (
                        statSuggestions.entries.map((entry) => (
                          <button
                            key={entry.statId}
                            type="button"
                            className="poe-btn text-[11px]"
                            onClick={() => {
                              setRows((prev) =>
                                prev.map((item) =>
                                  item.rowId === row.rowId
                                    ? { ...item, query: entry.text, statId: entry.statId }
                                    : item,
                                ),
                              );
                              setStatSuggestions(null);
                            }}
                          >
                            {entry.text} ({entry.statId})
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-slate-400">
              {t("默认按价格从低到高抓取前 8 件在售一口价单品，并逐一过 Headless PoB2 实测对比。")}
            </span>
            <button
              type="submit"
              disabled={searching}
              className="poe-btn-gold whitespace-nowrap shrink-0"
            >
              {searching ? t("正在检索与 PoB2 试穿…") : t("开始低价淘漏")}
            </button>
          </div>
        </form>

        {error !== null && (
          <div className="rounded border border-red-500/40 bg-red-950/30 px-3 py-2 text-red-200">
            {t(error)}
          </div>
        )}

        {result !== null && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-slate-300">
                <span>
                  {t("部位")}：<strong className="text-gold">{equipmentSlotLabel(slot)}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {result.total !== null
                    ? `${t("市集共命中")} ${result.total} ${t("件，已拉取前")} ${result.candidates.length} ${t("件")}`
                    : result.degraded
                      ? t("未登录直连降级模式（已生成精确市集检索链接）")
                      : `${t("返回")} ${result.candidates.length} ${t("件")}`}
                </span>
              </div>
              <a
                href={result.webUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="poe-btn whitespace-nowrap shrink-0 no-underline"
                onClick={(event) => {
                  event.preventDefault();
                  void openExternalUrl(result.webUrl);
                }}
              >
                {t("在浏览器打开完整市集列表 ↗")}
              </a>
            </div>

            {result.resolvedStats.length > 0 && (
              <p className="text-[11px] text-slate-400">
                {t("已解析官方词缀")}：
                {result.resolvedStats.map((s) => `${s.text} (${s.statId})`).join(" · ")}
              </p>
            )}

            {result.degraded && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-gold-dim/45 bg-gold/10 px-3 py-2.5 text-slate-200">
                <span className="min-w-48 flex-1 leading-relaxed">
                  {hints[0] ??
                    t(
                      "当前未配置或已过期国服市集 Cookie（POESESSID + POETOKEN）。可点击右侧前往设置粘贴 Copy as cURL，或直接点击上方链接在浏览器查看结果。",
                    )}
                </span>
                <button
                  type="button"
                  className="poe-btn-gold whitespace-nowrap shrink-0"
                  onClick={() => {
                    onClose();
                    onOpenSettings();
                  }}
                >
                  {t("前往设置配置 Cookie")}
                </button>
              </div>
            )}

            {!result.degraded && result.candidates.length === 0 && (
              <p className="py-6 text-center text-slate-400">
                {t("当前价格上限与词缀条件下暂无在售一口价装备，建议适当放宽数值下限或提高预算。")}
              </p>
            )}

            <div className="space-y-2.5">
              {result.candidates.map((cand) => {
                const sim = cand.simDiff;
                const allMods = [
                  ...cand.enchantMods.map((m) => `[附魔] ${m}`),
                  ...cand.runeMods.map((m) => `[符文] ${m}`),
                  ...cand.implicitMods.map((m) => `[基底] ${m}`),
                  ...cand.fracturedMods.map((m) => `[分裂] ${m}`),
                  ...cand.explicitMods,
                  ...cand.desecratedMods.map((m) => `[亵渎] ${m}`),
                ];
                return (
                  <div
                    key={cand.id}
                    className="rounded border border-gold-dim/40 bg-black/40 p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="text-sm text-[#f3dfb4]">
                            {cand.name || cand.baseType || t("未知装备")}
                          </strong>
                          {cand.baseType && cand.name && cand.baseType !== cand.name && (
                            <span className="text-slate-400">{cand.baseType}</span>
                          )}
                          {cand.itemLevel !== null && (
                            <span className="text-[11px] text-slate-400 tabular-nums">
                              iLv.{cand.itemLevel}
                            </span>
                          )}
                          {cand.corrupted && (
                            <span className="text-[11px] text-ember">{t("已腐化")}</span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                          <span className="font-semibold text-gold tabular-nums">
                            {formatTradePrice(cand.price)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {cand.seller.online ? t("卖家在线") : t("离线可秒")}
                            {cand.seller.characterName
                              ? ` · @${cand.seller.characterName}`
                              : cand.seller.accountName
                                ? ` · ${cand.seller.accountName}`
                                : ""}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={cand.directUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="poe-btn whitespace-nowrap shrink-0 no-underline"
                          onClick={(event) => {
                            event.preventDefault();
                            void openExternalUrl(cand.directUrl);
                          }}
                        >
                          {t("单品直达链接 ↗")}
                        </a>
                        <button
                          type="button"
                          disabled={addingId === cand.id}
                          className="poe-btn-gold whitespace-nowrap shrink-0"
                          onClick={() => {
                            setAddingId(cand.id);
                            void onAddToPlan(slot, cand, budgetLabel).finally(() =>
                              setAddingId(null),
                            );
                          }}
                        >
                          {addingId === cand.id ? t("正在写入方案…") : t("加入换装方案")}
                        </button>
                      </div>
                    </div>

                    {sim && (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded bg-black/50 px-2.5 py-1.5 text-[11px] tabular-nums">
                        <span>
                          DPS{" "}
                          <strong
                            className={
                              (sim.dpsDeltaPct ?? 0) >= 0 ? "text-good" : "text-ember"
                            }
                          >
                            {formatSignedPct(sim.dpsDeltaPct)}
                          </strong>
                        </span>
                        <span>
                          EHP{" "}
                          <strong
                            className={
                              (sim.ehpDeltaPct ?? 0) >= 0 ? "text-good" : "text-ember"
                            }
                          >
                            {formatSignedPct(sim.ehpDeltaPct)}
                          </strong>
                        </span>
                        {sim.lifeDelta !== null && sim.lifeDelta !== 0 && (
                          <span>
                            {t("生命")}{" "}
                            <strong className={sim.lifeDelta > 0 ? "text-good" : "text-ember"}>
                              {sim.lifeDelta > 0 ? "+" : ""}
                              {Math.round(sim.lifeDelta)}
                            </strong>
                          </span>
                        )}
                        {(sim.resistDelta.fire !== 0 ||
                          sim.resistDelta.cold !== 0 ||
                          sim.resistDelta.lightning !== 0 ||
                          sim.resistDelta.chaos !== 0) && (
                          <span className="text-slate-300">
                            {t("抗性")} 火{sim.resistDelta.fire >= 0 ? "+" : ""}
                            {sim.resistDelta.fire}% / 冰{sim.resistDelta.cold >= 0 ? "+" : ""}
                            {sim.resistDelta.cold}% / 雷
                            {sim.resistDelta.lightning >= 0 ? "+" : ""}
                            {sim.resistDelta.lightning}% / 混
                            {sim.resistDelta.chaos >= 0 ? "+" : ""}
                            {sim.resistDelta.chaos}%
                          </span>
                        )}
                        {sim.requirementBroken && (
                          <span className="font-semibold text-ember">
                            {t("⚠ 更换后属性/等级需求不足")}
                          </span>
                        )}
                      </div>
                    )}

                    {allMods.length > 0 && (
                      <ul className="grid gap-x-4 gap-y-0.5 text-[11px] text-slate-200 sm:grid-cols-2">
                        {allMods.map((mod, idx) => (
                          // biome-ignore lint/suspicious/noArrayIndexKey: 词缀文本可能重复
                          <li key={`${mod}-${idx}`}>{mod}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}
