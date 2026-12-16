import itemFlavours from "../data/dict/item-flavour.json" with { type: "json" };
import {
  formatDps,
  formatInt,
  type NumericValue,
  rarityLabel,
  severityLabel,
  slotLabel,
} from "../format.js";
import { translateUi, type UiLanguage } from "./locale.js";
import { findMageLegacy } from "./mages-legacy.js";
import {
  describeJewel,
  englishBaseType,
  englishClass,
  englishGem,
  englishItemName,
  translateBaseType,
  translateClass,
  translateGem,
  translateItemName,
  translateModLine,
} from "./poe2-cn-dict.js";
import { translateSimulationNotice } from "./simulation-notice.js";
import { stripKeywordMarkup } from "./tree-layout.js";

type EnglishTreeEntry = [name: string, stats: string[], flavour: string | null];
export interface EnglishGameData {
  mods: Record<string, string>;
  tree: Record<string, EnglishTreeEntry>;
}
let englishCache: Promise<EnglishGameData> | undefined;

export function loadEnglishGameData(): Promise<EnglishGameData> {
  englishCache ??= fetch("/locales/game-en.json")
    .then(async (response) => {
      if (!response.ok) throw new Error("English game data unavailable");
      return (await response.json()) as EnglishGameData;
    })
    .catch((error: unknown) => {
      englishCache = undefined;
      throw error;
    });
  return englishCache;
}

const NUMBER = /\d+(?:\.\d+)?/g;
const SIGNED_NUMBER = /[+-]?\d+(?:\.\d+)?/g;
const CJK = /[\u3400-\u9fff]/;
const ITEM_FLAVOURS: Readonly<Record<string, readonly (string | null)[]>> = itemFlavours;
const CATEGORY_NAMES: Readonly<Record<string, string>> = {
  Helm: "Helmet",
  BodyArmour: "Body Armour",
  Weapon2: "Weapon II",
  Offhand2: "Off Hand II",
  Ring1: "Ring 1",
  Ring2: "Ring 2",
  Flask1: "Flask 1",
  Flask2: "Flask 2",
};

function normalizeMod(line: string): string {
  return stripKeywordMarkup(line)
    .normalize("NFKC")
    .replace(/增加/g, "提高")
    .replace(/生命上限/g, "最大生命")
    .replace(/魔力上限/g, "最大魔力")
    .replace(/能量护盾上限/g, "最大能量护盾")
    .replace(
      /^((?:火焰|冰霜|闪电|混沌|所有元素)抗性)(?:提高|\s+)?\s*([+-]?\d+(?:\.\d+)?)%$/,
      "$2% $1",
    )
    .replace(/\s/g, "");
}

export function englishModifier(line: string, data: EnglishGameData | null): string {
  if (!CJK.test(line)) return stripKeywordMarkup(line);
  const legacy = findMageLegacy(line);
  if (legacy) return legacy.englishName;
  const source = line.trim();
  const granted = /^(?:赋予技能|获得技能)[：:]\s*(?:等级\s+(\d+)\s+|(\d+)\s*级\s*)?(.+)$/.exec(
    source,
  );
  if (granted?.[3]) {
    const level = granted[1] ?? granted[2];
    return `Grants Skill: ${level ? `Level ${level} ` : ""}${englishGem(granted[3])}`;
  }
  const shield = /^(?:最大能量护盾|能量护盾上限)提高\s*(\d+(?:\.\d+)?)%$/.exec(source);
  if (shield?.[1]) return `${shield[1]}% increased maximum Energy Shield`;
  if (!data) return line;
  const rune = /^\[符文\]\s*/.exec(source);
  const key = normalizeMod(rune ? source.slice(rune[0].length) : source);
  const exact = data.mods[key];
  if (exact !== undefined) return rune ? `[Rune] ${exact}` : exact;
  for (const pattern of [NUMBER, SIGNED_NUMBER]) {
    const values = key.match(pattern) ?? [];
    const template = data.mods[key.replace(pattern, "#")];
    if (template !== undefined) {
      const translated = template.replace(
        /([+-]?)\$(\d+)/g,
        (token, sign: string, slot: string) => {
          const value = values[Number(slot) - 1];
          return value === undefined ? token : /^[+-]/.test(value) ? value : sign + value;
        },
      );
      return rune ? `[Rune] ${translated}` : translated;
    }
  }
  return line;
}

export function gameText(language: UiLanguage, data: EnglishGameData | null) {
  const english = language === "en";
  const t = (message: string) => translateUi(language, message);
  return {
    className: english ? englishClass : translateClass,
    gem: english ? englishGem : translateGem,
    base: english ? englishBaseType : translateBaseType,
    item: english ? englishItemName : translateItemName,
    itemFlavour: (name: string, imported?: string | null) => {
      const [en, cn] = ITEM_FLAVOURS[englishItemName(name)] ?? [];
      const original = imported?.trim();
      if (original && CJK.test(original) !== english) return original;
      return (english ? en : cn) ?? original ?? en ?? null;
    },
    mod: english ? (line: string) => englishModifier(line, data) : translateModLine,
    notice: english ? (line: string) => t(englishModifier(line, data)) : translateSimulationNotice,
    slot: (slot: string) =>
      english ? (CATEGORY_NAMES[slot] ?? t(slotLabel(slot))) : slotLabel(slot),
    socket: (name: string) => {
      const match = /^(?:珠宝)?插槽\s*(\d+)$/.exec(name);
      return english && match?.[1] ? `Socket ${match[1]}` : name;
    },
    rarity: (rarity: Parameters<typeof rarityLabel>[0]) => t(rarityLabel(rarity)),
    severity: (severity: string) => t(severityLabel(severity)),
    integer: (value: NumericValue) => formatInt(value, language),
    dps: (value: NumericValue) => formatDps(value, language),
    jewel: (jewel: Parameters<typeof describeJewel>[0]) => describeJewel(jewel, language),
    node: (hash: number) => (english ? data?.tree[String(hash)] : undefined),
  };
}
