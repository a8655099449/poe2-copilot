#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BLOCK_SIZE = 512;

function parseArgs(argv) {
  const desktopPkgPath = resolve(ROOT, "apps/desktop/package.json");
  let defaultVer = "0.1.16";
  if (existsSync(desktopPkgPath)) {
    defaultVer = JSON.parse(Buffer.from(awaitReadSync(desktopPkgPath)).toString("utf8")).version;
  }
  const options = {
    version: defaultVer,
    minAppVersion: "0.1.16",
    outDir: resolve(ROOT, "release-packs"),
    baseUrl: null,
    mirrorBaseUrls: [],
    skipMissingPob2: true,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--version" && argv[i + 1]) options.version = argv[++i];
    else if (arg === "--min-app-version" && argv[i + 1]) options.minAppVersion = argv[++i];
    else if (arg === "--out-dir" && argv[i + 1]) options.outDir = resolve(argv[++i]);
    else if (arg === "--base-url" && argv[i + 1]) options.baseUrl = argv[++i].replace(/\/+$/, "");
    else if (arg === "--mirror-base-url" && argv[i + 1]) {
      const value = argv[++i].replace(/\/+$/, "");
      if (value) options.mirrorBaseUrls.push(value);
    } else if (arg === "--require-pob2") options.skipMissingPob2 = false;
  }
  if (!options.baseUrl) {
    options.baseUrl = "https://poe2-assets.kkjss.top";
    if (options.mirrorBaseUrls.length === 0) {
      options.mirrorBaseUrls.push(
        `https://github.com/a8655099449/poe2-copilot/releases/download/v${options.version}`,
      );
    }
  }
  return options;
}

function awaitReadSync(path) {
  return requireFs().readFileSync(path);
}

let cachedFs = null;
function requireFs() {
  if (!cachedFs) {
    cachedFs = process.getBuiltinModule("node:fs");
  }
  return cachedFs;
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

function packTarGz(entries) {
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
  if (!existsSync(dir)) return out;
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

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  await mkdir(opts.outDir, { recursive: true });

  const specs = [
    {
      packId: "pack-dict",
      fileName: `poe2-pack-dict-${opts.version}.tar.gz`,
      extractDir: "dict",
      collect: async () => {
        const coreDict = await collectDirEntries(resolve(ROOT, "packages/core/data/dict"));
        const entries = [...coreDict];
        const webMods = resolve(ROOT, "apps/web/src/data/dict/mods.json");
        if (existsSync(webMods)) {
          entries.push({ path: "locales/mods-cn.json", data: await readFile(webMods) });
        }
        const gameEn = resolve(ROOT, "apps/web/public/locales/game-en.json");
        if (existsSync(gameEn)) {
          entries.push({ path: "locales/game-en.json", data: await readFile(gameEn) });
        }
        return entries;
      },
    },
    {
      packId: "pack-tree",
      fileName: `poe2-pack-tree-${opts.version}.tar.gz`,
      extractDir: "tree",
      collect: () => collectDirEntries(resolve(ROOT, "apps/web/public/tree")),
    },
    {
      packId: "pack-icons",
      fileName: `poe2-pack-icons-${opts.version}.tar.gz`,
      extractDir: "icons",
      collect: () => collectDirEntries(resolve(ROOT, "apps/web/public/icons")),
    },
  ];

  const pobSlimDir = existsSync(resolve(ROOT, "vendor/pob2-slim"))
    ? resolve(ROOT, "vendor/pob2-slim")
    : existsSync(resolve(ROOT, "vendor/pob2"))
      ? resolve(ROOT, "vendor/pob2")
      : null;
  const luajitDir = existsSync(resolve(ROOT, "vendor/luajit"))
    ? resolve(ROOT, "vendor/luajit")
    : null;
  const bridgeLua = resolve(ROOT, "packages/pob-bridge/lua/headless_bridge.lua");

  if (pobSlimDir && luajitDir && existsSync(bridgeLua)) {
    specs.push({
      packId: "pack-pob2",
      fileName: `poe2-pack-pob2-${opts.version}-win-x64.tar.gz`,
      extractDir: "pob2",
      collect: async () => [
        ...(await collectDirEntries(pobSlimDir, "pob2-slim")),
        ...(await collectDirEntries(luajitDir, "luajit")),
        { path: "headless_bridge.lua", data: await readFile(bridgeLua) },
      ],
    });
  } else if (!opts.skipMissingPob2) {
    throw new Error(
      "缺少 vendor/pob2-slim 或 vendor/luajit，无法打包 pack-pob2（请先执行 setup-pob2）",
    );
  } else {
    console.warn(
      "[build-asset-packs] 未检测到本地 vendor/pob2-slim + vendor/luajit，跳过 pack-pob2",
    );
  }

  const manifestPacks = [];
  const shaLines = [];

  for (const spec of specs) {
    const entries = await spec.collect();
    const archive = packTarGz(entries);
    const sha256 = createHash("sha256").update(archive).digest("hex");
    const outPath = join(opts.outDir, spec.fileName);
    await writeFile(outPath, archive);
    await writeFile(`${outPath}.sha256`, `${sha256}  ${spec.fileName}\n`, "utf8");
    shaLines.push(`${sha256}  ${spec.fileName}`);
    const mirrorUrls = opts.mirrorBaseUrls
      .map((base) => `${base}/${spec.fileName}`)
      .filter((u) => u !== `${opts.baseUrl}/${spec.fileName}`);
    manifestPacks.push({
      packId: spec.packId,
      version: opts.version,
      url: `${opts.baseUrl}/${spec.fileName}`,
      ...(mirrorUrls.length > 0 ? { mirrorUrls } : {}),
      size: archive.byteLength,
      sha256,
      extractDir: spec.extractDir,
      minAppVersion: opts.minAppVersion,
    });
    console.log(
      `[build-asset-packs] ${spec.packId}: ${spec.fileName} (${entries.length} files, ${(archive.byteLength / (1024 * 1024)).toFixed(2)} MB, sha256=${sha256.slice(0, 12)}…)`,
    );
  }

  const manifest = {
    schemaVersion: "1.0",
    generatedAt: new Date().toISOString(),
    packs: manifestPacks,
  };
  const manifestPath = join(opts.outDir, "asset-manifest.json");
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  await writeFile(join(opts.outDir, "SHA256SUMS.txt"), `${shaLines.join("\n")}\n`, "utf8");
  console.log(`[build-asset-packs] manifest written to ${manifestPath}`);
}

await main();
