import { z } from "zod";

export const ASSET_PACK_IDS = ["pack-dict", "pack-pob2", "pack-tree", "pack-icons"] as const;
export const AssetPackIdSchema = z.enum(ASSET_PACK_IDS);
export type AssetPackId = (typeof ASSET_PACK_IDS)[number];

export const ASSET_PACK_STATES = [
  "not_installed",
  "downloading",
  "verifying",
  "installed",
  "error",
] as const;
export const AssetPackStateSchema = z.enum(ASSET_PACK_STATES);
export type AssetPackState = (typeof ASSET_PACK_STATES)[number];

export const ASSET_PACK_SOURCES = ["none", "bundled", "downloaded", "imported"] as const;
export const AssetPackSourceSchema = z.enum(ASSET_PACK_SOURCES);
export type AssetPackSource = (typeof ASSET_PACK_SOURCES)[number];

export const AssetPackManifestEntrySchema = z.object({
  packId: AssetPackIdSchema,
  version: z.string().min(1),
  url: z.string().min(1),
  mirrorUrls: z.array(z.string().min(1)).optional(),
  size: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i, "SHA-256 必须为 64 位十六进制字符串"),
  extractDir: z.string().min(1),
  minAppVersion: z.string().min(1),
});
export type AssetPackManifestEntry = z.infer<typeof AssetPackManifestEntrySchema>;

export const AssetManifestSchema = z.object({
  schemaVersion: z.literal("1.0"),
  generatedAt: z.string().min(1),
  packs: z.array(AssetPackManifestEntrySchema),
});
export type AssetManifest = z.infer<typeof AssetManifestSchema>;

export const AssetPackStatusSchema = z.object({
  packId: AssetPackIdSchema,
  title: z.string().min(1),
  description: z.string().min(1),
  state: AssetPackStateSchema,
  source: AssetPackSourceSchema,
  version: z.string().nullable(),
  installedVersion: z.string().nullable(),
  extractDir: z.string().min(1),
  estimatedSizeBytes: z.number().int().nonnegative(),
  receivedBytes: z.number().int().nonnegative(),
  totalBytes: z.number().int().nonnegative(),
  progressPct: z.number().min(0).max(100),
  bytesPerSecond: z.number().nonnegative(),
  sha256: z.string().nullable(),
  installedAt: z.string().nullable(),
  error: z.string().nullable(),
});
export type AssetPackStatus = z.infer<typeof AssetPackStatusSchema>;

export const AssetStatusOutputSchema = z.object({
  assetsRoot: z.string().min(1),
  manifestUrl: z.string().nullable(),
  packs: z.array(AssetPackStatusSchema),
});
export type AssetStatusOutput = z.infer<typeof AssetStatusOutputSchema>;

export const AssetInstallInputSchema = z.object({
  packId: AssetPackIdSchema,
  manifestUrl: z.string().min(1).optional(),
});
export type AssetInstallInput = z.infer<typeof AssetInstallInputSchema>;

export const AssetCancelInputSchema = z.object({
  packId: AssetPackIdSchema,
});
export type AssetCancelInput = z.infer<typeof AssetCancelInputSchema>;

export const AssetImportQuerySchema = z.object({
  sha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/i, "SHA-256 必须为 64 位十六进制字符串")
    .optional(),
  version: z.string().min(1).max(64).optional(),
});
export type AssetImportQuery = z.infer<typeof AssetImportQuerySchema>;

export interface AssetPackCatalogItem {
  readonly packId: AssetPackId;
  readonly title: string;
  readonly description: string;
  readonly extractDir: string;
  readonly estimatedSizeBytes: number;
}

export const ASSET_PACK_CATALOG: Readonly<Record<AssetPackId, AssetPackCatalogItem>> = {
  "pack-dict": {
    packId: "pack-dict",
    title: "国服核心词库包",
    description: "国服中英词缀映射、装备基底词典与双语文案（支持独立热更词库）",
    extractDir: "dict",
    estimatedSizeBytes: 1_360_000,
  },
  "pack-pob2": {
    packId: "pack-pob2",
    title: "PoB2 精确计算引擎包",
    description: "Headless PoB2 精简脚本数据 + LuaJIT 运行时（DPS / 一击线 / 词缀收益精确计算）",
    extractDir: "pob2",
    estimatedSizeBytes: 7_650_000,
  },
  "pack-tree": {
    packId: "pack-tree",
    title: "天赋星图资源包",
    description: "国服完整天赋节点坐标、连线数据与 22 张高清星图雪碧图",
    extractDir: "tree",
    estimatedSizeBytes: 7_860_000,
  },
  "pack-icons": {
    packId: "pack-icons",
    title: "装备与技能图标包",
    description: "2,261 张流放之路 2 装备基底、暗金、珠宝与技能宝石离线图标",
    extractDir: "icons",
    estimatedSizeBytes: 18_350_000,
  },
};
