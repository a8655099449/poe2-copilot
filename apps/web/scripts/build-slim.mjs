import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const webDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(webDir, "../..");
const candidates = [
  resolve(webDir, "node_modules/vite/bin/vite.js"),
  resolve(repoRoot, "node_modules/vite/bin/vite.js"),
];
const viteBin = candidates.find((candidate) => existsSync(candidate));

if (!viteBin) {
  console.error("无法定位 vite/bin/vite.js，请先执行 pnpm install。");
  process.exit(1);
}

const result = spawnSync(process.execPath, [viteBin, "build"], {
  cwd: webDir,
  stdio: "inherit",
  env: {
    ...process.env,
    VITE_SLIM_PACKS: "1",
  },
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}

process.exit(result.status ?? 1);
