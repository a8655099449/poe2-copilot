import type { GearSlot, PlanSlotChange, UpgradePlan, WeaponSet } from "@poe2-copilot/contracts";
import type { CSSProperties, MouseEvent } from "react";
import { openExternalUrl } from "../api/openExternal.js";
import { engineSlot } from "../lib/backpack.js";
import { buildDoll, type DollCell, type DollItem, getOppositeRing } from "../lib/gear-layout.js";
import { useLanguage } from "../lib/i18n.js";
import { lookupItemIcon } from "../lib/poe2-cn-dict.js";
import { canonicalEquipmentSlot, overlayPlanOnGear } from "../lib/upgrade-plan.js";
import { GameIcon } from "./GameIcon.js";
import { ItemPopover, useItemPreview } from "./ItemPopover.js";
import { ItemTooltip } from "./ItemTooltip.js";
import { useTradeItemMenu } from "./TradeItemMenu.js";

interface PaperdollProps {
  gear: GearSlot[];
  weaponSet: WeaponSet;
  onWeaponSetChange: (set: WeaponSet) => void;
  onUnequip: (item: GearSlot) => void;
  onSelect: (slot: string) => void;
  activePlan?: UpgradePlan | null | undefined;
  onOpenPlanPanel?: (() => void) | undefined;
  onOpenBargainSearch?: ((slot: string) => void) | undefined;
}

const RARITY_BORDER: Readonly<Record<string, string>> = {
  normal: "border-[#6e6e6e]/70 hover:border-[#C8C8C8]",
  magic: "border-[#8888FF]/70 shadow-[0_0_10px_rgba(136,136,255,0.3)]",
  rare: "border-[#FFFF77]/70 shadow-[0_0_10px_rgba(255,255,119,0.28)]",
  unique: "border-[#AF6025]/80 shadow-[0_0_12px_rgba(175,96,37,0.4)]",
  unknown: "border-slate-700",
};

const CELL_LABELS: Readonly<Record<DollCell, string>> = {
  weapon: "主手",
  offhand: "副手",
  gloves: "手套",
  lifeFlask: "左药剂",
  helm: "头盔",
  body: "胸甲",
  belt: "腰带",
  charm1: "咒符",
  charm2: "咒符",
  charm3: "咒符",
  amulet: "项链",
  ring1: "左戒",
  ring2: "右戒",
  boots: "靴子",
  manaFlask: "右药剂",
};

type Box = readonly [x: number, y: number, width: number, height: number];
const IMAGE_WIDTH = 1548;
const IMAGE_HEIGHT = 1200;

// Coordinates of the inner frames in public/ui/equip-bg.webp.
const SLOT_FRAMES: Record<DollCell, Box> = {
  weapon: [199, 108, 232, 469],
  offhand: [1136, 108, 232, 469],
  ring1: [492, 465, 113, 113],
  gloves: [373, 615, 231, 231],
  lifeFlask: [434, 883, 109, 222],
  helm: [667, 79, 232, 231],
  body: [667, 347, 232, 350],
  belt: [667, 735, 232, 110],
  charm1: [611, 942, 111, 108],
  charm2: [728, 942, 113, 108],
  charm3: [847, 942, 112, 108],
  amulet: [961, 318, 113, 113],
  ring2: [961, 465, 113, 113],
  boots: [961, 615, 231, 231],
  manaFlask: [1027, 883, 108, 222],
};

const WEAPON_TABS: readonly Box[] = [
  [242, 65, 63, 39],
  [317, 65, 63, 39],
  [1181, 65, 63, 39],
  [1257, 65, 64, 39],
];

function frameStyle([x, y, width, height]: Box): CSSProperties {
  return {
    left: `${(x / IMAGE_WIDTH) * 100}%`,
    top: `${(y / IMAGE_HEIGHT) * 100}%`,
    width: `${(width / IMAGE_WIDTH) * 100}%`,
    height: `${(height / IMAGE_HEIGHT) * 100}%`,
  };
}

function detailKey(entry: DollItem): string {
  return `${entry.item.slot}:${entry.occurrence}`;
}

function SlotButton({
  entry,
  active,
  planChange,
  onEnter,
  onLeave,
  onClick,
  onContextMenu,
}: {
  entry: DollItem;
  active: boolean;
  planChange: PlanSlotChange | undefined;
  onEnter(event: MouseEvent<HTMLButtonElement>): void;
  onLeave(): void;
  onClick(event: MouseEvent<HTMLButtonElement>): void;
  onContextMenu(event: MouseEvent<HTMLButtonElement>): void;
}) {
  const { t, game } = useLanguage();
  const { item } = entry;
  const border = planChange
    ? "border-emerald-400/90 shadow-[0_0_16px_rgba(16,185,129,0.55)] ring-1 ring-emerald-400/50"
    : item.foil === true
      ? "foil-frame"
      : item.runic === true
        ? "border-gold/70 shadow-[0_0_12px_rgba(200,168,107,0.3)]"
        : (RARITY_BORDER[item.rarity] ?? RARITY_BORDER.unknown);
  const beads = item.socketedRunes ?? [];
  const beadSize = entry.cell.startsWith("charm") ? 12 : 14;
  const indexedIcon = lookupItemIcon(item.name, item.baseType, item.rarity, item.slot);
  const displayTitle = game.item(item.name, item.rarity);
  const statusTag = planChange
    ? planChange.status === "bought"
      ? t("已购")
      : "NEW"
    : null;
  return (
    <button
      type="button"
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onClick={onClick}
      onContextMenu={onContextMenu}
      aria-label={`${displayTitle} · ${game.slot(item.slot)}${statusTag ? ` (${statusTag})` : ""}`}
      data-plan-slot={planChange ? planChange.status : undefined}
      className={`group relative block h-full w-full overflow-hidden rounded border bg-black/40 hover:brightness-110 ${border} ${
        active ? "ring-2 ring-gold/80" : ""
      }`}
    >
      <GameIcon
        sources={[item.icon, indexedIcon]}
        alt={displayTitle}
        className="h-full w-full object-contain p-0.5"
        loading="lazy"
        fallback={
          <span className="flex h-full w-full flex-col items-center justify-center px-1 text-center">
            <span className="text-[10px] text-gold-dim opacity-75">{game.slot(item.slot)}</span>
            <span className="line-clamp-2 text-[9px] leading-tight text-slate-300">
              {game.base(item.baseType) ?? displayTitle}
            </span>
          </span>
        }
      />
      {statusTag && (
        <span
          className={`pointer-events-none absolute top-0.5 right-0.5 rounded px-1 py-px text-[9px] leading-tight font-bold tracking-tight shadow ${
            planChange?.status === "bought"
              ? "bg-emerald-500 text-black"
              : "border border-emerald-300/80 bg-emerald-950/90 text-emerald-200"
          }`}
        >
          {statusTag}
        </span>
      )}
      {beads.length > 0 && (
        <span className="pointer-events-none absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-0.5">
          {beads.slice(0, 3).map((rune, index) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: 同名符文可叠加
              key={`${rune.name}-${index}`}
              title={rune.name}
              className="rounded-full border border-gold/80 bg-black/85 shadow-[0_0_6px_rgba(200,168,107,0.9)]"
              style={{ width: beadSize, height: beadSize }}
            >
              <GameIcon
                sources={[rune.icon]}
                alt={rune.name}
                className="h-full w-full rounded-full object-contain"
                fallback={
                  <span className="flex h-full w-full items-center justify-center text-[7px] text-gold">
                    ◆
                  </span>
                }
              />
            </span>
          ))}
        </span>
      )}
      <span className="pointer-events-none absolute inset-x-0 bottom-0 hidden bg-black/70 text-center text-[8px] text-slate-300 group-hover:block">
        {t(CELL_LABELS[entry.cell])}
      </span>
    </button>
  );
}

export function Paperdoll({
  gear,
  weaponSet,
  onWeaponSetChange,
  onUnequip,
  onSelect,
  activePlan,
  onOpenPlanPanel,
  onOpenBargainSearch,
}: PaperdollProps) {
  const { t, game } = useLanguage();
  const openTradeMenu = useTradeItemMenu();
  const preview = useItemPreview<string>();
  const overlaid = overlayPlanOnGear(gear, activePlan ?? null);
  const doll = buildDoll(overlaid.gear, weaponSet);
  const tooltip = preview.active;
  const tooltipEntry =
    tooltip === null
      ? undefined
      : [...doll.values()].find((entry) => detailKey(entry) === tooltip.item);

  const craftSlots: Record<DollCell, string> = {
    weapon: weaponSet === 1 ? "Weapon 1" : "Weapon 1 Swap",
    offhand: weaponSet === 1 ? "Weapon 2" : "Weapon 2 Swap",
    gloves: "Gloves",
    lifeFlask: "Flask 1",
    helm: "Helmet",
    body: "Body Armour",
    belt: "Belt",
    charm1: "Charm 1",
    charm2: "Charm 2",
    charm3: "Charm 3",
    amulet: "Amulet",
    ring1: "Ring 1",
    ring2: "Ring 2",
    boots: "Boots",
    manaFlask: "Flask 2",
  };

  const handlers = (entry: DollItem, planChange: PlanSlotChange | undefined) => ({
    onEnter: (event: MouseEvent<HTMLButtonElement>) =>
      preview.show(detailKey(entry), event.currentTarget),
    onLeave: preview.hide,
    onClick: (event: MouseEvent<HTMLButtonElement>) =>
      preview.toggle(detailKey(entry), event.currentTarget),
    onContextMenu: (event: MouseEvent<HTMLButtonElement>) => {
      preview.dismiss();
      openTradeMenu(
        event,
        entry.item,
        planChange ? undefined : () => onUnequip(entry.item),
        craftSlots[entry.cell],
      );
    },
  });

  const slot = (cell: DollCell, box: Box) => {
    const entry = doll.get(cell);
    const canonicalCellSlot = craftSlots[cell];
    const planChange = overlaid.replacedBySlot.get(canonicalCellSlot);
    if (!entry)
      return (
        <div key={cell} className="absolute" style={frameStyle(box)}>
          <button
            type="button"
            className="block h-full w-full rounded border border-dashed border-white/10 bg-black/25 text-xs text-gold-dim hover:border-gold"
            onClick={() => onSelect(canonicalCellSlot)}
            onContextMenu={(event) => {
              preview.dismiss();
              openTradeMenu(event, null, undefined, canonicalCellSlot);
            }}
            aria-label={t("从背包装备{0}", t(CELL_LABELS[cell]))}
          >
            +
          </button>
        </div>
      );
    return (
      <div key={cell} className="absolute" style={frameStyle(box)}>
        <SlotButton
          entry={entry}
          active={tooltip?.item === detailKey(entry)}
          planChange={planChange}
          {...handlers(entry, planChange)}
        />
      </div>
    );
  };

  const tooltipItem = tooltipEntry?.item ?? null;
  const tooltipCanonicalSlot = tooltipEntry
    ? craftSlots[tooltipEntry.cell]
    : tooltipItem
      ? canonicalEquipmentSlot(tooltipItem.slot, tooltipItem.slotIndex)
      : null;
  const tooltipPlanChange = tooltipCanonicalSlot
    ? overlaid.replacedBySlot.get(tooltipCanonicalSlot)
    : undefined;
  const oppositeRing = tooltipEntry === undefined ? null : getOppositeRing(doll, tooltipEntry.cell);

  return (
    <div className="relative mx-auto w-full">
      <div className="wegame-equip-bg relative aspect-[1548/1200] w-full overflow-hidden rounded-sm">
        {WEAPON_TABS.map((box, index) => {
          const set = index % 2 === 0 ? 1 : 2;
          return (
            <button
              key={box[0]}
              type="button"
              aria-label={t("武器组 {0}", set === 1 ? "I" : "II")}
              aria-pressed={set === weaponSet}
              className="absolute rounded-t border border-transparent aria-pressed:border-gold/55 aria-pressed:bg-gold/20 hover:bg-gold/10"
              style={frameStyle(box)}
              onClick={() => {
                onWeaponSetChange(set);
                preview.dismiss();
              }}
            />
          );
        })}
        {Object.entries(SLOT_FRAMES).map(([cell, box]) => slot(cell as DollCell, box))}
      </div>

      {tooltip !== null && tooltipItem !== null && (
        <ItemPopover
          anchor={tooltip.anchor}
          label={t("装备详情")}
          pinned={preview.pinned}
          dismiss={preview.dismiss}
          onContextMenu={(event) =>
            openTradeMenu(
              event,
              tooltipItem,
              tooltipPlanChange
                ? undefined
                : () => {
                    onUnequip(tooltipItem);
                    preview.dismiss();
                  },
              tooltipCanonicalSlot ?? undefined,
            )
          }
        >
          {tooltipPlanChange && (
            <div className="border-b border-emerald-500/35 bg-emerald-950/35 px-2.5 py-1.5 text-[11px] text-emerald-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  {tooltipPlanChange.status === "bought"
                    ? t("换装方案 · 已购入")
                    : t("换装方案 · 绿光预览新装")}
                </span>
                {tooltipPlanChange.priceLabel && (
                  <span className="text-gold tabular-nums">{tooltipPlanChange.priceLabel}</span>
                )}
              </div>
              {tooltipPlanChange.replacedItem && (
                <p className="mt-0.5 text-[10px] text-slate-300">
                  {t("替换原装备")}：{tooltipPlanChange.replacedItem.name}
                </p>
              )}
            </div>
          )}
          <ItemTooltip item={tooltipItem} oppositeRing={oppositeRing} loading={false} />
          {preview.pinned && (
            <div className="sticky bottom-0 flex flex-wrap gap-2 bg-abyss p-2">
              {tooltipPlanChange ? (
                <>
                  {tooltipPlanChange.tradeUrl && (
                    <a
                      href={tooltipPlanChange.tradeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="poe-btn-gold no-underline"
                      onClick={(event) => {
                        event.preventDefault();
                        if (tooltipPlanChange.tradeUrl) {
                          void openExternalUrl(tooltipPlanChange.tradeUrl);
                        }
                      }}
                    >
                      {t("去市集直达 ↗")}
                    </a>
                  )}
                  {onOpenPlanPanel && (
                    <button
                      type="button"
                      className="poe-btn"
                      onClick={() => {
                        preview.dismiss();
                        onOpenPlanPanel();
                      }}
                    >
                      {t("打开换装清单")}
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="poe-btn"
                    onClick={() => {
                      onUnequip(tooltipItem);
                      preview.dismiss();
                    }}
                  >
                    {t("卸下进背包")}
                  </button>
                  <button
                    type="button"
                    className="poe-btn-gold"
                    onClick={() => {
                      onSelect(engineSlot(tooltipItem));
                      preview.dismiss();
                    }}
                  >
                    {t("从背包替换")}
                  </button>
                </>
              )}
              {onOpenBargainSearch && tooltipCanonicalSlot && (
                <button
                  type="button"
                  className="poe-btn"
                  onClick={() => {
                    preview.dismiss();
                    onOpenBargainSearch(tooltipCanonicalSlot);
                  }}
                >
                  {t("按缺口淘漏")}
                </button>
              )}
            </div>
          )}
        </ItemPopover>
      )}

      {overlaid.gear.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] text-slate-500">
          {t("该构筑未解析到装备。")}
        </div>
      )}

      <div className="sr-only">
        {[...doll.values()].map((entry) => (
          <span key={entry.cell}>
            {t(CELL_LABELS[entry.cell])}: {game.item(entry.item.name, entry.item.rarity)} (
            {game.rarity(entry.item.rarity)})
          </span>
        ))}
      </div>
    </div>
  );
}
