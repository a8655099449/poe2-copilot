/**
 * PoE2 全量装备/暗金/技能石图标同步。
 *
 * 数据源（只读公开接口，不涉及登录凭证、游戏内存或请求绕过）：
 *   1. repoe-fork/poe2（经 jsDelivr CDN）：base_items.json / uniques.json / skill_gems.json
 *      提供 Ahk<Art/2DItems/...>.dds 视觉路径；
 *   2. poe2db.tw 公开列表页与条目页：返回真实完整的 https://cdn.poe2db.tw/image/... URL；
 *   3. 官方 Trade2 静态数据：https://poe.game.qq.com/api/trade2/data/static
 *      返回真实完整的 /gen/image/<base64>/<hash>/... URL（仅原样使用，绝不自行拼 hash）。
 *
 * 所有候选 URL 在写入前都会经过 HTTP 校验（200 且 Content-Type: image/*）。
 */
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const ITEMS_PATH = resolve(ROOT, "apps/web/src/data/dict/items.json");
const GEMS_PATH = resolve(ROOT, "apps/web/src/data/dict/gems.json");
const ICONS_PATH = resolve(ROOT, "apps/web/src/data/dict/icons.json");

const REPOE_CDN = "https://cdn.jsdelivr.net/gh/repoe-fork/poe2@master/data";
const POE2DB = "https://poe2db.tw";
const POE2DB_CDN = "https://cdn.poe2db.tw/image";
const TRADE_STATIC = "https://poe.game.qq.com/api/trade2/data/static";
const USER_AGENT = "poe2-copilot-icon-sync/1.0 (read-only public data)";

const CATEGORIES = ["bases", "uniques", "gems"];
const ROMAN_SUFFIX_RE = /^(.+?)\s+(I|II|III|IV|V)$/;
const GEM_LISTING_PAGES = ["Skill_Gems", "Support_Gems", "Spirit_Gems", "Lineage_Supports", "Gem"];
const EXTRA_LISTING_PAGES = ["Unique_item"];

const argv = new Set(process.argv.slice(2));
const DRY_RUN = argv.has("--dry-run");
const VERIFY_CONCURRENCY = Number.parseInt(
  [...argv].find((a) => a.startsWith("--concurrency="))?.split("=")[1] ?? "12",
  10,
);
const concurrency =
  Number.isFinite(VERIFY_CONCURRENCY) && VERIFY_CONCURRENCY > 0 ? VERIFY_CONCURRENCY : 12;

function log(message) {
  process.stdout.write(`${message}\n`);
}

function warn(message) {
  process.stderr.write(`[warn] ${message}\n`);
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

async function fetchWithRetry(url, { retries = 2, timeoutMs = 30_000 } = {}) {
  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: "GET",
        headers: { "User-Agent": USER_AGENT, Accept: "*/*" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        lastError = new Error(`HTTP ${response.status} ${url}`);
        if (response.status === 404 || response.status === 403) break;
      } else {
        return response;
      }
    } catch (error) {
      lastError = error;
    }
    if (attempt < retries) await new Promise((done) => setTimeout(done, 400 * (attempt + 1)));
  }
  throw lastError ?? new Error(`无法获取 ${url}`);
}

async function fetchJsonTolerant(url) {
  const response = await fetchWithRetry(url);
  return response.json();
}

async function fetchTextTolerant(url) {
  const response = await fetchWithRetry(url);
  return response.text();
}

/** 带并发上限的 map，保持结果与输入顺序一致。 */
async function mapLimit(items, limit, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

function decodeEntities(text) {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function artPathsFromDds(ddsFile, isGem = false) {
  if (typeof ddsFile !== "string" || !/\.dds$/i.test(ddsFile)) return [];
  const webp = ddsFile.replace(/\.dds$/i, ".webp").replace(/^\/+/, "");
  const paths = [webp];
  if (webp.includes("/4k/")) paths.push(webp.replace("/4k/", "/"));
  if (isGem) {
    const fileName = webp.split("/").at(-1) ?? "";
    paths.push(`Art/2DArt/SkillIcons/${fileName}`);
    paths.push(`Art/2DArt/SkillIcons/Support/${fileName}`);
  }
  return [...new Set(paths)].map((path) => `${POE2DB_CDN}/${path}`);
}

function isObsoleteKey(key) {
  return /^\[(?:DNT|UNUSED)/i.test(key);
}

function addCandidate(store, category, key, urls) {
  if (typeof key !== "string" || key.length === 0 || isObsoleteKey(key)) return;
  const existing = store[category].get(key) ?? [];
  for (const url of urls) {
    if (typeof url === "string" && url.length > 0 && !existing.includes(url)) existing.push(url);
  }
  if (existing.length > 0) store[category].set(key, existing);
}

function emptyCandidateStore() {
  return { bases: new Map(), uniques: new Map(), gems: new Map() };
}

/** 从 repoe 解包数据构建 name -> 候选 CDN URL 列表。 */
async function loadRepoeCandidates(dict, store) {
  const [baseItems, uniques, skillGems] = await Promise.all([
    fetchJsonTolerant(`${REPOE_CDN}/base_items.json`),
    fetchJsonTolerant(`${REPOE_CDN}/uniques.json`),
    fetchJsonTolerant(`${REPOE_CDN}/skill_gems.json`),
  ]);

  const baseSet = new Set(Object.keys(dict.bases));
  for (const record of Object.values(baseItems)) {
    const name = record.name;
    if (typeof name !== "string" || !baseSet.has(name)) continue;
    addCandidate(store, "bases", name, artPathsFromDds(record.visual_identity?.dds_file));
  }

  const uniqueSet = new Set(Object.keys(dict.uniques));
  for (const record of Object.values(uniques)) {
    const name = record.name;
    if (typeof name !== "string" || !uniqueSet.has(name)) continue;
    addCandidate(store, "uniques", name, artPathsFromDds(record.visual_identity?.dds_file));
  }

  const gemSet = new Set(Object.keys(dict.gems));
  for (const record of Object.values(skillGems)) {
    const name = record.base_item?.display_name;
    if (typeof name !== "string" || !gemSet.has(name)) continue;
    addCandidate(store, "gems", name, artPathsFromDds(record.icon_dds_file, true));
  }
}

/** 解析 poe2db 列表页中「物品名 + 真实图片 URL」的组合。 */
function parseListing(html, kind) {
  const pairs = [];
  const blocks = html.split(/(?=<div class="d-flex border-top rounded">)/);
  for (const block of blocks) {
    const img = /<img[^>]+src="(https:\/\/cdn\.poe2db\.tw\/image\/Art\/[^"]+)"/.exec(block);
    if (img === null) continue;
    if (kind === "base") {
      if (/uniqueName|class="UniqueItems/.test(block)) continue;
      const focus = block.split(/<div class="flex-grow-1/)[1] ?? block;
      const anchors = [
        ...focus.matchAll(/<a[^>]*class="whiteitem[^"]*"[^>]*href="[^"]*">([^<]+)<\/a>/g),
      ];
      const name = anchors.at(-1)?.[1];
      if (name !== undefined) pairs.push([decodeEntities(name), img[1]]);
    } else if (kind === "unique") {
      const name = /<span class="uniqueName">([^<]+)<\/span>/.exec(block)?.[1];
      if (name !== undefined) pairs.push([decodeEntities(name), img[1]]);
    }
  }
  return pairs;
}

function parseGemListing(html) {
  const pairs = [];
  const rows = html.split(/(?=<tr data-filters=)/);
  for (const row of rows) {
    const img =
      /<img[^>]+src="(https:\/\/cdn\.poe2db\.tw\/image\/Art\/2DArt\/SkillIcons\/[^"]+)"/.exec(row);
    if (img === null) continue;
    const anchors = [
      ...row.matchAll(
        /<a[^>]*class="gem_(?:blue|red|green|yellow)"[^>]*href="[^"]*">([^<]+)<\/a>/g,
      ),
    ];
    const name = anchors.at(-1)?.[1];
    if (name !== undefined) pairs.push([decodeEntities(name), img[1]]);
  }
  return pairs;
}

/** poe2db 列表页：URL 由数据源直接返回，原样使用。 */
async function loadPoe2DbListings(dict, store, { includeClassPages = true } = {}) {
  const uniqueSet = new Set(Object.keys(dict.uniques));
  const gemSet = new Set(Object.keys(dict.gems));
  const baseSet = new Set(Object.keys(dict.bases));

  const listingResults = await mapLimit(
    [...EXTRA_LISTING_PAGES, ...GEM_LISTING_PAGES],
    5,
    async (page) => {
      try {
        return { page, html: await fetchTextTolerant(`${POE2DB}/us/${page}`) };
      } catch (error) {
        warn(`poe2db 列表页 ${page} 获取失败：${String(error)}`);
        return { page, html: "" };
      }
    },
  );
  for (const { page, html } of listingResults) {
    if (html.length === 0) continue;
    if (page === "Unique_item") {
      for (const [name, url] of parseListing(html, "unique")) {
        if (uniqueSet.has(name)) addCandidate(store, "uniques", name, [url]);
      }
    } else {
      for (const [name, url] of parseGemListing(html)) {
        if (gemSet.has(name)) addCandidate(store, "gems", name, [url]);
      }
    }
  }

  if (!includeClassPages) return;
  let itemClasses = {};
  try {
    itemClasses = await fetchJsonTolerant(`${REPOE_CDN}/item_classes.json`);
  } catch (error) {
    warn(`item_classes.json 获取失败，跳过基底分类页：${String(error)}`);
    return;
  }
  const pages = [
    ...new Set(
      Object.values(itemClasses)
        .map((record) => record.name)
        .filter((name) => typeof name === "string" && name.length > 0)
        .map((name) => name.replace(/\s+/g, "_")),
    ),
  ];
  const classResults = await mapLimit(pages, 5, async (page) => {
    try {
      return await fetchTextTolerant(`${POE2DB}/us/${page}`);
    } catch {
      return "";
    }
  });
  for (const html of classResults) {
    if (html.length === 0) continue;
    for (const [name, url] of parseListing(html, "base")) {
      if (baseSet.has(name)) addCandidate(store, "bases", name, [url]);
    }
  }
}

/** 官方 Trade2 静态接口：仅使用接口原样返回的完整 URL。 */
async function loadTradeStaticCandidates(dict, store) {
  let data;
  try {
    data = await fetchJsonTolerant(TRADE_STATIC);
  } catch (error) {
    warn(`Trade2 静态数据获取失败：${String(error)}`);
    return;
  }
  const byChineseName = new Map();
  for (const group of data.result ?? []) {
    for (const entry of group.entries ?? []) {
      const { text, image } = entry;
      if (typeof text !== "string" || typeof image !== "string") continue;
      if (!image.startsWith("/gen/image/")) continue;
      byChineseName.set(text, `https://web.poecdn.com${image}`);
    }
  }
  for (const [key, chinese] of Object.entries(dict.bases)) {
    const url = byChineseName.get(chinese);
    if (url !== undefined) addCandidate(store, "bases", key, [url]);
  }
  for (const [key, chinese] of Object.entries(dict.uniques)) {
    const url = byChineseName.get(chinese);
    if (url !== undefined) addCandidate(store, "uniques", key, [url]);
  }
  for (const [key, chinese] of Object.entries(dict.gems)) {
    const url = byChineseName.get(chinese);
    if (url !== undefined) addCandidate(store, "gems", key, [url]);
  }
}

/** 为带 I/II/III 等级后缀的宝石补上基础宝石的贴图候选。 */
function addGemTierCandidates(dict, store) {
  for (const key of Object.keys(dict.gems)) {
    const match = ROMAN_SUFFIX_RE.exec(key);
    if (match?.[1] === undefined) continue;
    const baseCandidates = store.gems.get(match[1]);
    if (baseCandidates !== undefined) addCandidate(store, "gems", key, baseCandidates);
  }
}

async function checkImageUrl(url) {
  try {
    const response = await fetch(url, {
      method: "HEAD",
      headers: { "User-Agent": USER_AGENT, Accept: "image/*" },
      signal: AbortSignal.timeout(12_000),
    });
    const contentType = response.headers.get("content-type") ?? "";
    if (response.ok && contentType.toLowerCase().startsWith("image/")) return true;
    if (response.status !== 405 && response.status !== 403) return false;
  } catch {
    return false;
  }
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "image/*", Range: "bytes=0-0" },
      signal: AbortSignal.timeout(12_000),
    });
    const contentType = response.headers.get("content-type") ?? "";
    return response.ok && contentType.toLowerCase().startsWith("image/");
  } catch {
    return false;
  }
}

async function resolveCandidates(store) {
  const urlCache = new Map();
  const check = async (urls) => {
    for (const url of urls) {
      if (urlCache.has(url)) {
        if (urlCache.get(url) === true) return url;
        continue;
      }
      const ok = await checkImageUrl(url);
      urlCache.set(url, ok);
      if (ok) return url;
    }
    return null;
  };

  const resolved = emptyCandidateStore();
  let rejected = 0;
  for (const category of CATEGORIES) {
    const entries = [...store[category].entries()];
    const results = await mapLimit(entries, concurrency, async ([, urls]) => check(urls));
    entries.forEach(([key], index) => {
      const url = results[index];
      if (url === null) rejected += 1;
      else resolved[category].set(key, url);
    });
  }
  return { resolved, urlCache, rejected };
}

function isHttpUrl(value) {
  return typeof value === "string" && /^https?:\/\//i.test(value);
}

function mergeIcons(previous, resolved) {
  const merged = {};
  for (const category of CATEGORIES) {
    const entries = new Map();
    for (const [key, url] of Object.entries(previous[category] ?? {})) {
      if (!isObsoleteKey(key) && isHttpUrl(url)) entries.set(key, url);
    }
    for (const [key, url] of resolved[category]) {
      // BlankGem 是占位贴图，若找到真实贴图则替换；其余已有条目原样保留。
      if (!entries.has(key) || /BlankGem/i.test(entries.get(key) ?? "")) entries.set(key, url);
    }
    merged[category] = Object.fromEntries(
      [...entries.entries()].sort(([a], [b]) => a.localeCompare(b, "en")),
    );
  }
  return merged;
}

function coverage(count, total) {
  const percent = total === 0 ? 0 : (count / total) * 100;
  return `${count}/${total} (${percent.toFixed(1)}%)`;
}

function sampleKeys(map, amount = 5) {
  const keys = [...map.keys()];
  if (keys.length <= amount) return keys;
  return Array.from(
    { length: amount },
    (_, index) => keys[Math.floor(((index + 0.5) * keys.length) / amount)],
  );
}

async function main() {
  const [items, gems, previous] = await Promise.all([
    readJson(ITEMS_PATH),
    readJson(GEMS_PATH),
    readJson(ICONS_PATH),
  ]);
  const dict = {
    bases: items.bases,
    uniques: items.uniques,
    gems: gems.gems,
  };

  log("同步前覆盖率：");
  for (const category of CATEGORIES) {
    log(
      `  ${category.padEnd(8)} ${coverage(Object.keys(previous[category] ?? {}).length, Object.keys(dict[category]).length)}`,
    );
  }

  const store = emptyCandidateStore();
  await loadRepoeCandidates(dict, store);
  await loadPoe2DbListings(dict, store);
  await loadTradeStaticCandidates(dict, store);
  addGemTierCandidates(dict, store);

  const candidateCount = CATEGORIES.map((category) => `${category}=${store[category].size}`).join(
    " ",
  );
  log(`候选条目：${candidateCount}`);

  const { resolved, urlCache, rejected } = await resolveCandidates(store);
  const merged = mergeIcons(previous, resolved);

  log(`HTTP 校验：${rejected} 个条目无可用贴图（已排除）`);
  for (const category of CATEGORIES) {
    const samples = sampleKeys(resolved[category]);
    const details = samples.map((key) => {
      const url = resolved[category].get(key);
      const state = url !== undefined && urlCache.get(url) === true ? "200 image/*" : "FAILED";
      return `${key}: ${state}`;
    });
    log(`  ${category} 抽检：${details.join(" | ")}`);
  }

  log("同步后覆盖率：");
  for (const category of CATEGORIES) {
    log(
      `  ${category.padEnd(8)} ${coverage(Object.keys(merged[category]).length, Object.keys(dict[category]).length)}`,
    );
  }

  if (DRY_RUN) {
    log("dry-run：未写入 icons.json");
    return;
  }
  await writeFile(ICONS_PATH, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
  log(`已写入 ${ICONS_PATH}`);
}

main().catch((error) => {
  warn(`同步失败：${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  process.exitCode = 1;
});
