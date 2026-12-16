import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { ReleaseVersionSchema } from "@poe2-copilot/contracts";
import { runUpdatePowerShell, startUpdateWorker } from "./update-files.js";

const exeName = "PoE2 Copilot.exe";
const folderPattern = /^(\d+\.\d+\.\d+)-[A-Za-z0-9]{6}$/;
const digestPattern = /^[a-f0-9]{64}$/;
const assertStagedFiles = `
$active = Split-Path -Parent $env:POE2_SWITCH_EXE
$asar = Join-Path $active 'resources/app.asar'
if ((Get-FileHash -LiteralPath $env:POE2_SWITCH_EXE -Algorithm SHA256).Hash -ine $env:POE2_SWITCH_EXE_HASH -or
    (Get-FileHash -LiteralPath $asar -Algorithm SHA256).Hash -ine $env:POE2_SWITCH_ASAR_HASH) {
  throw 'Staged files changed'
}
`;

export interface StagedVersion {
  version: string;
  folder: string;
  exeSha256: string;
  asarSha256: string;
}

const versionsDir = (userData: string) => join(userData, "app-versions");
const pointer = (userData: string, baseVersion: string) =>
  join(versionsDir(userData), `active-${baseVersion}.json`);

export function stagedExecutable(userData: string, folder: string): string {
  if (!folderPattern.test(folder)) throw new Error("Invalid staged version folder");
  return join(versionsDir(userData), folder, exeName);
}

function stagedFileEnvironment(userData: string, staged: StagedVersion) {
  return {
    POE2_SWITCH_EXE: stagedExecutable(userData, staged.folder),
    POE2_SWITCH_EXE_HASH: staged.exeSha256,
    POE2_SWITCH_ASAR_HASH: staged.asarSha256,
  };
}

export async function verifiedStagedExecutable(
  userData: string,
  staged: StagedVersion,
): Promise<string> {
  const files = stagedFileEnvironment(userData, staged);
  await runUpdatePowerShell(`$ErrorActionPreference = 'Stop'\n${assertStagedFiles}`, files, 10_000);
  return files.POE2_SWITCH_EXE;
}

function runningFolder(userData: string, exe: string): string | undefined {
  const folder = basename(dirname(exe));
  return folderPattern.test(folder) && resolve(exe) === resolve(stagedExecutable(userData, folder))
    ? folder
    : undefined;
}

export function managedBaseVersion(
  userData: string,
  version: string,
  exe: string,
): string | undefined {
  if (folderPattern.exec(runningFolder(userData, exe) ?? "")?.[1] !== version) return undefined;
  const parsed = ReleaseVersionSchema.safeParse(process.env.POE2_SWITCH_BASE_VERSION);
  return parsed.success ? parsed.data : undefined;
}

export async function stagedActiveVersion(
  userData: string,
  baseVersion: string,
): Promise<StagedVersion | undefined> {
  try {
    const state: unknown = JSON.parse(await readFile(pointer(userData, baseVersion), "utf8"));
    if (
      typeof state === "object" &&
      state !== null &&
      "version" in state &&
      typeof state.version === "string" &&
      "folder" in state &&
      typeof state.folder === "string" &&
      folderPattern.exec(state.folder)?.[1] === state.version &&
      "exeSha256" in state &&
      typeof state.exeSha256 === "string" &&
      digestPattern.test(state.exeSha256) &&
      "asarSha256" in state &&
      typeof state.asarSha256 === "string" &&
      digestPattern.test(state.asarSha256)
    )
      return {
        version: state.version,
        folder: state.folder,
        exeSha256: state.exeSha256,
        asarSha256: state.asarSha256,
      };
  } catch {
    // Missing or unreadable state leaves the installed base available.
  }
  return undefined;
}

export async function discardStagedVersion(userData: string, folder: string): Promise<void> {
  const path = dirname(stagedExecutable(userData, folder));
  await rm(path, { recursive: true, force: true }).catch(() => {});
}

export async function stageVersion(
  userData: string,
  version: string,
  zip: string,
  signal: AbortSignal,
): Promise<StagedVersion> {
  ReleaseVersionSchema.parse(version);
  const root = versionsDir(userData);
  await mkdir(root, { recursive: true });
  const path = await mkdtemp(join(root, `${version}-`));
  const folder = basename(path);
  try {
    const digests = await runUpdatePowerShell(
      String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($env:POE2_STAGE_ZIP)
try {
  $total = 0L
  foreach ($entry in $archive.Entries) {
    $name = $entry.FullName.Replace('\','/')
    if ($name.StartsWith('/') -or $name.Contains(':') -or
        $name.Split('/') -contains '..' -or $name.Split('/') -contains '.') {
      throw 'Invalid archive path'
    }
    $total += $entry.Length
    if ($total -gt 2147483648L) { throw 'Archive is too large' }
  }
} finally { $archive.Dispose() }
[IO.Compression.ZipFile]::ExtractToDirectory($env:POE2_STAGE_ZIP, $env:POE2_STAGE_PATH)
$exe = Join-Path $env:POE2_STAGE_PATH 'PoE2 Copilot.exe'
$meta = (Get-Item -LiteralPath $exe).VersionInfo
$version = '{0}.{1}.{2}' -f $meta.ProductMajorPart,$meta.ProductMinorPart,$meta.ProductBuildPart
if ($version -cne $env:POE2_STAGE_VERSION) { throw 'Incorrect packaged version' }
(Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant()
(Get-FileHash -LiteralPath (Join-Path $env:POE2_STAGE_PATH 'resources/app.asar') -Algorithm SHA256).Hash.ToLowerInvariant()
`,
      { POE2_STAGE_ZIP: zip, POE2_STAGE_PATH: path, POE2_STAGE_VERSION: version },
      180_000,
      signal,
    );
    const [exeSha256, asarSha256] = digests.split(/\s+/);
    if (
      !exeSha256 ||
      !asarSha256 ||
      !digestPattern.test(exeSha256) ||
      !digestPattern.test(asarSha256)
    )
      throw new Error("Invalid packaged file checksums");
    return { version, folder, exeSha256, asarSha256 };
  } catch (error) {
    await discardStagedVersion(userData, folder);
    throw error;
  }
}

export async function signalStagedStartup(userData: string): Promise<void> {
  const token = process.env.POE2_SWITCH_TOKEN;
  if (token && /^[a-f0-9-]{36}$/.test(token)) {
    await writeFile(join(versionsDir(userData), `ready-${token}`), "");
  }
}

export async function launchStagedAfterExit(
  userData: string,
  baseVersion: string,
  staged: StagedVersion,
  restoring = false,
): Promise<void> {
  ReleaseVersionSchema.parse(baseVersion);
  const root = versionsDir(userData);
  const token = randomUUID();
  const baseExecutable = restoring
    ? process.execPath
    : (process.env.POE2_SWITCH_BASE_EXE ?? process.execPath);
  const worker = String.raw`
$ErrorActionPreference = 'Stop'
$child = $null
$startedAt = [datetime]::UtcNow
$committed = $false
$ready = Join-Path $env:POE2_SWITCH_DIRECTORY ('ready-' + $env:POE2_SWITCH_TOKEN)
$arguments = '--user-data-dir="' + $env:POE2_SWITCH_PROFILE + '"'
try {
  $old = Get-Process -Id ([int]$env:POE2_SWITCH_PID) -ErrorAction SilentlyContinue
  if ($old) { $old.WaitForExit() }
  ${assertStagedFiles}
  $child = Start-Process -FilePath $env:POE2_SWITCH_EXE -WorkingDirectory $active -ArgumentList $arguments -PassThru
  $deadline = [datetime]::UtcNow.AddSeconds(30)
  while (!(Test-Path -LiteralPath $ready) -and !$child.HasExited -and [datetime]::UtcNow -lt $deadline) {
    Start-Sleep -Milliseconds 100
  }
  if ($child.HasExited -or !(Test-Path -LiteralPath $ready)) { throw 'Updated application did not start' }
  if ($env:POE2_SWITCH_RESTORING -eq '0') {
    $temp = $env:POE2_SWITCH_POINTER + '.' + $env:POE2_SWITCH_TOKEN
    [IO.File]::WriteAllText($temp, $env:POE2_SWITCH_STATE)
    if (Test-Path -LiteralPath $env:POE2_SWITCH_POINTER) {
      [IO.File]::Replace($temp, $env:POE2_SWITCH_POINTER, ($temp + '.bak'))
      Remove-Item -LiteralPath ($temp + '.bak') -Force -ErrorAction SilentlyContinue
    } else { [IO.File]::Move($temp, $env:POE2_SWITCH_POINTER) }
    $committed = $true
  }
} catch {
  if ($child -and !$child.HasExited) {
    Stop-Process -Id $child.Id -Force -ErrorAction SilentlyContinue
    $child.WaitForExit()
  }
  if ($env:POE2_SWITCH_RESTORING -eq '1') {
    Remove-Item -LiteralPath $env:POE2_SWITCH_POINTER -Force -ErrorAction SilentlyContinue
  }
  Set-Content -LiteralPath (Join-Path $env:POE2_SWITCH_PROFILE 'update-install-error') -Value 'failed' -NoNewline -ErrorAction SilentlyContinue
  Remove-Item Env:POE2_SWITCH_TOKEN -ErrorAction SilentlyContinue
  $env:POE2_SWITCH_ROLLBACK = '1'
  $previous = Split-Path -Parent $env:POE2_SWITCH_PREVIOUS
  Start-Process -FilePath $env:POE2_SWITCH_PREVIOUS -WorkingDirectory $previous -ArgumentList $arguments
} finally {
  Remove-Item -LiteralPath $ready -Force -ErrorAction SilentlyContinue
}
if ($committed) {
  $root = [IO.Path]::GetFullPath($env:POE2_SWITCH_DIRECTORY)
  $previous = Split-Path -Parent $env:POE2_SWITCH_PREVIOUS
  foreach ($item in Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue) {
    if ($item.Name -match '^\d+\.\d+\.\d+-[A-Za-z0-9]{6}$' -and
        [IO.Path]::GetDirectoryName($item.FullName) -ieq $root -and
        $item.CreationTimeUtc -lt $startedAt -and
        $item.FullName -ine $active -and $item.FullName -ine $previous -and
        !($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      Remove-Item -LiteralPath $item.FullName -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}
`;
  await startUpdateWorker(worker, {
    POE2_SWITCH_PID: String(process.pid),
    POE2_SWITCH_DIRECTORY: root,
    POE2_SWITCH_TOKEN: token,
    POE2_SWITCH_BASE_VERSION: baseVersion,
    POE2_SWITCH_BASE_EXE: baseExecutable,
    POE2_SWITCH_PROFILE: userData,
    POE2_SWITCH_POINTER: pointer(userData, baseVersion),
    POE2_SWITCH_PREVIOUS: process.execPath,
    ...stagedFileEnvironment(userData, staged),
    POE2_SWITCH_STATE: JSON.stringify(staged),
    POE2_SWITCH_RESTORING: restoring ? "1" : "0",
    POE2_SWITCH_ROLLBACK: "0",
  });
}
