import { z } from "zod";
import { ReleaseVersionSchema } from "./desktop-update.js";
import { McpClientSessionSchema, McpHttpUrlSchema } from "./mcp.js";
import {
  BackpackItemSchema,
  BuildDetailSchema,
  BuildSourceTypeSchema,
  BuildSummarySchema,
  DEFAULT_REALM,
  GearSlotSchema,
  OfficialPanelSchema,
  ParsedItemSchema,
  RealmSchema,
  SkillGroupSchema,
  SpiritSummarySchema,
  TreeJewelSchema,
  TreeSummarySchema,
  WeaponSetSchema,
} from "./models.js";
import { NinjaCharacterIdSchema } from "./ninja.js";
import { DefensePanelSchema, VulnerabilitySchema } from "./sim.js";
import { TradeRateLimitStateSchema } from "./trade.js";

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
  tradeRateLimitState: TradeRateLimitStateSchema.nullable(),
  clipboard: z.object({
    platform: z.string(),
    provider: z.string().nullable(),
    available: z.boolean(),
  }),
  dataDir: z.string(),
  mcpClients: z.array(McpClientSessionSchema).optional(),
  mcpHttpUrl: McpHttpUrlSchema.optional(),
  desktopVersion: ReleaseVersionSchema.optional(),
});
export type SystemStatusOutput = z.infer<typeof SystemStatusOutputSchema>;

// ---------------------------------------------------------------------------
// build_import
// ---------------------------------------------------------------------------
export const CHARACTER_BUNDLE_FORMAT = "poe2-copilot-character";
export const CHARACTER_SHARE_PREFIX = "POE2C1-";
export const CHARACTER_SHARE_MAX_LENGTH = 2 * 1024 * 1024;

export const CharacterBundleSchema = z.object({
  format: z.literal(CHARACTER_BUNDLE_FORMAT),
  version: z.literal(1),
  character: BuildDetailSchema.omit({ buildId: true, importedAt: true, userSaved: true }),
  xml: z.string().min(1),
});
export type CharacterBundle = z.infer<typeof CharacterBundleSchema>;

export const BuildImportInputSchema = z.object({
  characterId: NinjaCharacterIdSchema.optional(),
  sourceType: BuildSourceTypeSchema.or(z.enum(["character_bundle", "character_code"])),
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
// build_save
// ---------------------------------------------------------------------------
export const BuildSaveInputSchema = z.object({
  buildId: z.string().min(1),
  mode: z.enum(["overwrite", "save_as"]),
  alias: z.string().trim().min(1).nullable().optional(),
  gear: z.array(GearSlotSchema).optional(),
  activeWeaponSet: WeaponSetSchema.optional(),
  treeHashes: z.array(z.number().int()).optional(),
  treeJewels: z.array(TreeJewelSchema).optional(),
  skills: z.array(SkillGroupSchema).optional(),
  backpack: z.array(BackpackItemSchema).optional(),
});
export type BuildSaveInput = z.infer<typeof BuildSaveInputSchema>;
export const BuildSaveOutputSchema = z.object({ build: BuildSummarySchema });
export type BuildSaveOutput = z.infer<typeof BuildSaveOutputSchema>;

export const BuildSelectInputSchema = z.object({
  selection: z.enum(["active", "player"]),
  buildId: z.string().min(1).nullable(),
});
export type BuildSelectInput = z.infer<typeof BuildSelectInputSchema>;
export const BuildSelectOutputSchema = BuildSelectInputSchema;
export type BuildSelectOutput = z.infer<typeof BuildSelectOutputSchema>;

export const BuildDeleteInputSchema = z.object({
  buildId: z.string().regex(/^build_\d+$/),
  confirm: z.literal(true),
});
export type BuildDeleteInput = z.infer<typeof BuildDeleteInputSchema>;
export const BuildDeleteOutputSchema = z.object({
  buildId: z.string().min(1),
  activeBuildId: z.string().nullable(),
  playerBuildId: z.string().nullable(),
});
export type BuildDeleteOutput = z.infer<typeof BuildDeleteOutputSchema>;

export const BuildExportInputSchema = z.object({
  buildId: z.string().min(1),
  detail: z.enum(["summary", "full", "share"]).optional(),
});
export type BuildExportInput = z.infer<typeof BuildExportInputSchema>;
export const BuildExportOutputSchema = z.object({
  build: BuildSummarySchema,
  bundle: CharacterBundleSchema.optional(),
  shareCode: z
    .string()
    .startsWith(CHARACTER_SHARE_PREFIX)
    .max(CHARACTER_SHARE_MAX_LENGTH)
    .optional(),
});
export type BuildExportOutput = z.infer<typeof BuildExportOutputSchema>;

// ---------------------------------------------------------------------------
// build_list
// ---------------------------------------------------------------------------
export const BuildListInputSchema = z.object({});
export type BuildListInput = z.infer<typeof BuildListInputSchema>;

export const BuildListOutputSchema = z.object({
  activeBuildId: z.string().nullable(),
  playerBuildId: z.string().nullable().optional(),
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
  "backpack",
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
  activeWeaponSet: WeaponSetSchema.optional(),
  /** WeGame 快照中的国服联赛名，仅在 summary 段且可确认时返回。 */
  cnLeague: z.string().min(1).max(80).optional(),
  /** WeGame 快照中的角色进度描述（如「异界T1」「第 3 章」），仅在 summary 段返回。 */
  progressPhrase: z.string().min(1).max(80).optional(),
  gear: z.array(GearSlotSchema).optional(),
  backpack: z.array(BackpackItemSchema).optional(),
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
  gear: GearSlotSchema.optional(),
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
