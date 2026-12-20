#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BLOCK_SIZE = 512;
const DEFAULT_EXE_ENTRY = "poe2-copilot-desktop.exe";

function readDefaultVersion() {
  const tauriConfPath = resolve(ROOT, "apps/tauri/src-tauri/tauri.conf.json");
  if (existsSync(tauriConfPath)) {
    const conf = JSON.parse(readFileSync(tauriConfPath, "utf8"));
    if (typeof conf.version === "string" && conf.version.trim().length > 0) {
      return conf.version.trim().replace(/^[vV]/, "");
    }
  }
  const desktopPkgPath = resolve(ROOT, "apps/desktop/package.json");
  if (existsSync(desktopPkgPath)) {
    const pkg = JSON.parse(readFileSync(desktopPkgPath, "utf8"));
    if (typeof pkg.version === "string" && pkg.version.trim().length > 0) {
      return pkg.version.trim().replace(/^[vV]/, "");
    }
  }
  return "0.1.20";
}

export function parseCliArgs(argv) {
  const options = {
    version: readDefaultVersion(),
    exePath: resolve(ROOT, "target/release/poe2-copilot-desktop.exe"),
    webDir: resolve(ROOT, "apps/web/dist"),
    outDir: resolve(ROOT, "release-deploy"),
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--version" && argv[i + 1]) {
      options.version = argv[++i].trim().replace(/^[vV]/, "");
    } else if (arg === "--exe" && argv[i + 1]) {
      options.exePath = resolve(argv[++i]);
    } else if (arg === "--web-dir" && argv[i + 1]) {
      options.webDir = resolve(argv[++i]);
    } else if (arg === "--out-dir" && argv[i + 1]) {
      options.outDir = resolve(argv[++i]);
    }
  }
  return options;
}

function writeStringField(header, start, length, value) {
  const bytes = Buffer.from(value, "utf8");
  bytes.copy(header, start, 0, Math.min(bytes.length, length));
}

function writeOctalField(header, start, length, value) {
  const digits = length - 1;
  const octal = value.toString(8).padStart(digits, "0");
  writeStringField(header, start, digits, octal);
  header[start + digits] = 0;
}

function buildUstarHeader(name, prefix, size, mode, typeFlag) {
  const header = Buffer.alloc(BLOCK_SIZE, 0);
  writeStringField(header, 0, 100, name);
  writeOctalField(header, 100, 8, mode);
  writeOctalField(header, 108, 8, 0);
  writeOctalField(header, 116, 8, 0);
  writeOctalField(header, 124, 12, size);
  writeOctalField(header, 136, 12, 0);
  header.fill(0x20, 148, 156);
  header[156] = typeFlag.charCodeAt(0);
  writeStringField(header, 257, 6, "ustar\0");
  writeStringField(header, 263, 2, "00");
  if (prefix.length > 0) writeStringField(header, 345, 155, prefix);
  let checksum = 0;
  for (let i = 0; i < BLOCK_SIZE; i++) checksum += header[i];
  writeStringField(header, 148, 6, checksum.toString(8).padStart(6, "0"));
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

function splitUstarPath(cleanPath) {
  if (Buffer.byteLength(cleanPath, "utf8") <= 100) return { name: cleanPath, prefix: "" };
  const slash = cleanPath.lastIndexOf("/");
  if (slash <= 0) return null;
  const prefix = cleanPath.slice(0, slash);
  const name = cleanPath.slice(slash + 1);
  if (Buffer.byteLength(name, "utf8") <= 100 && Buffer.byteLength(prefix, "utf8") <= 155) {
    return { name, prefix };
  }
  return null;
}

export function packTarGz(entries) {
  const sorted = [...entries].sort((a, b) => a.path.localeCompare(b.path, "en"));
  const chunks = [];
  for (const entry of sorted) {
    const mode = entry.mode ?? 0o644;
    const split = splitUstarPath(entry.path);
    if (split === null) {
      const longBuf = Buffer.from(`${entry.path}\0`, "utf8");
      chunks.push(buildUstarHeader("././@LongLink", "", longBuf.length, 0o644, "L"));
      chunks.push(longBuf);
      const pad = (BLOCK_SIZE - (longBuf.length % BLOCK_SIZE)) % BLOCK_SIZE;
      if (pad > 0) chunks.push(Buffer.alloc(pad, 0));
      chunks.push(buildUstarHeader(entry.path.slice(0, 99), "", entry.data.length, mode, "0"));
    } else {
      chunks.push(buildUstarHeader(split.name, split.prefix, entry.data.length, mode, "0"));
    }
    chunks.push(entry.data);
    const pad = (BLOCK_SIZE - (entry.data.length % BLOCK_SIZE)) % BLOCK_SIZE;
    if (pad > 0) chunks.push(Buffer.alloc(pad, 0));
  }
  chunks.push(Buffer.alloc(BLOCK_SIZE * 2, 0));
  return gzipSync(Buffer.concat(chunks), { level: 9 });
}

async function collectDirEntries(dir, archivePrefix = "") {
  const out = [];
  async function walk(current) {
    const items = await readdir(current, { withFileTypes: true });
    for (const item of items) {
      const full = join(current, item.name);
      if (item.isDirectory()) {
        await walk(full);
      } else if (item.isFile()) {
        const rel = relative(dir, full).replace(/\\/g, "/");
        const archivePath = archivePrefix ? posix.join(archivePrefix, rel) : rel;
        const st = await stat(full);
        out.push({
          path: archivePath,
          data: await readFile(full),
          mode: (st.mode & 0o111) !== 0 ? 0o755 : 0o644,
        });
      }
    }
  }
  await walk(dir);
  return out;
}

export async function buildTauriUpdateBundle(options) {
  const version = String(options.version ?? "")
    .trim()
    .replace(/^[vV]/, "");
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`无效的目标版本号: ${options.version}`);
  }
  const exePath = resolve(options.exePath);
  if (!existsSync(exePath)) {
    throw new Error(`未找到桌面主程序可执行文件: ${exePath}`);
  }
  const webDir = resolve(options.webDir);
  if (!existsSync(join(webDir, "index.html"))) {
    throw new Error(`未找到前端构建目录或缺少 index.html: ${webDir}`);
  }
  const outDir = resolve(options.outDir);
  await mkdir(outDir, { recursive: true });

  const exeData = await readFile(exePath);
  const webEntries = await collectDirEntries(webDir, "web");
  const entries = [{ path: DEFAULT_EXE_ENTRY, data: exeData, mode: 0o755 }, ...webEntries];
  const archive = packTarGz(entries);
  const sha256 = createHash("sha256").update(archive).digest("hex");
  const fileName = `PoE2-Copilot-Update-${version}-x64.tar.gz`;
  const bundlePath = join(outDir, fileName);
  const shaPath = `${bundlePath}.sha256`;
  await writeFile(bundlePath, archive);
  await writeFile(shaPath, `${sha256}  ${fileName}\n`, "utf8");

  return {
    version,
    fileName,
    bundlePath,
    shaPath,
    size: archive.byteLength,
    sha256,
    entryCount: entries.length,
  };
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const result = await buildTauriUpdateBundle(opts);
  const sizeMb = (result.size / (1024 * 1024)).toFixed(2);
  console.log(
    `[build-tauri-update-bundle] ${result.fileName} (${result.entryCount} files, ${sizeMb} MB, sha256=${result.sha256})`,
  );
}

const isMain =
  typeof process.argv[1] === "string" &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  await main();
}
