import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** src/detect.ts 与 dist/detect.js 的上一级都是 packages/pob-bridge。 */
const PACKAGE_ROOT = fileURLToPath(new URL("..", import.meta.url));

export interface DetectOptions {
  env?: NodeJS.ProcessEnv;
  repoRoot?: string;
  packageRoot?: string;
  assetsDir?: string;
}

export interface PobRuntimeDetection {
  readonly luajitPath: string | null;
  readonly pobDir: string | null;
  readonly bridgeScript: string | null;
  readonly engineReady: boolean;
  readonly envFlags: {
    readonly POE2_LUAJIT_PATH: boolean;
    readonly POE2_POB_DIR: boolean;
  };
  readonly checked: readonly string[];
}

function firstExistingPath(candidates: readonly (string | undefined)[]): {
  found: string | null;
  checked: string[];
} {
  const checked: string[] = [];
  for (const candidate of candidates) {
    if (candidate === undefined || candidate.trim().length === 0) continue;
    checked.push(candidate);
    if (existsSync(candidate)) return { found: candidate, checked };
  }
  return { found: null, checked };
}

function luajitBinaryName(): string {
  return process.platform === "win32" ? "luajit.exe" : "luajit";
}

/**
 * 探测 Headless PoB2 运行环境：环境变量优先，其次外置已安装资源包 assets/pob2，最后仓库内 vendor/。
 * 仅做只读存在性检查，绝不自动下载或修改用户环境。
 */
export function detectPobRuntime(options: DetectOptions = {}): PobRuntimeDetection {
  const env = options.env ?? process.env;
  const packageRoot = options.packageRoot ?? PACKAGE_ROOT;
  const repoRoot = options.repoRoot ?? resolve(packageRoot, "..", "..");
  const assetsDir = options.assetsDir ?? env.POE2_ASSETS_DIR;
  const packedPobRoot =
    assetsDir !== undefined && assetsDir.trim().length > 0 ? join(assetsDir, "pob2") : undefined;

  const luajit = firstExistingPath([
    env.POE2_LUAJIT_PATH,
    packedPobRoot ? join(packedPobRoot, "luajit", luajitBinaryName()) : undefined,
    packedPobRoot ? join(packedPobRoot, luajitBinaryName()) : undefined,
    join(repoRoot, "vendor", "luajit", luajitBinaryName()),
    join(repoRoot, "vendor", luajitBinaryName()),
    ...(process.platform === "win32" ? [] : ["/usr/local/bin/luajit", "/usr/bin/luajit"]),
  ]);
  const pob = firstExistingPath([
    env.POE2_POB_DIR,
    packedPobRoot ? join(packedPobRoot, "pob2-slim") : undefined,
    packedPobRoot ? join(packedPobRoot, "pob2") : undefined,
    join(repoRoot, "vendor", "pob2"),
    join(repoRoot, "vendor", "pob2-slim"),
  ]);
  const bridge = firstExistingPath([
    packedPobRoot ? join(packedPobRoot, "headless_bridge.lua") : undefined,
    join(packageRoot, "lua", "headless_bridge.lua"),
  ]);

  return {
    luajitPath: luajit.found,
    pobDir: pob.found,
    bridgeScript: bridge.found,
    engineReady: luajit.found !== null && pob.found !== null && bridge.found !== null,
    envFlags: {
      POE2_LUAJIT_PATH:
        env.POE2_LUAJIT_PATH !== undefined && env.POE2_LUAJIT_PATH.trim().length > 0,
      POE2_POB_DIR: env.POE2_POB_DIR !== undefined && env.POE2_POB_DIR.trim().length > 0,
    },
    checked: [...luajit.checked, ...pob.checked, ...bridge.checked],
  };
}
