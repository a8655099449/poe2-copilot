import type { GearSlot } from "@poe2-copilot/contracts";
import type { ReactNode } from "react";
import { rarityLabel, slotLabel } from "../format.js";

interface ItemTooltipProps {
  item: GearSlot;
  loading: boolean;
  pinned: boolean;
  onClose(): void;
}

const RARITY_HEADER: Readonly<Record<string, string>> = {
  magic: "from-[#1b2a4a] via-[#233a63] to-[#1b2a4a]",
  rare: "from-[#3a2f12] via-[#57451a] to-[#3a2f12]",
  unique: "from-[#3d2412] via-[#5c371a] to-[#3d2412]",
};

const RARITY_TITLE: Readonly<Record<string, string>> = {
  magic: "text-magic",
  rare: "text-rare",
  unique: "text-unique",
};

function Section({ children }: { children: ReactNode }) {
  return (
    <div className="my-1.5 border-t border-white/10 pt-1.5 first:border-t-0 first:pt-0">
      {children}
    </div>
  );
}

function ModLines({ mods, tone }: { mods: readonly string[]; tone: string }) {
  return (
    <div className={`space-y-0.5 ${tone}`}>
      {mods.map((mod, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 词缀文本允许重复
        <div key={`${mod}-${index}`}>{mod}</div>
      ))}
    </div>
  );
}

export function ItemTooltip({ item, loading, pinned, onClose }: ItemTooltipProps) {
  const headerTone = RARITY_HEADER[item.rarity] ?? "from-[#24272e] via-[#2f333b] to-[#24272e]";
  const titleTone =
    item.runic === true ? "text-gold" : (RARITY_TITLE[item.rarity] ?? "text-slate-200");
  const explicit = item.explicitMods ?? item.mods ?? [];
  const runeMods = item.runeMods ?? item.socketedRunes?.flatMap((rune) => rune.mods) ?? [];

  return (
    <div className="relative w-[286px] overflow-hidden rounded border border-black/80 bg-[#0b0a08]/[0.98] text-[11px] shadow-[0_12px_40px_rgba(0,0,0,0.8)]">
      <div className={`bg-gradient-to-r ${headerTone} px-3 py-2 text-center`}>
        <div className={`text-[13px] font-semibold leading-tight ${titleTone}`}>
          {item.name.length > 0 ? item.name : (item.baseType ?? "未知装备")}
        </div>
        <div className="mt-0.5 text-[10px] text-slate-400">
          {item.baseType ?? "未知基底"}
          {item.runic === true && (
            <span className="ml-1 text-gold">
              · 符文{item.rarity === "unique" ? "传奇" : "稀有"}
            </span>
          )}
        </div>
      </div>

      <div className="max-h-[380px] overflow-y-auto px-3 py-2">
        {(item.properties ?? []).length > 0 && (
          <Section>
            {(item.properties ?? []).map((property) => (
              <div key={property.name} className="flex items-baseline justify-between gap-2">
                <span className="text-slate-400">{property.name}</span>
                <span className="text-slate-200">{property.values.join(" · ")}</span>
              </div>
            ))}
          </Section>
        )}

        {(item.requirements ?? []).length > 0 && (
          <Section>
            <div className="text-center text-[10px] text-slate-500">
              需求：
              {(item.requirements ?? []).map((req) => `${req.name} ${req.value}`).join(" · ")}
            </div>
          </Section>
        )}

        {(item.enchantMods ?? []).length > 0 && (
          <Section>
            <ModLines mods={item.enchantMods ?? []} tone="text-[#b47aff]" />
          </Section>
        )}

        {(item.implicitMods ?? []).length > 0 && (
          <Section>
            <ModLines mods={item.implicitMods ?? []} tone="text-[#8888ff]" />
          </Section>
        )}

        <Section>
          <div className="mb-1 flex items-center justify-between text-[9px] tracking-widest text-slate-600">
            <span>
              {slotLabel(item.slot)} · {rarityLabel(item.rarity)}
            </span>
            <span>物等 {item.itemLevel ?? "?"}</span>
          </div>
          {loading && <div className="text-[10px] text-gold/80">正在读取完整词缀…</div>}
          {!loading && explicit.length === 0 && runeMods.length === 0 && (
            <div className="text-[10px] text-slate-500">该槽位未记录词缀。</div>
          )}
          {explicit.length > 0 && <ModLines mods={explicit} tone="text-[#8f9cff]" />}
        </Section>

        {(item.socketedRunes ?? []).length > 0 && (
          <Section>
            <div className="mb-1 text-[9px] tracking-widest text-gold-dim">镶嵌</div>
            <div className="space-y-1">
              {(item.socketedRunes ?? []).map((rune) => (
                <div key={rune.name} className="flex items-start gap-1.5">
                  {rune.icon !== null && rune.icon !== undefined ? (
                    <img
                      src={rune.icon}
                      alt={rune.name}
                      className="mt-0.5 h-4 w-4 rounded-full border border-gold/40"
                    />
                  ) : (
                    <span className="mt-0.5 text-gold">◆</span>
                  )}
                  <div>
                    <div className="text-gold/90">{rune.name}</div>
                    {rune.mods.length > 0 && (
                      <div className="text-[10px] leading-relaxed text-[#6f86d6]">
                        {rune.mods.join("；")}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Section>
        )}

        {runeMods.length > 0 && (item.socketedRunes ?? []).length === 0 && (
          <Section>
            <ModLines mods={runeMods} tone="text-[#6f86d6]" />
          </Section>
        )}

        {item.flavourText !== null &&
          item.flavourText !== undefined &&
          item.flavourText.length > 0 && (
            <Section>
              <div className="text-center text-[10px] italic leading-relaxed text-unique/80">
                {item.flavourText}
              </div>
            </Section>
          )}

        {item.corrupted && (
          <div className="mt-1 text-center text-[10px] font-semibold text-[#d33]">已腐化</div>
        )}
      </div>

      {pinned && (
        <button
          type="button"
          className="absolute right-1.5 top-1.5 rounded bg-black/50 px-1.5 text-[10px] text-slate-300 hover:text-gold"
          onClick={onClose}
        >
          固定中 ✕
        </button>
      )}
    </div>
  );
}
