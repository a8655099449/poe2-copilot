import type { GearSlot } from "@poe2-copilot/contracts";
import type { ReactNode } from "react";
import { rarityLabel, slotLabel } from "../format.js";
import { estimateModTier } from "../lib/mod-tier.js";

interface ItemTooltipProps {
  item: GearSlot;
  loading: boolean;
  pinned: boolean;
  onClose(): void;
}

/** 原版词缀分色：普通白 / 魔法蓝 / 稀有金 / 暗金橙。 */
const RARITY_TITLE: Readonly<Record<string, string>> = {
  normal: "text-[#C8C8C8]",
  magic: "text-[#8888FF]",
  rare: "text-[#FFFF77]",
  unique: "text-[#AF6025]",
};

const RARITY_FRAME: Readonly<Record<string, string>> = {
  normal: "border-[#3f3f44]",
  magic: "border-[#3b4f8f]",
  rare: "border-[#6b5d22]",
  unique: "border-[#6b3b1c]",
};

const IMPLICIT_TONE = "text-[#8888FF]";
const EXPLICIT_TONE = "text-[#8888FF]";
const ENCHANT_TONE = "text-[#56B4E9]";

function Section({ children }: { children: ReactNode }) {
  return (
    <div className="group/sec my-1.5 pt-1 first:mt-0 first:pt-0">
      <div className="wegame-line-adorn mb-1.5 group-first/sec:hidden" />
      {children}
    </div>
  );
}

function ModLines({
  mods,
  tone,
  tag,
  showTier,
}: {
  mods: readonly string[];
  tone: string;
  tag?: string;
  showTier?: boolean;
}) {
  return (
    <div className={`space-y-0.5 ${tone}`}>
      {mods.map((mod, index) => {
        const badge = showTier === true ? estimateModTier(mod, "gear") : null;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: 词缀文本允许重复
          <div key={`${mod}-${index}`} className="flex items-baseline justify-between gap-2">
            <span>
              {tag !== undefined && <span className="mr-1 text-[#56B4E9]/80">[{tag}]</span>}
              {mod}
            </span>
            {badge !== null && (
              <span
                title="按国服常见基底数值区间静态参考（非官方原版 Tier 标记）"
                className={`shrink-0 rounded border px-1 py-0 text-[9px] font-semibold ${badge.tone}`}
              >
                {badge.tier}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function ItemTooltip({ item, loading, pinned, onClose }: ItemTooltipProps) {
  const capTone =
    item.rarity === "rare" || item.rarity === "unique" || item.foil === true
      ? "wegame-tooltip-cap-gold"
      : "wegame-tooltip-cap-default";
  const frameTone =
    item.foil === true ? "foil-frame" : (RARITY_FRAME[item.rarity] ?? "border-black/80");
  const titleTone =
    item.foil === true
      ? "foil-text"
      : item.runic === true
        ? "text-gold"
        : (RARITY_TITLE[item.rarity] ?? RARITY_TITLE.normal);
  const explicit = item.explicitMods ?? item.mods ?? [];
  const runeMods = item.runeMods ?? item.socketedRunes?.flatMap((rune) => rune.mods) ?? [];

  return (
    <div
      className={`relative w-[308px] overflow-hidden rounded-sm border-2 bg-[#0b0a08]/[0.97] text-[11px] shadow-[0_14px_44px_rgba(0,0,0,0.88),inset_0_0_0_1px_rgba(200,168,107,0.18)] ${frameTone}`}
    >
      <div className={`wegame-tooltip-cap ${capTone} flex-col text-center`}>
        <div className={`text-[13px] font-semibold leading-tight ${titleTone}`}>
          {item.name.length > 0 ? item.name : (item.baseType ?? "未知装备")}
        </div>
        <div className="mt-0.5 text-[10px] text-slate-300/90">
          {item.baseType ?? "未知基底"}
          {item.runic === true && (
            <span className="ml-1 text-gold">
              · 符文{item.rarity === "unique" ? "传奇" : "稀有"}
            </span>
          )}
          {item.foil === true && <span className="ml-1 text-gold">· 闪箔</span>}
        </div>
      </div>

      <div className="max-h-[380px] overflow-y-auto px-3 py-2">
        {(item.properties ?? []).length > 0 && (
          <Section>
            {(item.properties ?? []).map((property) =>
              property.values.length === 0 ? (
                <div key={property.name} className="text-[#c8d6ff]">
                  {property.name}
                </div>
              ) : (
                <div key={property.name} className="flex items-baseline justify-between gap-2">
                  <span className="text-[#9aa7bd]">{property.name}</span>
                  <span className="text-[#e8f0ff]">{property.values.join(" · ")}</span>
                </div>
              ),
            )}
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
            <ModLines mods={item.enchantMods ?? []} tone={ENCHANT_TONE} tag="附魔" />
          </Section>
        )}

        {(item.implicitMods ?? []).length > 0 && (
          <Section>
            <ModLines mods={item.implicitMods ?? []} tone={IMPLICIT_TONE} />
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
          {explicit.length > 0 && (
            <ModLines mods={explicit} tone={EXPLICIT_TONE} showTier={item.rarity !== "unique"} />
          )}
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
                    <div className={ENCHANT_TONE}>
                      <span className="mr-1 opacity-80">[符文]</span>
                      {rune.name}
                    </div>
                    {rune.mods.length > 0 && (
                      <div className={`text-[10px] leading-relaxed ${ENCHANT_TONE}`}>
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
            <ModLines mods={runeMods} tone={ENCHANT_TONE} tag="符文" />
          </Section>
        )}

        {item.flavourText !== null &&
          item.flavourText !== undefined &&
          item.flavourText.length > 0 && (
            <Section>
              <div className="text-center text-[10px] italic leading-relaxed text-[#AF6025]">
                {item.flavourText}
              </div>
            </Section>
          )}

        {item.corrupted && (
          <div className="mt-1 text-center text-[10px] font-semibold text-[#D20000]">已腐化</div>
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
