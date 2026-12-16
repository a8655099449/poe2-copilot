import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workspaces = [
  "@poe2-copilot/contracts",
  "@poe2-copilot/pob-bridge",
  "@poe2-copilot/trade",
  "@poe2-copilot/core",
  "@poe2-copilot/cli",
  "@poe2-copilot/mcp-server",
  "@poe2-copilot/daemon",
  "@poe2-copilot/web",
];

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const execPath = process.env.npm_execpath ?? "";
const isPnpm = execPath.toLowerCase().includes("pnpm");

if (isPnpm) {
  run(process.execPath, [execPath, "-r", "--if-present", "build"]);
} else {
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  for (const name of workspaces) {
    run(npmCmd, ["run", "build", `--workspace=${name}`]);
  }
}
