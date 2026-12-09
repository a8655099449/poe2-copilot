import type { BuildInspectOutput, GearSlot } from "@poe2-copilot/contracts";
import { type MouseEvent, useRef, useState } from "react";
import { api } from "../api/client.js";
import { rarityLabel, slotLabel } from "../format.js";
import { buildDoll, type DollCell, type DollItem } from "../lib/gear-layout.js";
import { lookupItemIcon, translateBaseType, translateItemName } from "../lib/poe2-cn-dict.js";
import { ItemTooltip } from "./ItemTooltip.js";

interface PaperdollProps {
  buildId: string;
  gear: GearSlot[];
}

interface TooltipState {
  key: string;
  x: number;
  y: number;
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

type SlotSize = "normal" | "small" | "tall";

const SLOT_BOX: Readonly<Record<SlotSize, string>> = {
  normal: "h-full w-full",
  small: "h-full w-full",
  tall: "h-full w-full",
};

function detailKey(entry: DollItem): string {
  return `${entry.item.slot}:${entry.occurrence}`;
}

function matchSlotDetail(entry: DollItem, candidates: GearSlot[]): GearSlot | undefined {
  const index = entry.item.slotIndex;
  if (index !== undefined && index !== null) {
    const byIndex = candidates.find((candidate) => candidate.slotIndex === index);
    if (byIndex !== undefined) return byIndex;
  }
  return candidates[entry.occurrence] ?? candidates[0];
}

function SetToggle({ set, onChange }: { set: 1 | 2; onChange(next: 1 | 2): void }) {
  return (
    <div className="flex rounded border border-gold-dim/40 p-0.5 text-[10px]">
      {([1, 2] as const).map((value) => (
        <button
          key={value}
          type="button"
          className={`px-2 py-0.5 ${set === value ? "bg-gold/20 text-gold" : "text-slate-500"}`}
          onClick={() => onChange(value)}
        >
          {value === 1 ? "I" : "II"}
        </button>
      ))}
    </div>
  );
}

function SlotButton({
  entry,
  size,
  active,
  onEnter,
  onLeave,
  onClick,
}: {
  entry: DollItem | undefined;
  size: SlotSize;
  active: boolean;
  onEnter(event: MouseEvent<HTMLButtonElement>): void;
  onLeave(): void;
  onClick(event: MouseEvent<HTMLButtonElement>): void;
}) {
  const box = SLOT_BOX[size];
  if (entry === undefined) {
    return <div className={`${box} rounded border border-dashed border-white/10 bg-black/25`} />;
  }
  const { item } = entry;
  const border =
    item.foil === true
      ? "foil-frame"
      : item.runic === true
        ? "border-gold/70 shadow-[0_0_12px_rgba(200,168,107,0.3)]"
        : (RARITY_BORDER[item.rarity] ?? RARITY_BORDER.unknown);
  const beads = item.socketedRunes ?? [];
  const beadSize = size === "small" ? 12 : 14;
  const resolvedIcon =
    item.icon !== null && item.icon !== undefined
      ? item.icon
      : lookupItemIcon(item.name, item.baseType, item.rarity);
  const displayTitle = translateItemName(item.name, item.rarity);
  return (
    <button
      type="button"
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onClick={onClick}
      aria-label={`${displayTitle} · ${slotLabel(item.slot)}`}
      className={`group relative ${box} overflow-hidden rounded border bg-black/40 transition-transform hover:scale-[1.04] ${border} ${
        active ? "ring-2 ring-gold/80" : ""
      }`}
    >
      {resolvedIcon !== null ? (
        <img
          src={resolvedIcon}
          alt={displayTitle}
          className="h-full w-full object-contain p-0.5"
          loading="lazy"
        />
      ) : (
        <span className="flex h-full w-full flex-col items-center justify-center px-1 text-center">
          <span className="text-[10px] text-gold-dim opacity-75">{slotLabel(item.slot)}</span>
          <span className="line-clamp-2 text-[9px] leading-tight text-slate-300">
            {translateBaseType(item.baseType) ?? displayTitle}
          </span>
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
              {rune.icon !== null && rune.icon !== undefined && (
                <img
                  src={rune.icon}
                  alt={rune.name}
                  className="h-full w-full rounded-full object-contain"
                />
              )}
            </span>
          ))}
        </span>
      )}
      {item.corrupted && (
        <span className="absolute left-0.5 top-0.5 h-2 w-2 rounded-full bg-red-600/90" />
      )}
      <span className="pointer-events-none absolute inset-x-0 bottom-0 hidden bg-black/70 text-center text-[8px] text-slate-300 group-hover:block">
        {CELL_LABELS[entry.cell]}
      </span>
    </button>
  );
}

export function Paperdoll({ buildId, gear }: PaperdollProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [weaponSet, setWeaponSet] = useState<1 | 2>(1);
  const [hover, setHover] = useState<TooltipState | null>(null);
  const [pinned, setPinned] = useState<TooltipState | null>(null);
  const [details, setDetails] = useState<Record<string, GearSlot>>({});
  const [loadingKey, setLoadingKey] = useState<string | null>(null);

  const doll = buildDoll(gear, weaponSet);
  const tooltip = pinned ?? hover;
  const tooltipEntry =
    tooltip === null
      ? undefined
      : [...doll.values()].find((entry) => detailKey(entry) === tooltip.key);

  const ensureDetail = async (entry: DollItem): Promise<void> => {
    const key = detailKey(entry);
    if (details[key] !== undefined || loadingKey === key) return;
    setLoadingKey(key);
    const result = await api.get<BuildInspectOutput>(
      `/api/v1/builds/${encodeURIComponent(buildId)}/inspect?section=gear&slot=${encodeURIComponent(entry.item.slot)}`,
    );
    setLoadingKey((current) => (current === key ? null : current));
    const candidates = result.ok ? (result.data?.gear ?? []) : [];
    const matched = matchSlotDetail(entry, candidates);
    if (matched !== undefined) {
      setDetails((previous) => ({ ...previous, [key]: matched }));
    }
  };

  const place = (event: MouseEvent<HTMLElement>): TooltipState => {
    const slotRect = event.currentTarget.getBoundingClientRect();
    const tooltipWidth = 300;
    const right = slotRect.right + 12;
    const x =
      right + tooltipWidth > window.innerWidth
        ? Math.max(8, slotRect.left - tooltipWidth - 12)
        : right;
    const y = Math.max(8, Math.min(window.innerHeight - 440, slotRect.top - 24));
    return { key: "", x, y };
  };

  const handlers = (entry: DollItem) => ({
    onEnter: (event: MouseEvent<HTMLButtonElement>) => {
      if (pinned !== null) return;
      setHover({ ...place(event), key: detailKey(entry) });
      void ensureDetail(entry);
    },
    onLeave: () => {
      if (pinned === null) setHover(null);
    },
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      const key = detailKey(entry);
      // 必须在事件回调内同步取坐标：state updater 延迟执行时 currentTarget 已为 null。
      const next = { ...place(event), key };
      setPinned((current) => (current?.key === key ? null : next));
      void ensureDetail(entry);
    },
  });

  const slot = (
    cell: DollCell,
    boxStyle: { left: string; top: string; width: string; height: string },
  ) => {
    const entry = doll.get(cell);
    const size: SlotSize =
      cell === "weapon" || cell === "offhand"
        ? "tall"
        : cell.startsWith("charm")
          ? "small"
          : "normal";
    return (
      <div className="absolute" style={boxStyle}>
        <SlotButton
          entry={entry}
          size={size}
          active={
            tooltip?.key === (entry === undefined ? "" : detailKey(entry)) && entry !== undefined
          }
          {...(entry !== undefined
            ? handlers(entry)
            : { onEnter: () => undefined, onLeave: () => undefined, onClick: () => undefined })}
        />
      </div>
    );
  };

  const tooltipItem =
    tooltipEntry === undefined ? null : (details[detailKey(tooltipEntry)] ?? tooltipEntry.item);

  return (
    <div ref={wrapRef} className="relative mx-auto w-full max-w-[780px]">
      {/* 1:1 对齐 WeGame equip-bg.png (1548x1200, 基准 800x600) 内置雕刻槽位 */}
      <div className="wegame-equip-bg relative aspect-[4/3] w-full overflow-hidden rounded-sm">
        {/* 武器 I / II 切换 */}
        <div className="absolute left-[14.8%] top-[2.8%] z-10">
          <SetToggle set={weaponSet} onChange={setWeaponSet} />
        </div>
        <div className="absolute right-[12.2%] top-[2.8%] z-10">
          <SetToggle set={weaponSet} onChange={setWeaponSet} />
        </div>

        {/* 左右双武器（对应 left-row / right-row） */}
        {slot("weapon", { left: "11.5%", top: "8.8%", width: "13.2%", height: "37.8%" })}
        {slot("offhand", { left: "75.3%", top: "8.8%", width: "13.2%", height: "37.8%" })}

        {/* column-1：左戒 / 手套 / 左药剂（位于左侧国王雕像下方） */}
        {slot("ring1", { left: "30.5%", top: "39.0%", width: "7.0%", height: "9.3%" })}
        {slot("gloves", { left: "23.6%", top: "51.5%", width: "14.0%", height: "18.7%" })}
        {slot("lifeFlask", { left: "27.1%", top: "73.4%", width: "7.0%", height: "18.7%" })}

        {/* column-2：头盔 / 胸甲 / 腰带 / 3格咒符 */}
        {slot("helm", { left: "43.0%", top: "6.8%", width: "14.0%", height: "18.7%" })}
        {slot("body", { left: "43.0%", top: "29.3%", width: "14.0%", height: "28.0%" })}
        {slot("belt", { left: "43.0%", top: "61.1%", width: "14.0%", height: "9.3%" })}
        {slot("charm1", { left: "39.1%", top: "77.5%", width: "7.0%", height: "9.3%" })}
        {slot("charm2", { left: "46.5%", top: "77.5%", width: "7.0%", height: "9.3%" })}
        {slot("charm3", { left: "53.9%", top: "77.5%", width: "7.0%", height: "9.3%" })}

        {/* column-3：项链 / 右戒 / 靴子 / 右药剂（位于右侧皇后雕像下方） */}
        {slot("amulet", { left: "61.5%", top: "26.5%", width: "7.0%", height: "9.3%" })}
        {slot("ring2", { left: "61.5%", top: "39.0%", width: "7.0%", height: "9.3%" })}
        {slot("boots", { left: "61.5%", top: "51.5%", width: "14.0%", height: "18.7%" })}
        {slot("manaFlask", { left: "65.4%", top: "73.4%", width: "7.0%", height: "18.7%" })}
      </div>

      {tooltip !== null && tooltipItem !== null && (
        <div
          className={pinned !== null ? "fixed z-40" : "pointer-events-none fixed z-40"}
          style={{ left: tooltip.x, top: tooltip.y }}
        >
          <ItemTooltip
            item={tooltipItem}
            loading={loadingKey === tooltip.key && details[tooltip.key] === undefined}
            pinned={pinned !== null}
            onClose={() => setPinned(null)}
          />
        </div>
      )}

      {gear.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center text-[11px] text-slate-500">
          该构筑未解析到装备。
        </div>
      )}

      <div className="sr-only">
        {[...doll.values()].map((entry) => (
          <span key={entry.cell}>
            {CELL_LABELS[entry.cell]}：{entry.item.name}（{rarityLabel(entry.item.rarity)}）
          </span>
        ))}
      </div>
    </div>
  );
}
