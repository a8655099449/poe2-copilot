import type { UiLanguage } from "./locale.js";

// Base effects match PoB2's CalcPerform.lua. Sulphur's stationary effect is also documented in the game's keyword text.
const LEGACIES = [
  ["Amethyst", "紫晶", "混沌抗性 +45%", "+45% to Chaos Resistance"],
  ["Basalt", "玄武岩", "护甲提高 150%", "150% increased Armour"],
  ["Bismuth", "灰岩", "所有元素抗性 +45%", "+45% to all Elemental Resistances"],
  ["Diamond", "钻石", "暴击几率提高 75%", "75% increased Critical Hit Chance"],
  ["Gold", "黄金", "物品稀有度提高 45%", "45% increased Rarity of Items found"],
  ["Granite", "坚岩", "护甲 +2,000", "+2,000 to Armour"],
  ["Jade", "青玉", "闪避值 +2,000", "+2,000 to Evasion Rating"],
  ["Quicksilver", "水银", "移动速度提高 30%", "30% increased Movement Speed"],
  [
    "Ruby",
    "红玉",
    "火焰抗性 +60%，火焰抗性上限 +5%",
    "+60% to Fire Resistance and +5% to maximum Fire Resistance",
  ],
  [
    "Sapphire",
    "蓝玉",
    "冰霜抗性 +60%，冰霜抗性上限 +5%",
    "+60% to Cold Resistance and +5% to maximum Cold Resistance",
  ],
  ["Silver", "白银", "技能速度提高 30%", "30% increased Skill Speed"],
  ["Stibnite", "黑锑", "闪避值提高 150%", "150% increased Evasion Rating"],
  [
    "Sulphur",
    "硫磺",
    "伤害提高 60%，静止时周围 2.5 米内形成奉献地面",
    "60% increased Damage and Consecrated Ground within 2.5 metres while stationary",
  ],
  [
    "Topaz",
    "黄玉",
    "闪电抗性 +60%，闪电抗性上限 +5%",
    "+60% to Lightning Resistance and +5% to maximum Lightning Resistance",
  ],
] as const;

const PREVIOUS_NAMES: Readonly<Record<string, string>> = {
  铋晶: "Bismuth",
  翠玉: "Jade",
  迷雾: "Stibnite",
};

interface Legacy {
  englishName: string;
  chineseName: string;
  effects: Record<UiLanguage, string>;
}

const byMod = new Map<string, Legacy>();
for (const [english, chinese, cnEffect, enEffect] of LEGACIES) {
  const legacy: Legacy = {
    englishName: `Legacy of ${english}`,
    chineseName: `${chinese}遗产`,
    effects: { "zh-CN": cnEffect, en: enEffect },
  };
  byMod.set(legacy.englishName.toLowerCase(), legacy);
  byMod.set(legacy.chineseName, legacy);
  byMod.set(`${chinese}之遗`, legacy);
}
for (const [old, english] of Object.entries(PREVIOUS_NAMES)) {
  const legacy = byMod.get(`legacy of ${english.toLowerCase()}`);
  if (legacy) {
    byMod.set(`${old}之遗`, legacy);
    byMod.set(`${old}遗产`, legacy);
  }
}

export function findMageLegacy(mod: string): Legacy | undefined {
  return byMod.get(mod.trim().toLowerCase());
}
