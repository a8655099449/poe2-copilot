import type { GearRequirement, GearSlot } from "@poe2-copilot/contracts";
import type { ReactNode } from "react";
import { useLanguage } from "../lib/i18n.js";
import {
  extractGrantedSkill,
  isKalandrasTouch,
  RING_REFLECTION_TEXT,
  reflectedRingMods,
} from "../lib/item-tooltip-mods.js";
import type { UiTranslate } from "../lib/locale.js";
import { findMageLegacy } from "../lib/mages-legacy.js";
import { estimateModTier } from "../lib/mod-tier.js";
import {
  englishItemName,
  lookupGemIcon,
  lookupItemIcon,
  translateModLine,
} from "../lib/poe2-cn-dict.js";
import { GameIcon } from "./GameIcon.js";

interface ItemTooltipProps {
  item: GearSlot;
  oppositeRing?: GearSlot | null;
  loading: boolean;
}

/** 原版词缀分色：普通白 / 魔法蓝 / 稀有金 / 暗金橙。 */
const RARITY_TITLE: Readonly<Record<string, string>> = {
  normal: "text-[#C8C8C8]",
  magic: "text-[#8888FF]",
  rare: "text-[#FFFF77]",
  unique: "text-[#AF6025]",
};

const RARITY_FRAME: Readonly<Record<string, string>> = {
  normal: "border-[#4b4b52]",
  magic: "border-[#475ca8]",
  rare: "border-[#847228]",
  unique: "border-[#7d441f]",
};

const IMPLICIT_TONE = "text-[#8888FF]";
const EXPLICIT_TONE = "text-[#8888FF]";
const ENCHANT_TONE = "text-[#b4e6ff]";
const BOOSTED_PROPERTY_NAMES = new Set(["品质", "精魂", "护甲", "闪避值", "能量护盾", "符文结界"]);

function Section({ children }: { children: ReactNode }) {
  return (
    <div className="group/sec my-1.5 pt-0.5 first:mt-0 first:pt-0">
      <div className="wegame-line-adorn mb-1.5 group-first/sec:hidden" />
      {children}
    </div>
  );
}

function formatRequirementsInline(
  requirements: readonly GearRequirement[],
  t: UiTranslate,
): ReactNode {
  return requirements.map((req, index) => {
    const label = req.name;
    const isAttr = label === "力量" || label === "敏捷" || label === "智慧";
    return (
      <span key={req.name}>
        {index > 0 && <span className="text-[#8d94a0]">, </span>}
        {isAttr ? (
          <>
            <span className="text-[#f2f4f8]">{req.value}</span>{" "}
            <span className="text-[#8d94a0]">{t(label)}</span>
          </>
        ) : (
          <>
            <span className="text-[#8d94a0]">{t(label)}</span>{" "}
            <span className="text-[#f2f4f8]">{req.value}</span>
          </>
        )}
      </span>
    );
  });
}

function CenteredModLines({
  mods,
  tone,
  tag,
  showTier,
  showLegacyEffects,
}: {
  mods: readonly string[];
  tone: string;
  tag?: string;
  showTier?: boolean;
  showLegacyEffects?: boolean;
}) {
  const { t, game, language } = useLanguage();
  const seen = new Set<string>();
  return (
    <div className={`space-y-0.5 text-center ${tone}`}>
      {mods.map((mod, index) => {
        const displayMod = game.mod(mod);
        const badge = showTier === true ? estimateModTier(translateModLine(mod), "gear") : null;
        const legacy = showLegacyEffects ? findMageLegacy(mod) : undefined;
        const duplicate = legacy !== undefined && seen.has(legacy.englishName);
        if (legacy) seen.add(legacy.englishName);
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: 词缀文本允许重复
          <div key={`${mod}-${index}`} className="flex items-center justify-center gap-1.5">
            <span className="leading-snug">
              {tag !== undefined && <span className="mr-1 text-[#7dc4ff]/85">[{t(tag)}]</span>}
              {displayMod}
              {legacy && (
                <span className="mt-0.5 block text-[10px] text-[#c7bdad]">
                  {duplicate
                    ? t("重复遗产 · 强化所有遗产")
                    : t("基础效果 · {0}", legacy.effects[language])}
                </span>
              )}
            </span>
            {badge !== null && (
              <span
                title={t("按国服常见基底数值区间静态参考（非官方原版 Tier 标记）")}
                className={`shrink-0 rounded border px-1 py-0 text-[9px] font-semibold leading-tight ${badge.tone}`}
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

export function ItemTooltip({ item, oppositeRing = null, loading }: ItemTooltipProps) {
  const { t, game } = useLanguage();
  const capTone =
    item.rarity === "rare" || item.rarity === "unique" || item.foil === true
      ? "wegame-tooltip-cap-gold"
      : "wegame-tooltip-cap-default";
  const frameTone =
    item.foil === true ? "foil-frame" : (RARITY_FRAME[item.rarity] ?? "border-[#4b4b52]");
  const titleTone =
    item.foil === true
      ? "foil-text"
      : item.runic === true
        ? "text-[#e4bf76]"
        : (RARITY_TITLE[item.rarity] ?? RARITY_TITLE.normal);

  const rawExplicit = item.explicitMods ?? item.mods ?? [];
  const rawImplicit = item.implicitMods ?? [];
  const enchant = item.enchantMods ?? [];
  const runeMods = item.runeMods ?? item.socketedRunes?.flatMap((rune) => rune.mods) ?? [];
  const properties = item.properties ?? [];
  const isCharm =
    /^Charm(?: \d+)?$/i.test(item.slot) || /(?:咒符|Charm)$/.test(item.baseType ?? "");
  const charmCategory = isCharm
    ? properties.find((entry) => entry.values.length === 0 && /咒符$/.test(entry.name))?.name
    : undefined;
  const charmProperty = (name: string) =>
    isCharm ? properties.find((entry) => entry.name === name)?.values[0] : undefined;
  const usedCharges = charmProperty("基础充能消耗");
  const maxCharges = charmProperty("基础充能上限");
  const hasBaseChargePair = usedCharges !== undefined && maxCharges !== undefined;
  const utility = isCharm
    ? (properties.find((entry) => entry.name === "基础效果")?.values ?? [])
    : [];

  const fromImplicit = extractGrantedSkill(rawImplicit);
  const fromExplicit =
    fromImplicit.skillLine === null
      ? extractGrantedSkill(rawExplicit)
      : { skillLine: null, skillName: null, rest: rawExplicit };
  const grantedSkillLine = fromImplicit.skillLine ?? fromExplicit.skillLine;
  const grantedSkillName = fromImplicit.skillName ?? fromExplicit.skillName;
  const implicit = fromImplicit.rest;
  const explicit = fromExplicit.rest.filter(
    (mod) =>
      !implicit.includes(mod) &&
      !enchant.includes(mod) &&
      !runeMods.includes(mod) &&
      !utility.includes(mod),
  );
  const reflectsRing = isKalandrasTouch(item);
  if (
    reflectsRing &&
    ![...implicit, ...enchant, ...explicit].some(
      (mod) => translateModLine(mod).trim() === RING_REFLECTION_TEXT,
    )
  ) {
    explicit.unshift(RING_REFLECTION_TEXT);
  }
  const mirrored = reflectsRing ? reflectedRingMods(oppositeRing) : [];
  const showLegacyEffects = englishItemName(item.name) === "Mageblood";

  const translatedTitle =
    item.name.length > 0
      ? game.item(item.name, item.rarity)
      : (game.base(item.baseType) ?? t("未知装备"));
  const translatedBase = game.base(item.baseType);
  const showBaseSubtitle =
    translatedBase !== null && translatedBase.length > 0 && translatedBase !== translatedTitle;
  const categoryName = isCharm ? t(charmCategory ?? "咒符") : game.slot(item.slot);
  const displayedProperties = properties.filter(
    ({ name }) =>
      name !== charmCategory &&
      (!hasBaseChargePair || (name !== "基础充能消耗" && name !== "基础充能上限")) &&
      (!isCharm || name !== "基础效果"),
  );
  const flavour = game.itemFlavour(item.name, item.flavourText);
  const requirements = item.requirements ?? [];
  const equipmentIcons = [
    item.icon,
    lookupItemIcon(item.name, item.baseType, item.rarity, item.slot),
  ];
  const grantedSkillIcon = grantedSkillName !== null ? lookupGemIcon(grantedSkillName) : null;

  return (
    <div
      className={`relative w-[328px] max-w-full overflow-hidden rounded-sm border-2 bg-[#070708]/[0.96] text-[11.5px] shadow-[0_18px_50px_rgba(0,0,0,0.92),inset_0_0_0_1px_rgba(200,168,107,0.16)] ${frameTone}`}
    >
      {/* 顶部 PoE2 原版流金/默认标题栏 */}
      <div className={`wegame-tooltip-cap ${capTone} flex-col text-center`}>
        <div className={`text-[13.5px] font-semibold leading-tight tracking-wide ${titleTone}`}>
          {translatedTitle}
        </div>
        {(showBaseSubtitle || item.runic === true || item.foil === true) && (
          <div className={`mt-0.5 text-[11.5px] font-medium leading-tight ${titleTone}`}>
            {showBaseSubtitle ? translatedBase : ""}
            {item.runic === true && (
              <span className="ml-1 text-[10px] text-[#e4bf76]">
                {t("· 符文")}
                {item.rarity === "unique" ? t("传奇") : t("稀有")}
              </span>
            )}
            {item.foil === true && (
              <span className="ml-1 text-[10px] text-[#e4bf76]">{t("· 闪箔")}</span>
            )}
          </div>
        )}
      </div>

      {/* 主体：全居中 PoE2 原版属性排版 */}
      <div className="max-h-[460px] overflow-y-auto px-4 py-2 text-center">
        {/* 类别 + 品质/精魂/攻防 + 物品等级 */}
        <Section>
          <div className="space-y-0.5 leading-snug">
            {categoryName !== translatedBase && (
              <div className="text-[11px] text-[#8d94a0]">{categoryName}</div>
            )}
            {displayedProperties.map((property) =>
              property.values.length === 0 ? (
                <div key={property.name} className="text-[#c8d6ff]">
                  {t(property.name)}
                </div>
              ) : (
                <div key={property.name}>
                  <span className="text-[#8d94a0]">{t(property.name)}: </span>
                  <span
                    className={
                      BOOSTED_PROPERTY_NAMES.has(property.name) || property.name.startsWith("品质")
                        ? "text-[#8888FF]"
                        : "text-[#f2f4f8]"
                    }
                  >
                    {property.name === "基础效果"
                      ? property.values.map(game.mod).join(" · ")
                      : property.name === "基础持续时间"
                        ? t("{0} 秒", property.values.join(" · "))
                        : property.values.join(" · ")}
                  </span>
                </div>
              ),
            )}
            {hasBaseChargePair && (
              <div className="text-[#c7c3b9]">
                {t("基础充能 · 消耗 {0} / 上限 {1}", usedCharges, maxCharges)}
              </div>
            )}
            {utility.length > 0 && <CenteredModLines mods={utility} tone={IMPLICIT_TONE} />}
            {item.itemLevel !== null && (
              <div>
                <span className="text-[#8d94a0]">{t("物品等级:")} </span>
                <span className="text-[#f2f4f8]">{item.itemLevel}</span>
              </div>
            )}
          </div>
        </Section>

        {/* 需求行 */}
        {requirements.length > 0 && (
          <Section>
            <div className="text-[11px] leading-snug">
              <span className="text-[#8d94a0]">{t("需求:")} </span>
              {formatRequirementsInline(requirements, t)}
            </div>
          </Section>
        )}

        {/* 赋予技能 + 基底词缀 */}
        {(grantedSkillLine !== null || implicit.length > 0) && (
          <Section>
            <div className="space-y-1">
              {grantedSkillLine !== null && (
                <div className="flex items-center justify-center gap-1.5 text-[11.5px] font-medium text-[#b8dcff]">
                  <GameIcon
                    sources={[grantedSkillIcon]}
                    alt={grantedSkillLine}
                    className="h-4 w-4 rounded-sm border border-[#7dc4ff]/40 object-contain"
                    fallback={
                      <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border border-[#7dc4ff]/50 bg-[#1a2842] text-[8px] text-[#b8dcff]">
                        ✦
                      </span>
                    }
                  />
                  <span>{game.mod(grantedSkillLine)}</span>
                </div>
              )}
              {implicit.length > 0 && <CenteredModLines mods={implicit} tone={IMPLICIT_TONE} />}
            </div>
          </Section>
        )}

        {/* 附魔与明确词缀 */}
        {(enchant.length > 0 || explicit.length > 0 || loading) && (
          <Section>
            <div className="space-y-1">
              {loading && <div className="text-[10px] text-gold/80">{t("正在读取完整词缀…")}</div>}
              {enchant.length > 0 && (
                <CenteredModLines mods={enchant} tone={ENCHANT_TONE} tag="附魔" />
              )}
              {explicit.length > 0 && (
                <CenteredModLines
                  mods={explicit}
                  tone={EXPLICIT_TONE}
                  showTier={item.rarity !== "unique"}
                  showLegacyEffects={showLegacyEffects}
                />
              )}
            </div>
          </Section>
        )}

        {mirrored.length > 0 && (
          <Section>
            <div className="mb-1 text-[10px] text-gold-dim">{t("映射词缀")}</div>
            <CenteredModLines mods={mirrored} tone={EXPLICIT_TONE} />
          </Section>
        )}

        {!loading &&
          explicit.length === 0 &&
          implicit.length === 0 &&
          enchant.length === 0 &&
          grantedSkillLine === null &&
          runeMods.length === 0 && (
            <Section>
              <div className="text-[10px] text-slate-500">{t("该槽位未记录词缀。")}</div>
            </Section>
          )}

        {/* 镶嵌符文 / 灵魂核心 */}
        {(item.socketedRunes ?? []).length > 0 && (
          <Section>
            <div className="mb-1 text-[9.5px] tracking-widest text-gold-dim">{t("镶嵌")}</div>
            <div className="space-y-1">
              {(item.socketedRunes ?? []).map((rune) => (
                <div key={rune.name} className="flex flex-col items-center">
                  <div className={`flex items-center justify-center gap-1 ${ENCHANT_TONE}`}>
                    <GameIcon
                      sources={[rune.icon]}
                      alt={rune.name}
                      className="h-3.5 w-3.5 rounded-full border border-gold/40"
                      fallback={<span className="text-gold">◆</span>}
                    />
                    <span>
                      {t("[符文]")} {game.item(rune.name)}
                    </span>
                  </div>
                  {rune.mods.length > 0 && (
                    <div className={`text-[10.5px] leading-snug ${ENCHANT_TONE}`}>
                      {rune.mods.map(game.mod).join("; ")}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Section>
        )}

        {runeMods.length > 0 && (item.socketedRunes ?? []).length === 0 && (
          <Section>
            <CenteredModLines mods={runeMods} tone={ENCHANT_TONE} tag="符文" />
          </Section>
        )}

        {/* 已腐化 */}
        {item.corrupted && (
          <div className="mt-1.5 text-center text-[11.5px] font-semibold tracking-wide text-[#D20000]">
            {t("已腐化")}
          </div>
        )}

        {flavour && (
          <Section>
            <div className="whitespace-pre-line text-center text-[11px] italic leading-relaxed text-[#c88b5e]">
              {flavour}
            </div>
          </Section>
        )}

        {isCharm && (
          <Section>
            <p className="mx-auto max-w-[26ch] text-[10.5px] leading-relaxed text-slate-400">
              {t("装备在腰带上时，满足触发条件便自动使用。可通过水井或击杀怪物补充充能。")}
            </p>
          </Section>
        )}

        {/* 底部装备大图标展示（贴合 PoE2 悬浮卡片结构） */}
        {equipmentIcons.some(Boolean) && (
          <div className="mt-2 flex items-center justify-center border-t border-gold-dim/15 pt-2">
            <div className="relative flex items-center justify-center rounded bg-[radial-gradient(circle,rgba(200,168,107,0.14)_0%,transparent_72%)] px-6 py-1">
              <GameIcon
                sources={equipmentIcons}
                alt={translatedTitle}
                className="max-h-[76px] max-w-[140px] object-contain drop-shadow-[0_4px_12px_rgba(0,0,0,0.9)]"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
