import { spawn, spawnSync } from "node:child_process";
import { watch } from "node:fs";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const desktop = join(root, "apps", "desktop");
const dist = join(desktop, "dist");
const devUrl = "http://127.0.0.1:5173";
const env = {
  ...process.env,
  POE2_DATA_DIR: join(root, "data", "builds"),
  POE2_POB_USER_DIR: join(root, "data", "pob"),
  POE2_DAEMON_PORT: "18888",
  POE2_DEV_URL: devUrl,
};
const pnpm = process.env.npm_execpath;
const children = new Set();
const intentionalStops = new WeakSet();
let stopping = false;
let electron;
let distWatcher;
let restartTimer;
let restartChain = Promise.resolve();

function stopChild(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  intentionalStops.add(child);
  if (process.platform === "win32") {
    // Only terminate the process trees created by this launcher, including LuaJIT/tsx children.
    const result = spawnSync("taskkill.exe", ["/pid", String(child.pid), "/t", "/f"], {
      stdio: "ignore",
      timeout: 5000,
    });
    if (result.status !== 0) child.kill();
  } else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      /* already exited */
    }
  }
}

function shutdown(code) {
  if (stopping) return;
  stopping = true;
  clearTimeout(restartTimer);
  distWatcher?.close();
  for (const child of [...children].reverse()) stopChild(child);
  process.exitCode = code;
}

function launch(name, command, args, cwd = root, oneShot = false) {
  const child = spawn(command, args, {
    cwd,
    env,
    stdio: ["ignore", "inherit", "inherit"],
    detached: process.platform !== "win32",
  });
  children.add(child);
  child.once("error", () => {
    console.error(`[desktop] ${name} 启动失败`);
    shutdown(1);
  });
  child.once("exit", (code) => {
    children.delete(child);
    if (stopping || intentionalStops.has(child) || (oneShot && code === 0)) return;
    if (name !== "Electron" || code !== 0) console.error(`[desktop] ${name} 已退出`);
    shutdown(code === 0 && name === "Electron" ? 0 : 1);
  });
  return child;
}

function runPnpm(name, args, oneShot = false) {
  if (!pnpm) throw new Error("请使用 pnpm dev:desktop 启动");
  return launch(name, process.execPath, [pnpm, ...args], root, oneShot);
}

function waitExit(child) {
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error("桌面编译失败"))));
  });
}

async function assertPortFree(port) {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", () => reject(new Error(`端口 ${port} 已被占用，请先停止现有开发服务`)));
    server.listen({ host: "127.0.0.1", port, exclusive: true }, () => server.close(resolve));
  });
}

async function waitForVite() {
  const deadline = Date.now() + 45_000;
  while (!stopping && Date.now() < deadline) {
    try {
      const [page, api] = await Promise.all([
        fetch(devUrl, { signal: AbortSignal.timeout(1000) }),
        fetch(`${devUrl}/api/v1/system/status`, { signal: AbortSignal.timeout(1000) }),
      ]);
      if (page.ok && api.ok && (await api.json()).ok === true) return;
    } catch {
      /* Vite or daemon is still starting */
    }
    await delay(250);
  }
  throw new Error("等待 Vite 与 daemon API 就绪超时");
}

async function desktopSnapshot() {
  const names = (await readdir(dist)).filter((name) => name.endsWith(".js")).sort();
  return JSON.stringify(
    await Promise.all(names.map(async (name) => [name, await readFile(join(dist, name), "utf8")])),
  );
}

async function main() {
  await assertPortFree(18888);
  await assertPortFree(5173);
  await mkdir(env.POE2_POB_USER_DIR, { recursive: true });
  if (stopping) return;
  const filter = [
    "--filter",
    "@poe2-copilot/desktop",
    "exec",
    "tsc",
    "-p",
    "tsconfig.json",
    "--noEmitOnError",
  ];
  await waitExit(runPnpm("桌面初次编译", filter, true));
  if (stopping) return;
  runPnpm("daemon", ["--filter", "@poe2-copilot/daemon", "dev", "--port", "18888"]);
  runPnpm("Vite", ["--filter", "@poe2-copilot/web", "dev", "--host", "127.0.0.1", "--strictPort"]);
  runPnpm("tsc watch", [...filter, "--watch", "--preserveWatchOutput"]);
  await waitForVite();
  if (stopping) return;

  const require = createRequire(join(desktop, "package.json"));
  const electronPath = require("electron");
  const devUserData = join(root, "data", "desktop-dev");
  const startElectron = () =>
    launch("Electron", electronPath, [".", `--user-data-dir=${devUserData}`], desktop);
  let snapshot = await desktopSnapshot();
  if (stopping) return;
  electron = startElectron();
  // Renderer updates arrive directly via Vite HMR. Restart only for changed main-process JS.
  distWatcher = watch(dist, (_event, filename) => {
    if (!filename?.endsWith(".js") || stopping) return;
    clearTimeout(restartTimer);
    restartTimer = setTimeout(() => {
      restartChain = restartChain
        .then(async () => {
          if (stopping) return;
          const next = await desktopSnapshot();
          if (stopping || snapshot === next) return;
          snapshot = next;
          const previous = electron;
          if (previous.exitCode === null && previous.signalCode === null) {
            const exited = new Promise((resolve) => previous.once("exit", resolve));
            stopChild(previous);
            await Promise.race([
              exited,
              delay(5000, undefined, { ref: false }).then(() => {
                throw new Error("Electron 退出超时");
              }),
            ]);
          }
          if (!stopping) electron = startElectron();
        })
        .catch(() => {
          console.error("[desktop] 主进程热重启失败");
          shutdown(1);
        });
    }, 300);
  });
  distWatcher.on("error", () => shutdown(1));
  console.log("[desktop] 已启动：Vite HMR / Electron F12 / Ctrl+R；关闭桌面窗口或 Ctrl+C 退出。");
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
main().catch((error) => {
  if (!stopping) console.error(`[desktop] ${error.message}`);
  shutdown(1);
});
