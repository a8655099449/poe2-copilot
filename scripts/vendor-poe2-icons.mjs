/**
 * Bundle the public artwork referenced by the checked-in icon index and sample builds.
 * Run after refreshing icons.json. Existing verified files are reused on subsequent runs.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const ROOT = resolve(import.meta.dirname, "..");
const DICT = resolve(ROOT, "apps/web/src/data/dict");
const PUBLIC = resolve(ROOT, "apps/web/public");
const ART = resolve(PUBLIC, "icons");
const MANIFEST = resolve(DICT, "local-icons.json");
const SOURCES = [
  resolve(DICT, "icons.json"),
  resolve(PUBLIC, "samples/sample_martial_artist_79.json"),
  resolve(PUBLIC, "samples/sample_blood_mage_97.json"),
];
const HOSTS = new Set(["cdn.poe2db.tw", "web.poecdn.com", "poecdn.game.qq.com"]);
const MAX_BYTES = 2 * 1024 * 1024;
const nextRequest = new Map();

function collectSources(value, urls) {
  if (typeof value === "string" && value.startsWith("https://")) {
    const parsed = URL.parse(value);
    if (parsed && HOSTS.has(parsed.hostname) && /\.(?:webp|png|jpe?g)$/i.test(parsed.pathname)) {
      urls.add(value);
    }
  } else if (value !== null && typeof value === "object") {
    for (const member of Object.values(value)) collectSources(member, urls);
  }
}

function imageFormat(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "png";
  if (bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP")
    return "webp";
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return "jpg";
  return null;
}

function imageFile(bytes) {
  const extension = imageFormat(bytes);
  return extension
    ? `${createHash("sha256").update(bytes).digest("hex").slice(0, 24)}.${extension}`
    : null;
}

function retryAfter(response) {
  const header = response.headers.get("retry-after");
  if (header === null) return 0;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  return Math.max(0, Date.parse(header) - Date.now()) || 0;
}

async function acquireSlot(host) {
  while (true) {
    const scheduled = nextRequest.get(host) ?? 0;
    const now = Date.now();
    if (scheduled <= now) {
      nextRequest.set(host, now + 120);
      return;
    }
    await delay(scheduled - now);
  }
}

async function download(url) {
  const host = new URL(url).hostname;
  for (let attempt = 1; attempt <= 3; attempt++) {
    await acquireSlot(host);
    try {
      const response = await fetch(url, {
        headers: {
          Accept: "image/*",
          "User-Agent": "poe2-copilot-icon-sync/1.0 (read-only public data)",
        },
        redirect: "error",
        signal: AbortSignal.timeout(18_000),
      });
      if (response.status === 429 || response.status === 503) {
        const backoff = Math.max(2_000 * attempt, retryAfter(response));
        nextRequest.set(host, Math.max(nextRequest.get(host) ?? 0, Date.now() + backoff));
      }
      if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) {
        await response.body?.cancel();
        if (response.status < 500 && response.status !== 429)
          return { error: `HTTP ${response.status}` };
        throw new Error(`HTTP ${response.status}`);
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      const file = bytes.length <= MAX_BYTES ? imageFile(bytes) : null;
      if (file === null) return { error: "无效或过大的图像" };
      await writeFile(resolve(ART, file), bytes);
      return { file };
    } catch (error) {
      if (attempt === 3) return { error: error instanceof Error ? error.message : String(error) };
      await delay(400 * attempt);
    }
  }
  throw new Error("下载重试状态异常");
}

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (fallback !== undefined && error?.code === "ENOENT") return fallback;
    throw error;
  }
}

async function main() {
  await mkdir(ART, { recursive: true });
  const urls = new Set();
  for (const source of SOURCES) {
    const data = await readJson(source);
    collectSources(data, urls);
    // WeGame serializes the socket list separately from the rest of the snapshot.
    const jewels = data.jewels?.jewel_data;
    if (typeof jewels === "string" && jewels.trim().length > 0) {
      collectSources(JSON.parse(jewels), urls);
    }
  }
  const manifest = await readJson(MANIFEST, {});
  const complete = new Map();
  const missing = [];
  const verified = new Set();
  for (const url of [...urls].sort()) {
    const file = manifest[url];
    if (typeof file === "string" && /^[a-f0-9]{24}\.(?:png|webp|jpg)$/.test(file)) {
      if (!verified.has(file)) {
        const bytes = await readFile(resolve(ART, file)).catch(() => null);
        if (bytes && imageFile(bytes) === file) verified.add(file);
      }
      if (verified.has(file)) {
        complete.set(url, file);
        continue;
      }
    }
    missing.push(url);
  }
  console.log(`本地图标 ${complete.size}/${urls.size} 已校验，下载 ${missing.length} 张`);
  const errors = [];
  let cursor = 0;
  let processed = 0;
  const byHost = new Map();
  for (const url of missing) {
    const host = new URL(url).hostname;
    if (!byHost.has(host)) byHost.set(host, []);
    byHost.get(host).push(url);
  }
  const queue = [];
  for (let row = 0; queue.length < missing.length; row++) {
    for (const group of byHost.values()) {
      if (group[row] !== undefined) queue.push(group[row]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(queue.length, 12) }, async () => {
      while (cursor < queue.length) {
        const url = queue[cursor++];
        const result = await download(url);
        if (result.file) complete.set(url, result.file);
        else errors.push({ url, error: result.error });
        processed += 1;
        if (processed % 100 === 0) {
          console.log(
            `已检查 ${processed}/${queue.length}，本地可用 ${complete.size}，失败 ${errors.length}`,
          );
        }
      }
    }),
  );
  const sorted = Object.fromEntries(
    [...complete.entries()].sort(([a], [b]) => a.localeCompare(b, "en")),
  );
  await writeFile(`${MANIFEST}.tmp`, `${JSON.stringify(sorted, null, 2)}\n`, "utf8");
  await rename(`${MANIFEST}.tmp`, MANIFEST);
  console.log(
    `本地可用 ${complete.size}/${urls.size} 条来源，${new Set(complete.values()).size} 个图像文件`,
  );
  for (const { url, error } of errors.slice(0, 15)) {
    console.error(`${new URL(url).hostname} ${basename(new URL(url).pathname)} · ${error}`);
  }
  if (errors.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
