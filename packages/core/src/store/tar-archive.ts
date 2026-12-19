import { chmod, mkdir, writeFile } from "node:fs/promises";
import { dirname, posix, resolve, sep } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { CoreError } from "../errors.js";

const BLOCK_SIZE = 512;

export interface TarFileEntry {
  readonly path: string;
  readonly data: Uint8Array;
  readonly mode?: number;
}

function sanitizeArchiveEntryPath(rawPath: string): string {
  const normalized = rawPath
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .trim();
  if (normalized.length === 0) {
    throw new CoreError("INVALID_INPUT", "资源包内存在空路径条目");
  }
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    throw new CoreError("INVALID_INPUT", `资源包拒绝绝对路径条目：${rawPath}`);
  }
  const clean = posix.normalize(normalized);
  if (
    clean === "." ||
    clean === ".." ||
    clean.startsWith("../") ||
    clean.includes("/../") ||
    clean.includes("\0")
  ) {
    throw new CoreError("INVALID_INPUT", `资源包拒绝路径穿越条目：${rawPath}`);
  }
  return clean;
}

function readCString(block: Uint8Array, start: number, length: number): string {
  let end = start;
  const max = start + length;
  while (end < max && block[end] !== 0) end++;
  return Buffer.from(block.subarray(start, end)).toString("utf8");
}

function readOctal(block: Uint8Array, start: number, length: number): number {
  const text = readCString(block, start, length).trim();
  if (text.length === 0) return 0;
  const parsed = Number.parseInt(text, 8);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new CoreError("INVALID_INPUT", `资源包 tar 八进制字段损坏：${text}`);
  }
  return parsed;
}

function isZeroBlock(block: Uint8Array): boolean {
  for (let i = 0; i < block.length; i++) {
    if (block[i] !== 0) return false;
  }
  return true;
}

function parsePaxPath(paxBytes: Uint8Array): string | null {
  const text = Buffer.from(paxBytes).toString("utf8");
  let offset = 0;
  while (offset < text.length) {
    const space = text.indexOf(" ", offset);
    if (space === -1) break;
    const recordLen = Number.parseInt(text.slice(offset, space), 10);
    if (!Number.isFinite(recordLen) || recordLen <= 0) break;
    const record = text.slice(space + 1, offset + recordLen - 1);
    const eq = record.indexOf("=");
    if (eq !== -1 && record.slice(0, eq) === "path") {
      return record.slice(eq + 1);
    }
    offset += recordLen;
  }
  return null;
}

/**
 * 安全解包 .tar.gz 字节流到目标目录：
 * - 拒绝任何 `..` / 绝对路径 / 盘符穿越；
 * - 拒绝符号链接、硬链接、设备节点等特殊文件类型；
 * - 仅允许常规文件（'0' / '\0'）与目录（'5'），以及标准 PAX / GNU 长文件名头。
 */
export async function extractTarGzBuffer(
  archiveGz: Uint8Array,
  destinationDir: string,
): Promise<{ fileCount: number; totalBytes: number }> {
  let tar: Buffer;
  try {
    tar = gunzipSync(archiveGz);
  } catch {
    throw new CoreError("INVALID_INPUT", "资源包不是合法的 gzip (.tar.gz) 压缩归档");
  }
  if (tar.length === 0 || tar.length % BLOCK_SIZE !== 0) {
    throw new CoreError("INVALID_INPUT", "资源包 tar 块长度不合法或文件不完整");
  }

  const root = resolve(destinationDir);
  await mkdir(root, { recursive: true });

  let offset = 0;
  let nextOverridePath: string | null = null;
  let fileCount = 0;
  let totalBytes = 0;

  while (offset + BLOCK_SIZE <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK_SIZE);
    offset += BLOCK_SIZE;
    if (isZeroBlock(header)) break;

    const name = readCString(header, 0, 100);
    const mode = readOctal(header, 100, 8);
    const size = readOctal(header, 124, 12);
    const typeFlagChar = header[156] === 0 ? "0" : String.fromCharCode(header[156] ?? 48);
    const prefix = readCString(header, 345, 155);

    const paddedSize = Math.ceil(size / BLOCK_SIZE) * BLOCK_SIZE;
    if (offset + paddedSize > tar.length) {
      throw new CoreError("INVALID_INPUT", "资源包 tar 数据负载被截断");
    }
    const payload = tar.subarray(offset, offset + size);
    offset += paddedSize;

    if (typeFlagChar === "x") {
      nextOverridePath = parsePaxPath(payload);
      continue;
    }
    if (typeFlagChar === "g") {
      continue;
    }
    if (typeFlagChar === "L") {
      nextOverridePath = readCString(payload, 0, payload.length);
      continue;
    }

    const rawPath = nextOverridePath ?? (prefix.length > 0 ? `${prefix}/${name}` : name);
    nextOverridePath = null;

    if (typeFlagChar === "5" || rawPath.endsWith("/")) {
      const cleanDir = sanitizeArchiveEntryPath(rawPath.replace(/\/+$/, ""));
      const targetDir = resolve(root, cleanDir);
      if (targetDir !== root && !targetDir.startsWith(root + sep)) {
        throw new CoreError("INVALID_INPUT", `资源包目录越界：${rawPath}`);
      }
      await mkdir(targetDir, { recursive: true });
      continue;
    }

    if (typeFlagChar !== "0") {
      throw new CoreError(
        "INVALID_INPUT",
        `资源包包含不受支持或危险的 tar 条目类型 '${typeFlagChar}'（${rawPath}）`,
      );
    }

    const cleanFile = sanitizeArchiveEntryPath(rawPath);
    const targetFile = resolve(root, cleanFile);
    if (!targetFile.startsWith(root + sep)) {
      throw new CoreError("INVALID_INPUT", `资源包文件越界：${rawPath}`);
    }
    await mkdir(dirname(targetFile), { recursive: true });
    await writeFile(targetFile, payload);
    if (process.platform !== "win32" && (mode & 0o111) !== 0) {
      await chmod(targetFile, 0o755);
    }
    fileCount++;
    totalBytes += payload.length;
  }

  return { fileCount, totalBytes };
}

function writeStringField(header: Buffer, start: number, length: number, value: string): void {
  const bytes = Buffer.from(value, "utf8");
  bytes.copy(header, start, 0, Math.min(bytes.length, length));
}

function writeOctalField(header: Buffer, start: number, length: number, value: number): void {
  const digits = length - 1;
  const octal = value.toString(8).padStart(digits, "0");
  writeStringField(header, start, digits, octal);
  header[start + digits] = 0;
}

function buildUstarHeader(
  name: string,
  prefix: string,
  size: number,
  mode: number,
  typeFlag: string,
): Buffer {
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
  if (prefix.length > 0) {
    writeStringField(header, 345, 155, prefix);
  }
  let checksum = 0;
  for (let i = 0; i < BLOCK_SIZE; i++) checksum += header[i] ?? 0;
  const chkOctal = checksum.toString(8).padStart(6, "0");
  writeStringField(header, 148, 6, chkOctal);
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

function splitUstarPath(cleanPath: string): { name: string; prefix: string } | null {
  if (Buffer.byteLength(cleanPath, "utf8") <= 100) {
    return { name: cleanPath, prefix: "" };
  }
  const slash = cleanPath.lastIndexOf("/");
  if (slash <= 0) return null;
  const prefix = cleanPath.slice(0, slash);
  const name = cleanPath.slice(slash + 1);
  if (Buffer.byteLength(name, "utf8") <= 100 && Buffer.byteLength(prefix, "utf8") <= 155) {
    return { name, prefix };
  }
  return null;
}

/** 创建确定性（mtime=0、按路径字典序排列）的 .tar.gz 归档字节流。 */
export function createTarGzBuffer(entries: readonly TarFileEntry[]): Buffer {
  const sorted = [...entries]
    .map((entry) => ({
      ...entry,
      cleanPath: sanitizeArchiveEntryPath(entry.path),
    }))
    .sort((a, b) => a.cleanPath.localeCompare(b.cleanPath, "en"));

  const chunks: Buffer[] = [];
  for (const entry of sorted) {
    const mode = entry.mode ?? 0o644;
    const split = splitUstarPath(entry.cleanPath);
    if (split === null) {
      const longNameBuf = Buffer.from(`${entry.cleanPath}\0`, "utf8");
      chunks.push(buildUstarHeader("././@LongLink", "", longNameBuf.length, 0o644, "L"));
      chunks.push(longNameBuf);
      const pad = (BLOCK_SIZE - (longNameBuf.length % BLOCK_SIZE)) % BLOCK_SIZE;
      if (pad > 0) chunks.push(Buffer.alloc(pad, 0));
      chunks.push(
        buildUstarHeader(entry.cleanPath.slice(0, 99), "", entry.data.byteLength, mode, "0"),
      );
    } else {
      chunks.push(buildUstarHeader(split.name, split.prefix, entry.data.byteLength, mode, "0"));
    }
    chunks.push(Buffer.from(entry.data));
    const pad = (BLOCK_SIZE - (entry.data.byteLength % BLOCK_SIZE)) % BLOCK_SIZE;
    if (pad > 0) chunks.push(Buffer.alloc(pad, 0));
  }
  chunks.push(Buffer.alloc(BLOCK_SIZE * 2, 0));
  return gzipSync(Buffer.concat(chunks), { level: 9 });
}
