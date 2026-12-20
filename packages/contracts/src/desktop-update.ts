import { z } from "zod";
import type { ToolResult } from "./result.js";

export const DESKTOP_UPDATE_POLL_INTERVAL_MS = 5 * 60_000;
export const ReleaseRepositorySchema = z.string().regex(/^[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/);
export const ReleaseVersionSchema = z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
export const WindowsUpdateInstallerSchema = z.object({
  size: z
    .number()
    .int()
    .positive()
    .max(2 * 1024 ** 3),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export type WindowsUpdateInstaller = z.infer<typeof WindowsUpdateInstallerSchema>;

export const DesktopUpdateSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("unpublished"), currentVersion: ReleaseVersionSchema }),
  z.object({
    status: z.literal("current"),
    currentVersion: ReleaseVersionSchema,
    latestVersion: ReleaseVersionSchema,
  }),
  z.object({
    status: z.literal("available"),
    currentVersion: ReleaseVersionSchema,
    latestVersion: ReleaseVersionSchema,
    releaseUrl: z.string().url(),
    downloadUrl: z.string().url(),
    notes: z.string().max(4000),
    installer: WindowsUpdateInstallerSchema.optional(),
    bundle: WindowsUpdateInstallerSchema.extend({ url: z.string().url() }).optional(),
  }),
]);
export type DesktopUpdate = z.infer<typeof DesktopUpdateSchema>;

export const DesktopInstallerStateSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("idle") }),
  z.object({
    status: z.literal("downloading"),
    version: ReleaseVersionSchema,
    received: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    bytesPerSecond: z.number().nonnegative(),
  }),
  z.object({
    status: z.enum(["verifying", "preparing", "installing"]),
    version: ReleaseVersionSchema,
  }),
  z.object({
    status: z.literal("ready"),
    version: ReleaseVersionSchema,
    signed: z.boolean(),
  }),
  z.object({
    status: z.literal("error"),
    message: z.string(),
  }),
]);
export type DesktopInstallerState = z.infer<typeof DesktopInstallerStateSchema>;

export const DesktopUpdateRuntimeStateSchema = z.object({
  canSelfUpdate: z.boolean(),
  installer: DesktopInstallerStateSchema,
  skippedVersions: z.array(ReleaseVersionSchema),
});
export type DesktopUpdateRuntimeState = z.infer<typeof DesktopUpdateRuntimeStateSchema>;

export const DesktopUpdateVersionInputSchema = z.object({
  version: ReleaseVersionSchema,
});
export type DesktopUpdateVersionInput = z.infer<typeof DesktopUpdateVersionInputSchema>;

export interface DesktopUpdateBridge {
  getState(): Promise<DesktopInstallerState>;
  getSkippedVersions(): Promise<string[]>;
  skipVersion(version: string): Promise<void>;
  subscribeCheck(listener: (result: ToolResult<DesktopUpdate>) => void): () => void;
  download(version: string): Promise<void>;
  cancel(): Promise<void>;
  install(version: string): Promise<void>;
  subscribe(listener: (state: DesktopInstallerState) => void): () => void;
}

export function windowsInstallerName(version: string): string {
  return `PoE2-Copilot-Setup-${version}-x64.exe`;
}

export function windowsUpdateBundleName(version: string): string {
  return `PoE2-Copilot-Update-${version}-x64.zip`;
}

export function windowsTauriUpdateBundleName(version: string): string {
  return `PoE2-Copilot-Update-${version}-x64.tar.gz`;
}
