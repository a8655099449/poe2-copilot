import type { BuildInspectOutput, GearSlot } from "@poe2-copilot/contracts";
import { useState } from "react";
import { api, errorText, inspectPath } from "../api/client.js";
import { ClipboardPanel } from "../components/ClipboardPanel.js";
import { rarityClass, rarityLabel, slotLabel } from "../format.js";
import type { DaemonEvent } from "../types.js";

interface GearViewProps {
  buildId: string;
  gear: GearSlot[];
  lastEvent: DaemonEvent | null;
}

function GearCard({ item, onOpen }: { item: GearSlot; onOpen(): void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`group rounded border bg-panel/80 p-3 text-left transition-colors hover:border-gold ${rarityClass(
        item.rarity,
      )}`}
    >
      <div className="flex items-center justify-between text-[10px] tracking-widest text-slate-500">
        <span>{slotLabel(item.slot)}</span>
        <span>{rarityLabel(item.rarity)}</span>
      </div>
      <div className="mt-1 truncate text-sm font-semibold group-hover:text-gold">
        {item.name.length > 0 ? item.name : "未命名装备"}
      </div>
      <div className="truncate text-[11px] text-slate-400">{item.baseType ?? "未知基底"}</div>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <span className="poe-chip">物等 {item.itemLevel ?? "?"}</span>
        {item.runic === true && (
          <span className="rounded border border-gold/60 bg-gold/10 px-1.5 py-0.5 text-[10px] text-gold">
            符文
          </span>
        )}
        {item.corrupted && (
          <span className="rounded border border-red-500/50 px-1.5 py-0.5 text-[10px] text-red-300">
            已腐化
          </span>
        )}
      </div>
    </button>
  );
}

function GearDetailDialog({
  item,
  loading,
  error,
  onClose,
}: {
  item: GearSlot | null;
  loading: boolean;
  error: string | null;
  onClose(): void;
}) {
  if (item === null && !loading && error === null) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="poe-card max-h-[85vh] w-full max-w-lg overflow-y-auto">
        <div className="poe-card-title justify-between">
          <span>{item !== null ? `${slotLabel(item.slot)} · 完整词缀` : "读取装备详情"}</span>
          <button type="button" className="poe-btn px-2 py-0.5" onClick={onClose}>
            关闭
          </button>
        </div>
        <div className="space-y-3 p-4">
          {loading && <div className="text-[11px] text-gold">正在读取该槽位完整词缀...</div>}
          {error !== null && (
            <div className="rounded border border-red-500/40 bg-red-950/30 px-3 py-2 text-[11px] text-red-300">
              {error}
            </div>
          )}
          {item !== null && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-semibold text-slate-100">{item.name}</span>
                <span
                  className={`rounded border px-1.5 py-0.5 text-[10px] ${rarityClass(item.rarity)}`}
                >
                  {rarityLabel(item.rarity)}
                </span>
                {item.runic === true && (
                  <span className="rounded border border-gold/60 bg-gold/10 px-1.5 py-0.5 text-[10px] text-gold">
                    符文装备
                  </span>
                )}
                {item.corrupted && <span className="text-[10px] text-red-300">已腐化</span>}
              </div>
              <div className="text-[11px] text-slate-500">
                基底：{item.baseType ?? "未知"} · 物品等级 {item.itemLevel ?? "?"}
              </div>

              {(item.mods ?? []).length > 0 && (
                <div>
                  <div className="mb-1 text-[10px] tracking-widest text-slate-500">装备词缀</div>
                  <ul className="space-y-1 text-[11px] text-slate-300">
                    {(item.mods ?? []).map((mod, index) => (
                      <li
                        // biome-ignore lint/suspicious/noArrayIndexKey: 词缀文本可能重复
                        key={`${mod}-${index}`}
                      >
                        {mod}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {(item.runeMods ?? []).length > 0 && (
                <div>
                  <div className="mb-1 text-[10px] tracking-widest text-gold">符文 / 羁绊词缀</div>
                  <ul className="space-y-1 text-[11px] text-gold/90">
                    {(item.runeMods ?? []).map((mod, index) => (
                      <li
                        // biome-ignore lint/suspicious/noArrayIndexKey: 符文词缀文本可能重复
                        key={`${mod}-${index}`}
                      >
                        {mod}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {(item.mods ?? []).length === 0 && (item.runeMods ?? []).length === 0 && (
                <div className="text-[11px] text-slate-500">该槽位未记录词缀。</div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function GearView({ buildId, gear, lastEvent }: GearViewProps) {
  const [detail, setDetail] = useState<GearSlot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const openSlot = async (slot: GearSlot, occurrence: number): Promise<void> => {
    setDialogOpen(true);
    setDetail(null);
    setError(null);
    setLoading(true);
    const result = await api.get<BuildInspectOutput>(inspectPath(buildId, "gear", slot.slot));
    setLoading(false);
    // 国服快照中多瓶药剂共用 inventoryId="Flask"，按出现次序取对应槽位，避免总展示第一瓶
    const candidates = result.ok ? (result.data?.gear ?? []) : [];
    const matched = candidates[occurrence] ?? candidates[0];
    if (matched !== undefined) {
      setDetail(matched);
    } else {
      setError(errorText(result) || "未找到该槽位详情");
    }
  };

  const closeDialog = (): void => {
    setDialogOpen(false);
    setDetail(null);
    setError(null);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
      <div className="poe-card">
        <div className="poe-card-title justify-between">
          <span>全身装备 · {gear.length} 个槽位</span>
          <span className="text-[10px] font-normal tracking-normal text-slate-500">
            点击任意装备查看完整词缀（含符文 / 羁绊）
          </span>
        </div>
        <div className="grid gap-2 p-4 sm:grid-cols-2 xl:grid-cols-3">
          {gear.length === 0 && (
            <div className="text-[11px] text-slate-500">该构筑未解析到装备。</div>
          )}
          {gear.map((item, index) => {
            const occurrence = gear
              .slice(0, index)
              .filter((entry) => entry.slot === item.slot).length;
            return (
              <GearCard
                // biome-ignore lint/suspicious/noArrayIndexKey: WeGame 多瓶药剂共用 inventoryId，需以序号区分
                key={`${item.slot}-${index}`}
                item={item}
                onOpen={() => void openSlot(item, occurrence)}
              />
            );
          })}
        </div>
      </div>

      <div className="min-h-[520px]">
        <ClipboardPanel lastEvent={lastEvent} />
      </div>

      <GearDetailDialog
        item={dialogOpen ? detail : null}
        loading={loading}
        error={dialogOpen ? error : null}
        onClose={closeDialog}
      />
    </div>
  );
}
