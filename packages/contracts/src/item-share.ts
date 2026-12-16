import { z } from "zod";
import { GearSlotSchema } from "./models.js";
import { TradeItemLinkInputSchema, TradeItemLinkOutputSchema } from "./trade.js";

export const ITEM_SHARE_PREFIX = "POE2I1-";
export const ITEM_SHARE_MAX_CODE_LENGTH = 48_000;

export const ItemShareSnapshotSchema = z.object({
  kind: z.enum(["equipment", "jewel"]),
  gear: GearSlotSchema,
});
export type ItemShareSnapshot = z.infer<typeof ItemShareSnapshotSchema>;

const ItemShareCodeSchema = z.string().trim().min(1).max(ITEM_SHARE_MAX_CODE_LENGTH);

export const ItemShareInputSchema = z.object({
  item: ItemShareSnapshotSchema.optional(),
  code: ItemShareCodeSchema.optional(),
  league: TradeItemLinkInputSchema.shape.league.optional(),
  affixMinPercent: TradeItemLinkInputSchema.shape.affixMinPercent.optional(),
});
export type ItemShareInput = z.infer<typeof ItemShareInputSchema>;

export const ItemShareOutputSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("encoded"), code: ItemShareCodeSchema }),
  z.object({
    action: z.literal("decoded"),
    item: ItemShareSnapshotSchema,
    market: TradeItemLinkOutputSchema.optional(),
  }),
]);
export type ItemShareOutput = z.infer<typeof ItemShareOutputSchema>;
