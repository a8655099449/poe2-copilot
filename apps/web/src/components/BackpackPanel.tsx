import {
  type BackpackItem,
  ITEM_SHARE_MAX_CODE_LENGTH,
  type ItemShareOutput,
  type SimDiffItemOutput,
  type UpgradePlan,
} from "@poe2-copilot/contracts";
import { useEffect, useState } from "react";
import { api, errorText } from "../api/client.js";
import { rarityClass } from "../format.js";
import {
  BACKPACK_PAGE_SIZE,
  type BuildDraft,
  canEquipGear,
  canEquipGem,
  equipGear,
  equipGem,
  equipJewel,
  gemOf,
  type PackTarget,
  packItem,
} from "../lib/backpack.js";
import { useLanguage } from "../lib/i18n.js";
import { buildItemText, draftFromGear, EQUIPMENT_SLOTS } from "../lib/item-builder.js";
import type { gameText } from "../lib/localized-game.js";
import { lookupGemIcon, lookupItemIcon } from "../lib/poe2-cn-dict.js";
import { allocatedJewelSockets, jewelSocketId, NO_ALLOCATED_SOCKET } from "../lib/tree-graph.js";
import { loadTreeAssets, type TreeAssets } from "../lib/use-tree-data.js";
import { GameIcon } from "./GameIcon.js";
import { ItemPopover, useItemPreview } from "./ItemPopover.js";
import { ItemTooltip } from "./ItemTooltip.js";
import { useTradeItemMenu } from "./TradeItemMenu.js";
import { equipmentSlotLabel, overlayPlanOnGear } from "../lib/upgrade-plan.js";

const CATEGORIES = [
  ["gear", "装备"],
  ["jewel", "珠宝"],
  ["gem", "技能"],
  ["currency", "通货"],
] as const;

const CELLS = Array.from({ length: BACKPACK_PAGE_SIZE }, (_, index) => index);

interface Props {
  buildId: string;
  draft: BuildDraft;
  engineReady: boolean;
  change(draft: BuildDraft): void;
  onPack(item: BackpackItem): void;
  onOpenClipboard(): void;
  target: PackTarget | null;
  defaultCategory: BackpackItem["kind"];
  onSelectTarget(): void;
  onOpenCraft(slot: string): void;
  activePlan?: UpgradePlan | null | undefined;
}

function describeItem(packed: BackpackItem, game: ReturnType<typeof gameText>) {
  const { item, kind } = packed;
  if (kind === "jewel") {
    const { title, icons } = game.jewel({ item, jewelName: item.name });
    return { title, icons };
  }
  if (kind === "gem")
    return { title: game.gem(item.name), icons: [item.icon, lookupGemIcon(item.name)] };
  return {
    title: game.item(item.name, item.rarity),
    icons: [item.icon, lookupItemIcon(item.name, item.baseType, item.rarity, item.slot)],
  };
}

export function BackpackPanel({
  buildId,
  draft,
  engineReady,
  change,
  onPack,
  onOpenClipboard,
  target,
  defaultCategory,
  onSelectTarget,
  onOpenCraft,
  activePlan,
}: Props) {
  const { t, game } = useLanguage();
  const [category, setCategory] = useState<BackpackItem["kind"]>(target?.kind ?? defaultCategory);
  const [page, setPage] = useState(0);
  const preview = useItemPreview<string>();
  const openTradeMenu = useTradeItemMenu();
  const [assets, setAssets] = useState<TreeAssets | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(() => {
    void loadTreeAssets()
      .then((data) => {
        setAssets(data);
        setLoadFailed(data === null);
      })
      .catch(() => setLoadFailed(true));
  }, []);

  const items = draft.backpack.filter((item) => item.kind === category);
  const pageCount = Math.max(1, Math.ceil(items.length / BACKPACK_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const start = currentPage * BACKPACK_PAGE_SIZE;
  const visible = items.slice(start, start + BACKPACK_PAGE_SIZE);
  const active = visible.find((item) => item.id === preview.active?.item);
  const sockets = assets ? allocatedJewelSockets(assets.layout, draft.hashes) : [];

  function switchCategory(kind: BackpackItem["kind"]) {
    preview.dismiss();
    setCategory(kind);
    setPage(0);
  }

  function compatible(item: BackpackItem, destination: PackTarget): boolean {
    if (item.kind !== destination.kind) return false;
    if (destination.kind === "gem") return canEquipGem(draft, item, destination);
    if (destination.kind === "gear") return canEquipGear(draft, item, destination.slot);
    return sockets.includes(Number(destination.slot.split(" ")[1]));
  }

  function equip(item: BackpackItem, destination: PackTarget) {
    if (!compatible(item, destination)) return;
    if (destination.kind === "gem") change(equipGem(draft, item, destination));
    else if (destination.kind === "gear") change(equipGear(draft, item, destination.slot));
    else if (assets) {
      const { slot } = destination;
      const id = Number(slot.split(" ")[1]);
      change(
        equipJewel(
          draft,
          item,
          slot,
          draft.jewels.find((jewel) => jewelSocketId(jewel.socketName, assets.layout) === id),
        ),
      );
    }
    preview.dismiss();
    if (target) onSelectTarget();
  }

  const gemLabel = (group: number) =>
    draft.skills[group]?.mainSkill
      ? t("技能组 {0} · {1}", group + 1, game.gem(draft.skills[group]?.mainSkill ?? ""))
      : group === draft.skills.length
        ? t("新建技能组")
        : t("技能组 {0}", group + 1);
  const targetLabel =
    target?.kind === "gem"
      ? t("{0} · {1}", gemLabel(target.group), t(target.support ? "辅助宝石槽" : "主动技能槽"))
      : target
        ? game.slot(target.slot)
        : null;
  const options = (item: BackpackItem) => {
    if (item.kind === "gem") {
      const support = gemOf(item)?.support === true;
      return Array.from({ length: draft.skills.length + (support ? 0 : 1) }, (_, group) => ({
        destination: { kind: "gem", group, support } as const,
        label: gemLabel(group),
        key: String(group),
      }));
    }
    const slots =
      item.kind === "gear"
        ? EQUIPMENT_SLOTS.map(([slot]) => slot)
        : sockets.map((id) => `插槽 ${id}`);
    if (item.kind !== "gear" && item.kind !== "jewel") return [];
    return slots.map((slot) => ({
      destination: { kind: item.kind as "gear" | "jewel", slot },
      label: game.slot(slot),
      key: slot,
    }));
  };

  return (
    <section className="poe-card-frame poe-card-frame-compact space-y-2.5 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <fieldset aria-label={t("物品分类")} className="flex flex-wrap gap-1">
          {CATEGORIES.map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              aria-pressed={category === kind}
              disabled={target !== null && target.kind !== kind}
              onClick={() => switchCategory(kind)}
              className={category === kind ? "poe-btn-gold" : "poe-btn"}
            >
              {t(label)}
            </button>
          ))}
        </fieldset>
        <span className="text-xs text-slate-400">
          {items.length} {t("件")}
        </span>
      </div>
      {targetLabel && (
        <p className="text-xs text-[#e8d1a0]">
          {t("选择物品装入 {0}，不适用的物品已禁用。", targetLabel)}
        </p>
      )}
      {category === "gear" &&
        activePlan &&
        overlayPlanOnGear(draft.gear, activePlan).pinnedOldChanges.length > 0 && (
          <div className="space-y-1.5 rounded border border-gold-dim/40 bg-black/45 p-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-gold">{t("方案退换旧装（方案预览中）")}</span>
              <span className="text-[11px] text-slate-400">
                {t("应用方案后将自动移入下方背包格子")}
              </span>
            </div>
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {overlayPlanOnGear(draft.gear, activePlan).pinnedOldChanges.map((change) => {
                const oldItem = change.replacedItem;
                if (!oldItem) return null;
                return (
                  <li
                    key={change.slot}
                    className="flex items-center justify-between gap-2 rounded border border-white/10 bg-black/50 px-2 py-1.5"
                  >
                    <div className="min-w-0">
                      <span className="mr-1.5 text-[11px] text-slate-400">
                        [{t(equipmentSlotLabel(change.slot))}]
                      </span>
                      <span className="font-medium text-slate-200">
                        {game.item(oldItem.name, oldItem.rarity)}
                      </span>
                    </div>
                    <span className="text-[10px] text-emerald-300 shrink-0">
                      → {game.item(change.newItem.name, change.newItem.rarity)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      <ul aria-label={t("背包格子")} className="backpack-grid">
        {CELLS.map((index) => {
          const packed = visible[index];
          if (!packed)
            return <li key={start + index} aria-hidden="true" className="backpack-cell" />;
          const { title, icons } = describeItem(packed, game);
          const searchable = packed.kind === "gear" || packed.kind === "jewel";
          const incompatible = target !== null && !compatible(packed, target);
          return (
            <li
              key={start + index}
              className="backpack-cell"
              title={incompatible ? t("无法装入当前槽位") : undefined}
            >
              <button
                type="button"
                aria-label={title}
                disabled={incompatible}
                aria-expanded={preview.pinned && preview.active?.item === packed.id}
                className={`backpack-item disabled:cursor-not-allowed disabled:opacity-35 ${rarityClass(packed.item.rarity)}`}
                onMouseEnter={(event) => preview.show(packed.id, event.currentTarget)}
                onMouseLeave={preview.hide}
                onFocus={(event) => preview.show(packed.id, event.currentTarget)}
                onBlur={preview.hide}
                onClick={(event) =>
                  target ? equip(packed, target) : preview.toggle(packed.id, event.currentTarget)
                }
                onContextMenu={
                  searchable
                    ? (event) => {
                        preview.hide();
                        openTradeMenu(event, {
                          ...packed.item,
                          kind: packed.kind === "jewel" ? "jewel" : "equipment",
                        });
                      }
                    : undefined
                }
              >
                <GameIcon
                  sources={icons}
                  alt=""
                  className="size-full max-h-full max-w-full object-contain"
                  fallback={
                    <span
                      aria-hidden="true"
                      className="line-clamp-2 break-all text-[10px] leading-tight"
                    >
                      {title}
                    </span>
                  }
                />
              </button>
            </li>
          );
        })}
      </ul>
      {pageCount > 1 && (
        <div className="flex items-center justify-end gap-2 text-xs">
          <button
            type="button"
            className="poe-btn"
            disabled={currentPage === 0}
            onClick={() => {
              preview.dismiss();
              setPage(currentPage - 1);
            }}
          >
            {t("上一页")}
          </button>
          <span>
            {currentPage + 1} / {pageCount}
          </span>
          <button
            type="button"
            className="poe-btn"
            disabled={currentPage === pageCount - 1}
            onClick={() => {
              preview.dismiss();
              setPage(currentPage + 1);
            }}
          >
            {t("下一页")}
          </button>
        </div>
      )}
      <div className="space-y-2">
        <button type="button" className="poe-btn" onClick={onOpenClipboard}>
          {t("从剪贴板导入")}
        </button>
        {(category === "gear" || category === "jewel") && (
          <button
            type="button"
            className="poe-btn ml-1.5"
            onClick={() =>
              onOpenCraft(
                target && target.kind !== "gem"
                  ? target.slot
                  : category === "jewel"
                    ? "插槽 0"
                    : "Ring 1",
              )
            }
          >
            {t("自定义物品")}
          </button>
        )}
        <ItemCodeImport
          onPack={(item) => {
            onPack(item);
            if (!target) switchCategory(item.kind);
            setPage(
              Math.floor(
                draft.backpack.filter((entry) => entry.kind === item.kind).length /
                  BACKPACK_PAGE_SIZE,
              ),
            );
          }}
        />
      </div>
      {active && preview.active && (
        <ItemPopover
          anchor={preview.active.anchor}
          label={t("背包物品详情")}
          pinned={preview.pinned}
          dismiss={preview.dismiss}
          onContextMenu={
            active.kind === "gear" || active.kind === "jewel"
              ? (event) =>
                  openTradeMenu(event, {
                    ...active.item,
                    kind: active.kind === "jewel" ? "jewel" : "equipment",
                  })
              : undefined
          }
        >
          <ItemTooltip item={active.item} loading={false} />
          {preview.pinned && target === null && (
            <PackActions
              key={active.id}
              packed={active}
              buildId={buildId}
              ready={engineReady}
              targets={options(active).map((option) => ({
                ...option,
                disabled: !compatible(active, option.destination),
              }))}
              targetNotice={
                active.kind === "jewel" && sockets.length === 0
                  ? loadFailed
                    ? "天赋树数据不可用。"
                    : assets
                      ? NO_ALLOCATED_SOCKET
                      : "正在读取已分配珠宝孔…"
                  : ""
              }
              onEquip={(destination) => equip(active, destination)}
              onRemove={() => {
                preview.dismiss();
                change({
                  ...draft,
                  backpack: draft.backpack.filter((entry) => entry.id !== active.id),
                });
              }}
            />
          )}
        </ItemPopover>
      )}
    </section>
  );
}

function ItemCodeImport({ onPack }: { onPack(item: BackpackItem): void }) {
  const { t } = useLanguage();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  async function importCode() {
    setBusy(true);
    setStatus("");
    const result = await api.post<ItemShareOutput>("/api/v1/items/share", { code: code.trim() });
    setBusy(false);
    if (!result.ok || result.data?.action !== "decoded") {
      setStatus(errorText(result));
      return;
    }
    const { gear, kind } = result.data.item;
    onPack(packItem(gear, "share", kind === "jewel" ? "jewel" : "gear"));
    setCode("");
    setStatus("已导入角色背包");
  }

  return (
    <details className="space-y-2">
      <summary className="cursor-pointer text-xs text-gold">{t("导入物品代码")}</summary>
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && code.trim()) void importCode();
        }}
      >
        <textarea
          className="poe-input block w-full resize-y"
          aria-label={t("物品代码")}
          placeholder={t("粘贴 POE2I1- 开头的代码")}
          rows={2}
          maxLength={ITEM_SHARE_MAX_CODE_LENGTH}
          value={code}
          onChange={(event) => setCode(event.target.value)}
          disabled={busy}
        />
        <button type="submit" className="poe-btn-gold" disabled={busy || !code.trim()}>
          {busy ? t("正在导入…") : t("导入背包")}
        </button>
        {status && (
          <p role="status" className="text-xs text-slate-300">
            {t(status)}
          </p>
        )}
      </form>
    </details>
  );
}

function PackActions({
  packed,
  targets,
  targetNotice,
  buildId,
  ready,
  onEquip,
  onRemove,
}: {
  packed: BackpackItem;
  targets: { key: string; destination: PackTarget; label: string; disabled: boolean }[];
  targetNotice: string;
  buildId: string;
  ready: boolean;
  onEquip: (target: PackTarget) => void;
  onRemove: () => void;
}) {
  const { t } = useLanguage();
  const [selected, setSelected] = useState("");
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const choice =
    targets.find((target) => target.key === selected && !target.disabled) ??
    targets.find((target) => !target.disabled);
  const slot = choice && choice.destination.kind !== "gem" ? choice.destination.slot : "";
  const item = packed.item;
  const compare = async () => {
    setBusy(true);
    let text = packed.rawText || item.rawText;
    if (!text) {
      try {
        text = buildItemText(slot, draftFromGear(item), new Map());
      } catch {
        setResult("物品缺少可用于模拟的基底或原文。");
        setBusy(false);
        return;
      }
    }
    const response = await api.post<SimDiffItemOutput>("/api/v1/sim/diff-item", {
      buildId,
      slot,
      itemText: text,
    });
    setBusy(false);
    setResult(
      response.ok && response.data
        ? `相对存档 DPS ${response.data.dpsDeltaPct ?? "—"}% / EHP ${response.data.ehpDeltaPct ?? "—"}%`
        : errorText(response),
    );
  };
  const equippable = packed.kind !== "currency";
  return (
    <div className="sticky bottom-0 border-t border-gold-dim/40 bg-abyss p-2 text-xs">
      <div className="flex flex-wrap gap-1">
        {equippable && (
          <>
            <select
              className="poe-input min-w-24"
              value={choice?.key ?? ""}
              onChange={(event) => setSelected(event.target.value)}
              aria-label={t("目标槽位")}
              disabled={!choice}
            >
              {!choice && <option value="">{t("无可用槽位")}</option>}
              {targets.map((target) => (
                <option key={target.key} value={target.key} disabled={target.disabled}>
                  {target.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="poe-btn-gold"
              disabled={!choice}
              onClick={() => choice && onEquip(choice.destination)}
            >
              {t(packed.kind === "jewel" ? "镶嵌" : packed.kind === "gem" ? "装入" : "穿戴")}
            </button>
            {packed.kind !== "gem" && (
              <button
                type="button"
                className="poe-btn"
                disabled={!slot || !ready || busy}
                onClick={() => void compare()}
              >
                {t("对比收益")}
              </button>
            )}
          </>
        )}
        <button type="button" className="poe-btn" onClick={onRemove}>
          {t("移出背包")}
        </button>
      </div>
      {(result || targetNotice) && (
        <p role="status" className="mt-1 text-gold">
          {t(result || targetNotice)}
        </p>
      )}
    </div>
  );
}
