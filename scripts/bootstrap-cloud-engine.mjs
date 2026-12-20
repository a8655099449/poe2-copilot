import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const POB_REPO = "https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2.git";
const POB_TAG = process.env.POE2_CLOUD_POB_TAG ?? "v0.25.0";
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

function findExistingLuajit(repoRoot, cloudVendorDir) {
  const bin = process.platform === "win32" ? "luajit.exe" : "luajit";
  const candidates = [
    join(cloudVendorDir, "luajit", bin),
    join(repoRoot, "vendor", "luajit", bin),
    join(repoRoot, "vendor", bin),
    ...(process.platform !== "win32" ? ["/usr/local/bin/luajit", "/usr/bin/luajit"] : []),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * 在非 Windows 云端容器（如 AI Studio Linux 沙盒）下自动将 PoB2 数据与 LuaJIT 准备到系统临时缓存目录，
 * 避免在工作区内产生 vendor/ 大目录或嵌套 .git 导致容器文件同步阻塞。
 */
export async function ensureCloudEngine(
  repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), ".."),
) {
  if (process.platform === "win32") {
    return { changed: false, ready: false, pobDir: null, luajitPath: null };
  }

  let changed = false;
  const cloudVendorDir = join(tmpdir(), "poe2-copilot-cloud-vendor");
  const repoPobDir = join(repoRoot, "vendor", "pob2");
  let pobDir = existsSync(join(repoPobDir, "src", "HeadlessWrapper.lua"))
    ? repoPobDir
    : join(cloudVendorDir, "pob2");
  let wrapperPath = join(pobDir, "src", "HeadlessWrapper.lua");

  if (!existsSync(wrapperPath)) {
    if (!commandExists("git")) {
      console.warn("[cloud-engine] 未检测到 git，跳过自动拉取 PoB2 数据目录。");
    } else {
      const tmpPobDir = join(cloudVendorDir, `pob2-tmp-${process.pid}`);
      rmSync(tmpPobDir, { recursive: true, force: true });
      mkdirSync(cloudVendorDir, { recursive: true });
      console.log(`[cloud-engine] 正在浅克隆 PathOfBuilding-PoE2 (${POB_TAG}) 到系统临时缓存 ...`);
      const ok = await runAsync(
        "git",
        ["clone", "--depth", "1", "--branch", POB_TAG, POB_REPO, tmpPobDir],
        cloudVendorDir,
      );
      if (ok && existsSync(join(tmpPobDir, "src", "HeadlessWrapper.lua"))) {
        rmSync(join(tmpPobDir, ".git"), { recursive: true, force: true });
        if (!existsSync(wrapperPath)) {
          rmSync(pobDir, { recursive: true, force: true });
          cpSync(tmpPobDir, pobDir, { recursive: true });
          changed = true;
        }
        rmSync(tmpPobDir, { recursive: true, force: true });
        console.log("[cloud-engine] PoB2 数据目录就绪。");
      } else {
        rmSync(tmpPobDir, { recursive: true, force: true });
        console.warn("[cloud-engine] 拉取 PathOfBuilding-PoE2 失败，将保持无引擎模式。");
      }
    }
  }

  let luajitPath = findExistingLuajit(repoRoot, cloudVendorDir);
  if (!luajitPath) {
    const luajitDir = join(cloudVendorDir, "luajit");
    const targetBin = join(luajitDir, "luajit");
    const hasCompiler = commandExists("make") && (commandExists("gcc") || commandExists("cc"));
    if (commandExists("git") && hasCompiler) {
      const srcDir = join(cloudVendorDir, `luajit-source-${process.pid}`);
      const tmpBin = join(luajitDir, `luajit.tmp.${process.pid}`);
      rmSync(srcDir, { recursive: true, force: true });
      mkdirSync(cloudVendorDir, { recursive: true });
      const cloned = await runAsync(
        "git",
        ["clone", "--depth", "1", "--branch", "v2.1", LUAJIT_REPO, srcDir],
        cloudVendorDir,
      );
      if (cloned) {
        console.log("[cloud-engine] 正在编译 Linux LuaJIT v2.1 ...");
        const jobs = Math.max(1, Math.min(2, cpus().length));
        const built = await runAsync("make", [`-j${jobs}`], join(srcDir, "src"));
        const builtBin = join(srcDir, "src", "luajit");
        if (built && existsSync(builtBin)) {
          mkdirSync(luajitDir, { recursive: true });
          cpSync(builtBin, tmpBin);
          chmodSync(tmpBin, 0o755);
          if (!existsSync(targetBin)) {
            cpSync(tmpBin, targetBin);
            chmodSync(targetBin, 0o755);
            changed = true;
          }
          rmSync(tmpBin, { force: true });
          luajitPath = targetBin;
          console.log("[cloud-engine] Linux LuaJIT 编译完成。");
        }
      }
      rmSync(srcDir, { recursive: true, force: true });
    } else {
      console.warn("[cloud-engine] 未检测到预装 luajit 或 gcc/make，跳过编译。");
    }
  }

  const hasWrapper = existsSync(wrapperPath);
  if (!hasWrapper) pobDir = null;
  return {
    changed,
    ready: Boolean(hasWrapper && luajitPath),
    pobDir,
    luajitPath,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await ensureCloudEngine();
  console.log("[cloud-engine]", JSON.stringify(result));
}
