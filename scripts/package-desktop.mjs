import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { verifiedWindowsChecksum, windowsSigningOptions } from "./windows-signing.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const desktop = join(root, "apps", "desktop");
const desktopFilter = "@poe2-copilot/desktop";

function run(label, command, args, options = {}) {
  console.log(`\n${label}`);
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${label}失败（${result.signal ?? result.status}）`);
}

async function main() {
  const { values } = parseArgs({
    options: {
      portable: { type: "boolean" },
      appx: { type: "boolean" },
      "electron-dist": { type: "string" },
      "require-signature": { type: "boolean" },
      "unsigned-preview": { type: "boolean" },
    },
  });
  const pnpm = process.env.npm_execpath;
  if (process.platform !== "win32" || !pnpm)
    throw new Error("请在 Windows 下通过 pnpm pack:desktop 运行。");

  const isAppx = values.appx === true;
  const requireSignature = values["require-signature"] === true;
  if (requireSignature && values["unsigned-preview"])
    throw new Error("未签名预览和正式签名不能同时启用。");
  if (isAppx && (requireSignature || values.portable || values["unsigned-preview"]))
    throw new Error("Microsoft Store AppX 包由商店统一签名，不能与签名、便携版或预览选项同时启用。");
  const signing = requireSignature ? windowsSigningOptions(process.env, true) : null;
  const releaseDir = isAppx
    ? "release/store"
    : signing
      ? "release/signed-installers"
      : "release/installers";
  const output = join(desktop, releaseDir);
  const electronDist = values["electron-dist"];
  const electronArgs = electronDist ? [`--config.electronDist=${resolve(electronDist)}`] : [];
  const winTargets = isAppx ? ["appx"] : ["nsis", ...(values.portable ? ["portable"] : [])];
  const node = process.execPath;
  run("整理内置 PoB2 和 LuaJIT", node, [join(root, "scripts", "pack-engine.mjs")]);
  run("编译工作区", node, [pnpm, "build"]);
  run(isAppx ? "生成 Microsoft Store AppX 安装包" : "生成 Windows 安装包", node, [
    pnpm,
    "--filter",
    desktopFilter,
    "exec",
    "electron-builder",
    "--config",
    "electron-builder.json",
    `--config.directories.output=${releaseDir}`,
    ...(signing?.builderArgs ?? []),
    ...electronArgs,
    "--publish",
    "never",
    "--win",
    ...winTargets,
    "--x64",
  ], signing ? {} : { env: { ...process.env, WIN_CSC_LINK: "", CSC_LINK: "" } });

  const temp = await mkdtemp(join(tmpdir(), "poe2-installer-check-"));
  try {
    const reportPath = join(temp, "smoke.json");
    const executable = join(output, "win-unpacked", "PoE2 Copilot.exe");
    if (signing) verifiedWindowsChecksum(executable, signing.publisher);
    const verification = spawnSync(executable, [`--smoke-report=${reportPath}`], {
      windowsHide: true,
      stdio: "ignore",
      timeout: 90_000,
    });
    if (verification.error) throw verification.error;
    const report = JSON.parse(await readFile(reportPath, "utf8"));
    if (
      verification.status !== 0 ||
      report.ok !== true ||
      report.packaged !== true ||
      !report.mcp?.activityId
    )
      throw new Error(`打包程序自检失败（${report.error ?? `退出码 ${verification.status}`}）`);
    console.log(
      `自检通过，MCP HTTP 握手、${report.mcp.toolCount} 个工具、PoB2 计算和 AI 活动上报可用。`,
    );

    const { version } = JSON.parse(await readFile(join(desktop, "package.json"), "utf8"));
    if (isAppx) {
      const appx = join(output, `PoE2-Copilot-${version}-x64.appx`);
      const info = await stat(appx);
      console.log(`已生成 Microsoft Store AppX 包（未签名，待商店审核后由微软统一签名）。`);
      console.log(`AppX 包 ${appx}（${(info.size / 1024 ** 2).toFixed(1)} MiB）`);
      return;
    }
    const { windowsInstallerName, windowsUpdateBundleName } = await import("../packages/contracts/dist/index.js");
    const installer = join(output, windowsInstallerName(version));
    const portable = values.portable ? join(output, `PoE2 Copilot ${version}.exe`) : undefined;
    if (signing) {
      if (portable) verifiedWindowsChecksum(portable, signing.publisher);
      const checksum = verifiedWindowsChecksum(installer, signing.publisher);
      await writeFile(`${installer}.sha256`, `${checksum}  ${basename(installer)}\n`);
      console.log(`Windows 签名与时间戳验证通过。SHA-256 ${checksum}`);
    } else {
      console.log("已生成未签名安装包。");
    }
    const info = await stat(installer);
    console.log(`安装包 ${installer}（${(info.size / 1024 ** 2).toFixed(1)} MiB）`);
    const bundle = join(output, windowsUpdateBundleName(version));
    const archive = `${bundle}.tmp`;
    await rm(archive, { force: true });
    try {
      run("生成后台更新 ZIP", "powershell.exe", [
        "-NoProfile", "-NonInteractive", "-Command",
        "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($env:POE2_ARCHIVE_SOURCE, $env:POE2_ARCHIVE_TARGET)",
      ], {
        env: { ...process.env, POE2_ARCHIVE_SOURCE: join(output, "win-unpacked"), POE2_ARCHIVE_TARGET: archive },
      });
      await rename(archive, bundle);
    } finally {
      await rm(archive, { force: true });
    }
    console.log(`更新 ZIP ${bundle}`);
    if (portable) console.log(`便携版 ${portable}`);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
