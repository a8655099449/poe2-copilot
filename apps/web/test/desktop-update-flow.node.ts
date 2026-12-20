import assert from "node:assert/strict";
import test from "node:test";
import type { DesktopUpdate } from "@poe2-copilot/contracts";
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
} from "../src/lib/desktop-update-flow";

const baseAvailable: AvailableDesktopUpdate = {
  status: "available",
  currentVersion: "0.1.20",
  latestVersion: "0.1.21",
  notes: "支持后台原位更新与一键重启。",
  releaseUrl: "https://github.com/a8655099449/poe2-copilot/releases/tag/v0.1.21",
  downloadUrl: "https://poe2-assets.kkjss.top/PoE2-Copilot-Setup-0.1.21-x64.exe",
  bundle: {
    url: "https://poe2-assets.kkjss.top/PoE2-Copilot-Update-0.1.21-x64.tar.gz",
    size: 4_194_304,
    sha256: "a".repeat(64),
  },
};

test("canInstallInBackground requires native self-update capability and verified asset", () => {
  assert.equal(canInstallInBackground(baseAvailable, true), true);
  assert.equal(canInstallInBackground(baseAvailable, false), false);
  const withoutAssets: AvailableDesktopUpdate = {
    status: "available",
    currentVersion: "0.1.20",
    latestVersion: "0.1.21",
    notes: "",
    releaseUrl: baseAvailable.releaseUrl,
    downloadUrl: baseAvailable.downloadUrl,
  };
  assert.equal(canInstallInBackground(withoutAssets, true), false);
});

test("shouldAutoOpenUpdatePrompt respects skipped and dismissed versions except on manual checks", () => {
  assert.equal(
    shouldAutoOpenUpdatePrompt({
      update: baseAvailable,
      manual: false,
      skippedVersions: new Set(),
      dismissedVersions: new Set(),
    }),
    "0.1.21",
  );
  assert.equal(
    shouldAutoOpenUpdatePrompt({
      update: baseAvailable,
      manual: false,
      skippedVersions: new Set(["0.1.21"]),
      dismissedVersions: new Set(),
    }),
    null,
  );
  assert.equal(
    shouldAutoOpenUpdatePrompt({
      update: baseAvailable,
      manual: true,
      skippedVersions: new Set(["0.1.21"]),
      dismissedVersions: new Set(["0.1.21"]),
    }),
    "0.1.21",
  );
  const current: DesktopUpdate = {
    status: "current",
    currentVersion: "0.1.20",
    latestVersion: "0.1.20",
  };
  assert.equal(
    shouldAutoOpenUpdatePrompt({
      update: current,
      manual: true,
      skippedVersions: new Set(),
      dismissedVersions: new Set(),
    }),
    null,
  );
});

test("download progress, speed formatting, and state transitions behave deterministically", () => {
  assert.equal(computeDownloadPercent(2_097_152, 4_194_304), 50);
  assert.equal(computeDownloadPercent(10_000_000, 4_194_304), 100);
  assert.equal(computeDownloadPercent(0, 0), undefined);
  assert.equal(formatUpdateDownloadSpeed(0), "0 KiB/s");
  assert.equal(formatUpdateDownloadSpeed(512 * 1024), "512 KiB/s");
  assert.equal(formatUpdateDownloadSpeed(2.5 * 1024 * 1024), "2.5 MiB/s");

  const downloading = {
    status: "downloading" as const,
    version: "0.1.21",
    received: 1024,
    total: 4096,
    bytesPerSecond: 2048,
  };
  const preparing = { status: "preparing" as const, version: "0.1.21" };
  const ready = { status: "ready" as const, version: "0.1.21", signed: false };

  assert.equal(isUpdateBackgroundBusy(downloading), true);
  assert.equal(isUpdateBackgroundBusy(preparing), true);
  assert.equal(isUpdateBackgroundBusy(ready), false);
  assert.equal(isUpdateStartedForVersion(downloading, "0.1.21"), true);
  assert.equal(isUpdateStartedForVersion(downloading, "0.1.22"), false);
  assert.equal(resolveDialogDismissLabelKey(downloading), "后台下载");
  assert.equal(resolveDialogDismissLabelKey(preparing), "后台安装");
  assert.equal(resolveDialogDismissLabelKey(ready), "稍后");
  assert.equal(didTransitionToReady(preparing, ready), "0.1.21");
  assert.equal(didTransitionToReady(ready, ready), null);
});
