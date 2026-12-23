import { z } from "zod";
import { GearSlotSchema, ItemRaritySchema } from "./models.js";
import { ResistDeltaSchema, SimPresetSchema } from "./sim.js";

/** 市集区服：国服（poe.game.qq.com）与国际服（www.pathofexile.com）。 */
export const TRADE_REALMS = ["cn", "intl", "tw"] as const;
export const TradeRealmSchema = z.enum(TRADE_REALMS);
export type TradeRealm = z.infer<typeof TradeRealmSchema>;
export const DEFAULT_TRADE_REALM: TradeRealm = "cn";
export const DEFAULT_CN_TRADE_LEAGUE = "瓦尔克拉斯征服者";
export const CN_STANDARD_TRADE_LEAGUE = "永久";
export const DEFAULT_TRADE_AFFIX_MIN_PERCENT = 80;
export const CN_TRADE_WEB_ROOT = "https://poe.game.qq.com/trade2";
export const CN_TRADE_LOGIN_URL = `${CN_TRADE_WEB_ROOT}/search/poe2`;

const CnTradeLeagueSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((league) => league !== "." && league !== ".." && !/[\\/]/.test(league), "无效的联赛名")
  .transform((league) => (league === "标准" ? CN_STANDARD_TRADE_LEAGUE : league))
  .default(DEFAULT_CN_TRADE_LEAGUE);

const TradeModLinesSchema = z.array(z.string().trim().min(1).max(500)).max(64);
const TradeItemAffixesSchema = z.object({
  implicitMods: TradeModLinesSchema.optional(),
  explicitMods: TradeModLinesSchema.optional(),
  enchantMods: TradeModLinesSchema.optional(),
  runeMods: TradeModLinesSchema.optional(),
  mods: TradeModLinesSchema.optional(),
});

export const TradeItemLinkInputSchema = z.object({
  league: CnTradeLeagueSchema,
  kind: z.enum(["equipment", "jewel"]).default("equipment"),
  name: z.string().trim().max(160).optional(),
  baseType: z.string().trim().max(160).nullish(),
  rarity: ItemRaritySchema.default("unknown"),
  affixes: TradeItemAffixesSchema.optional(),
  affixMinPercent: z.number().int().min(0).max(100).default(DEFAULT_TRADE_AFFIX_MIN_PERCENT),
});
export type TradeItemLinkInput = z.infer<typeof TradeItemLinkInputSchema>;

const TradeItemStatFiltersSchema = z.array(
  z.object({
    id: z.string().regex(/^(?:(implicit|explicit|enchant|rune)\.stat_\d+|skill\.[a-z0-9_]+)$/),
    value: z.object({
      min: z.number().finite().optional(),
      max: z.number().finite().optional(),
    }),
    disabled: z.boolean(),
  }),
);

export const TradeItemLinkQuerySchema = z.object({
  status: z.object({ option: z.literal("securable") }),
  name: z.string().min(1).optional(),
  type: z.string().min(1).optional(),
  stats: z.array(
    z.discriminatedUnion("type", [
      z.object({ type: z.literal("and"), filters: TradeItemStatFiltersSchema }),
      z.object({
        type: z.literal("count"),
        value: z.object({ min: z.number().int().positive() }),
        filters: TradeItemStatFiltersSchema,
      }),
    ]),
  ),
  filters: z
    .object({
      type_filters: z.object({
        filters: z.object({
          category: z.object({ option: z.literal("jewel") }).optional(),
          rarity: z.object({ option: z.enum(["normal", "magic", "rare", "unique"]) }).optional(),
        }),
      }),
    })
    .optional(),
});
export type TradeItemLinkQuery = z.infer<typeof TradeItemLinkQuerySchema>;

export const TradeItemLinkOutputSchema = z.object({
  realm: z.literal("cn"),
  league: z.string().min(1),
  query: TradeItemLinkQuerySchema,
  webUrl: z.string().url(),
  listingWebUrl: z.string().url().optional(),
  similarWebUrl: z.string().url().optional(),
  baseWebUrl: z.string().url().optional(),
});
export type TradeItemLinkOutput = z.infer<typeof TradeItemLinkOutputSchema>;

/** 官方市集 Weighted Sum Query 的最小结构化表达。 */
export const TradeQuerySchema = z.object({
  status: z.object({ option: z.literal("securable") }),
  stats: z.array(
    z.object({
      type: z.literal("weight"),
      filters: z.array(
        z.object({
          id: z.string().min(1),
          value: z.object({ weight: z.number() }),
          disabled: z.boolean().optional(),
        }),
      ),
    }),
  ),
  filters: z
    .object({
      type_filters: z
        .object({ filters: z.object({ category: z.object({ option: z.string() }) }) })
        .optional(),
      trade_filters: z
        .object({
          filters: z
            .object({
              price: z
                .object({ max: z.number().positive(), option: z.literal("divine") })
                .optional(),
            })
            .optional(),
        })
        .optional(),
    })
    .optional(),
});
export type TradeQuery = z.infer<typeof TradeQuerySchema>;

export const TradeWeightUsedSchema = z.object({
  stat: z.string().min(1),
  statId: z.string().min(1),
  label: z.string().min(1),
  weightPerUnit: z.number(),
  gainPct: z.number(),
  strategyBonusPct: z.number().nonnegative().optional(),
});
export type TradeWeightUsed = z.infer<typeof TradeWeightUsedSchema>;

export const TradeRateLimitRuleStateSchema = z.object({
  maxHits: z.number().int().positive(),
  windowSeconds: z.number().int().positive(),
  penaltySeconds: z.number().int().nonnegative(),
  hitsInWindow: z.number().int().nonnegative(),
  waitMs: z.number().int().nonnegative(),
});
export type TradeRateLimitRuleState = z.infer<typeof TradeRateLimitRuleStateSchema>;

/** 真实市集限流状态快照（供 system_status 与检索结果回传）。 */
export const TradeRateLimitStateSchema = z.object({
  policy: z.string().nullable(),
  rules: z.array(TradeRateLimitRuleStateSchema),
  retryAfterMs: z.number().int().nonnegative(),
  updatedAt: z.string().nullable(),
});
export type TradeRateLimitState = z.infer<typeof TradeRateLimitStateSchema>;

// ---------------------------------------------------------------------------
// trade_build_weighted_query
// ---------------------------------------------------------------------------
export const TradeBuildWeightedQueryInputSchema = z.object({
  buildId: z.string().min(1),
  slot: z.string().min(1),
  league: CnTradeLeagueSchema,
  realm: TradeRealmSchema.default(DEFAULT_TRADE_REALM),
  maxPriceDiv: z.number().positive().optional(),
  topN: z.number().int().min(1).max(12).default(6),
  /** 手动覆盖某个属性对应的官方 statId（默认查内置映射表）。 */
  statIdOverrides: z.record(z.string()).optional(),
});
export type TradeBuildWeightedQueryInput = z.infer<typeof TradeBuildWeightedQueryInputSchema>;

export const TradeBuildWeightedQueryOutputSchema = z.object({
  buildId: z.string().min(1),
  slot: z.string().min(1),
  realm: TradeRealmSchema,
  league: z.string().min(1),
  query: TradeQuerySchema,
  weights: z.array(TradeWeightUsedSchema),
  /** 官方搜索成功时返回的 queryId；未授权/限流降级时为 null。 */
  searchId: z.string().nullable(),
  complexity: z.number().int().nullable(),
  total: z.number().int().nullable(),
  /** 可直接在浏览器打开的市集链接（无 searchId 时为联赛检索页）。 */
  webUrl: z.string().min(1),
  degraded: z.boolean(),
});
export type TradeBuildWeightedQueryOutput = z.infer<typeof TradeBuildWeightedQueryOutputSchema>;

// ---------------------------------------------------------------------------
// trade_search_and_rank
// ---------------------------------------------------------------------------
export const CurrencyRatesSchema = z.object({
  exaltedPerDivine: z.number().positive().optional(),
  chaosPerDivine: z.number().positive().optional(),
});
export type CurrencyRates = z.infer<typeof CurrencyRatesSchema>;
export const TradeSearchAndRankInputSchema = z.object({
  currencyRates: CurrencyRatesSchema.optional(),
  buildId: z.string().min(1),
  slot: z.string().min(1),
  league: CnTradeLeagueSchema,
  realm: TradeRealmSchema.default(DEFAULT_TRADE_REALM),
  maxPriceDiv: z.number().positive().optional(),
  limit: z.number().int().min(1).max(30).default(10),
  preset: z.enum(["mapping", "pinnacle_boss"]).default("mapping"),
  topN: z.number().int().min(1).max(12).default(6),
  statIdOverrides: z.record(z.string()).optional(),
});
export type TradeSearchAndRankInput = z.infer<typeof TradeSearchAndRankInputSchema>;

export const TradePriceSchema = z.object({
  amount: z.number().nonnegative(),
  currency: z.string().min(1),
});
export type TradePrice = z.infer<typeof TradePriceSchema>;

export const TradeRankedCandidateSchema = z.object({
  id: z.string().min(1),
  name: z.string().nullable(),
  baseType: z.string().nullable(),
  rarity: z.string().nullable(),
  price: TradePriceSchema.nullable(),
  priceDiv: z.number().nonnegative().nullable().optional(),
  sellerOnline: z.boolean(),
  dpsDeltaPct: z.number().nullable(),
  ehpDeltaPct: z.number().nullable(),
  spiritDelta: z.number().nullable(),
  resistDeltaFire: z.number().nullable(),
  resistDeltaChaos: z.number().nullable(),
  requirementBroken: z.boolean(),
  score: z.number().nullable(),
  webUrl: z.string().min(1),
  engineWarnings: z.array(z.string()),
});
export type TradeRankedCandidate = z.infer<typeof TradeRankedCandidateSchema>;

export const TradeSearchAndRankOutputSchema = z.object({
  buildId: z.string().min(1),
  slot: z.string().min(1),
  realm: TradeRealmSchema,
  league: z.string().min(1),
  query: TradeQuerySchema,
  weights: z.array(TradeWeightUsedSchema),
  searchId: z.string().nullable(),
  total: z.number().int().nullable(),
  fetchedCount: z.number().int().nonnegative(),
  ranked: z.array(TradeRankedCandidateSchema),
  webUrl: z.string().min(1),
  degraded: z.boolean(),
  rateLimit: TradeRateLimitStateSchema.nullable(),
});
export type TradeSearchAndRankOutput = z.infer<typeof TradeSearchAndRankOutputSchema>;

// ---------------------------------------------------------------------------
// trade auth (local POESESSID management, never returns raw token)
// ---------------------------------------------------------------------------
export const TradeAuthSourceSchema = z.enum(["saved", "env", "none"]);
export type TradeAuthSource = z.infer<typeof TradeAuthSourceSchema>;

export const TradeAuthStatusOutputSchema = z.object({
  realm: TradeRealmSchema,
  configured: z.boolean(),
  hasToken: z.boolean().optional(),
  source: TradeAuthSourceSchema,
  maskedHint: z.string().nullable(),
  loginUrl: z.string().url(),
});
export type TradeAuthStatusOutput = z.infer<typeof TradeAuthStatusOutputSchema>;

export const TradeAuthUpdateInputSchema = z
  .object({
    poeSessionId: z.string().trim().min(1).max(16384).optional(),
    cookieInput: z.string().trim().min(1).max(16384).optional(),
  })
  .refine(
    (input) => Boolean(input.poeSessionId || input.cookieInput),
    "请提供 poeSessionId 或 cookieInput",
  );
export type TradeAuthUpdateInput = z.infer<typeof TradeAuthUpdateInputSchema>;

// ---------------------------------------------------------------------------
// trade_lookup_stats
// ---------------------------------------------------------------------------
export const TradeLookupStatsInputSchema = z.object({
  query: z.string().trim().min(1).max(120),
  group: z.string().trim().min(1).max(32).optional(),
  slot: z.string().trim().min(1).max(48).optional(),
  limit: z.number().int().min(1).max(50).default(15),
});
export type TradeLookupStatsInput = z.infer<typeof TradeLookupStatsInputSchema>;

export const TradeStatCatalogEntrySchema = z.object({
  statId: z.string().min(1),
  group: z.string().min(1),
  text: z.string().min(1),
  enText: z.string().nullable().optional(),
  isLocal: z.boolean(),
  recommendedGroupType: z.string().min(1),
});
export type TradeStatCatalogEntry = z.infer<typeof TradeStatCatalogEntrySchema>;

export const TradeLookupStatsOutputSchema = z.object({
  query: z.string().min(1),
  totalMatched: z.number().int().nonnegative(),
  entries: z.array(TradeStatCatalogEntrySchema),
  source: z.string().min(1),
});
export type TradeLookupStatsOutput = z.infer<typeof TradeLookupStatsOutputSchema>;

// ---------------------------------------------------------------------------
// trade_search_items
// ---------------------------------------------------------------------------
export const TradePriceCurrencySchema = z.enum([
  "exalted",
  "chaos",
  "divine",
  "exalted_equivalent",
]);
export type TradePriceCurrency = z.infer<typeof TradePriceCurrencySchema>;

export const TradeSearchSortSchema = z.enum(["price_asc", "price_desc", "weight_desc"]);
export type TradeSearchSort = z.infer<typeof TradeSearchSortSchema>;

export const TradeStatGroupTypeSchema = z.enum(["and", "count", "weight", "not"]);
export type TradeStatGroupType = z.infer<typeof TradeStatGroupTypeSchema>;

export const TradeStatFilterInputSchema = z.object({
  statId: z.string().trim().min(1).optional(),
  query: z.string().trim().min(1).optional(),
  group: z.string().trim().min(1).optional(),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  weight: z.number().finite().optional(),
  disabled: z.boolean().optional(),
});
export type TradeStatFilterInput = z.infer<typeof TradeStatFilterInputSchema>;

export const TradeStatGroupInputSchema = z.object({
  type: TradeStatGroupTypeSchema.default("and"),
  min: z.number().int().positive().optional(),
  minWeight: z.number().finite().optional(),
  filters: z.array(TradeStatFilterInputSchema).default([]),
});
export type TradeStatGroupInput = z.infer<typeof TradeStatGroupInputSchema>;

export const TradeSearchItemsInputSchema = z.object({
  league: CnTradeLeagueSchema,
  realm: TradeRealmSchema.default(DEFAULT_TRADE_REALM),
  slot: z.string().trim().min(1).optional(),
  category: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1).optional(),
  baseType: z.string().trim().min(1).optional(),
  rarity: z.string().trim().min(1).optional(),
  minIlvl: z.number().int().positive().optional(),
  maxLevel: z.number().int().positive().optional(),
  corrupted: z.boolean().optional(),
  minSockets: z.number().int().nonnegative().optional(),
  maxPrice: z.number().positive().optional(),
  priceCurrency: TradePriceCurrencySchema.default("exalted"),
  statGroups: z.array(TradeStatGroupInputSchema).default([]),
  sort: TradeSearchSortSchema.default("price_asc"),
  limit: z.number().int().min(1).max(30).default(10),
  simulateWithBuildId: z.string().trim().min(1).optional(),
  simulateSlot: z.string().trim().min(1).optional(),
  preset: SimPresetSchema.default("mapping"),
  buildDirectLinks: z.boolean().default(true),
  verifyDirectLinks: z.boolean().default(false),
});
export type TradeSearchItemsInput = z.infer<typeof TradeSearchItemsInputSchema>;

export const TradeSellerInfoSchema = z.object({
  accountName: z.string().nullable().optional(),
  characterName: z.string().nullable().optional(),
  online: z.boolean(),
});
export type TradeSellerInfo = z.infer<typeof TradeSellerInfoSchema>;

export const TradeCandidateSimDiffSchema = z.object({
  slot: z.string().min(1),
  dpsDeltaPct: z.number().nullable(),
  ehpDeltaPct: z.number().nullable(),
  lifeDelta: z.number().nullable(),
  energyShieldDelta: z.number().nullable(),
  manaDelta: z.number().nullable(),
  spiritDelta: z.number().nullable(),
  resistDelta: ResistDeltaSchema,
  requirementBroken: z.boolean(),
  engineWarnings: z.array(z.string()),
});
export type TradeCandidateSimDiff = z.infer<typeof TradeCandidateSimDiffSchema>;

export const TradeSearchCandidateSchema = z.object({
  id: z.string().min(1),
  name: z.string().nullable(),
  baseType: z.string().nullable(),
  rarity: ItemRaritySchema,
  itemLevel: z.number().int().nullable(),
  corrupted: z.boolean(),
  icon: z.string().nullable().optional(),
  price: TradePriceSchema.nullable(),
  seller: TradeSellerInfoSchema,
  implicitMods: z.array(z.string()),
  explicitMods: z.array(z.string()),
  fracturedMods: z.array(z.string()),
  desecratedMods: z.array(z.string()),
  runeMods: z.array(z.string()),
  enchantMods: z.array(z.string()),
  directUrl: z.string().min(1),
  verifiedDirect: z.boolean().nullable().optional(),
  gearItem: GearSlotSchema,
  simDiff: TradeCandidateSimDiffSchema.nullable().optional(),
});
export type TradeSearchCandidate = z.infer<typeof TradeSearchCandidateSchema>;

export const TradeResolvedStatFilterSchema = z.object({
  query: z.string().nullable().optional(),
  statId: z.string().min(1),
  text: z.string().min(1),
});
export type TradeResolvedStatFilter = z.infer<typeof TradeResolvedStatFilterSchema>;

export const TradeSearchItemsOutputSchema = z.object({
  realm: TradeRealmSchema,
  league: z.string().min(1),
  query: z.record(z.unknown()),
  sort: z.record(z.unknown()),
  resolvedStats: z.array(TradeResolvedStatFilterSchema),
  searchId: z.string().nullable(),
  total: z.number().int().nullable(),
  fetchedCount: z.number().int().nonnegative(),
  webUrl: z.string().min(1),
  degraded: z.boolean(),
  candidates: z.array(TradeSearchCandidateSchema),
  rateLimit: TradeRateLimitStateSchema.nullable(),
});
export type TradeSearchItemsOutput = z.infer<typeof TradeSearchItemsOutputSchema>;
