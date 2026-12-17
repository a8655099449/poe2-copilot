import { z } from "zod";

const count = z.number().int().nonnegative();
const id = z.number().int().nonnegative();
export const NinjaCharacterIdSchema = z.string().regex(/^character_[1-9]\d*$/);
const searchId = z.string().regex(/^search_[1-9]\d*$/);
const file = z.string().trim().min(1).max(4096);
const page = { offset: count.optional(), limit: z.number().int().min(1).max(50).optional() };
export const NinjaImportHarInputSchema = z.object({ filePath: file, ...page }).strict();
export const NinjaGroups = [
  "skills",
  "keypassives",
  "items",
  "weaponmode",
  "allskills",
  "spiritgems",
  "traits",
  "anointed",
  "class",
] as const;
export const NinjaAnalyzeMetaInputSchema = z
  .object({
    filePath: file,
    searchId,
    section: z
      .enum([
        "summary",
        "rows",
        "combinations",
        "dpsSkills",
        "damageTypes",
        "rowSkills",
        "rowPassives",
        ...NinjaGroups,
      ])
      .optional(),
    topN: z.number().int().min(1).max(50).optional(),
    offset: count.optional(),
  })
  .strict();
const range = z.object({ min: count, median: z.number().nonnegative(), max: count }).nullable();
const summary = z.object({
  searchId,
  overview: z.string().nullable(),
  className: z.string().nullable(),
  matched: count,
  rows: count,
  dpsReported: count,
  dpsMissing: count,
  level: range,
  life: range,
  energyShield: range,
  columnCount: count,
});
export const NinjaImportHarOutputSchema = z.object({
  searchCount: count,
  characterCount: count,
  skipped: count,
  searches: z.array(summary),
  characters: z.array(
    z.object({
      characterId: NinjaCharacterIdSchema,
      className: z.string().nullable(),
      level: count.nullable(),
      mainSkill: z.string().nullable(),
      links: z.array(z.object({ searchId, row: count })),
    }),
  ),
});
const frequency = z.object({
  id: z.union([id, z.string()]),
  name: z.string().nullable(),
  nameSource: z.enum(["dictionary", "detail", "category"]).nullable(),
  count,
  percent: z.number().nullable(),
});
const group = z.object({
  scope: z.enum(["matches", "rows", "reportedDps"]),
  denominator: count,
  total: count,
  entries: z.array(frequency),
});
export const NinjaRowStats = [
  "rate",
  "critchance",
  "critmulti",
  "hitchance",
  "projectiles",
  "forks",
  "chains",
  "splits",
  "pierces",
  "aoeradius",
  "duration",
] as const;
const row = z.object({
  stats: z.record(z.enum(NinjaRowStats), z.string()),
  dpsMode: id.nullable(),
  row: count,
  characterId: NinjaCharacterIdSchema.nullable(),
  classId: id,
  level: count,
  life: count,
  energyShield: count,
  skills: z.array(id),
  keypassives: z.array(id),
  dps: z.string().nullable(),
  ehp: z.string().nullable(),
  dpsSkill: id.nullable(),
  damageShare: z
    .object({ physical: count, lightning: count, cold: count, fire: count, chaos: count })
    .nullable(),
});
export const NinjaAnalyzeMetaOutputSchema = z.object({
  search: summary,
  groups: z.record(group),
  rows: z.array(row),
  dictionaryVersions: z.record(z.string()),
});
// 本地渲染端没有文件系统路径，HTTP 允许直接提交已选文件。MCP 仅暴露路径入参。
const text = {
  harText: z
    .string()
    .min(1)
    .max(64 * 1024 * 1024),
};
export const NinjaImportHttpSchema = NinjaImportHarInputSchema.or(
  NinjaImportHarInputSchema.omit({ filePath: true }).extend(text),
);
export const NinjaAnalyzeHttpSchema = NinjaAnalyzeMetaInputSchema.or(
  NinjaAnalyzeMetaInputSchema.omit({ filePath: true }).extend(text),
);
export type NinjaImportHarInput = z.infer<typeof NinjaImportHttpSchema>;
export type NinjaImportHarOutput = z.infer<typeof NinjaImportHarOutputSchema>;
export type NinjaAnalyzeMetaInput = z.infer<typeof NinjaAnalyzeHttpSchema>;
export type NinjaAnalyzeMetaOutput = z.infer<typeof NinjaAnalyzeMetaOutputSchema>;
