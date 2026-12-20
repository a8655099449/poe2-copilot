import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type DesktopInstallerState,
  type DesktopUpdateRuntimeState,
  okResult,
} from "@poe2-copilot/contracts";
import { StaticClipboardProvider } from "@poe2-copilot/core";
import { expect, it } from "vitest";
import { makeEvent } from "../src/events.js";
import { startDaemon } from "../src/server.js";
import { apiGet, connectWs, waitForEvent } from "./helpers.js";

it("桌面端自更新控制路由支持跳过版本持久化、后台下载就绪、一键重启与 Origin 保护", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "poe2-desktop-update-"));
  let installerState: DesktopInstallerState = { status: "idle" };
  const digest = "e".repeat(64);
  let daemonRef: Awaited<ReturnType<typeof startDaemon>> | null = null;

  const daemon = await startDaemon({
    port: 0,
    webDistDir: null,
    heartbeatMs: 0,
    runtimeFile: null,
    coreOptions: { dataDir, pobEngine: null, clipboard: new StaticClipboardProvider(null) },
    desktopUpdate: {
      version: "0.1.20",
      repository: "a8655099449/poe2-copilot",
      fetchImpl: async () =>
        Response.json({
          tag_name: "v0.1.21",
          body: "新增应用内后台自动安装。",
          draft: false,
          prerelease: false,
          assets: [
            {
              name: "PoE2-Copilot-Setup-0.1.21-x64.exe",
              state: "uploaded",
              size: 4_800_000,
              digest: `sha256:${digest}`,
            },
            {
              name: "PoE2-Copilot-Update-0.1.21-x64.tar.gz",
              state: "uploaded",
              size: 3_200_000,
              digest: `sha256:${digest}`,
            },
          ],
        }),
    },
    desktopSelfUpdater: {
      canSelfUpdate: true,
      getInstallerState: () => installerState,
      download: async (version) => {
        installerState = { status: "ready", version, signed: false };
        daemonRef?.hub.broadcast(makeEvent("desktop_update_state", { installer: installerState }));
        return okResult(installerState, { source: "local_store", durationMs: 0 });
      },
      cancel: async () => {
        installerState = { status: "idle" };
        daemonRef?.hub.broadcast(makeEvent("desktop_update_state", { installer: installerState }));
        return okResult(installerState, { source: "local_store", durationMs: 0 });
      },
      install: async (version) => {
        installerState = { status: "installing", version };
        daemonRef?.hub.broadcast(makeEvent("desktop_update_state", { installer: installerState }));
        return okResult(installerState, { source: "local_store", durationMs: 0 });
      },
    },
  });
  daemonRef = daemon;
  const ws = await connectWs(`${daemon.url.replace("http://", "ws://")}/ws`);

  try {
    const initial = await apiGet<DesktopUpdateRuntimeState>(
      daemon.url,
      "/api/v1/system/update/state",
    );
    expect(initial.ok).toBe(true);
    expect(initial.data).toEqual({
      canSelfUpdate: true,
      installer: { status: "idle" },
      skippedVersions: [],
    });

    // 非本机 Origin 的变更请求必须返回 403
    const crossOrigin = await fetch(`${daemon.url}/api/v1/system/update/download`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://evil.example.com",
      },
      body: JSON.stringify({ version: "0.1.21" }),
    });
    expect(crossOrigin.status).toBe(403);

    // 跳过版本并验证持久化到 skippedVersions
    const skippedRes = await fetch(`${daemon.url}/api/v1/system/update/skip`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: daemon.url,
      },
      body: JSON.stringify({ version: "0.1.21" }),
    });
    expect(skippedRes.status).toBe(200);
    const skippedJson = (await skippedRes.json()) as {
      ok: boolean;
      data?: DesktopUpdateRuntimeState;
    };
    expect(skippedJson.data?.skippedVersions).toEqual(["0.1.21"]);

    // 点击下载后在后台自动完成安装并推送 desktop_update_state = ready
    const readyEvent = waitForEvent(
      ws,
      (ev) =>
        ev.type === "desktop_update_state" &&
        (ev.payload as { installer?: DesktopInstallerState }).installer?.status === "ready",
    );
    const downloadRes = await fetch(`${daemon.url}/api/v1/system/update/download`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: daemon.url,
      },
      body: JSON.stringify({ version: "0.1.21" }),
    });
    expect(downloadRes.status).toBe(200);
    const downloadJson = (await downloadRes.json()) as {
      ok: boolean;
      data?: DesktopUpdateRuntimeState;
    };
    expect(downloadJson.data?.installer).toEqual({
      status: "ready",
      version: "0.1.21",
      signed: false,
    });
    expect((await readyEvent).payload).toEqual({
      installer: {
        status: "ready",
        version: "0.1.21",
        signed: false,
      },
    });

    // 点击更新并重启触发 install
    const installingEvent = waitForEvent(
      ws,
      (ev) =>
        ev.type === "desktop_update_state" &&
        (ev.payload as { installer?: DesktopInstallerState }).installer?.status === "installing",
    );
    const installRes = await fetch(`${daemon.url}/api/v1/system/update/install`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: daemon.url,
      },
      body: JSON.stringify({ version: "0.1.21" }),
    });
    expect(installRes.status).toBe(200);
    expect((await installingEvent).payload).toEqual({
      installer: {
        status: "installing",
        version: "0.1.21",
      },
    });
  } finally {
    ws.close();
    await daemon.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
