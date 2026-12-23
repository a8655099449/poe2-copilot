import { z } from "zod";
import { GearSlotSchema } from "./models.js";
import { SimCalcStatsOutputSchema, SimPresetSchema, TreeNodeIdSchema } from "./sim.js";

export const PLAN_ITEM_STATUSES = ["pending", "pre_bought", "bought"] as const;
export const PlanItemStatusSchema = z.enum(PLAN_ITEM_STATUSES);
export type PlanItemStatus = z.infer<typeof PlanItemStatusSchema>;

export const PlanBackupOptionSchema = z.object({
  title: z.string().trim().min(1).max(200),
  priceLabel: z.string().trim().min(1).max(80).nullable().optional(),
  seller: z.string().trim().min(1).max(120).nullable().optional(),
  tradeUrl: z.string().url().nullable().optional(),
  note: z.string().trim().min(1).max(400).nullable().optional(),
});
export type PlanBackupOption = z.infer<typeof PlanBackupOptionSchema>;

export const PlanSlotChangeSchema = z.object({
  slot: z.string().min(1),
  newItem: GearSlotSchema,
  replacedItem: GearSlotSchema.nullable().optional(),
  priceLabel: z.string().nullable().optional(),
  seller: z.string().nullable().optional(),
  tradeUrl: z.string().nullable().optional(),
  tierNote: z.string().nullable().optional(),
  status: PlanItemStatusSchema.default("pending"),
  backups: z.array(PlanBackupOptionSchema).default([]),
});
export type PlanSlotChange = z.infer<typeof PlanSlotChangeSchema>;

export const UpgradePlanSchema = z.object({
  planId: z.string().min(1),
  buildId: z.string().min(1),
  title: z.string().min(1),
  summary: z.string().nullable().optional(),
  budgetLabel: z.string().nullable().optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  slotChanges: z.array(PlanSlotChangeSchema),
  treeNodesOverride: z.array(TreeNodeIdSchema).nullable().optional(),
  anointRecommendation: z.string().nullable().optional(),
  notes: z.array(z.string()).default([]),
  beforeStats: SimCalcStatsOutputSchema.nullable().optional(),
  afterStats: SimCalcStatsOutputSchema.nullable().optional(),
});
export type UpgradePlan = z.infer<typeof UpgradePlanSchema>;

export const PlanSummarySchema = z.object({
  planId: z.string().min(1),
  buildId: z.string().min(1),
  title: z.string().min(1),
  summary: z.string().nullable().optional(),
  budgetLabel: z.string().nullable().optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  slotCount: z.number().int().nonnegative(),
  boughtCount: z.number().int().nonnegative(),
  dpsBefore: z.number().nullable().optional(),
  dpsAfter: z.number().nullable().optional(),
  ehpBefore: z.number().nullable().optional(),
  ehpAfter: z.number().nullable().optional(),
});
export type PlanSummary = z.infer<typeof PlanSummarySchema>;

export const PlanSlotChangeInputSchema = z.object({
  slot: z.string().trim().min(1),
  newItem: GearSlotSchema,
  replacedItem: GearSlotSchema.nullable().optional(),
  priceLabel: z.string().trim().min(1).nullable().optional(),
  seller: z.string().trim().min(1).nullable().optional(),
  tradeUrl: z.string().trim().min(1).nullable().optional(),
  tierNote: z.string().trim().min(1).nullable().optional(),
  status: PlanItemStatusSchema.optional(),
  backups: z.array(PlanBackupOptionSchema).optional(),
});
export type PlanSlotChangeInput = z.infer<typeof PlanSlotChangeInputSchema>;

export const PlanCreateInputSchema = z.object({
  planId: z.string().trim().min(1).optional(),
  buildId: z.string().trim().min(1),
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().max(1000).optional(),
  budgetLabel: z.string().trim().max(120).optional(),
  slotChanges: z.array(PlanSlotChangeInputSchema).max(32),
  treeNodesOverride: z.array(TreeNodeIdSchema).max(600).optional(),
  anointRecommendation: z.string().trim().max(160).optional(),
  notes: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
  preset: SimPresetSchema.optional(),
});
export type PlanCreateInput = z.infer<typeof PlanCreateInputSchema>;

export const PlanCreateOutputSchema = z.object({
  plan: UpgradePlanSchema,
});
export type PlanCreateOutput = z.infer<typeof PlanCreateOutputSchema>;

export const PlanListInputSchema = z.object({
  buildId: z.string().trim().min(1).optional(),
});
export type PlanListInput = z.infer<typeof PlanListInputSchema>;

export const PlanListOutputSchema = z.object({
  plans: z.array(PlanSummarySchema),
});
export type PlanListOutput = z.infer<typeof PlanListOutputSchema>;

export const PlanGetInputSchema = z.object({
  planId: z.string().trim().min(1),
});
export type PlanGetInput = z.infer<typeof PlanGetInputSchema>;

export const PlanGetOutputSchema = z.object({
  plan: UpgradePlanSchema,
});
export type PlanGetOutput = z.infer<typeof PlanGetOutputSchema>;

export const PlanUpdateItemStateInputSchema = z.object({
  planId: z.string().trim().min(1),
  slot: z.string().trim().min(1),
  status: PlanItemStatusSchema,
});
export type PlanUpdateItemStateInput = z.infer<typeof PlanUpdateItemStateInputSchema>;

export const PlanUpdateItemStateOutputSchema = z.object({
  plan: UpgradePlanSchema,
});
export type PlanUpdateItemStateOutput = z.infer<typeof PlanUpdateItemStateOutputSchema>;

export const PlanApplyToBuildInputSchema = z.object({
  planId: z.string().trim().min(1),
  onlyBought: z.boolean().optional(),
});
export type PlanApplyToBuildInput = z.infer<typeof PlanApplyToBuildInputSchema>;

export const PlanApplyToBuildOutputSchema = z.object({
  planId: z.string().min(1),
  buildId: z.string().min(1),
  appliedSlots: z.array(z.string()),
  movedToBackpack: z.number().int().nonnegative(),
});
export type PlanApplyToBuildOutput = z.infer<typeof PlanApplyToBuildOutputSchema>;

export const PlanDeleteInputSchema = z.object({
  planId: z.string().trim().min(1),
});
export type PlanDeleteInput = z.infer<typeof PlanDeleteInputSchema>;

export const PlanDeleteOutputSchema = z.object({
  planId: z.string().min(1),
  deleted: z.boolean(),
});
export type PlanDeleteOutput = z.infer<typeof PlanDeleteOutputSchema>;

export const PlanExportHtmlInputSchema = z
  .object({
    planId: z.string().trim().min(1).optional(),
    buildId: z.string().trim().min(1).optional(),
    outputPath: z.string().trim().min(1).optional(),
    embedTree: z.boolean().optional(),
  })
  .refine((v) => Boolean(v.planId || v.buildId), "请提供 planId 或 buildId");
export type PlanExportHtmlInput = z.infer<typeof PlanExportHtmlInputSchema>;

export const PlanExportHtmlOutputSchema = z.object({
  planId: z.string().nullable().optional(),
  buildId: z.string().min(1),
  title: z.string().min(1),
  filePath: z.string().min(1),
  fileName: z.string().min(1),
  bytes: z.number().int().nonnegative(),
  previewUrl: z.string().nullable().optional(),
});
export type PlanExportHtmlOutput = z.infer<typeof PlanExportHtmlOutputSchema>;
