import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bundleDir = join(webRoot, "bundle");
const publicDir = join(webRoot, "public");
const distDir = join(webRoot, "dist");

function parseOctal(buf, start, length) {
  const raw = buf
    .subarray(start, start + length)
    .toString("ascii")
    .replace(/\0.*$/, "")
    .trim();
  return raw.length === 0 ? 0 : Number.parseInt(raw, 8);
}

async function unpackTarGz(archivePath, targetDir) {
  const tar = gunzipSync(await readFile(archivePath));
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    offset += 512;
    if (header.every((b) => b === 0)) break;
    const name = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    const prefix = header.subarray(345, 500).toString("utf8").replace(/\0.*$/, "");
    const fullName = prefix ? `${prefix}/${name}` : name;
    const size = parseOctal(header, 124, 12);
    const typeFlag = header[156];
    const data = tar.subarray(offset, offset + size);
    offset += Math.ceil(size / 512) * 512;
    if (!fullName || typeFlag === 53) continue;
    const outPath = resolve(targetDir, fullName);
    if (!outPath.startsWith(targetDir)) continue;
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, data);
  }
}

async function main() {
  await mkdir(distDir, { recursive: true });
  if (existsSync(publicDir)) {
    await cp(publicDir, distDir, { recursive: true, force: true });
  }
  if (existsSync(bundleDir)) {
    const entries = await readdir(bundleDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === "icons.tar.gz") continue;
      await cp(join(bundleDir, entry.name), join(distDir, entry.name), {
        recursive: true,
        force: true,
      });
    }
    const iconsArchive = join(bundleDir, "icons.tar.gz");
    if (existsSync(iconsArchive)) {
      await unpackTarGz(iconsArchive, distDir);
    }
  }
}

await main();
