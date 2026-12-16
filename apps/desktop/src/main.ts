import { spawn } from "node:child_process";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { DaemonHandle } from "@poe2-copilot/daemon/server";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  Menu,
  nativeImage,
  shell,
  Tray,
} from "electron";
import { attachDesktopUpdater } from "./desktop-updater.js";
import { desktopDevUrl, devWatchStatus } from "./dev-mode.js";
import { loadPackagedEngineOptions } from "./packaged-engine.js";
import { desktopPaths } from "./paths.js";
import {
  launchStagedAfterExit,
  managedBaseVersion,
  signalStagedStartup,
  stagedActiveVersion,
  verifiedStagedExecutable,
} from "./staged-update.js";

const DEFAULT_DESKTOP_PORT = 18_889;

let daemon: DaemonHandle | undefined;
let window: BrowserWindow | undefined;
let tray: Tray | undefined;
let quitting = false;
let devUrl: string | undefined;
let closeUpdater: (() => Promise<void>) | undefined;
const smokeReport = process.argv
  .find((arg) => arg.startsWith("--smoke-report="))
  ?.slice("--smoke-report=".length);
const installedBase = () =>
  process.platform === "win32" &&
  app.isPackaged &&
  !process.windowsStore &&
  !process.env.PORTABLE_EXECUTABLE_FILE &&
  existsSync(join(dirname(process.execPath), "Uninstall PoE2 Copilot.exe"));

function showWindow(): void {
  if (window?.isMinimized()) window.restore();
  window?.show();
  window?.focus();
}

async function updateTray(): Promise<void> {
  if (!tray) return;
  const watching =
    daemon?.watcher.status().watching ?? (devUrl ? await devWatchStatus(devUrl) : undefined);
  if (!tray || quitting) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "显示副屏", click: showWindow },
      {
        label: "剪贴板只读监听",
        type: "checkbox",
        checked: watching ?? false,
        enabled: watching !== undefined,
        click: (item) => {
          if (daemon) {
            if (item.checked) daemon.watcher.start(1500);
            else daemon.watcher.stop();
            void updateTray();
          } else if (devUrl) {
            void devWatchStatus(devUrl, item.checked).then(() => updateTray());
          }
        },
      },
      { type: "separator" },
      { label: "退出", click: () => app.quit() },
    ]),
  );
}

async function start(): Promise<void> {
  devUrl = desktopDevUrl(app.isPackaged, Boolean(smokeReport), process.env.POE2_DEV_URL);
  const root = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
  const smokeDir = smokeReport ? await mkdtemp(join(tmpdir(), "poe2-desktop-smoke-")) : undefined;
  const userData = app.getPath("userData");
  const paths = desktopPaths(app.isPackaged, root, process.resourcesPath, smokeDir ?? userData);
  const stagedBase = process.windowsStore
    ? undefined
    : managedBaseVersion(userData, app.getVersion(), process.execPath);
  const mcpExecutable = (stagedBase && process.env.POE2_SWITCH_BASE_EXE) || process.execPath;
  const manifest: unknown = app.isPackaged
    ? JSON.parse(await readFile(join(app.getAppPath(), "package.json"), "utf8"))
    : null;
  const releaseRepository =
    manifest &&
    typeof manifest === "object" &&
    "poe2ReleaseRepository" in manifest &&
    typeof manifest.poe2ReleaseRepository === "string"
      ? manifest.poe2ReleaseRepository
      : undefined;
  if (!devUrl) {
    await mkdir(paths.data, { recursive: true });
    const pobUserDir = join(smokeDir ?? app.getPath("userData"), "pob");
    await mkdir(pobUserDir, { recursive: true });
    process.env.POE2_POB_USER_DIR = pobUserDir;
    process.env.POE2_DATA_DIR = paths.data;
    if (app.isPackaged) {
      process.env.POE2_LUAJIT_PATH = paths.luajit;
      process.env.POE2_POB_DIR = paths.pob;
    }
    const [{ startDaemon }, { createMcpHttpHandler }] = await Promise.all([
      import("@poe2-copilot/daemon/server"),
      import("@poe2-copilot/mcp-server"),
    ]);
    const packagedCore = app.isPackaged ? await loadPackagedEngineOptions(paths.bridgeRoot) : {};
    daemon = await startDaemon({
      port: smokeDir ? 0 : DEFAULT_DESKTOP_PORT,
      fallbackToRandomPort: true,
      mcpHttp: createMcpHttpHandler(),
      ...(!process.windowsStore && releaseRepository
        ? { desktopUpdate: { version: app.getVersion(), repository: releaseRepository } }
        : {}),
      ...(smokeDir ? { runtimeFile: join(smokeDir, "runtime.json") } : {}),
      ...(app.isPackaged ? { mcpCommand: { command: mcpExecutable, args: ["--mcp"] } } : {}),
      webDistDir: paths.web,
      coreOptions: packagedCore,
      clipboard: {
        name: "electron",
        isAvailable: () => true,
        readText: async () => clipboard.readText(),
      },
    });
  }
  const isWindows = process.platform === "win32";
  const icon = nativeImage.createFromPath(isWindows ? paths.windowsIcon : paths.logo);
  if (smokeReport && smokeDir && daemon) {
    let success = false;
    try {
      const fixture = app.isPackaged
        ? join(process.resourcesPath, "smoke", "stat_weights_custom_mods.xml")
        : join(root, "fixtures", "pob2", "stat_weights_custom_mods.xml");
      const { smokeTestMcpHttp } = await import("@poe2-copilot/mcp-server");
      const webpage = await fetch(daemon.url);
      const { calc, engineVersion, ...mcp } = await smokeTestMcpHttp(
        new URL("/mcp", daemon.url).href,
        await readFile(fixture, "utf8"),
      );
      success = webpage.ok && (await webpage.text()).includes("PoE2") && !icon.isEmpty();
      await writeFile(
        smokeReport,
        JSON.stringify(
          {
            ok: success,
            packaged: app.isPackaged,
            engineVersion,
            calc,
            mcp,
            web: webpage.status,
            icon: icon.getSize(),
          },
          null,
          2,
        ),
      );
    } catch (error) {
      await writeFile(
        smokeReport,
        JSON.stringify({
          ok: false,
          error: error instanceof Error ? error.message : "desktop smoke failed",
        }),
      );
    } finally {
      await daemon.close();
      daemon = undefined;
      await rm(smokeDir, { recursive: true, force: true });
    }
    app.exit(success ? 0 : 1);
    return;
  }
  Menu.setApplicationMenu(null);
  if (isWindows) app.setAppUserModelId("local.poe2.copilot");
  const baseVersion = installedBase() ? app.getVersion() : stagedBase;
  const checkUpdate = baseVersion ? daemon?.checkUpdate : undefined;
  window = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 760,
    minHeight: 500,
    title: "PoE2 Copilot",
    show: false,
    icon,
    backgroundColor: "#0b0d12",
    ...(isWindows
      ? {
          titleBarStyle: "hidden",
          titleBarOverlay: { color: "#0b0d12", symbolColor: "#c8a86b", height: 40 },
        }
      : {}),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      ...(checkUpdate
        ? { preload: fileURLToPath(new URL("./update-preload.cjs", import.meta.url)) }
        : {}),
    },
  });
  const url = devUrl ?? daemon?.url;
  if (!url) throw new Error("本地服务尚未启动");
  const origin = new URL(url).origin;
  if (checkUpdate && baseVersion)
    closeUpdater = await attachDesktopUpdater(
      window,
      origin,
      userData,
      baseVersion,
      checkUpdate,
      () => app.quit(),
    );
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    try {
      const parsed = new URL(target);
      if (
        parsed.protocol === "https:" &&
        (["poe.game.qq.com", "www.pathofexile.com", "pathofexile.tw"].includes(parsed.hostname) ||
          (releaseRepository &&
            parsed.origin === "https://github.com" &&
            parsed.pathname.startsWith(`/${releaseRepository}/releases/`)))
      ) {
        void shell.openExternal(target);
      }
    } catch {
      /* deny invalid URLs */
    }
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, target) => {
    if (new URL(target).origin !== origin) event.preventDefault();
  });
  if (devUrl) {
    window.webContents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown" || input.isAutoRepeat) return;
      if (input.key === "F12") {
        event.preventDefault();
        window?.webContents.toggleDevTools();
      } else if (input.control && input.key.toLowerCase() === "r") {
        event.preventDefault();
        window?.webContents.reload();
      }
    });
  }
  window.on("close", (event) => {
    if (!quitting) {
      event.preventDefault();
      if (devUrl) app.quit();
      else window?.hide();
    }
  });
  tray = new Tray(icon);
  tray.setToolTip("PoE2 Copilot");
  tray.on("double-click", showWindow);
  tray.on("right-click", () => void updateTray());
  void updateTray();
  const shortcutRegistered = globalShortcut.register("Alt+D", () => {
    if (window?.isVisible() && !window.isMinimized()) window.hide();
    else {
      window?.setAlwaysOnTop(true);
      showWindow();
    }
  });
  await window.loadURL(url);
  showWindow();
  if (stagedBase) await signalStagedStartup(userData);
  if (!shortcutRegistered)
    void dialog.showMessageBox(window, {
      type: "warning",
      message: "快捷键注册失败",
      detail: "Alt+D 已被占用，仍可从系统托盘打开副屏。",
    });
}

if (process.argv.includes("--mcp")) {
  void bootStdio().catch(() => {
    process.stderr.write("PoE2 Copilot MCP 启动失败\n");
    app.exit(1);
  });
} else {
  void bootDesktop();
}

async function bootStdio(): Promise<void> {
  if (installedBase()) {
    const userData = app.getPath("userData");
    const staged = await stagedActiveVersion(userData, app.getVersion());
    if (staged) {
      try {
        const exe = await verifiedStagedExecutable(userData, staged);
        const child = spawn(exe, ["--mcp", `--user-data-dir=${userData}`], {
          stdio: "inherit",
          windowsHide: true,
        });
        const exitCode = await new Promise<number | null>((resolve, reject) => {
          child.once("error", reject);
          child.once("exit", resolve);
        });
        app.exit(exitCode ?? 1);
        return;
      } catch {
        // Keep the original stdio endpoint available if its staged copy is inaccessible.
      }
    }
  }
  const { startStdioServer } = await import("@poe2-copilot/mcp-server");
  // Windows Electron exposes a dummy process.stdin; the inherited pipe is fd 0.
  const stdin =
    process.platform === "win32"
      ? createReadStream("", { fd: 0, autoClose: false })
      : process.stdin;
  await startStdioServer(undefined, () => app.exit(0), stdin);
}

async function bootDesktop(): Promise<void> {
  if (!smokeReport && !app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  if (!smokeReport && installedBase() && process.env.POE2_SWITCH_ROLLBACK !== "1") {
    const userData = app.getPath("userData");
    const baseVersion = app.getVersion();
    const staged = await stagedActiveVersion(userData, baseVersion);
    if (staged) {
      try {
        await launchStagedAfterExit(userData, baseVersion, staged, true);
        app.exit(0);
        return;
      } catch {
        // The original install is usable when the launcher cannot start.
      }
    }
  }
  app.on("second-instance", showWindow);
  app.on("activate", showWindow);
  app.on("window-all-closed", () => {
    /* tray keeps daemon alive */
  });
  app.on("before-quit", (event) => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    globalShortcut.unregisterAll();
    tray?.destroy();
    void Promise.allSettled([closeUpdater?.(), daemon?.close()]).finally(() => app.quit());
  });
  void app
    .whenReady()
    .then(start)
    .catch(() => {
      if (process.env.POE2_SWITCH_TOKEN) {
        app.exit(1);
        return;
      }
      if (!smokeReport)
        dialog.showErrorBox("启动失败", "无法启动本地守护服务，请检查安装资源及数据目录。");
      app.quit();
    });
}
