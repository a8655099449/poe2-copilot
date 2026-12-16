import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, "apps/web/public/locales");
const LUAJIT =
  process.argv[2] ??
  resolve(ROOT, "vendor/luajit", process.platform === "win32" ? "luajit.exe" : "luajit");
const TREE = "vendor/pob2-slim/src/TreeData/1_0/tree.lua";
const NUMBER = /\d+(?:\.\d+)?/g;
const PLACEHOLDER = /\$(\d+)/g;

const dumpNodes = String.raw`
local function json(s)
  if not s then return "null" end
  return '"' .. s:gsub('[%z\1-\31\\"]', function(ch)
    if ch == '\\' then return '\\\\' end
    if ch == '"' then return '\\"' end
    return string.format('\\u%04x', ch:byte())
  end) .. '"'
end
local tree = dofile("${TREE}")
for hash, node in pairs(tree.nodes) do
  if type(node) == "table" and type(node.name) == "string" then
    local stats = {}
    for _, line in ipairs(node.stats or {}) do stats[#stats + 1] = json(line) end
    local flavour = node.flavourText
    if type(flavour) == "table" then flavour = table.concat(flavour, "\n") end
    print('[' .. tonumber(hash) .. ',' .. json(node.stringId) .. ',' ..
      json(node.name) .. ',[' .. table.concat(stats, ',') .. '],' .. json(flavour) .. ']')
  end
end
`;

const stripMarkup = (value) =>
  value
    .replace(/\[[^\]|]*\|([^\]]*)\]/g, "$1")
    .replace(/<[^>]*>/g, "")
    .replace(/[{}]/g, "");
const normalize = (value) => stripMarkup(value).normalize("NFKC").replace(/\s/g, "");
const orderedObject = (entries) =>
  Object.fromEntries([...entries].sort(([a], [b]) => a.localeCompare(b, "en")));
const cnTree = JSON.parse(
  await readFile(resolve(ROOT, "apps/web/public/tree/wegame_tree.json"), "utf8"),
);
const enNodes = new Map(
  execFileSync(LUAJIT, ["-e", dumpNodes], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 16 * 1024 ** 2,
  })
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      const [hash, id, name, stats, flavour] = JSON.parse(line);
      return [hash, { id, name, stats, flavour }];
    }),
);
const enById = new Map();
for (const node of enNodes.values()) {
  if (node.id && !enById.has(node.id)) enById.set(node.id, node);
}

const mods = new Map();
const tree = new Map();
const generated = JSON.parse(
  await readFile(resolve(ROOT, "packages/core/data/dict/pob-mod-rules.json"), "utf8"),
);
for (const { cn, enRegex, enSample } of generated) {
  const slots = [...cn.matchAll(PLACEHOLDER)].map((match) => Number(match[1]));
  let translated = enSample;
  if (slots.length > 0) {
    const match = new RegExp(enRegex, "di").exec(enSample);
    const ranges = slots.map((index, order) => ({ range: match?.indices?.[index], order }));
    if (new Set(slots).size !== slots.length || ranges.some(({ range }) => range === undefined))
      continue;
    for (const {
      range: [start, end],
      order,
    } of ranges.sort((a, b) => b.range[0] - a.range[0])) {
      const sign = /^[+-]/.exec(enSample.slice(start, end))?.[0] ?? "";
      translated = `${translated.slice(0, start)}${sign}$${order + 1}${translated.slice(end)}`;
    }
  }
  const key = normalize(cn.replace(PLACEHOLDER, "#"));
  if (!mods.has(key)) mods.set(key, translated);
}

for (const [hash, node] of Object.entries(cnTree.nodes)) {
  const byHash = enNodes.get(Number(hash));
  const english = (byHash?.id === node.id ? byHash : enById.get(node.id)) ?? byHash;
  if (!english) continue;
  tree.set(hash, [english.name, english.stats, english.flavour]);
  if (node.stats?.length !== english.stats.length) continue;
  node.stats.forEach((rawCn, index) => {
    const original = normalize(rawCn);
    const en = english.stats[index]?.trim();
    if (!en || !/[\u3400-\u9fff]/.test(original)) return;
    const cnValues = [...original.matchAll(NUMBER)].map(([value]) => value);
    const enValues = [...en.matchAll(NUMBER)].map(([value]) => value);
    if (cnValues.join(" ") !== enValues.join(" ")) return;
    if (!mods.has(original)) mods.set(original, en);
    if (cnValues.length === 1) {
      const key = original.replace(NUMBER, "#");
      if (!mods.has(key)) mods.set(key, en.replace(NUMBER, "$$1"));
    }
  });
}

await mkdir(OUT, { recursive: true });
await writeFile(
  resolve(OUT, "game-en.json"),
  `${JSON.stringify({ mods: orderedObject(mods), tree: orderedObject(tree) })}\n`,
);
console.log(`English game display data: ${tree.size} passive nodes, ${mods.size} modifier entries`);
