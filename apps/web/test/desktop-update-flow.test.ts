import { expect, it } from "vitest";
import {
  type AvailableDesktopUpdate,
  canInstallInBackground,
  computeDownloadPercent,
  didTransitionToReady,
  formatUpdateDownloadSpeed,
  isUpdateBackgroundBusy,
  isUpdateStartedForVersion,
  resolveDialogDismissLabelKey,
  shouldAutoOpenUpdatePrompt,
} from "../src/lib/desktop-update-flow.js";

const available: AvailableDesktopUpdate = {
  status: "available",
  currentVersion: "0.1.20",
  latestVersion: "0.1.21",
  notes: "后台自动安装并支持一键重启更新。",
  releaseUrl: "https://github.com/a8655099449/poe2-copilot/releases/tag/v0.1.21",
  downloadUrl: "https://poe2-assets.kkjss.top/PoE2-Copilot-Setup-0.1.21-x64.exe",
  installer: { size: 5_000_000, sha256: "b".repeat(64) },
  bundle: {
    url: "https://poe2-assets.kkjss.top/PoE2-Copilot-Update-0.1.21-x64.tar.gz",
    size: 4_000_000,
    sha256: "a".repeat(64),
  },
};

it("enables background installation when native updater and verified asset exist", () => {
  expect(canInstallInBackground(available, true)).toBe(true);
  expect(canInstallInBackground(available, false)).toBe(false);
  expect(
    canInstallInBackground(
      {
        status: "available",
        currentVersion: "0.1.20",
        latestVersion: "0.1.21",
        notes: "",
        releaseUrl: available.releaseUrl,
        downloadUrl: available.downloadUrl,
      },
      true,
    ),
  ).toBe(false);
});

it("suppresses auto-open prompt for skipped or dismissed versions unless manually triggered", () => {
  expect(
    shouldAutoOpenUpdatePrompt({
      update: available,
      manual: false,
      skippedVersions: new Set(["0.1.21"]),
      dismissedVersions: new Set(),
    }),
  ).toBeNull();
  expect(
    shouldAutoOpenUpdatePrompt({
      update: available,
      manual: false,
      skippedVersions: new Set(),
      dismissedVersions: new Set(["0.1.21"]),
    }),
  ).toBeNull();
  expect(
    shouldAutoOpenUpdatePrompt({
      update: available,
      manual: true,
      skippedVersions: new Set(["0.1.21"]),
      dismissedVersions: new Set(["0.1.21"]),
    }),
  ).toBe("0.1.21");
});

it("computes download percent, speed labels, dismiss copy, and ready transition", () => {
  expect(computeDownloadPercent(1_000_000, 4_000_000)).toBe(25);
  expect(formatUpdateDownloadSpeed(1_572_864)).toBe("1.5 MiB/s");

  const downloading = {
    status: "downloading" as const,
    version: "0.1.21",
    received: 1_000_000,
    total: 4_000_000,
    bytesPerSecond: 1_572_864,
  };
  const verifying = { status: "verifying" as const, version: "0.1.21" };
  const ready = { status: "ready" as const, version: "0.1.21", signed: false };

  expect(isUpdateBackgroundBusy(downloading)).toBe(true);
  expect(isUpdateBackgroundBusy(verifying)).toBe(true);
  expect(isUpdateBackgroundBusy(ready)).toBe(false);
  expect(isUpdateStartedForVersion(ready, "0.1.21")).toBe(true);
  expect(resolveDialogDismissLabelKey(downloading)).toBe("后台下载");
  expect(resolveDialogDismissLabelKey(verifying)).toBe("后台安装");
  expect(resolveDialogDismissLabelKey(ready)).toBe("稍后");
  expect(didTransitionToReady(verifying, ready)).toBe("0.1.21");
  expect(didTransitionToReady(ready, ready)).toBeNull();
});
