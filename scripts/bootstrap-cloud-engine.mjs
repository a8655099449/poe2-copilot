import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const POB_REPO = "https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2.git";
const LUAJIT_REPO = "https://github.com/LuaJIT/LuaJIT.git";

function commandExists(cmd) {
  const checker = process.platform === "win32" ? "where" : "which";
  return spawnSync(checker, [cmd], { stdio: "ignore" }).status === 0;
}

function runAsync(command, args, cwd) {
  return new Promise((resolveRun) => {
    const child = spawn(command, args, { cwd, stdio: "inherit" });
    child.once("error", () => resolveRun(false));
    child.once("exit", (code) => resolveRun(code === 0));
  });
}

function hasLuajit(repoRoot) {
  const bin = process.platform === "win32" ? "luajit.exe" : "luajit";
  return (
    existsSync(join(repoRoot, "vendor", "luajit", bin)) ||
    existsSync(join(repoRoot, "vendor", bin)) ||
    (process.platform !== "win32" &&
      (existsSync("/usr/local/bin/luajit") || existsSync("/usr/bin/luajit")))
  );
}

/**
 * 在非 Windows 云端容器（如 AI Studio Linux 沙盒）下自动补齐 PoB2 数据目录与 LuaJIT 二进制。
 * 绝不抛错中断 Web 界面启动；成功后返回 changed=true 以便重启 Daemon 启用真实模拟引擎。
 */
export async function ensureCloudEngine(
  repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), ".."),
) {
  if (process.platform === "win32") return { changed: false, ready: false };

  let changed = false;
  const vendorDir = join(repoRoot, "vendor");
  const pobDir = join(vendorDir, "pob2");
  const wrapperPath = join(pobDir, "src", "HeadlessWrapper.lua");

  if (!existsSync(wrapperPath)) {
    if (!commandExists("git")) {
      console.warn("[cloud-engine] 未检测到 git，跳过自动拉取 PoB2 数据目录。");
    } else {
      mkdirSync(vendorDir, { recursive: true });
      console.log("[cloud-engine] 正在浅克隆 PathOfBuilding-PoE2 到 vendor/pob2 ...");
      const ok = await runAsync("git", ["clone", "--depth", "1", POB_REPO, pobDir], repoRoot);
      if (ok && existsSync(wrapperPath)) {
        changed = true;
        console.log("[cloud-engine] PoB2 数据目录就绪。");
      } else {
        console.warn("[cloud-engine] 拉取 PathOfBuilding-PoE2 失败，将保持无引擎模式。");
      }
    }
  }

  if (!hasLuajit(repoRoot)) {
    const luajitDir = join(vendorDir, "luajit");
    const targetBin = join(luajitDir, "luajit");
    const hasCompiler = commandExists("make") && (commandExists("gcc") || commandExists("cc"));
    if (commandExists("git") && hasCompiler) {
      const srcDir = join(vendorDir, "luajit-source");
      mkdirSync(vendorDir, { recursive: true });
      const cloned = existsSync(join(srcDir, "src", "Makefile"))
        ? true
        : await runAsync(
            "git",
            ["clone", "--depth", "1", "--branch", "v2.1", LUAJIT_REPO, srcDir],
            repoRoot,
          );
      if (cloned) {
        console.log("[cloud-engine] 正在编译 Linux LuaJIT v2.1 ...");
        const jobs = Math.max(1, Math.min(4, cpus().length));
        const built = await runAsync("make", [`-j${jobs}`], join(srcDir, "src"));
        const builtBin = join(srcDir, "src", "luajit");
        if (built && existsSync(builtBin)) {
          mkdirSync(luajitDir, { recursive: true });
          cpSync(builtBin, targetBin);
          chmodSync(targetBin, 0o755);
          changed = true;
          console.log("[cloud-engine] Linux LuaJIT 编译完成。");
        }
      }
    } else {
      console.warn("[cloud-engine] 未检测到预装 luajit 或 gcc/make，跳过编译。");
    }
  }

  return { changed, ready: existsSync(wrapperPath) && hasLuajit(repoRoot) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await ensureCloudEngine();
  console.log("[cloud-engine]", JSON.stringify(result));
}
