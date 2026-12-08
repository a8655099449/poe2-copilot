import type { BuildInspectOutput, GearSlot } from "@poe2-copilot/contracts";
import { type MouseEvent, useRef, useState } from "react";
import { api } from "../api/client.js";
import { rarityLabel, slotLabel } from "../format.js";
import { buildDoll, type DollCell, type DollItem } from "../lib/gear-layout.js";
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
  normal: "border-slate-500/60 hover:border-slate-300",
  magic: "border-magic/70 shadow-[0_0_10px_rgba(122,158,217,0.25)]",
  rare: "border-rare/70 shadow-[0_0_10px_rgba(216,192,106,0.22)]",
  unique: "border-unique/75 shadow-[0_0_12px_rgba(199,123,63,0.3)]",
  unknown: "border-slate-700",
};

const CELL_LABELS: Readonly<Record<DollCell, string>> = {
  weapon: "主手",
  offhand: "副手",
  gloves: "手套",
  lifeFlask: "生命药剂",
  helm: "头盔",
  body: "胸甲",
  belt: "腰带",
  charm1: "咒符",
  charm2: "咒符",
  charm3: "咒符",
  amulet: "项链",
  ring1: "戒指",
  ring2: "戒指",
  boots: "靴子",
  manaFlask: "魔力药剂",
};

function detailKey(entry: DollItem): string {
  return `${entry.item.slot}:${entry.occurrence}`;
}

function SlotButton({
  entry,
  small,
  active,
  onEnter,
  onLeave,
  onClick,
}: {
  entry: DollItem | undefined;
  small?: boolean;
  active: boolean;
  onEnter(event: MouseEvent<HTMLButtonElement>): void;
  onLeave(): void;
  onClick(event: MouseEvent<HTMLButtonElement>): void;
}) {
  const box = small === true ? "h-[50px] w-[50px]" : "h-[66px] w-[66px]";
  if (entry === undefined) {
    return <div className={`${box} rounded border border-dashed border-white/10 bg-black/25`} />;
  }
  const { item } = entry;
  const border =
    item.runic === true
      ? "border-gold/70 shadow-[0_0_12px_rgba(200,168,107,0.3)]"
      : (RARITY_BORDER[item.rarity] ?? RARITY_BORDER.unknown);
  return (
    <button
      type="button"
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onClick={onClick}
      title={`${item.name} · ${slotLabel(item.slot)}`}
      className={`group relative ${box} overflow-hidden rounded border bg-black/40 transition-transform hover:scale-[1.04] ${border} ${
        active ? "ring-2 ring-gold/80" : ""
      }`}
    >
      {item.icon !== null && item.icon !== undefined ? (
        <img
          src={item.icon}
          alt={item.name}
          className="h-full w-full object-contain p-0.5"
          loading="lazy"
        />
      ) : (
        <span className="flex h-full w-full items-center justify-center text-lg text-gold-dim">
          ◆
        </span>
      )}
      {(item.socketedRunes ?? []).slice(0, 2).map((rune, index) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: 同名符文可叠加
          key={`${rune.name}-${index}`}
          className="absolute rounded-full border border-gold/60 bg-black/80"
          style={{
            width: small === true ? 12 : 14,
            height: small === true ? 12 : 14,
            right: 2 + index * 12,
            bottom: 2,
          }}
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
    const matched = candidates[entry.occurrence] ?? candidates[0];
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

  const slot = (cell: DollCell, small?: boolean) => {
    const entry = doll.get(cell);
    return (
      <div className="flex flex-col items-center gap-0.5">
        <SlotButton
          entry={entry}
          {...(small !== undefined ? { small } : {})}
          active={
            tooltip?.key === (entry === undefined ? "" : detailKey(entry)) && entry !== undefined
          }
          {...(entry !== undefined
            ? handlers(entry)
            : { onEnter: () => undefined, onLeave: () => undefined, onClick: () => undefined })}
        />
        <span className="text-[8px] text-slate-600">{CELL_LABELS[cell]}</span>
      </div>
    );
  };

  const tooltipItem =
    tooltipEntry === undefined ? null : (details[detailKey(tooltipEntry)] ?? tooltipEntry.item);

  return (
    <div ref={wrapRef} className="relative mx-auto flex w-fit gap-3">
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 opacity-[0.06]"
        width="200"
        height="430"
        viewBox="0 0 200 430"
        fill="none"
        stroke="#c8a86b"
        strokeWidth="2"
      >
        <circle cx="100" cy="46" r="30" />
        <path d="M100 78 L100 250 M100 110 L40 190 M100 110 L160 190 M100 250 L58 400 M100 250 L142 400" />
      </svg>

      <div className="flex flex-col items-center gap-2">
        <div className="flex rounded border border-gold-dim/40 p-0.5 text-[10px]">
          {([1, 2] as const).map((set) => (
            <button
              key={set}
              type="button"
              className={`px-2 py-0.5 ${weaponSet === set ? "bg-gold/20 text-gold" : "text-slate-500"}`}
              onClick={() => setWeaponSet(set)}
            >
              {set === 1 ? "I" : "II"}
            </button>
          ))}
        </div>
        {slot("weapon")}
        {slot("gloves")}
        <div className="mt-6" />
        {slot("lifeFlask")}
      </div>

      <div className="flex flex-col items-center gap-2 pt-8">
        {slot("helm")}
        {slot("body")}
        {slot("belt")}
        <div className="mt-3 flex gap-2">
          {slot("charm1", true)}
          {slot("charm2", true)}
          {slot("charm3", true)}
        </div>
      </div>

      <div className="flex flex-col items-center gap-2">
        {slot("amulet")}
        {slot("ring1")}
        {slot("ring2")}
        {slot("offhand")}
        {slot("boots")}
        {slot("manaFlask")}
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
