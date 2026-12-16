import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { stat, truncate, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import type { WindowsUpdateInstaller } from "@poe2-copilot/contracts";

const github = "https://github.com";
const assetOrigins = new Set([
  "https://release-assets.githubusercontent.com",
  "https://objects.githubusercontent.com",
]);
const run = promisify(execFile);
const powershell = join(
  process.env.SystemRoot ?? "C:\\Windows",
  "System32",
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe",
);
const powershellEnvironment = () => ({
  ...process.env,
  PSModulePath: join(dirname(powershell), "Modules"),
});

function powershellArgs(script: string): string[] {
  return [
    "-NoProfile",
    "-NonInteractive",
    "-EncodedCommand",
    Buffer.from(script, "utf16le").toString("base64"),
  ];
}

export async function runUpdatePowerShell(
  script: string,
  variables: Record<string, string>,
  timeout: number,
  signal?: AbortSignal,
): Promise<string> {
  const { stdout } = await run(powershell, powershellArgs(script), {
    ...(signal ? { signal } : {}),
    timeout,
    windowsHide: true,
    env: { ...powershellEnvironment(), ...variables },
  });
  return stdout.trim();
}

export async function startUpdateWorker(
  script: string,
  variables: Record<string, string>,
): Promise<void> {
  await runUpdatePowerShell(
    `
$ErrorActionPreference = 'Stop'
Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList @(
  '-NoProfile','-NonInteractive','-EncodedCommand',$env:POE2_UPDATE_SCRIPT
) -WindowStyle Hidden
`,
    { ...variables, POE2_UPDATE_SCRIPT: Buffer.from(script, "utf16le").toString("base64") },
    10_000,
  );
}

class DownloadError extends Error {}

async function downloadResponse(
  url: string,
  offset: number,
  signal: AbortSignal,
  request: typeof fetch,
) {
  let target = new URL(url);
  if (target.origin !== github) throw new DownloadError("更新地址无效。");
  const headers = {
    "accept-encoding": "identity",
    ...(offset ? { range: `bytes=${offset}-` } : {}),
  };
  for (let redirects = 0; redirects < 5; redirects++) {
    const response = await request(target, { redirect: "manual", headers, signal });
    if ((response.status === 200 || response.status === 206) && response.body) {
      return {
        body: response.body,
        status: response.status,
        range: response.headers.get("content-range"),
      };
    }
    await response.body?.cancel();
    if (response.status === 408 || response.status >= 500)
      throw new Error(`Download server returned ${response.status}`);
    const location = response.headers.get("location");
    if (!location || ![301, 302, 303, 307, 308].includes(response.status))
      throw new DownloadError("无法下载更新，请稍后重试。");
    target = new URL(location, target);
    if (!assetOrigins.has(target.origin)) throw new DownloadError("更新下载跳转地址无效。");
  }
  throw new DownloadError("更新下载跳转次数过多。");
}

export async function downloadInstaller(
  url: string,
  path: string,
  installer: WindowsUpdateInstaller,
  signal: AbortSignal,
  onProgress: (received: number) => void,
  request = fetch,
  onVerifying?: () => void,
): Promise<void> {
  await writeFile(path, Buffer.alloc(0), { flag: "wx" });
  let received = 0;
  for (let attempt = 0; attempt < 3 && received < installer.size; attempt++) {
    signal.throwIfAborted();
    const idle = new AbortController();
    const timeout = setTimeout(() => idle.abort(), 30_000);
    const attemptSignal = AbortSignal.any([signal, idle.signal]);
    try {
      const { body, status, range } = await downloadResponse(url, received, attemptSignal, request);
      if (status === 206 && range !== `bytes ${received}-${installer.size - 1}/${installer.size}`) {
        await body.cancel();
        throw new DownloadError("服务器返回的断点位置与安装包不匹配。");
      }
      if (status === 200 && received > 0) {
        await truncate(path, 0);
        received = 0;
        onProgress(received);
      }
      const progress = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          timeout.refresh();
          received += chunk.byteLength;
          if (received > installer.size)
            return done(new DownloadError("安装包大小与发行记录不符。"));
          onProgress(received);
          done(null, chunk);
        },
      });
      await pipeline(body, progress, createWriteStream(path, { flags: "r+", start: received }), {
        signal: attemptSignal,
      });
      if (received !== installer.size) throw new Error("Download ended early");
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof DownloadError) throw error;
      received = (await stat(path)).size;
      if (attempt === 2 && received !== installer.size)
        throw new DownloadError("下载连接中断，请重试或手动下载安装包。");
      onProgress(received);
    } finally {
      clearTimeout(timeout);
    }
  }
  onVerifying?.();
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
  if (received !== installer.size || hash.digest("hex") !== installer.sha256)
    throw new Error("安装包 SHA-256 或大小校验失败，请重新下载。");
}

export async function checkInstallerTrust(
  path: string,
  signal: AbortSignal,
): Promise<"signed" | "unsigned" | null> {
  try {
    const { stdout } = await run(
      powershell,
      powershellArgs(`
$ErrorActionPreference = 'Stop'
$next = Get-AuthenticodeSignature -LiteralPath $env:POE2_UPDATE_FILE
$current = Get-AuthenticodeSignature -LiteralPath $env:POE2_UPDATE_APP
if ($next.Status -eq 'NotSigned' -and $current.Status -eq 'NotSigned') {
  Write-Output 'unsigned'
  exit 0
}
if ($next.Status -ne 'Valid' -or $next.SignatureType -ne 'Authenticode' -or
    !$next.SignerCertificate -or !$next.TimeStamperCertificate) { exit 1 }
if ($current.Status -ne 'NotSigned' -and
    $current.SignerCertificate.Subject -cne $next.SignerCertificate.Subject) { exit 1 }
Write-Output 'signed'
exit 0
`),
      {
        signal,
        timeout: 30_000,
        windowsHide: true,
        env: {
          ...powershellEnvironment(),
          POE2_UPDATE_FILE: path,
          POE2_UPDATE_APP: process.execPath,
        },
      },
    );
    const result = stdout.trim();
    return result === "signed" || result === "unsigned" ? result : null;
  } catch {
    return null;
  }
}

/** The helper waits for Electron and its daemon to shut down before invoking NSIS. */
export async function installAfterExit(
  path: string,
  sha256: string,
  errorFile: string,
): Promise<void> {
  const worker = `
$ErrorActionPreference = 'Stop'
try {
  Wait-Process -Id ([int]$env:POE2_UPDATE_PID) -ErrorAction SilentlyContinue
  $sha256 = (Get-FileHash -LiteralPath $env:POE2_UPDATE_FILE -Algorithm SHA256).Hash
  if ($sha256 -ine $env:POE2_UPDATE_SHA256) { throw 'Installer changed after validation' }
  $setup = Start-Process -FilePath $env:POE2_UPDATE_FILE -ArgumentList '/S','--updated','--force-run' -PassThru -Wait -WindowStyle Hidden
  if ($setup.ExitCode -ne 0) { throw "NSIS exit code $($setup.ExitCode)" }
} catch {
  [IO.File]::WriteAllText($env:POE2_UPDATE_ERROR_FILE, 'failed')
  if (Test-Path -LiteralPath $env:POE2_UPDATE_APP) {
    Start-Process -FilePath $env:POE2_UPDATE_APP
  }
} finally {
  Remove-Item -LiteralPath $env:POE2_UPDATE_FILE -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath ([IO.Path]::GetDirectoryName($env:POE2_UPDATE_FILE)) -ErrorAction SilentlyContinue
}
`;
  // Start-Process lets the hidden installer worker outlive the Electron process on Windows.
  await startUpdateWorker(worker, {
    POE2_UPDATE_APP: process.execPath,
    POE2_UPDATE_ERROR_FILE: errorFile,
    POE2_UPDATE_PID: String(process.pid),
    POE2_UPDATE_FILE: path,
    POE2_UPDATE_SHA256: sha256,
  });
}
