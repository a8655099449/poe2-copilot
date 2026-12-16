import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureCloudEngine } from "./bootstrap-cloud-engine.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const daemonDir = join(root, "apps", "daemon");
const webDir = join(root, "apps", "web");
const isProd = process.argv.includes("--prod");
const isCloud = process.env.PORT !== undefined || process.platform !== "win32";
const webPort = Number(process.env.PORT ?? (isCloud ? 3000 : 5173));
const daemonPort = Number(process.env.POE2_DAEMON_PORT ?? 18_888);

const env = {
  ...process.env,
  POE2_DATA_DIR: process.env.POE2_DATA_DIR ?? join(root, "data", "builds"),
  POE2_POB_USER_DIR: process.env.POE2_POB_USER_DIR ?? join(root, "data", "pob"),
  POE2_DAEMON_PORT: String(isProd ? webPort : daemonPort),
};

mkdirSync(env.POE2_DATA_DIR, { recursive: true });
mkdirSync(env.POE2_POB_USER_DIR, { recursive: true });

const coreBuilt = existsSync(join(root, "packages", "core", "dist", "index.js"));
const prodWebBuilt = existsSync(join(webDir, "dist", "index.html"));
const prodDaemonBuilt = existsSync(join(daemonDir, "dist", "index.js"));

if (!coreBuilt || (isProd && (!prodWebBuilt || !prodDaemonBuilt))) {
  console.log("[poe2-copilot] 检测到构建产物缺失，正在首次编译工作区...");
  const build = spawnSync(process.execPath, [join(root, "scripts", "build-all.mjs")], {
    cwd: root,
    env,
    stdio: "inherit",
  });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const children = new Set();
let stopping = false;

function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of [...children].reverse()) {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  }
  process.exitCode = code;
}

function spawnManaged(name, command, args, cwd, onExit) {
  const child = spawn(command, args, { cwd, env, stdio: ["ignore", "inherit", "inherit"] });
  children.add(child);
  child.once("error", (err) => {
    console.error(`[poe2-copilot] ${name} 启动失败：${err.message}`);
    stopAll(1);
  });
  child.once("exit", (code) => {
    children.delete(child);
    if (stopping) return;
    if (onExit) {
      onExit(code ?? 0);
      return;
    }
    stopAll(code ?? 0);
  });
  return child;
}

function resolveBin(fromDir, specifier) {
  const req = createRequire(join(fromDir, "package.json"));
  return req.resolve(specifier);
}

process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));

if (isProd) {
  await ensureCloudEngine(root);
  const daemonArgs = [
    join(daemonDir, "dist", "index.js"),
    "--host",
    isCloud ? "0.0.0.0" : "127.0.0.1",
    "--port",
    String(webPort),
    "--web-dist",
    join(webDir, "dist"),
    ...(isCloud ? ["--cloud-web"] : []),
  ];
  spawnManaged("Daemon", process.execPath, daemonArgs, root);
} else {
  const viteBin = resolveBin(webDir, "vite/bin/vite.js");
  const viteArgs = [
    viteBin,
    "--host",
    isCloud ? "0.0.0.0" : "127.0.0.1",
    "--port",
    String(webPort),
    "--strictPort",
  ];
  spawnManaged("Vite", process.execPath, viteArgs, webDir);

  let tsxCli = null;
  try {
    tsxCli = resolveBin(daemonDir, "tsx/cli");
  } catch {
    tsxCli = null;
  }

  let daemonChild = null;
  const startDaemonProc = () => {
    const baseArgs = ["--port", String(daemonPort), ...(isCloud ? ["--cloud-web"] : [])];
    if (tsxCli !== null) {
      daemonChild = spawnManaged(
        "Daemon",
        process.execPath,
        [tsxCli, "watch", join(daemonDir, "src", "index.ts"), ...baseArgs],
        daemonDir,
      );
    } else {
      daemonChild = spawnManaged(
        "Daemon",
        process.execPath,
        [join(daemonDir, "dist", "index.js"), ...baseArgs],
        daemonDir,
      );
    }
  };
  startDaemonProc();

  if (process.platform !== "win32") {
    void ensureCloudEngine(root).then((res) => {
      if (stopping || !res.changed || daemonChild === null) return;
      console.log("[poe2-copilot] PoB2 云端引擎已就绪，正在重载 Daemon 以启用模拟计算...");
      const old = daemonChild;
      daemonChild = null;
      children.delete(old);
      old.removeAllListeners("exit");
      old.once("exit", () => {
        if (!stopping) startDaemonProc();
      });
      old.kill("SIGTERM");
    });
  }
}
