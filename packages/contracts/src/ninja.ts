import { z } from "zod";

export const NinjaImportHarInputSchema = z.object({
  filePath: z.string().min(1),
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(100).default(20),
});
export type NinjaImportHarInput = z.infer<typeof NinjaImportHarInputSchema>;

export const NinjaImportHttpSchema = z
  .object({
    filePath: z.string().min(1).optional(),
    harText: z.string().min(1).optional(),
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(100).default(20),
  })
  .refine((val) => val.filePath !== undefined || val.harText !== undefined, {
    message: "必须提供 filePath 或 harText",
  });
export type NinjaImportHttpInput = z.infer<typeof NinjaImportHttpSchema>;

export const NinjaHarCharacterEntrySchema = z.object({
  characterId: z.string().min(1),
  name: z.string().nullable(),
  account: z.string().nullable(),
  league: z.string().nullable(),
  className: z.string().nullable(),
  level: z.number().int().nullable(),
  dps: z.number().nullable(),
  hasPobExport: z.boolean(),
});
export type NinjaHarCharacterEntry = z.infer<typeof NinjaHarCharacterEntrySchema>;

export const NinjaImportHarOutputSchema = z.object({
  searchIds: z.array(z.string()),
  totalCharacters: z.number().int().nonnegative(),
  offset: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  characters: z.array(NinjaHarCharacterEntrySchema),
});
export type NinjaImportHarOutput = z.infer<typeof NinjaImportHarOutputSchema>;

export const NinjaMetaSectionSchema = z.enum(["summary", "classes", "skills", "items", "keystones"]);
export type NinjaMetaSection = z.infer<typeof NinjaMetaSectionSchema>;

export const NinjaAnalyzeMetaInputSchema = z.object({
  filePath: z.string().min(1),
  searchId: z.string().min(1).optional(),
  section: NinjaMetaSectionSchema.default("summary"),
  topN: z.number().int().min(1).max(100).default(20),
  offset: z.number().int().min(0).default(0),
});
export type NinjaAnalyzeMetaInput = z.infer<typeof NinjaAnalyzeMetaInputSchema>;

export const NinjaAnalyzeHttpSchema = z
  .object({
    filePath: z.string().min(1).optional(),
    harText: z.string().min(1).optional(),
    searchId: z.string().min(1).optional(),
    section: NinjaMetaSectionSchema.default("summary"),
    topN: z.number().int().min(1).max(100).default(20),
    offset: z.number().int().min(0).default(0),
  })
  .refine((val) => val.filePath !== undefined || val.harText !== undefined, {
    message: "必须提供 filePath 或 harText",
  });
export type NinjaAnalyzeHttpInput = z.infer<typeof NinjaAnalyzeHttpSchema>;

export const NinjaMetaBucketSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  count: z.number().int().nonnegative(),
  sharePct: z.number().nonnegative(),
});
export type NinjaMetaBucket = z.infer<typeof NinjaMetaBucketSchema>;

export const NinjaAnalyzeMetaOutputSchema = z.object({
  searchId: z.string().nullable(),
  section: NinjaMetaSectionSchema,
  totalFiltered: z.number().int().nonnegative(),
  sampleCount: z.number().int().nonnegative(),
  dpsSampleCount: z.number().int().nonnegative(),
  offset: z.number().int().nonnegative(),
  topN: z.number().int().positive(),
  entries: z.array(NinjaMetaBucketSchema),
});
export type NinjaAnalyzeMetaOutput = z.infer<typeof NinjaAnalyzeMetaOutputSchema>;
