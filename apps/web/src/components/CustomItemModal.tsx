import type {
  BackpackItem,
  GearSlot,
  ParsedItem,
  SimDiffItemOutput,
  TreeJewel,
} from "@poe2-copilot/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errorText } from "../api/client.js";
import {
  type BuildDraft,
  engineSlot,
  gearFromParsed,
  gearTargets,
  packItem,
  slotCandidatesOf,
} from "../lib/backpack.js";
import { useLanguage } from "../lib/i18n.js";
import {
  basesForSlot,
  blankItem,
  buildItemText,
  draftFromGear,
  draftFromJewel,
  EQUIPMENT_SLOTS,
  type ItemDraft,
  isJewelSlot,
  MOD_TEMPLATES,
} from "../lib/item-builder.js";
import { translateBaseType } from "../lib/poe2-cn-dict.js";
import { allocatedJewelSockets, jewelSocketId, NO_ALLOCATED_SOCKET } from "../lib/tree-graph.js";
import { loadTreeAssets, type TreeAssets } from "../lib/use-tree-data.js";
import type { ItemPreview } from "../types.js";
import { SimCoverageBanner } from "./SimCoverageBanner.js";

interface SocketOption {
  id: number;
  jewel: TreeJewel | null;
}

interface Props {
  buildId: string;
  pobEngineReady: boolean;
  initialSlot?: string;
  preview?: ItemPreview | null;
  onClose: () => void;
  onPack: (item: BackpackItem) => void;
  working: BuildDraft;
  fixedSlot?: boolean;
}

function delta(value: number | null, suffix: string): string {
  return value === null ? "—" : `${value > 0 ? "+" : ""}${value.toFixed(2)}${suffix}`;
}

function draftFromPreview(preview: ItemPreview): ItemDraft {
  const rarity = preview.rarity?.trim().toLowerCase();
  const rarities: Record<string, ItemDraft["rarity"]> = {
    normal: "normal",
    普通: "normal",
    magic: "magic",
    魔法: "magic",
    rare: "rare",
    稀有: "rare",
    unique: "unique",
    传奇: "unique",
    暗金: "unique",
  };
  return {
    ...blankItem(preview.slot),
    name: preview.name ?? preview.base ?? "模拟装备",
    base: preview.base ?? "",
    rarity:
      rarity === undefined
        ? "rare"
        : Object.hasOwn(rarities, rarity)
          ? (rarities[rarity] ?? "unknown")
          : "unknown",
    level: "",
    explicit: preview.mods?.join("\n") ?? "",
  };
}

export function CustomItemModal({
  buildId,
  pobEngineReady,
  initialSlot = "Ring 1",
  preview = null,
  onClose,
  onPack,
  working,
  fixedSlot = false,
}: Props) {
  const { t, game } = useLanguage();
  const [slot, setSlot] = useState(preview?.slot ?? initialSlot);
  const [draft, setDraft] = useState(() =>
    preview ? draftFromPreview(preview) : blankItem(initialSlot),
  );
  // 完整物品文本原样交给 PoB2，不能先拆成表单而丢失符文、特殊机制等信息。
  const [rawText, setRawText] = useState<string | null>(preview?.itemText ?? null);
  const autoStarted = useRef(false);
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  const [assets, setAssets] = useState<TreeAssets | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [packing, setPacking] = useState(false);
  const [result, setResult] = useState<SimDiffItemOutput | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [packNotice, setPackNotice] = useState("");
  const outcomeRef = useRef<HTMLDivElement | null>(null);
  const bases = useMemo(() => basesForSlot(slot), [slot]);

  useEffect(() => {
    let canceled = false;
    void loadTreeAssets()
      .then((assets) => {
        if (canceled) return;
        if (!assets) {
          setLoadError("读取天赋树失败，可手动创建装备。");
          return;
        }
        setAssets(assets);
      })
      .catch(() => {
        if (!canceled) setLoadError("当前装备或星图数据加载失败。");
      });
    return () => {
      canceled = true;
    };
  }, []);

  const sockets = useMemo<SocketOption[]>(() => {
    if (!assets) return [];
    const byId = new Map(
      working.jewels.map((j) => [jewelSocketId(j.socketName, assets.layout), j]),
    );
    return allocatedJewelSockets(assets.layout, working.hashes).map((id) => ({
      id,
      jewel: byId.get(id) ?? null,
    }));
  }, [assets, working.hashes, working.jewels]);
  const selectedSocket = assets ? jewelSocketId(slot, assets.layout) : null;
  const jewelSlot = isJewelSlot(slot);
  const validSocket = sockets.some((s) => s.id === selectedSocket);
  const invalidJewelSlot = jewelSlot && !validSocket;
  const targetSlot = selectedSocket === null ? slot : `插槽 ${selectedSocket}`;
  const validText = rawText === null ? draft.base.trim().length > 0 : rawText.trim().length > 0;

  useEffect(() => {
    const close = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);

  const equipped = working.gear.find((item) => engineSlot(item) === slot);
  const jewel = sockets.find((s) => s.id === selectedSocket)?.jewel ?? null;
  const patch = <K extends keyof ItemDraft>(key: K, value: ItemDraft[K]): void => {
    setDraft((old) => ({ ...old, [key]: value }));
    setResult(null);
    setError("");
  };
  const selectSlot = (value: string): void => {
    setSlot(value);
    setDraft(blankItem(value));
    setPicked(new Map());
    setResult(null);
    setError("");
  };
  const importEquipped = (): void => {
    if (jewel) setDraft(draftFromJewel(jewel));
    else if (equipped) setDraft(draftFromGear(equipped));
    setRawText(null);
    setPicked(new Map());
    setResult(null);
    setError("");
  };
  const addToBackpack = async () => {
    if (!validText || packing) return;
    setPacking(true);
    setError("");
    setPackNotice("");
    try {
      const text = rawText ?? buildItemText(targetSlot, draft, picked);
      const response = await api.post<{ item: ParsedItem; gear?: GearSlot }>(
        "/api/v1/clipboard/parse",
        {
          rawText: text,
        },
      );
      if (!response.ok || !response.data) throw new Error(errorText(response));
      const parsed = response.data.item;
      const base = translateBaseType(parsed.baseType) ?? "";
      const parsedJewel =
        /珠宝|Jewel/i.test(parsed.itemClass ?? "") ||
        basesForSlot("插槽 0").includes(base) ||
        /\bJewel\b/i.test(base);
      if (parsed.kind !== "equipment" || parsedJewel !== jewelSlot) {
        throw new Error("物品类型与所选部位不匹配，请检查基底或选择对应类型。");
      }
      const packed = packItem(
        response.data.gear
          ? { ...response.data.gear, slot: targetSlot }
          : gearFromParsed(response.data.item, targetSlot, text),
        preview ? "ai" : "craft",
        jewelSlot ? "jewel" : "gear",
      );
      const slots = slotCandidatesOf(parsed);
      if (!jewelSlot && slots[0] !== undefined) {
        const naturalSlot = slots[0];
        if (!gearTargets({ ...packed, slotHint: naturalSlot }).includes(targetSlot)) {
          throw new Error("物品类型与所选部位不匹配，请检查基底或选择对应类型。");
        }
      }
      onPack(packed);
      setPackNotice("已放入当前角色背包。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "物品解析失败");
    } finally {
      setPacking(false);
    }
  };
  const simulate = useCallback(async (): Promise<void> => {
    if (invalidJewelSlot) {
      setError(NO_ALLOCATED_SOCKET);
      return;
    }
    autoStarted.current = true;
    setError("");
    setResult(null);
    setWarnings([]);
    let itemText: string;
    try {
      itemText = rawText ?? buildItemText(targetSlot, draft, picked);
      if (!itemText.trim()) throw new Error("请输入完整装备文本。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "装备参数不合法");
      return;
    }
    setBusy(true);
    const response = await api.post<SimDiffItemOutput>("/api/v1/sim/diff-item", {
      buildId,
      slot: targetSlot,
      itemText,
    });
    setBusy(false);
    if (response.ok && response.data) {
      setResult(response.data);
      setWarnings([
        ...new Set([...(response.hints ?? []), ...(response.data.engineWarnings ?? [])]),
      ]);
    } else setError(errorText(response));
  }, [buildId, targetSlot, draft, picked, rawText, invalidJewelSlot]);

  useEffect(() => {
    if (preview === null || !pobEngineReady || autoStarted.current || invalidJewelSlot) return;
    // App 按 seq 重建弹窗；延至下一 tick，避免 StrictMode 重放 effect 时重复请求。
    const timer = window.setTimeout(() => void simulate(), 0);
    return () => window.clearTimeout(timer);
  }, [preview, pobEngineReady, simulate, invalidJewelSlot]);

  useEffect(() => {
    if (result !== null || error !== "") {
      outcomeRef.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [result, error]);

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/75 p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-label={t("自定义装备打造模拟")}
        className="poe-card-frame flex max-h-[90dvh] w-full max-w-3xl flex-col shadow-2xl"
      >
        <div className="poe-card-title justify-between">
          <span>{t("自定义物品")}</span>
          <button type="button" className="poe-btn" onClick={onClose}>
            {t("关闭 ×")}
          </button>
        </div>
        <div className="space-y-4 overflow-y-auto p-4 text-xs">
          {preview !== null && (
            <div className="rounded border border-cyan-500/40 bg-cyan-950/30 px-3 py-2 text-cyan-200">
              {t("AI 助手：")}
              {preview.message ?? t("已载入推荐装备，自动计算换装收益。")}
            </div>
          )}
          {loadError && <p className="text-ember">{t(loadError)}</p>}
          {jewelSlot && invalidJewelSlot && assets && (
            <p className="text-ember">
              {t(NO_ALLOCATED_SOCKET)} {t("珠宝仍可放入背包。")}
            </p>
          )}
          <fieldset disabled={busy || packing} className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="space-y-1">
                {t("模拟槽位")}
                <select
                  className="poe-input w-full"
                  value={jewelSlot ? (validSocket ? `插槽 ${selectedSocket}` : "") : slot}
                  disabled={fixedSlot}
                  onChange={(e) => selectSlot(e.target.value)}
                >
                  {invalidJewelSlot && <option value="">{t("珠宝 · 仅放入背包")}</option>}
                  <optgroup label={t("装备")}>
                    {EQUIPMENT_SLOTS.map(([id, label]) => (
                      <option key={id} value={id}>
                        {t(label)}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label={t("已分配珠宝插槽")}>
                    <option value="插槽 0">{t("珠宝 · 仅放入背包")}</option>
                    {sockets.map((s) => (
                      <option key={s.id} value={`插槽 ${s.id}`}>
                        {t("插槽")} {s.id} · {s.jewel ? game.jewel(s.jewel).title : t("空")}
                      </option>
                    ))}
                  </optgroup>
                  {!EQUIPMENT_SLOTS.some(([id]) => id === slot) && !jewelSlot && (
                    <option value={slot}>{slot}</option>
                  )}
                </select>
              </label>
              <div className="flex items-end">
                <button
                  type="button"
                  disabled={!equipped && !jewel}
                  className="poe-btn w-full"
                  onClick={importEquipped}
                >
                  {t("复制当前穿戴物品")}
                </button>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                className={rawText === null ? "poe-btn-gold" : "poe-btn"}
                aria-pressed={rawText === null}
                onClick={() => {
                  setRawText(null);
                  setResult(null);
                  setError("");
                }}
              >
                {t("编辑属性")}
              </button>
              <button
                type="button"
                className={rawText !== null ? "poe-btn-gold" : "poe-btn"}
                aria-pressed={rawText !== null}
                onClick={() => {
                  setRawText(rawText ?? "");
                  setResult(null);
                  setError("");
                }}
              >
                {t("粘贴物品文本")}
              </button>
            </div>
            {rawText !== null ? (
              <label className="block space-y-1">
                {t("完整物品文本")}
                <textarea
                  className="poe-input min-h-60 w-full font-mono"
                  value={rawText}
                  onChange={(event) => {
                    setRawText(event.target.value);
                    setResult(null);
                    setError("");
                  }}
                />
              </label>
            ) : (
              <>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="space-y-1">
                    {t("物品名称")}
                    <input
                      className="poe-input w-full"
                      value={draft.name}
                      onChange={(e) => patch("name", e.target.value)}
                    />
                  </label>
                  <label className="space-y-1">
                    {t("基底（可选择或手动输入）")}
                    <input
                      className="poe-input w-full"
                      list="custom-item-bases"
                      value={draft.base}
                      onChange={(e) => patch("base", e.target.value)}
                    />
                    <datalist id="custom-item-bases">
                      {bases.map((base) => (
                        <option key={base} value={base} label={game.base(base) ?? base} />
                      ))}
                    </datalist>
                  </label>
                  <label className="space-y-1">
                    {t("稀有度")}
                    <select
                      className="poe-input w-full"
                      value={draft.rarity}
                      onChange={(e) => {
                        const value = e.target.value;
                        if (
                          value === "normal" ||
                          value === "magic" ||
                          value === "rare" ||
                          value === "unique"
                        )
                          patch("rarity", value);
                      }}
                    >
                      <option value="normal">{t("普通")}</option>
                      <option value="magic">{t("魔法")}</option>
                      <option value="rare">{t("稀有")}</option>
                      <option value="unique">{t("暗金")}</option>
                      {draft.rarity === "unknown" && (
                        <option value="unknown" disabled>
                          {t("请选择稀有度")}
                        </option>
                      )}
                    </select>
                  </label>
                  <div className="flex gap-2">
                    <label className="min-w-0 flex-1">
                      {t("物品等级")}
                      <input
                        className="poe-input w-full"
                        type="number"
                        min="0"
                        value={draft.level}
                        onChange={(e) => patch("level", e.target.value)}
                      />
                    </label>
                    <label className="min-w-0 flex-1">
                      {t("品质 %")}
                      <input
                        className="poe-input w-full"
                        type="number"
                        min="0"
                        value={draft.quality}
                        onChange={(e) => patch("quality", e.target.value)}
                      />
                    </label>
                  </div>
                </div>
                <label className="flex gap-2">
                  <input
                    type="checkbox"
                    checked={draft.corrupted}
                    onChange={(e) => patch("corrupted", e.target.checked)}
                  />
                  {t("已腐化")}
                </label>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label>
                    {t("固定词缀（每行一条）")}
                    <textarea
                      className="poe-input mt-1 h-20 w-full"
                      value={draft.implicit}
                      onChange={(e) => patch("implicit", e.target.value)}
                    />
                  </label>
                  <label>
                    {t("自定义 / 已有词缀（每行一条）")}
                    <textarea
                      className="poe-input mt-1 h-20 w-full"
                      value={draft.explicit}
                      onChange={(e) => patch("explicit", e.target.value)}
                    />
                  </label>
                </div>
                <details className="space-y-2">
                  <summary className="cursor-pointer text-gold">{t("常用词缀模板")}</summary>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {MOD_TEMPLATES.map(([label, template]) => (
                      <div
                        key={label}
                        className="flex items-center gap-2 rounded border border-gold-dim/20 p-2"
                      >
                        <label className="flex flex-1 items-center gap-1" title={template}>
                          <input
                            type="checkbox"
                            checked={picked.has(label)}
                            onChange={(e) => {
                              const next = new Map(picked);
                              if (e.target.checked) next.set(label, "10");
                              else next.delete(label);
                              setPicked(next);
                              setResult(null);
                            }}
                          />
                          {t(label)}
                        </label>
                        <input
                          className="poe-input w-16"
                          aria-label={t("{0}数值", label)}
                          type="number"
                          min="0"
                          step="any"
                          disabled={!picked.has(label)}
                          value={picked.get(label) ?? ""}
                          onChange={(e) => {
                            setPicked(new Map(picked).set(label, e.target.value));
                            setResult(null);
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </details>
              </>
            )}
          </fieldset>
          <div ref={outcomeRef}>
            {error && (
              <div role="alert" className="whitespace-pre-wrap break-words text-ember">
                {t(error)}
              </div>
            )}
            {result && (
              <div className="poe-card-frame poe-card-frame-compact space-y-2 p-2.5">
                <div className="font-semibold text-gold">{t("PoB2 换装差异 · 相对原存档")}</div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {(
                    [
                      ["DPS", result.dpsDeltaPct, "%"],
                      ["EHP", result.ehpDeltaPct, "%"],
                      ["火抗", result.resistDelta.fire, ""],
                      ["冰抗", result.resistDelta.cold, ""],
                      ["电抗", result.resistDelta.lightning, ""],
                      ["混抗", result.resistDelta.chaos, ""],
                    ] as const
                  ).map(([label, value, suffix]) => (
                    <span key={label}>
                      {t(label)}{" "}
                      <b
                        className={
                          value === null || value === 0
                            ? "text-slate-400"
                            : value > 0
                              ? "text-good"
                              : "text-ember"
                        }
                      >
                        {delta(value, suffix)}
                      </b>
                    </span>
                  ))}
                </div>
                {result.requirementBroken && (
                  <p className="text-ember">{t("属性或装备需求不满足，收益不可直接采信。")}</p>
                )}
                {result.attributeShortfalls.map((entry) => (
                  <p key={entry.attribute} className="text-ember">
                    {entry.attribute}
                    {t("：需求")} {entry.required} {t("/ 当前")} {entry.actual}
                  </p>
                ))}
                {result.coverage && (
                  <SimCoverageBanner
                    coverage={result.coverage}
                    className="border-t border-gold-dim/25 pt-1.5 text-[11px] text-[#c7bca9]"
                  />
                )}
                {warnings.map((warning) => (
                  <p key={warning} title={warning} className="break-words text-orange-300">
                    {game.notice(warning)}
                  </p>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-gold-dim/35 px-4 py-3">
          {packNotice && (
            <span role="status" className="mr-auto text-xs text-good">
              {packNotice ? t(packNotice) : ""}
            </span>
          )}
          <button
            type="button"
            className="poe-btn"
            disabled={busy || packing || !validText || !pobEngineReady || invalidJewelSlot}
            onClick={() => void simulate()}
          >
            {t(busy ? "PoB2 模拟中…" : "对比收益")}
          </button>
          <button
            type="button"
            className="poe-btn-gold"
            disabled={busy || packing || !validText}
            onClick={() => void addToBackpack()}
          >
            {t(packing ? "正在添加…" : "添加到背包")}
          </button>
        </div>
      </section>
    </div>
  );
}
