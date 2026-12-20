use std::path::Path;

use poe2_contracts::{
    normalize_cn_trade_league, ok_result, ItemRarity, Realm, ToolMetaInput, ToolMetaSource,
    ToolResult, TradeCountMinValue, TradeItemFilters, TradeItemLinkInput, TradeItemLinkKind,
    TradeItemLinkOutput, TradeItemLinkQuery, TradeItemStatFilter, TradeItemStatGroup,
    TradeItemTypeFiltersGroup, TradeItemTypeFiltersInner, TradeOptionValue,
    TradeStatFilterMinValue,
};
use poe2_trade::cn_item_search_url;

use crate::errors::{failure_result, CoreError};

use super::trade_item_affixes::match_trade_item_affixes_with_scope;
use super::trade_item_catalog::{resolve_cn_trade_item_scope_with, resolve_cn_trade_item_with};

fn rarity_filter_str(rarity: ItemRarity) -> Option<&'static str> {
    match rarity {
        ItemRarity::Normal => Some("normal"),
        ItemRarity::Magic => Some("magic"),
        ItemRarity::Rare => Some("rare"),
        ItemRarity::Unique => Some("unique"),
        _ => None,
    }
}

pub fn build_trade_item_link(
    input: &TradeItemLinkInput,
    now: &dyn Fn() -> u64,
) -> ToolResult<TradeItemLinkOutput> {
    build_trade_item_link_with(input, now, None)
}

pub fn build_trade_item_link_with(
    input: &TradeItemLinkInput,
    now: &dyn Fn() -> u64,
    assets_dir: Option<&Path>,
) -> ToolResult<TradeItemLinkOutput> {
    let started_at = now();
    let elapsed = || now().saturating_sub(started_at) as f64;

    let run = || -> Result<(TradeItemLinkOutput, Vec<String>), CoreError> {
        let league =
            normalize_cn_trade_league(&input.league).map_err(CoreError::invalid_input)?;
        if input.affix_min_percent > 100 {
            return Err(CoreError::invalid_input("affixMinPercent 必须在 0 到 100 之间"));
        }

        let base_name = input
            .base_type
            .as_deref()
            .filter(|s| !s.is_empty())
            .or_else(|| {
                (input.rarity == ItemRarity::Normal)
                    .then_some(input.name.as_deref())
                    .flatten()
                    .filter(|s| !s.is_empty())
            })
            .unwrap_or("");
        let unique_query_name = if input.rarity == ItemRarity::Unique {
            input.name.as_deref().unwrap_or("")
        } else {
            ""
        };
        let resolved = resolve_cn_trade_item_with(unique_query_name, base_name, assets_dir)?;
        let jewel_category = input.kind == TradeItemLinkKind::Jewel
            && resolved.name.is_none()
            && resolved.item_type.is_none();
        if resolved.name.is_none() && resolved.item_type.is_none() && !jewel_category {
            return Err(CoreError::invalid_input(
                "国服市集目录未匹配到这件装备的基底或暗金名称。",
            ));
        }

        let filter_rarity = if resolved.name.is_none() {
            rarity_filter_str(input.rarity)
        } else {
            None
        };

        let scope_base = resolved.item_type.as_deref().or((!base_name.is_empty()).then_some(base_name));
        let scope = resolve_cn_trade_item_scope_with(scope_base, assets_dir)?;
        let affixes = match &input.affixes {
            Some(aff) => Some(match_trade_item_affixes_with_scope(aff, scope, assets_dir)?),
            None => None,
        };

        let base_filters = if jewel_category || filter_rarity.is_some() {
            Some(TradeItemFilters {
                type_filters: TradeItemTypeFiltersGroup {
                    filters: TradeItemTypeFiltersInner {
                        category: jewel_category.then(|| TradeOptionValue {
                            option: "jewel".to_owned(),
                        }),
                        rarity: filter_rarity.map(|opt| TradeOptionValue {
                            option: opt.to_owned(),
                        }),
                    },
                },
            })
        } else {
            None
        };

        let base_query = TradeItemLinkQuery {
            status: TradeOptionValue::securable(),
            name: resolved.name.clone(),
            item_type: resolved.item_type.clone(),
            stats: Vec::new(),
            filters: base_filters,
        };

        let scaled_filters: Vec<TradeItemStatFilter> = affixes
            .as_ref()
            .map(|m| {
                m.filters
                    .iter()
                    .map(|f| {
                        let (min, max) = if input.affix_min_percent == 0 {
                            (None, None)
                        } else {
                            let pct = f64::from(input.affix_min_percent);
                            let min = f
                                .value
                                .min
                                .map(|v| ((v * pct) / 100.0).floor())
                                .filter(|v| v.is_finite());
                            let max = f
                                .value
                                .max
                                .map(|v| {
                                    if v < 0.0 {
                                        -((v.abs() * pct) / 100.0).floor()
                                    } else {
                                        ((v * pct) / 100.0).floor()
                                    }
                                })
                                .filter(|v| v.is_finite());
                            (min, max)
                        };
                        TradeItemStatFilter {
                            id: f.id.clone(),
                            value: TradeStatFilterMinValue { min, max },
                            disabled: f.disabled,
                        }
                    })
                    .collect()
            })
            .unwrap_or_default();

        let query = if !scaled_filters.is_empty() {
            let mut q = base_query.clone();
            q.stats = vec![TradeItemStatGroup::And {
                filters: scaled_filters.clone(),
            }];
            q
        } else {
            base_query.clone()
        };

        let similar_filters: Vec<TradeItemStatFilter> = scaled_filters
            .iter()
            .filter(|f| f.id.starts_with("explicit."))
            .map(|f| TradeItemStatFilter {
                id: f.id.clone(),
                value: TradeStatFilterMinValue::default(),
                disabled: f.disabled,
            })
            .collect();

        let has_similar_query = !similar_filters.is_empty();
        let similar_query = if has_similar_query {
            let min_count = (similar_filters.len() as u32).min(2);
            let mut q = base_query.clone();
            q.stats = vec![TradeItemStatGroup::Count {
                value: TradeCountMinValue { min: min_count },
                filters: similar_filters,
            }];
            q
        } else {
            base_query.clone()
        };

        let base_web_url = cn_item_search_url(&league, &base_query)
            .map_err(|err| CoreError::internal(err.to_string()))?;
        let web_url = if !scaled_filters.is_empty() {
            cn_item_search_url(&league, &query)
                .map_err(|err| CoreError::internal(err.to_string()))?
        } else {
            base_web_url.clone()
        };

        let similar_web_url = if !scaled_filters.is_empty() {
            if has_similar_query {
                Some(
                    cn_item_search_url(&league, &similar_query)
                        .map_err(|err| CoreError::internal(err.to_string()))?,
                )
            } else {
                Some(base_web_url.clone())
            }
        } else {
            None
        };

        let mut hints = Vec::new();
        if jewel_category {
            hints.push("当前珠宝缺少可识别的基底或暗金名称，链接按珠宝类别搜索。".to_owned());
        }
        if resolved.name.is_some() && resolved.item_type.is_none() && !base_name.is_empty() {
            hints.push("目录未确认这个暗金与基底的组合，已按暗金名称搜索。".to_owned());
        }
        if let Some(ref aff) = affixes {
            if !aff.filters.is_empty() {
                hints.push(format!("已带入 {} 条词缀。", aff.filters.len()));
            }
            if aff.unmatched > 0 {
                hints.push(format!("{} 条词缀未匹配到国服市集筛选项。", aff.unmatched));
            }
        }

        let has_filters = !scaled_filters.is_empty();
        Ok((
            TradeItemLinkOutput {
                realm: Realm::Cn,
                league,
                query,
                web_url: web_url.clone(),
                listing_web_url: has_filters.then_some(web_url),
                similar_web_url,
                base_web_url: has_filters.then_some(base_web_url),
            },
            hints,
        ))
    };

    match run() {
        Ok((output, hints)) => ok_result(
            output,
            ToolMetaInput::new(ToolMetaSource::StaticParser, elapsed()),
            Some(hints),
        ),
        Err(err) => failure_result(err, ToolMetaSource::StaticParser, elapsed()),
    }
}
