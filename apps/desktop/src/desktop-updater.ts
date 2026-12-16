import { mkdir, mkdtemp, readdir, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  DESKTOP_UPDATE_POLL_INTERVAL_MS,
  type DesktopInstallerState,
  ReleaseVersionSchema,
  windowsInstallerName,
} from "@poe2-copilot/contracts";
import type { DaemonHandle } from "@poe2-copilot/daemon/server";
import { type BrowserWindow, ipcMain } from "electron";
import {
  discardStagedVersion,
  launchStagedAfterExit,
  type StagedVersion,
  stagedExecutable,
  stageVersion,
} from "./staged-update.js";
import { checkInstallerTrust, downloadInstaller, installAfterExit } from "./update-files.js";
import { requestUpdateAsset } from "./update-network.js";

type Candidate =
  | { version: string; staged: StagedVersion }
  | { version: string; path: string; directory: string; sha256: string };

async function clean(directory: string, path: string): Promise<void> {
  await unlink(path).catch(() => {});
  await rmdir(directory).catch(() => {});
}

export async function attachDesktopUpdater(
  window: BrowserWindow,
  origin: string,
  userData: string,
  baseVersion: string,
  checkUpdate: NonNullable<DaemonHandle["checkUpdate"]>,
  quit: () => void,
): Promise<() => Promise<void>> {
  const cacheDirectory = join(userData, "updates");
  const skippedDirectory = join(userData, "skipped-updates");
  const errorFile = join(userData, "update-install-error");
  const failedInstall = (await readFile(errorFile, "utf8").catch(() => "")) === "failed";
  if (failedInstall) await unlink(errorFile).catch(() => {});
  let state: DesktopInstallerState = failedInstall
    ? { status: "error", message: "上次安装未完成，已重新打开客户端。请重试更新。" }
    : { status: "idle" };
  let candidate: Candidate | undefined;
  let active: AbortController | undefined;
  let pending: Promise<void> | undefined;
  const report = (next: DesktopInstallerState) => {
    state = next;
    if (!window.isDestroyed()) window.webContents.send("poe2-update:state", next);
  };
  const forgetCandidate = async () => {
    if (!candidate) return;
    const previous = candidate;
    candidate = undefined;
    if ("staged" in previous) await discardStagedVersion(userData, previous.staged.folder);
    else await clean(previous.directory, previous.path);
  };
  const download = async (version: string) => {
    if (active || state.status === "installing" || candidate?.version === version) return;
    const controller = new AbortController();
    active = controller;
    const { signal } = controller;
    report({ status: "downloading", version, received: 0, total: 0, bytesPerSecond: 0 });
    let directory: string | undefined;
    let path: string | undefined;
    let staged: StagedVersion | undefined;
    let sampleTimer: ReturnType<typeof setInterval> | undefined;
    try {
      await forgetCandidate();
      const result = await checkUpdate();
      const release = result.data;
      if (!result.ok || release?.status !== "available" || release.latestVersion !== version)
        throw new Error("发行版本已变化，请重新检查更新。");
      const asset = release.bundle ?? release.installer;
      if (!asset) throw new Error("此版本缺少下载校验信息，请从发行页手动下载。");
      const total = asset.size;
      signal.throwIfAborted();
      await mkdir(cacheDirectory, { recursive: true });
      directory = await mkdtemp(join(cacheDirectory, "download-"));
      path = join(directory, release.bundle ? "update.zip" : windowsInstallerName(version));
      let received = 0;
      let previousBytes = 0;
      let sampledAt = performance.now();
      report({ status: "downloading", version, received, total, bytesPerSecond: 0 });
      sampleTimer = setInterval(() => {
        const now = performance.now();
        const bytesPerSecond = Math.round(
          (Math.max(0, received - previousBytes) * 1000) / (now - sampledAt),
        );
        previousBytes = received;
        sampledAt = now;
        report({ status: "downloading", version, received, total, bytesPerSecond });
      }, 1000);
      await downloadInstaller(
        release.bundle?.url ?? release.downloadUrl,
        path,
        asset,
        signal,
        (bytes) => {
          received = bytes;
        },
        requestUpdateAsset,
        () => {
          clearInterval(sampleTimer);
          report({ status: "verifying", version });
        },
      );
      if (release.bundle) {
        report({ status: "preparing", version });
        try {
          staged = await stageVersion(userData, version, path, signal);
        } catch {
          throw new Error("后台解包或校验失败，请重试或手动下载安装包。");
        }
      }
      const trust = await checkInstallerTrust(
        staged ? stagedExecutable(userData, staged.folder) : path,
        signal,
      );
      if (!trust) throw new Error("安装包未通过 Windows 签名检查，请从发行页手动下载安装。");
      signal.throwIfAborted();
      if (staged) {
        await clean(directory, path);
        signal.throwIfAborted();
        candidate = { version, staged };
      } else candidate = { path, directory, version, sha256: asset.sha256 };
      report({ status: "ready", version, signed: trust === "signed" });
    } catch (error) {
      if (directory && path) await clean(directory, path);
      if (staged) await discardStagedVersion(userData, staged.folder);
      if (controller.signal.aborted) report({ status: "idle" });
      else
        report({
          status: "error",
          message:
            error instanceof Error && error.message.endsWith("。")
              ? error.message
              : "更新下载或校验失败，请重试。",
        });
    } finally {
      clearInterval(sampleTimer);
      active = undefined;
    }
  };
  const install = async (version: string) => {
    if (state.status !== "ready" || candidate?.version !== version) return;
    report({ status: "installing", version });
    try {
      if ("staged" in candidate)
        await launchStagedAfterExit(userData, baseVersion, candidate.staged);
      else await installAfterExit(candidate.path, candidate.sha256, errorFile);
      setImmediate(quit);
    } catch {
      await forgetCandidate();
      report({ status: "error", message: "无法启动安装程序，请重试。" });
    }
  };
  const actions = {
    "poe2-update:get-state": () => state,
    "poe2-update:get-skipped-versions": async () => {
      const entries = await readdir(skippedDirectory, { withFileTypes: true }).catch(() => []);
      return entries
        .filter((entry) => entry.isFile() && ReleaseVersionSchema.safeParse(entry.name).success)
        .map((entry) => entry.name);
    },
    "poe2-update:skip-version": async (version: unknown) => {
      const parsed = ReleaseVersionSchema.safeParse(version);
      if (!parsed.success) throw new Error("无效的更新版本。");
      await mkdir(skippedDirectory, { recursive: true });
      await writeFile(join(skippedDirectory, parsed.data), "", { flag: "a" });
    },
    "poe2-update:download": (version: unknown) => {
      const parsed = ReleaseVersionSchema.safeParse(version);
      if (parsed.success && !active) pending = download(parsed.data);
    },
    "poe2-update:cancel": () => active?.abort(),
    "poe2-update:install": (version: unknown) => {
      const parsed = ReleaseVersionSchema.safeParse(version);
      if (parsed.success) return install(parsed.data);
    },
  };
  for (const [channel, execute] of Object.entries(actions)) {
    ipcMain.handle(channel, (event, arg: unknown) => {
      const frame = event.senderFrame;
      if (
        event.sender !== window.webContents ||
        frame !== window.webContents.mainFrame ||
        new URL(frame.url).origin !== origin
      ) {
        throw new Error("更新操作只允许在 PoE2 Copilot 主窗口执行。");
      }
      return execute(arg);
    });
  }
  let polling = true;
  const poll = setInterval(() => {
    void checkUpdate(true).then((result) => {
      if (polling && !window.isDestroyed()) {
        window.webContents.send("poe2-update:check-result", result);
      }
    });
  }, DESKTOP_UPDATE_POLL_INTERVAL_MS);
  return async () => {
    polling = false;
    clearInterval(poll);
    for (const channel of Object.keys(actions)) ipcMain.removeHandler(channel);
    active?.abort();
    await pending;
    if (state.status !== "installing") await forgetCandidate();
  };
}
