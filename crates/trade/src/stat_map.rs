use std::collections::{BTreeMap, HashSet};

use poe2_contracts::{
    TradeCategoryFilterInner, TradeFiltersGroup, TradeFiltersInner, TradeOptionValue,
    TradePriceFilter, TradeQuery, TradeQueryFilters, TradeTypeFiltersGroup, TradeWeightFilter,
    TradeWeightStatGroup, TradeWeightUsed, TradeWeightValue,
};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct StatMapEntry {
    pub stat_id: &'static str,
    pub label: &'static str,
    pub unit_value: f64,
}

/// 官方 stats 索引（explicit/pseudo）中已核实的 statId，绝不猜测未验证条目。
pub fn lookup_trade_stat(stat_cn: &str) -> Option<StatMapEntry> {
    match stat_cn {
        "力量" => Some(StatMapEntry {
            stat_id: "pseudo.pseudo_total_strength",
            label: "+# total to Strength",
            unit_value: 10.0,
        }),
        "敏捷" => Some(StatMapEntry {
            stat_id: "pseudo.pseudo_total_dexterity",
            label: "+# total to Dexterity",
            unit_value: 10.0,
        }),
        "智力" => Some(StatMapEntry {
            stat_id: "pseudo.pseudo_total_intelligence",
            label: "+# total to Intelligence",
            unit_value: 10.0,
        }),
        "生命" => Some(StatMapEntry {
            stat_id: "pseudo.pseudo_total_life",
            label: "+# total maximum Life",
            unit_value: 10.0,
        }),
        "能量护盾" => Some(StatMapEntry {
            stat_id: "pseudo.pseudo_total_energy_shield",
            label: "+# total maximum Energy Shield",
            unit_value: 10.0,
        }),
        "攻击速度" => Some(StatMapEntry {
            stat_id: "explicit.stat_681332047",
            label: "#% increased Attack Speed",
            unit_value: 10.0,
        }),
        "施法速度" => Some(StatMapEntry {
            stat_id: "explicit.stat_2891184298",
            label: "#% increased Cast Speed",
            unit_value: 10.0,
        }),
        "暴击伤害加成" => Some(StatMapEntry {
            stat_id: "explicit.stat_3556824919",
            label: "#% increased Critical Damage Bonus",
            unit_value: 10.0,
        }),
        "物理伤害" => Some(StatMapEntry {
            stat_id: "explicit.stat_1509134228",
            label: "#% increased Physical Damage",
            unit_value: 10.0,
        }),
        "元素伤害" => Some(StatMapEntry {
            stat_id: "explicit.stat_3141070085",
            label: "#% increased Elemental Damage",
            unit_value: 10.0,
        }),
        "法术伤害" => Some(StatMapEntry {
            stat_id: "explicit.stat_2974417149",
            label: "#% increased Spell Damage",
            unit_value: 10.0,
        }),
        "附加火焰伤害" => Some(StatMapEntry {
            stat_id: "explicit.stat_1573130764",
            label: "Adds # to # Fire Damage to Attacks",
            unit_value: 10.0,
        }),
        "附加冰霜伤害" => Some(StatMapEntry {
            stat_id: "explicit.stat_4067062424",
            label: "Adds # to # Cold Damage to Attacks",
            unit_value: 10.0,
        }),
        "附加闪电伤害" => Some(StatMapEntry {
            stat_id: "explicit.stat_1754445556",
            label: "Adds # to # Lightning Damage to Attacks",
            unit_value: 10.0,
        }),
        "法术技能等级" => Some(StatMapEntry {
            stat_id: "explicit.stat_124131830",
            label: "+# to Level of all Spell Skills",
            unit_value: 1.0,
        }),
        "攻击技能等级" => Some(StatMapEntry {
            stat_id: "explicit.stat_3035140377",
            label: "+# to Level of all Attack Skills",
            unit_value: 1.0,
        }),
        "召唤生物技能等级" => Some(StatMapEntry {
            stat_id: "explicit.stat_2162097452",
            label: "+# to Level of all Minion Skills",
            unit_value: 1.0,
        }),
        "召唤生物暴击几率" => Some(StatMapEntry {
            stat_id: "explicit.stat_491450213",
            label: "Minions have #% increased Critical Hit Chance",
            unit_value: 5.0,
        }),
        "召唤生物暴击伤害" => Some(StatMapEntry {
            stat_id: "explicit.stat_1854213750",
            label: "Minions have #% increased Critical Damage Bonus",
            unit_value: 10.0,
        }),
        "召唤生物伤害" => Some(StatMapEntry {
            stat_id: "explicit.stat_1589917703",
            label: "Minions deal #% increased Damage",
            unit_value: 10.0,
        }),
        "召唤生物攻击施法速度" => Some(StatMapEntry {
            stat_id: "explicit.stat_3091578504",
            label: "Minions have #% increased Attack and Cast Speed",
            unit_value: 10.0,
        }),
        "火焰抗性" => Some(StatMapEntry {
            stat_id: "pseudo.pseudo_total_fire_resistance",
            label: "Total Fire Resistance",
            unit_value: 10.0,
        }),
        "冰霜抗性" => Some(StatMapEntry {
            stat_id: "pseudo.pseudo_total_cold_resistance",
            label: "Total Cold Resistance",
            unit_value: 10.0,
        }),
        "闪电抗性" => Some(StatMapEntry {
            stat_id: "pseudo.pseudo_total_lightning_resistance",
            label: "Total Lightning Resistance",
            unit_value: 10.0,
        }),
        "混沌抗性" => Some(StatMapEntry {
            stat_id: "pseudo.pseudo_total_chaos_resistance",
            label: "Total Chaos Resistance",
            unit_value: 10.0,
        }),
        "护甲" => Some(StatMapEntry {
            stat_id: "explicit.stat_809229260",
            label: "+# to Armour",
            unit_value: 100.0,
        }),
        "闪避" => Some(StatMapEntry {
            stat_id: "explicit.stat_2144192055",
            label: "+# to Evasion Rating",
            unit_value: 100.0,
        }),
        "暴击几率" => Some(StatMapEntry {
            stat_id: "explicit.stat_587431675",
            label: "#% increased Critical Hit Chance",
            unit_value: 5.0,
        }),
        _ => None,
    }
}

#[derive(Debug, Clone)]
pub struct WeightInput {
    pub stat: String,
    pub gain_pct: f64,
    pub strategy_bonus_pct: Option<f64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct BuiltWeights {
    pub filters: Vec<TradeWeightFilter>,
    pub used: Vec<TradeWeightUsed>,
    pub skipped: Vec<String>,
}

pub fn build_weight_filters(
    weights: &[WeightInput],
    top_n: usize,
    overrides: &BTreeMap<String, String>,
) -> BuiltWeights {
    let mut used = Vec::new();
    let mut skipped = Vec::new();
    let mut seen = HashSet::new();

    let mut candidates: Vec<&WeightInput> = weights
        .iter()
        .filter(|entry| {
            entry.gain_pct.is_finite()
                && entry.gain_pct + entry.strategy_bonus_pct.unwrap_or(0.0) > 0.0
        })
        .collect();

    candidates.sort_by(|a, b| {
        let score_a = a.gain_pct + a.strategy_bonus_pct.unwrap_or(0.0);
        let score_b = b.gain_pct + b.strategy_bonus_pct.unwrap_or(0.0);
        score_b
            .partial_cmp(&score_a)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    for entry in candidates {
        if used.len() >= top_n {
            break;
        }
        let map_entry = lookup_trade_stat(&entry.stat);
        let stat_id_opt = overrides
            .get(&entry.stat)
            .cloned()
            .or_else(|| map_entry.map(|m| m.stat_id.to_owned()));

        let Some(stat_id) = stat_id_opt else {
            skipped.push(entry.stat.clone());
            continue;
        };
        if !seen.insert(stat_id.clone()) {
            continue;
        }

        let unit_value = map_entry.map_or(1.0, |m| m.unit_value);
        let total_gain = entry.gain_pct + entry.strategy_bonus_pct.unwrap_or(0.0);
        let weight_per_unit = ((total_gain / unit_value) * 10_000.0).round() / 10_000.0;
        let label = map_entry
            .map(|m| m.label.to_owned())
            .unwrap_or_else(|| stat_id.clone());

        used.push(TradeWeightUsed {
            stat: entry.stat.clone(),
            stat_id,
            label,
            weight_per_unit,
            gain_pct: entry.gain_pct,
            strategy_bonus_pct: entry.strategy_bonus_pct,
        });
    }

    let filters = used
        .iter()
        .map(|entry| TradeWeightFilter {
            id: entry.stat_id.clone(),
            value: TradeWeightValue {
                weight: entry.weight_per_unit,
            },
            disabled: Some(false),
        })
        .collect();

    BuiltWeights {
        filters,
        used,
        skipped,
    }
}

pub fn slot_to_trade_category(slot: &str) -> Option<&'static str> {
    match slot.trim() {
        "Helmet" | "Helm" | "头盔" => Some("armour.helmet"),
        "Body Armour" | "BodyArmour" | "胸甲" => Some("armour.chest"),
        "Gloves" | "手套" => Some("armour.gloves"),
        "Boots" | "鞋子" => Some("armour.boots"),
        "Ring" | "Ring 1" | "Ring 2" | "Ring 3" | "戒指" => Some("accessory.ring"),
        "Amulet" | "项链" => Some("accessory.amulet"),
        "Belt" | "腰带" => Some("accessory.belt"),
        "Weapon" | "Weapon 1" | "Weapon 1 Swap" | "主手武器" | "武器" => Some("weapon"),
        "Shield" | "盾牌" => Some("armour.shield"),
        "Quiver" | "箭袋" => Some("armour.quiver"),
        "Focus" | "法器" => Some("armour.focus"),
        "Flask" | "Flask 1" | "Flask 2" | "药剂" => Some("flask"),
        s if s == "Jewel" || s.starts_with("Jewel ") || s.starts_with("插槽") || s == "珠宝" => {
            Some("jewel")
        }
        _ => None,
    }
}

pub fn build_trade_query(
    filters: Vec<TradeWeightFilter>,
    max_price_div: Option<f64>,
    slot: Option<&str>,
) -> TradeQuery {
    let stats = if filters.is_empty() {
        Vec::new()
    } else {
        vec![TradeWeightStatGroup::weight(filters)]
    };

    let category = slot.and_then(slot_to_trade_category);
    let query_filters = if category.is_some() || max_price_div.is_some() {
        Some(TradeQueryFilters {
            type_filters: category.map(|cat| TradeTypeFiltersGroup {
                filters: TradeCategoryFilterInner {
                    category: TradeOptionValue {
                        option: cat.to_owned(),
                    },
                },
            }),
            trade_filters: max_price_div.map(|max| TradeFiltersGroup {
                filters: Some(TradeFiltersInner {
                    price: Some(TradePriceFilter {
                        max,
                        option: "divine".to_owned(),
                    }),
                }),
            }),
        })
    } else {
        None
    };

    TradeQuery {
        status: TradeOptionValue::securable(),
        stats,
        filters: query_filters,
    }
}
