import type { TradeQuery, TradeWeightUsed } from "@poe2-copilot/contracts";

interface StatMapEntry {
  statId: string;
  label: string;
  /** 权重扰动的单位增量（与 PoB 桥接 STAT_LINES 一致），用于换算每点权重。 */
  unitValue: number;
}

/** 官方 stats 索引（explicit/pseudo）中已核实的 statId，绝不猜测未验证条目。 */
export const TRADE_STAT_MAP: Readonly<Record<string, StatMapEntry>> = {
  力量: { statId: "pseudo.pseudo_total_strength", label: "+# total to Strength", unitValue: 10 },
  敏捷: {
    statId: "pseudo.pseudo_total_dexterity",
    label: "+# total to Dexterity",
    unitValue: 10,
  },
  智力: {
    statId: "pseudo.pseudo_total_intelligence",
    label: "+# total to Intelligence",
    unitValue: 10,
  },
  生命: { statId: "pseudo.pseudo_total_life", label: "+# total maximum Life", unitValue: 10 },
  能量护盾: {
    statId: "pseudo.pseudo_total_energy_shield",
    label: "+# total maximum Energy Shield",
    unitValue: 10,
  },
  攻击速度: {
    statId: "explicit.stat_681332047",
    label: "#% increased Attack Speed",
    unitValue: 10,
  },
  施法速度: { statId: "explicit.stat_2891184298", label: "#% increased Cast Speed", unitValue: 10 },
  暴击伤害加成: {
    statId: "explicit.stat_3556824919",
    label: "#% increased Critical Damage Bonus",
    unitValue: 10,
  },
  物理伤害: {
    statId: "explicit.stat_1509134228",
    label: "#% increased Physical Damage",
    unitValue: 10,
  },
  元素伤害: {
    statId: "explicit.stat_3141070085",
    label: "#% increased Elemental Damage",
    unitValue: 10,
  },
  法术伤害: {
    statId: "explicit.stat_2974417149",
    label: "#% increased Spell Damage",
    unitValue: 10,
  },
  附加火焰伤害: {
    statId: "explicit.stat_1573130764",
    label: "Adds # to # Fire Damage to Attacks",
    unitValue: 10,
  },
  附加冰霜伤害: {
    statId: "explicit.stat_4067062424",
    label: "Adds # to # Cold Damage to Attacks",
    unitValue: 10,
  },
  附加闪电伤害: {
    statId: "explicit.stat_1754445556",
    label: "Adds # to # Lightning Damage to Attacks",
    unitValue: 10,
  },
  法术技能等级: {
    statId: "explicit.stat_124131830",
    label: "+# to Level of all Spell Skills",
    unitValue: 1,
  },
  攻击技能等级: {
    statId: "explicit.stat_3035140377",
    label: "+# to Level of all Attack Skills",
    unitValue: 1,
  },
  召唤生物技能等级: {
    statId: "explicit.stat_2162097452",
    label: "+# to Level of all Minion Skills",
    unitValue: 1,
  },
  召唤生物暴击几率: {
    statId: "explicit.stat_491450213",
    label: "Minions have #% increased Critical Hit Chance",
    unitValue: 5,
  },
  召唤生物暴击伤害: {
    statId: "explicit.stat_1854213750",
    label: "Minions have #% increased Critical Damage Bonus",
    unitValue: 10,
  },
  召唤生物伤害: {
    statId: "explicit.stat_1589917703",
    label: "Minions deal #% increased Damage",
    unitValue: 10,
  },
  召唤生物攻击施法速度: {
    statId: "explicit.stat_3091578504",
    label: "Minions have #% increased Attack and Cast Speed",
    unitValue: 10,
  },
  火焰抗性: {
    statId: "pseudo.pseudo_total_fire_resistance",
    label: "Total Fire Resistance",
    unitValue: 10,
  },
  冰霜抗性: {
    statId: "pseudo.pseudo_total_cold_resistance",
    label: "Total Cold Resistance",
    unitValue: 10,
  },
  闪电抗性: {
    statId: "pseudo.pseudo_total_lightning_resistance",
    label: "Total Lightning Resistance",
    unitValue: 10,
  },
  混沌抗性: {
    statId: "pseudo.pseudo_total_chaos_resistance",
    label: "Total Chaos Resistance",
    unitValue: 10,
  },
  护甲: {
    statId: "explicit.stat_809229260",
    label: "+# to Armour",
    unitValue: 100,
  },
  闪避: {
    statId: "explicit.stat_2144192055",
    label: "+# to Evasion Rating",
    unitValue: 100,
  },
  暴击几率: {
    statId: "explicit.stat_587431675",
    label: "#% increased Critical Hit Chance",
    unitValue: 5,
  },
};

export interface WeightInput {
  stat: string;
  gainPct: number;
  strategyBonusPct?: number;
}

export interface BuiltWeights {
  filters: { id: string; value: { weight: number }; disabled: boolean }[];
  used: TradeWeightUsed[];
  skipped: string[];
}

/**
 * 把 sim_stat_weights 的收益百分比换算为官方 Weighted Sum 权重：
 * weightPerUnit = gainPct / 扰动单位值，取绝对值并保留 4 位小数。
 */
export function buildWeightFilters(
  weights: readonly WeightInput[],
  topN: number,
  overrides: Readonly<Record<string, string>> = {},
): BuiltWeights {
  const used: TradeWeightUsed[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  const sorted = [...weights]
    .filter(
      (entry) =>
        Number.isFinite(entry.gainPct) && entry.gainPct + (entry.strategyBonusPct ?? 0) > 0,
    )
    .sort((a, b) => b.gainPct + (b.strategyBonusPct ?? 0) - a.gainPct - (a.strategyBonusPct ?? 0));
  for (const entry of sorted) {
    if (used.length >= topN) break;
    const mapEntry = TRADE_STAT_MAP[entry.stat];
    const statId = overrides[entry.stat] ?? mapEntry?.statId ?? null;
    if (statId === null) {
      skipped.push(entry.stat);
      continue;
    }
    if (seen.has(statId)) continue;
    seen.add(statId);
    const unitValue = mapEntry?.unitValue ?? 1;
    const weightPerUnit =
      Math.round(((entry.gainPct + (entry.strategyBonusPct ?? 0)) / unitValue) * 10_000) / 10_000;
    used.push({
      stat: entry.stat,
      statId,
      label: mapEntry?.label ?? statId,
      weightPerUnit,
      gainPct: entry.gainPct,
      ...(entry.strategyBonusPct !== undefined ? { strategyBonusPct: entry.strategyBonusPct } : {}),
    });
  }
  return {
    filters: used.map((entry) => ({
      id: entry.statId,
      value: { weight: entry.weightPerUnit },
      disabled: false,
    })),
    used,
    skipped,
  };
}

export function buildTradeQuery(
  filters: BuiltWeights["filters"],
  maxPriceDiv?: number,
  slot?: string,
): TradeQuery {
  const query: TradeQuery = {
    status: { option: "securable" },
    stats: filters.length > 0 ? [{ type: "weight", filters }] : [],
  };
  const categories: Readonly<Record<string, string>> = {
    Helmet: "armour.helmet",
    "Body Armour": "armour.chest",
    Gloves: "armour.gloves",
    Boots: "armour.boots",
    "Ring 1": "accessory.ring",
    "Ring 2": "accessory.ring",
    "Ring 3": "accessory.ring",
    Amulet: "accessory.amulet",
    Belt: "accessory.belt",
    "Weapon 1": "weapon",
    "Weapon 1 Swap": "weapon",
  };
  const category = slot ? categories[slot] : undefined;
  if (category) query.filters = { type_filters: { filters: { category: { option: category } } } };
  if (maxPriceDiv !== undefined) {
    query.filters = {
      ...query.filters,
      trade_filters: { filters: { price: { max: maxPriceDiv, option: "divine" } } },
    };
  }
  return query;
}
