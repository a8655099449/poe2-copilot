import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const backendOnly = process.argv.includes("--backend-only");

const backendTsConfigs = [
  "packages/contracts/tsconfig.build.json",
  "packages/pob-bridge/tsconfig.build.json",
  "packages/trade/tsconfig.build.json",
  "packages/core/tsconfig.build.json",
  "packages/cli/tsconfig.build.json",
  "packages/mcp-server/tsconfig.build.json",
  "apps/daemon/tsconfig.build.json",
];

function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const tscBin = resolve(root, "node_modules", "typescript", "bin", "tsc");
const execPath = process.env.npm_execpath ?? "";
const isPnpm = execPath.toLowerCase().includes("pnpm");

if (existsSync(tscBin)) {
  for (const relConfig of backendTsConfigs) {
    run(process.execPath, [tscBin, "-p", resolve(root, relConfig)]);
  }
  if (!backendOnly) {
    if (isPnpm) {
      run(process.execPath, [execPath, "--filter", "@poe2-copilot/web", "build"]);
      if (
        existsSync(resolve(root, "apps/desktop/node_modules/electron")) ||
        existsSync(resolve(root, "node_modules/electron"))
      ) {
        run(process.execPath, [execPath, "--filter", "@poe2-copilot/desktop", "build"]);
      }
    } else {
      const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
      run(npmCmd, ["run", "build", "--workspace=@poe2-copilot/web"]);
    }
  }
} else if (isPnpm) {
  const targets = backendOnly
    ? [
        "@poe2-copilot/contracts",
        "@poe2-copilot/pob-bridge",
        "@poe2-copilot/trade",
        "@poe2-copilot/core",
        "@poe2-copilot/cli",
        "@poe2-copilot/mcp-server",
        "@poe2-copilot/daemon",
      ]
    : [
        "@poe2-copilot/contracts",
        "@poe2-copilot/pob-bridge",
        "@poe2-copilot/trade",
        "@poe2-copilot/core",
        "@poe2-copilot/cli",
        "@poe2-copilot/mcp-server",
        "@poe2-copilot/daemon",
        "@poe2-copilot/web",
        "@poe2-copilot/desktop",
      ];
  for (const name of targets) {
    run(process.execPath, [execPath, "--filter", name, "build"]);
  }
} else {
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const targets = backendOnly
    ? [
        "@poe2-copilot/contracts",
        "@poe2-copilot/pob-bridge",
        "@poe2-copilot/trade",
        "@poe2-copilot/core",
        "@poe2-copilot/cli",
        "@poe2-copilot/mcp-server",
        "@poe2-copilot/daemon",
      ]
    : [
        "@poe2-copilot/contracts",
        "@poe2-copilot/pob-bridge",
        "@poe2-copilot/trade",
        "@poe2-copilot/core",
        "@poe2-copilot/cli",
        "@poe2-copilot/mcp-server",
        "@poe2-copilot/daemon",
        "@poe2-copilot/web",
      ];
  for (const name of targets) {
    run(npmCmd, ["run", "build", `--workspace=${name}`]);
  }
}
