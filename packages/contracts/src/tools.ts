import { z } from "zod";
import {
  BuildSourceTypeSchema,
  BuildSummarySchema,
  DEFAULT_REALM,
  GearSlotSchema,
  OfficialPanelSchema,
  ParsedItemSchema,
  RealmSchema,
  SkillGroupSchema,
  SpiritSummarySchema,
  TreeSummarySchema,
} from "./models.js";
import { DefensePanelSchema, VulnerabilitySchema } from "./sim.js";

const RealmInputSchema = RealmSchema.default(DEFAULT_REALM);

// ---------------------------------------------------------------------------
// system_status
// ---------------------------------------------------------------------------
export const SystemStatusInputSchema = z.object({
  realm: RealmInputSchema.optional(),
});
export type SystemStatusInput = z.infer<typeof SystemStatusInputSchema>;

export const SystemStatusOutputSchema = z.object({
  realm: RealmSchema,
  pobEngineReady: z.boolean(),
  pobVersion: z.string().nullable(),
  activeBuildId: z.string().nullable(),
  buildCount: z.number().int().nonnegative(),
  watcherCount: z.number().int().nonnegative(),
  tradeRateLimitState: z.null(),
  clipboard: z.object({
    platform: z.string(),
    provider: z.string().nullable(),
    available: z.boolean(),
  }),
  dataDir: z.string(),
});
export type SystemStatusOutput = z.infer<typeof SystemStatusOutputSchema>;

// ---------------------------------------------------------------------------
// build_import
// ---------------------------------------------------------------------------
export const BuildImportInputSchema = z.object({
  sourceType: BuildSourceTypeSchema,
  payload: z.string().min(1),
  alias: z.string().min(1).optional(),
  realm: RealmInputSchema.optional(),
});
export type BuildImportInput = z.infer<typeof BuildImportInputSchema>;

export const BuildImportOutputSchema = z.object({
  build: BuildSummarySchema,
  characterSummary: BuildSummarySchema,
  gearCount: z.number().int().nonnegative(),
  skillGroupCount: z.number().int().nonnegative(),
});
export type BuildImportOutput = z.infer<typeof BuildImportOutputSchema>;

// ---------------------------------------------------------------------------
// build_list
// ---------------------------------------------------------------------------
export const BuildListInputSchema = z.object({});
export type BuildListInput = z.infer<typeof BuildListInputSchema>;

export const BuildListOutputSchema = z.object({
  activeBuildId: z.string().nullable(),
  totalCount: z.number().int().nonnegative(),
  builds: z.array(BuildSummarySchema),
});
export type BuildListOutput = z.infer<typeof BuildListOutputSchema>;

// ---------------------------------------------------------------------------
// build_inspect
// ---------------------------------------------------------------------------
export const BUILD_INSPECT_SECTIONS = [
  "summary",
  "gear",
  "skills",
  "defense",
  "spirit",
  "tree",
] as const;
export const BuildInspectSectionSchema = z.enum(BUILD_INSPECT_SECTIONS);
export type BuildInspectSection = z.infer<typeof BuildInspectSectionSchema>;

export const BuildInspectInputSchema = z.object({
  buildId: z.string().min(1),
  section: BuildInspectSectionSchema.default("summary"),
  slot: z.string().min(1).optional(),
});
export type BuildInspectInput = z.infer<typeof BuildInspectInputSchema>;

export const BuildInspectOutputSchema = z.object({
  buildId: z.string().min(1),
  section: BuildInspectSectionSchema,
  summary: BuildSummarySchema.optional(),
  gear: z.array(GearSlotSchema).optional(),
  skills: z.array(SkillGroupSchema).optional(),
  tree: TreeSummarySchema.optional(),
  spirit: SpiritSummarySchema.optional(),
  defense: DefensePanelSchema.optional(),
  /** 仅 WeGame 快照构筑携带的官方面板（meta.source 固定 local_store）。 */
  officialPanel: OfficialPanelSchema.optional(),
  /** 官方面板静态体检结论（仅 sourceType=wegame_* 且 section=defense 时返回）。 */
  vulnerabilities: z.array(VulnerabilitySchema).optional(),
});
export type BuildInspectOutput = z.infer<typeof BuildInspectOutputSchema>;

// ---------------------------------------------------------------------------
// clipboard_parse_text
// ---------------------------------------------------------------------------
export const ClipboardParseTextInputSchema = z.object({
  rawText: z.string().min(1),
  realm: RealmInputSchema.optional(),
});
export type ClipboardParseTextInput = z.infer<typeof ClipboardParseTextInputSchema>;

export const ClipboardParseTextOutputSchema = z.object({
  item: ParsedItemSchema,
  rawLength: z.number().int().nonnegative(),
});
export type ClipboardParseTextOutput = z.infer<typeof ClipboardParseTextOutputSchema>;

// ---------------------------------------------------------------------------
// clipboard_read_latest
// ---------------------------------------------------------------------------
export const ClipboardReadLatestInputSchema = z.object({
  autoParse: z.boolean().default(true),
  maxRawChars: z.number().int().min(100).max(20000).default(4000),
});
export type ClipboardReadLatestInput = z.infer<typeof ClipboardReadLatestInputSchema>;

export const ClipboardReadLatestOutputSchema = z.object({
  parsed: z.boolean(),
  rawLength: z.number().int().nonnegative(),
  item: ParsedItemSchema.nullable(),
  rawText: z.string().nullable(),
});
export type ClipboardReadLatestOutput = z.infer<typeof ClipboardReadLatestOutputSchema>;

// ---------------------------------------------------------------------------
// clipboard_watch（仅 apps/daemon 的本地 HTTP 接口使用，不是 MCP/CLI 工具）
// ---------------------------------------------------------------------------
export const CLIPBOARD_WATCH_MIN_INTERVAL_MS = 800;

export const ClipboardWatchInputSchema = z.object({
  enabled: z.boolean(),
  intervalMs: z.number().int().min(CLIPBOARD_WATCH_MIN_INTERVAL_MS).max(60_000).default(1500),
});
export type ClipboardWatchInput = z.infer<typeof ClipboardWatchInputSchema>;

export const ClipboardWatchOutputSchema = z.object({
  watching: z.boolean(),
  intervalMs: z.number().int().nullable(),
});
export type ClipboardWatchOutput = z.infer<typeof ClipboardWatchOutputSchema>;
