import type { DesktopInstallerState, DesktopUpdate } from "@poe2-copilot/contracts";

export type AvailableDesktopUpdate = Extract<DesktopUpdate, { status: "available" }>;

export function canInstallInBackground(update: AvailableDesktopUpdate, native: boolean): boolean {
  return native && Boolean(update.bundle || update.installer);
}

export function shouldAutoOpenUpdatePrompt(params: {
  update: DesktopUpdate | null;
  manual: boolean;
  skippedVersions: ReadonlySet<string>;
  dismissedVersions: ReadonlySet<string>;
}): string | null {
  const { update, manual, skippedVersions, dismissedVersions } = params;
  if (update?.status !== "available") return null;
  const latest = update.latestVersion;
  if (manual) return latest;
  if (skippedVersions.has(latest) || dismissedVersions.has(latest)) return null;
  return latest;
}

export function computeDownloadPercent(received: number, total: number): number | undefined {
  if (!Number.isFinite(total) || total <= 0) return undefined;
  if (!Number.isFinite(received) || received <= 0) return 0;
  return Math.min(100, Math.max(0, Math.floor((received / total) * 100)));
}

export function formatUpdateDownloadSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return "0 KiB/s";
  return bytesPerSecond >= 1024 ** 2
    ? `${(bytesPerSecond / 1024 ** 2).toFixed(1)} MiB/s`
    : `${Math.max(1, Math.round(bytesPerSecond / 1024))} KiB/s`;
}

export function isUpdateBackgroundBusy(installer: DesktopInstallerState): boolean {
  return (
    installer.status === "downloading" ||
    installer.status === "verifying" ||
    installer.status === "preparing"
  );
}

export function isUpdateStartedForVersion(
  installer: DesktopInstallerState,
  latestVersion: string | undefined,
): boolean {
  if (!latestVersion) return false;
  return "version" in installer && installer.version === latestVersion;
}

export function resolveDialogDismissLabelKey(
  installer: DesktopInstallerState,
): "后台下载" | "后台安装" | "稍后" {
  if (installer.status === "downloading") return "后台下载";
  if (installer.status === "verifying" || installer.status === "preparing") return "后台安装";
  return "稍后";
}

export function didTransitionToReady(
  previous: DesktopInstallerState | null,
  next: DesktopInstallerState,
): string | null {
  if (next.status !== "ready") return null;
  if (previous?.status === "ready" && previous.version === next.version) return null;
  return next.version;
}
