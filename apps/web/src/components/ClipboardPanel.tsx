import {
  type BackpackItem,
  DEFAULT_CN_TRADE_LEAGUE,
  type ParsedItem,
  type SimDiffItemOutput,
  type TradeRealm,
  type TradeSearchAndRankOutput,
} from "@poe2-copilot/contracts";
import { useEffect, useMemo, useState } from "react";
import { api, errorText } from "../api/client.js";
import { openExternalUrl } from "../api/openExternal.js";
import { rarityClass, severityClass } from "../format.js";
import { gearFromParsed, gemFromParsed, packItem, slotCandidatesOf } from "../lib/backpack.js";
import { useLanguage } from "../lib/i18n.js";
import type { DaemonEvent } from "../types.js";
import { SimCoverageBanner } from "./SimCoverageBanner.js";

interface ClipboardPanelProps {
  lastEvent: DaemonEvent | null;
  buildId: string | null;
  pobEngineReady: boolean;
  onPack: (item: BackpackItem) => void;
}

function pctText(value: number | null): string {
  if (value === null) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}%`;
}

function deltaClass(value: number | null): string {
  if (value === null || value === 0) return "text-slate-400";
  return value > 0 ? "text-good" : "text-ember";
}

const KIND_LABELS: Readonly<Record<string, string>> = {
  equipment: "装备",
  waystone: "换界石",
  gem: "技能宝石",
  currency: "通货",
  unknown: "未知物品",
};

interface MarketBargainPanelProps {
  buildId: string | null;
  slot: string;
  pobEngineReady: boolean;
}

function MarketBargainPanel({ buildId, slot, pobEngineReady }: MarketBargainPanelProps) {
  const { t, game } = useLanguage();
  const [realm, setRealm] = useState<TradeRealm>("cn");
  const [league, setLeague] = useState<string>(DEFAULT_CN_TRADE_LEAGUE);
  const [maxPrice, setMaxPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TradeSearchAndRankOutput | null>(null);
  const [error, setError] = useState<string | null>(null);

  const search = async (): Promise<void> => {
    if (buildId === null || slot.length === 0) return;
    const budget = maxPrice.trim().length > 0 ? Number(maxPrice) : undefined;
    if (budget !== undefined && (!Number.isFinite(budget) || budget <= 0)) {
      setError("预算需为正数（单位：神圣石）");
      return;
    }
    setBusy(true);
    setError(null);
    setResult(null);
    const response = await api.post<TradeSearchAndRankOutput>("/api/v1/trade/search-and-rank", {
      buildId,
      slot,
      league: league.trim(),
      realm,
      limit: 10,
      ...(budget !== undefined ? { maxPriceDiv: budget } : {}),
    });
    setBusy(false);
    if (response.ok && response.data !== undefined) {
      setResult(response.data);
    } else {
      setError(errorText(response));
    }
  };

  return (
    <div className="poe-card-frame poe-card-frame-compact p-2.5">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold text-gold">
          {t("市集捡漏（PoB2 逐件排名）")}
        </span>
        <select
          value={realm}
          onChange={(event) => {
            const value = event.target.value as TradeRealm;
            setRealm(value);
            setLeague(
              value === "cn" ? DEFAULT_CN_TRADE_LEAGUE : value === "tw" ? "標準" : "Standard",
            );
            setResult(null);
          }}
          className="poe-input max-w-[100px] py-1 text-[11px]"
        >
          <option value="cn">{t("国服")}</option>
          <option value="intl">{t("国际服")}</option>
          <option value="tw">{t("台服")}</option>
        </select>
        <input
          className="poe-input max-w-[110px] py-1 text-[11px]"
          value={league}
          onChange={(event) => {
            setLeague(event.target.value);
            setResult(null);
          }}
          placeholder={t("联赛名")}
          aria-label={t("联赛名")}
        />
        <input
          className="poe-input max-w-[110px] py-1 text-[11px]"
          value={maxPrice}
          onChange={(event) => setMaxPrice(event.target.value)}
          placeholder={t("预算（神圣石）")}
          aria-label={t("预算神圣石")}
        />
        <button
          type="button"
          className="poe-btn-gold px-2 py-0.5 text-[11px]"
          disabled={busy || !pobEngineReady || buildId === null || slot.length === 0}
          onClick={() => void search()}
        >
          {busy ? t("检索中…") : t("检索捡漏")}
        </button>
      </div>
      <p className="text-[10px] text-slate-400">
        {t(
          "可选：在「设置」中配置国服市集 Cookie（POESESSID）或本机环境变量后只读拉取挂单；未配置时使用带条件的 L0 链接。不会自动交易。",
        )}
      </p>
      {!pobEngineReady && (
        <div className="text-[10px] text-slate-500">
          {t("Headless PoB2 未就绪，无法计算换装收益。")}
        </div>
      )}
      {error !== null && <div className="text-[10px] text-ember">{t(error)}</div>}
      {result !== null && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
            <span>
              {t("候选")} {result.ranked.length} {t("/ 已拉取")} {result.fetchedCount} {t("/ 总计")}{" "}
              {result.total ?? "—"}
            </span>
            <a
              className="poe-chip hover:border-gold/50 hover:text-gold"
              href={result.webUrl}
              target="_blank"
              rel="noreferrer"
              onClick={(event) => {
                event.preventDefault();
                void openExternalUrl(result.webUrl);
              }}
            >
              {t("打开市集 ↗")}
            </a>
          </div>
          {result.degraded && (
            <div className="rounded border border-ember/40 bg-ember/5 px-2 py-1 text-[10px] text-orange-300">
              {t("未能读取挂单（未授权 / 限流 / 无结果），已降级为市集直达链接，零交易动作。")}
            </div>
          )}
          <details className="text-[10px] text-slate-300">
            <summary>
              {t("词缀权重明细（")}
              {result.weights.length}）
            </summary>
            {result.weights.map((w) => (
              <div key={w.statId}>
                {w.stat} · {w.gainPct}
                {t("% / 单位")} {w.weightPerUnit}%
                {w.strategyBonusPct !== undefined
                  ? t("（含抗性策略 +{0}）", w.strategyBonusPct.toFixed(2))
                  : ""}{" "}
                · {w.statId}
              </div>
            ))}
          </details>
          {result.ranked.map((candidate) => (
            <div
              key={candidate.id}
              className="poe-card-frame poe-card-frame-compact p-2 text-[11px] text-slate-300"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-100">
                  {game.item(candidate.name ?? candidate.baseType ?? candidate.id.slice(0, 8))}
                </span>
                <span className="text-gold-dim">
                  {candidate.price !== null
                    ? `${candidate.price.amount} ${candidate.price.currency === "divine" ? "神圣石" : candidate.price.currency}`
                    : t("未标价")}
                </span>
                {candidate.sellerOnline ? (
                  <span className="text-[10px] text-good">{t("在线")}</span>
                ) : (
                  <span className="text-[10px] text-slate-500">{t("离线")}</span>
                )}
                {candidate.requirementBroken && (
                  <span className="rounded border border-ember/50 px-1 text-[10px] text-ember">
                    {t("属性不达标")}
                  </span>
                )}
                <span className="ml-auto font-mono text-[11px] text-gold">
                  {t("每神圣石收益")} {candidate.score ?? "—"}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 font-mono text-[10px]">
                <span className={deltaClass(candidate.dpsDeltaPct)}>
                  DPS {pctText(candidate.dpsDeltaPct)}
                </span>
                <span className={deltaClass(candidate.ehpDeltaPct)}>
                  EHP {pctText(candidate.ehpDeltaPct)}
                </span>
                <span className={deltaClass(candidate.spiritDelta)}>
                  {t("精魂")}{" "}
                  {candidate.spiritDelta === null
                    ? "—"
                    : `${candidate.spiritDelta > 0 ? "+" : ""}${candidate.spiritDelta}`}
                </span>
                <span className={deltaClass(candidate.resistDeltaFire)}>
                  {t("火抗")}{" "}
                  {candidate.resistDeltaFire === null
                    ? "—"
                    : `${candidate.resistDeltaFire > 0 ? "+" : ""}${candidate.resistDeltaFire}`}
                </span>
                <span className={deltaClass(candidate.resistDeltaChaos)}>
                  {t("混抗")}{" "}
                  {candidate.resistDeltaChaos === null
                    ? "—"
                    : `${candidate.resistDeltaChaos > 0 ? "+" : ""}${candidate.resistDeltaChaos}`}
                </span>
              </div>
              {candidate.engineWarnings[0] !== undefined && (
                <div
                  title={candidate.engineWarnings[0]}
                  className="mt-1 text-[10px] text-orange-300/80"
                >
                  {game.notice(candidate.engineWarnings[0])}
                </div>
              )}
              <a
                className="mt-1 inline-block text-[10px] text-gold-dim hover:text-gold"
                href={candidate.webUrl}
                target="_blank"
                rel="noreferrer"
                onClick={(event) => {
                  event.preventDefault();
                  void openExternalUrl(candidate.webUrl);
                }}
              >
                {t("市集直达 ↗")}
              </a>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ItemBody({ item }: { item: ParsedItem }) {
  const { t, game } = useLanguage();
  const waystone = item.waystone;
  const mods = [...item.implicitMods, ...item.explicitMods];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-slate-100">
          {game.item(item.name, item.rarity)}
        </span>
        <span className={`rounded border px-1.5 py-0.5 text-[10px] ${rarityClass(item.rarity)}`}>
          {game.rarity(item.rarity)}
        </span>
        <span className="poe-chip">{t(KIND_LABELS[item.kind] ?? item.kind)}</span>
        {item.corrupted && (
          <span className="rounded border border-red-500/50 px-1.5 py-0.5 text-[10px] text-red-300">
            {t("已腐化")}
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-3 text-[11px] text-slate-500">
        {item.baseType !== null && (
          <span>
            {t("基底：")} {game.base(item.baseType)}
          </span>
        )}
        {item.itemLevel !== null && (
          <span>
            {t("物品等级")} {item.itemLevel}
          </span>
        )}
        {item.quality !== null && (
          <span>
            {t("品质 +")}
            {item.quality}%
          </span>
        )}
      </div>

      {waystone !== null && (
        <div className="poe-card-frame poe-card-frame-compact p-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-ember/20 px-2 py-0.5 text-sm font-bold text-orange-300">
              {waystone.tierLabel ?? `T${waystone.tier ?? "?"}`}
            </span>
            <span className="text-[11px] text-slate-400">
              {t("怪物等级")} {game.integer(waystone.monsterLevel)} {t("· 危险分")}{" "}
              <span className="font-semibold text-orange-300">{waystone.dangerScore}</span>
            </span>
          </div>
          {waystone.dangerTags.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {waystone.dangerTags.map((tag) => (
                <span
                  key={`${tag.code}-${tag.label}`}
                  className={`rounded border px-1.5 py-0.5 text-[10px] ${severityClass(tag.severity)}`}
                  title={tag.matchedText}
                >
                  {t(tag.label)} · {game.severity(tag.severity)}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {mods.length > 0 && (
        <ul className="space-y-0.5 text-[11px] text-slate-300">
          {mods.map((mod, index) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: 相同词缀文本可能重复（固定+随机）
              key={`${mod.text}-${index}`}
            >
              {game.mod(mod.text)}
              {mod.kind === "implicit" && (
                <span className="ml-1 text-[10px] text-gold-dim">{t("（固定）")}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {item.runes.length > 0 && (
        <div className="text-[11px] text-slate-400">
          {t("符文：")}
          {item.runes.join(" / ")}
        </div>
      )}
      {item.soulCores.length > 0 && (
        <div className="text-[11px] text-slate-400">
          {t("灵魂核心：")}
          {item.soulCores.join(" / ")}
        </div>
      )}
    </div>
  );
}

export function ClipboardPanel({
  lastEvent,
  buildId,
  pobEngineReady,
  onPack,
}: ClipboardPanelProps) {
  const { t } = useLanguage();
  const [rawText, setRawText] = useState("");
  const [item, setItem] = useState<ParsedItem | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [watching, setWatching] = useState(false);
  const [slot, setSlot] = useState("");
  const [diff, setDiff] = useState<SimDiffItemOutput | null>(null);
  const [diffBusy, setDiffBusy] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const candidates = useMemo(() => slotCandidatesOf(item), [item]);

  useEffect(() => {
    setDiff(null);
    setDiffError(null);
    setSlot(candidates[0] ?? "");
  }, [candidates]);

  useEffect(() => {
    void api
      .get<{ watching: boolean; intervalMs: number | null }>("/api/v1/clipboard/watch")
      .then((result) => {
        if (result.ok && result.data !== undefined) setWatching(result.data.watching);
      });
  }, []);

  useEffect(() => {
    if (lastEvent?.type !== "clipboard_parsed") return;
    const payload = lastEvent.payload as { item?: ParsedItem; origin?: string } | undefined;
    if (payload?.item !== undefined) {
      setItem(payload.item);
      setError(null);
      setMessage(
        payload.origin === "manual"
          ? "已手动解析文本。"
          : payload.origin === "read"
            ? "已读取并解析剪贴板。"
            : "已通过实时监听自动解析剪贴板内容。",
      );
    }
  }, [lastEvent]);

  const parseText = async (): Promise<void> => {
    if (rawText.trim().length === 0) {
      setError("请先粘贴 PoE 2 物品文本");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    const result = await api.post<{ item: ParsedItem }>("/api/v1/clipboard/parse", {
      rawText,
    });
    setBusy(false);
    if (result.ok && result.data !== undefined) {
      setItem(result.data.item);
      setMessage("已手动解析文本。");
    } else {
      setError(errorText(result));
    }
  };

  const readClipboard = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setMessage(null);
    const result = await api.post<{ parsed: boolean; item: ParsedItem | null }>(
      "/api/v1/clipboard/read",
      { autoParse: true, maxRawChars: 8000 },
    );
    setBusy(false);
    if (result.ok && result.data !== undefined) {
      if (result.data.item !== null) setItem(result.data.item);
      else setError("剪贴板为空或内容不是 PoE 2 物品文本");
    } else {
      setError(errorText(result));
    }
  };

  const toggleWatch = async (): Promise<void> => {
    const result = await api.post<{ watching: boolean; intervalMs: number | null }>(
      "/api/v1/clipboard/watch",
      { enabled: !watching, intervalMs: 1500 },
    );
    if (result.ok && result.data !== undefined) {
      setWatching(result.data.watching);
      setMessage(
        result.data.watching ? "剪贴板实时监听已开启（只读轮询）。" : "剪贴板实时监听已关闭。",
      );
    } else {
      setError(errorText(result));
    }
  };

  const simulateSwap = async (): Promise<void> => {
    if (item === null || buildId === null || slot.length === 0) return;
    setDiffBusy(true);
    setDiffError(null);
    setDiff(null);
    const result = await api.post<SimDiffItemOutput>("/api/v1/sim/diff-item", {
      buildId,
      slot,
      item,
    });
    setDiffBusy(false);
    if (result.ok && result.data !== undefined) {
      setDiff(result.data);
    } else {
      setDiffError(errorText(result));
    }
  };

  return (
    <div className="poe-card-frame poe-card-frame-compact flex h-full flex-col">
      <div className="poe-card-title justify-between">
        <span>{t("剪贴板鉴宝")}</span>
        <button
          type="button"
          className={watching ? "poe-btn-gold px-2 py-0.5" : "poe-btn px-2 py-0.5"}
          onClick={() => void toggleWatch()}
        >
          {watching ? t("监听中 · 点击关闭") : t("开启实时监听")}
        </button>
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <textarea
          className="poe-input h-28 resize-none font-mono"
          value={rawText}
          onChange={(event) => setRawText(event.target.value)}
          placeholder={t(
            "在游戏内悬停装备 / 换界石按 Ctrl+C，然后点「读取剪贴板」；也可直接粘贴物品文本。",
          )}
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="poe-btn-gold"
            disabled={busy}
            onClick={() => void readClipboard()}
          >
            {t("读取剪贴板")}
          </button>
          <button
            type="button"
            className="poe-btn"
            disabled={busy}
            onClick={() => void parseText()}
          >
            {t("解析文本")}
          </button>
        </div>

        {error !== null && (
          <div className="rounded border border-red-500/40 bg-red-950/30 px-3 py-2 text-[11px] text-red-300">
            {t(error)}
          </div>
        )}
        {message !== null && error === null && (
          <div className="text-[11px] text-slate-500">{t(message)}</div>
        )}

        {item !== null &&
          (candidates.length > 0 ||
            /珠宝/.test(item.itemClass ?? "") ||
            item.kind === "gem" ||
            item.kind === "currency") && (
            <button
              type="button"
              className="poe-btn-gold"
              onClick={() => {
                const jewel = /珠宝/.test(item.itemClass ?? "");
                const kind =
                  item.kind === "gem" || item.kind === "currency"
                    ? item.kind
                    : jewel
                      ? "jewel"
                      : "gear";
                const packedSlot =
                  kind === "gem"
                    ? "技能"
                    : kind === "currency"
                      ? "通货"
                      : jewel
                        ? "Jewel"
                        : slot || candidates[0] || "";
                const text = item.rawText ?? rawText;
                const packed = packItem(gearFromParsed(item, packedSlot, text), "clipboard", kind);
                if (kind === "gem") packed.gem = gemFromParsed(item);
                onPack(packed);
                setMessage("已收入当前角色背包。");
              }}
            >
              {t("收入背包")}
            </button>
          )}
        {item !== null && item.kind === "equipment" && (
          <div className="poe-card-frame poe-card-frame-compact p-2.5">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold text-gold">
                {t("用 PoB2 模拟换装对比")}
              </span>
              {candidates.length > 0 ? (
                <select
                  value={slot}
                  onChange={(event) => setSlot(event.target.value)}
                  className="poe-input max-w-[150px] py-1 text-[11px]"
                >
                  {candidates.map((candidate) => (
                    <option key={candidate} value={candidate}>
                      {candidate}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-[11px] text-slate-500">{t("无法从物品类别推断槽位")}</span>
              )}
              <button
                type="button"
                className="poe-btn-gold px-2 py-0.5 text-[11px]"
                disabled={diffBusy || !pobEngineReady || buildId === null || slot.length === 0}
                onClick={() => void simulateSwap()}
              >
                {diffBusy ? t("模拟中…") : t("开始模拟")}
              </button>
            </div>
            <p className="text-[10px] text-slate-400">
              {t(
                "可选：在「设置」中配置国服市集 Cookie（POESESSID）或本机环境变量后只读拉取挂单；未配置时使用带条件的 L0 链接。不会自动交易。",
              )}
            </p>
            {!pobEngineReady && (
              <div className="text-[10px] text-slate-500">
                {t("Headless PoB2 未就绪，暂不可模拟。")}
              </div>
            )}
            {diff !== null && (
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-300">
                <span>
                  {t("DPS 变化")}{" "}
                  <span className={`font-mono ${deltaClass(diff.dpsDeltaPct)}`}>
                    {pctText(diff.dpsDeltaPct)}
                  </span>
                </span>
                <span>
                  {t("有效生命")}{" "}
                  <span className={`font-mono ${deltaClass(diff.ehpDeltaPct)}`}>
                    {pctText(diff.ehpDeltaPct)}
                  </span>
                </span>
                <span>
                  {t("精魂占用")}{" "}
                  <span className={`font-mono ${deltaClass(diff.spiritDelta)}`}>
                    {diff.spiritDelta === null
                      ? "—"
                      : `${diff.spiritDelta > 0 ? "+" : ""}${diff.spiritDelta}`}
                  </span>
                </span>
                <span>
                  {t("抗性 Δ 火")} {diff.resistDelta.fire ?? "—"} {t("/ 冰")}{" "}
                  {diff.resistDelta.cold ?? "—"} {t("/ 电")} {diff.resistDelta.lightning ?? "—"}{" "}
                  {t("/ 混")} {diff.resistDelta.chaos ?? "—"}
                </span>
                {diff.requirementBroken && (
                  <span className="col-span-2 text-ember">
                    {t("属性或需求不满足，DPS 涨幅不可直接采信。")}
                  </span>
                )}
                {diff.attributeShortfalls.length > 0 && (
                  <span className="col-span-2 text-ember">
                    {t("属性缺口：")}
                    {diff.attributeShortfalls
                      .map(
                        (entry) =>
                          `${entry.attribute} 需求 ${entry.required} / 当前 ${entry.actual}`,
                      )
                      .join("，")}
                  </span>
                )}
                {diff.coverage && (
                  <div className="col-span-2">
                    <SimCoverageBanner
                      coverage={diff.coverage}
                      className="border-t border-gold-dim/25 pt-1.5 text-[11px] text-[#c7bca9]"
                    />
                  </div>
                )}
              </div>
            )}
            {diffError !== null && <div className="mt-1 text-[10px] text-ember">{diffError}</div>}
            <div className="mt-3">
              <MarketBargainPanel
                key={`${buildId ?? "none"}-${slot}`}
                buildId={buildId}
                slot={slot}
                pobEngineReady={pobEngineReady}
              />
            </div>
          </div>
        )}

        <div className="poe-card-frame poe-card-frame-compact flex-1 overflow-y-auto p-2.5">
          {item === null ? (
            <div className="flex h-full min-h-[120px] items-center justify-center text-center text-[11px] leading-relaxed text-slate-600">
              {t("尚无解析结果。")}
              <br />
              {t("换界石会醒目展示 T 阶、危险分与红橙高危词缀标签。")}
            </div>
          ) : (
            <ItemBody item={item} />
          )}
        </div>
      </div>
    </div>
  );
}
