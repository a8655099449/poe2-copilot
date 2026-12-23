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
const isCloud =
  process.env.DEFAULT_APP_PORT !== undefined ||
  process.env.PORT !== undefined ||
  process.platform !== "win32";
const rawWebPort =
  process.env.DEFAULT_APP_PORT ??
  (process.env.PORT && process.env.PORT !== process.env.NGINX_PORT ? process.env.PORT : undefined);
const webPort = Number(rawWebPort ?? (isCloud ? 3000 : 5173));
const daemonPort = Number(process.env.POE2_DAEMON_PORT ?? 18_888);

const env = {
  ...process.env,
  POE2_DATA_DIR: process.env.POE2_DATA_DIR ?? join(root, "data", "builds"),
  POE2_POB_USER_DIR: process.env.POE2_POB_USER_DIR ?? join(root, "data", "pob"),
  POE2_DAEMON_PORT: String(isProd ? webPort : daemonPort),
};

mkdirSync(env.POE2_DATA_DIR, { recursive: true });
mkdirSync(env.POE2_POB_USER_DIR, { recursive: true });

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

function spawnManaged(name, command, args, cwd, customEnv = env, onExit) {
  const child = spawn(command, args, {
    cwd,
    env: customEnv,
    stdio: ["ignore", "inherit", "inherit"],
  });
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

function resolveBin(fromDir, pkgName, binName = pkgName) {
  const req = createRequire(join(fromDir, "package.json"));
  const pkgJsonPath = req.resolve(`${pkgName}/package.json`);
  const pkgJson = req(`${pkgName}/package.json`);
  const binRel = typeof pkgJson.bin === "string" ? pkgJson.bin : pkgJson.bin?.[binName];
  if (typeof binRel !== "string" || binRel.length === 0) {
    throw new Error(`Unable to resolve bin "${binName}" from ${pkgJsonPath}`);
  }
  return resolve(dirname(pkgJsonPath), binRel);
}

function runBackendBuildAsync() {
  return new Promise((resolveBuild, rejectBuild) => {
    const child = spawn(
      process.execPath,
      [join(root, "scripts", "build-all.mjs"), "--backend-only"],
      {
        cwd: root,
        env,
        stdio: ["ignore", "inherit", "inherit"],
      },
    );
    child.once("error", rejectBuild);
    child.once("exit", (code) => {
      if (code === 0) resolveBuild();
      else rejectBuild(new Error(`后端构建退出码 ${code}`));
    });
  });
}

process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));

const rustExeName = process.platform === "win32" ? "poe2.exe" : "poe2";
function resolveRustDaemonBin() {
  const candidates = [
    process.env.POE2_RUST_BIN,
    join("/tmp/cargo-target/release", rustExeName),
    join("/tmp/cargo-target/debug", rustExeName),
    join(root, "target", "release", rustExeName),
    join(root, "target", "debug", rustExeName),
  ].filter((p) => typeof p === "string" && p.length > 0);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

const rustDaemonBin = resolveRustDaemonBin();
const coreBuilt = existsSync(join(root, "packages", "core", "dist", "index.js"));
const prodWebBuilt = existsSync(join(webDir, "dist", "index.html"));
const prodDaemonBuilt = existsSync(join(daemonDir, "dist", "index.js"));

if (isProd) {
  if (!prodWebBuilt || (!rustDaemonBin && (!coreBuilt || !prodDaemonBuilt))) {
    console.log("[poe2-copilot] 检测到生产构建产物缺失，正在完整编译工作区...");
    const build = spawnSync(process.execPath, [join(root, "scripts", "build-all.mjs")], {
      cwd: root,
      env,
      stdio: "inherit",
    });
    if (build.status !== 0) process.exit(build.status ?? 1);
  }
  const daemonCmd = rustDaemonBin ?? process.execPath;
  const daemonArgs = rustDaemonBin
    ? [
        "daemon",
        "--host",
        isCloud ? "0.0.0.0" : "127.0.0.1",
        "--port",
        String(webPort),
        "--web-dist",
        join(webDir, "dist"),
        ...(isCloud ? ["--cloud-web"] : []),
      ]
    : [
        join(daemonDir, "dist", "index.js"),
        "--host",
        isCloud ? "0.0.0.0" : "127.0.0.1",
        "--port",
        String(webPort),
        "--web-dist",
        join(webDir, "dist"),
        ...(isCloud ? ["--cloud-web"] : []),
      ];
  let prodExtraEnv = {};
  let prodChild = spawnManaged("Daemon", daemonCmd, daemonArgs, root, env);
  if (process.platform !== "win32") {
    void ensureCloudEngine(root)
      .then((res) => {
        if (stopping) return;
        const nextExtra = {
          ...(res.pobDir && !env.POE2_POB_DIR ? { POE2_POB_DIR: res.pobDir } : {}),
          ...(res.luajitPath && !env.POE2_LUAJIT_PATH
            ? { POE2_LUAJIT_PATH: res.luajitPath }
            : {}),
        };
        const envAdded =
          nextExtra.POE2_POB_DIR !== prodExtraEnv.POE2_POB_DIR ||
          nextExtra.POE2_LUAJIT_PATH !== prodExtraEnv.POE2_LUAJIT_PATH;
        prodExtraEnv = nextExtra;
        if ((res.changed || envAdded) && prodChild !== null) {
          const old = prodChild;
          prodChild = null;
          children.delete(old);
          old.removeAllListeners("exit");
          old.once("exit", () => {
            if (!stopping) {
              prodChild = spawnManaged("Daemon", daemonCmd, daemonArgs, root, {
                ...env,
                ...prodExtraEnv,
              });
            }
          });
          old.kill("SIGTERM");
        }
      })
      .catch((err) => {
        console.warn("[poe2-copilot] 生产模式后台准备 PoB2 引擎失败：", err);
      });
  }
} else {
  // 开发模式优先立即拉起 Vite 监听 3000 端口，确保容器健康检查秒过，再并行就绪后端 Daemon
  const viteBin = resolveBin(webDir, "vite");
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
  if (!rustDaemonBin && process.env.DISABLE_HMR !== "true") {
    try {
      tsxCli = resolveBin(daemonDir, "tsx");
    } catch {
      tsxCli = null;
    }
  }

  let daemonChild = null;
  let daemonExtraEnv = {};

  const startDaemonProc = () => {
    if (stopping) return;
    const baseArgs = ["--port", String(daemonPort), ...(isCloud ? ["--cloud-web"] : [])];
    const mergedEnv = { ...env, ...daemonExtraEnv };
    if (rustDaemonBin) {
      daemonChild = spawnManaged(
        "RustDaemon",
        rustDaemonBin,
        ["daemon", ...baseArgs],
        root,
        mergedEnv,
      );
    } else if (tsxCli !== null) {
      daemonChild = spawnManaged(
        "Daemon",
        process.execPath,
        [tsxCli, "watch", join(daemonDir, "src", "index.ts"), ...baseArgs],
        daemonDir,
        mergedEnv,
      );
    } else {
      daemonChild = spawnManaged(
        "Daemon",
        process.execPath,
        [join(daemonDir, "dist", "index.js"), ...baseArgs],
        daemonDir,
        mergedEnv,
      );
    }
  };

  void (async () => {
    try {
      if (!rustDaemonBin && (!coreBuilt || !prodDaemonBuilt)) {
        console.log("[poe2-copilot] 检测到后端构建产物缺失，正在后台编译核心包...");
        await runBackendBuildAsync();
      }
      if (stopping) return;
      startDaemonProc();

      if (process.platform !== "win32") {
        const res = await ensureCloudEngine(root);
        if (stopping) return;
        const nextExtra = {
          ...(res.pobDir && !env.POE2_POB_DIR ? { POE2_POB_DIR: res.pobDir } : {}),
          ...(res.luajitPath && !env.POE2_LUAJIT_PATH
            ? { POE2_LUAJIT_PATH: res.luajitPath }
            : {}),
        };
        const envAdded =
          nextExtra.POE2_POB_DIR !== daemonExtraEnv.POE2_POB_DIR ||
          nextExtra.POE2_LUAJIT_PATH !== daemonExtraEnv.POE2_LUAJIT_PATH;
        daemonExtraEnv = nextExtra;
        if ((res.changed || envAdded) && daemonChild !== null) {
          console.log("[poe2-copilot] PoB2 云端引擎已就绪，正在重载 Daemon 以启用模拟计算...");
          const old = daemonChild;
          daemonChild = null;
          children.delete(old);
          old.removeAllListeners("exit");
          old.once("exit", () => {
            if (!stopping) startDaemonProc();
          });
          old.kill("SIGTERM");
        }
      }
    } catch (err) {
      console.error("[poe2-copilot] 后台编译或启动 Daemon 失败：", err);
      stopAll(1);
    }
  })();
}
