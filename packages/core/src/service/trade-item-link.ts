import type {
  ToolResult,
  TradeItemLinkInput,
  TradeItemLinkOutput,
  TradeItemLinkQuery,
} from "@poe2-copilot/contracts";
import { okResult } from "@poe2-copilot/contracts";
import { cnItemSearchUrl } from "@poe2-copilot/trade";
import { CoreError } from "../errors.js";
import { failureResult } from "./result.js";
import { matchTradeItemAffixes } from "./trade-item-affixes.js";
import { resolveCnTradeItem, resolveCnTradeItemScope } from "./trade-item-catalog.js";

export function buildTradeItemLink(
  input: TradeItemLinkInput,
  now: () => number,
): ToolResult<TradeItemLinkOutput> {
  const startedAt = now();
  try {
    const { league, kind, rarity, affixMinPercent } = input;
    const baseName = input.baseType || (rarity === "normal" ? input.name : null) || "";
    const { name, type } = resolveCnTradeItem(
      rarity === "unique" ? (input.name ?? "") : "",
      baseName,
    );
    const jewelCategory = kind === "jewel" && name === null && type === null;
    if (name === null && type === null && !jewelCategory) {
      throw new CoreError("INVALID_INPUT", "国服市集目录未匹配到这件装备的基底或暗金名称。");
    }

    const filterRarity =
      name === null &&
      (rarity === "normal" || rarity === "magic" || rarity === "rare" || rarity === "unique")
        ? rarity
        : null;
    const scope = resolveCnTradeItemScope(type ?? baseName);
    const affixes = input.affixes ? matchTradeItemAffixes(input.affixes, scope) : null;
    const baseQuery: TradeItemLinkQuery = {
      status: { option: "securable" },
      stats: [],
      ...(name === null ? {} : { name }),
      ...(type === null ? {} : { type }),
      ...(jewelCategory || filterRarity !== null
        ? {
            filters: {
              type_filters: {
                filters: {
                  ...(jewelCategory ? { category: { option: "jewel" } } : {}),
                  ...(filterRarity === null ? {} : { rarity: { option: filterRarity } }),
                },
              },
            },
          }
        : {}),
    };
    const filters = (affixes?.filters ?? []).map(({ value, ...filter }) => {
      const min =
        affixMinPercent === 0 || value.min === undefined
          ? undefined
          : Math.floor((value.min * affixMinPercent) / 100);
      const max =
        affixMinPercent === 0 || value.max === undefined
          ? undefined
          : value.max < 0
            ? -Math.floor((Math.abs(value.max) * affixMinPercent) / 100)
            : Math.floor((value.max * affixMinPercent) / 100);
      return {
        ...filter,
        value: {
          ...(min !== undefined && Number.isFinite(min) ? { min } : {}),
          ...(max !== undefined && Number.isFinite(max) ? { max } : {}),
        },
      };
    });
    const query: TradeItemLinkQuery =
      filters.length > 0 ? { ...baseQuery, stats: [{ type: "and", filters }] } : baseQuery;
    const similarFilters = filters
      .filter(({ id }) => id.startsWith("explicit."))
      .map((filter) => ({ ...filter, value: {} }));
    const similarQuery: TradeItemLinkQuery =
      similarFilters.length > 0
        ? {
            ...baseQuery,
            stats: [
              {
                type: "count",
                value: { min: Math.min(2, similarFilters.length) },
                filters: similarFilters,
              },
            ],
          }
        : baseQuery;
    const baseWebUrl = cnItemSearchUrl(league, baseQuery);
    const webUrl = filters.length > 0 ? cnItemSearchUrl(league, query) : baseWebUrl;
    const hints = jewelCategory ? ["当前珠宝缺少可识别的基底或暗金名称，链接按珠宝类别搜索。"] : [];
    if (name !== null && type === null && baseName) {
      hints.push("目录未确认这个暗金与基底的组合，已按暗金名称搜索。");
    }
    if (affixes?.filters.length) hints.push(`已带入 ${affixes.filters.length} 条词缀。`);
    if (affixes?.unmatched) hints.push(`${affixes.unmatched} 条词缀未匹配到国服市集筛选项。`);
    return okResult(
      {
        realm: "cn",
        league,
        query,
        webUrl,
        ...(filters.length > 0
          ? {
              baseWebUrl,
              listingWebUrl: webUrl,
              similarWebUrl:
                similarQuery === baseQuery ? baseWebUrl : cnItemSearchUrl(league, similarQuery),
            }
          : {}),
      },
      { source: "static_parser", durationMs: now() - startedAt },
      hints,
    );
  } catch (error) {
    return failureResult(error, "static_parser", now() - startedAt);
  }
}
