import { readFileSync, writeFileSync } from "node:fs";

const [cnPath, enPath] = process.argv.slice(2);
if (!cnPath || !enPath) {
  throw new Error(
    "用法：node scripts/sync-cn-trade-stats.mjs <国服词缀目录 JSON> <英文词缀目录 JSON>",
  );
}

function readEntries(path) {
  const catalog = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(catalog.result)) throw new Error(`词缀目录缺少 result：${path}`);
  return catalog.result.flatMap((group) => group.entries);
}

const affixId = /^(?:(implicit|explicit|enchant|rune)\.stat_\d+|skill\.[a-z0-9_]+)$/;
const englishNames = new Map(
  readEntries(enPath)
    .filter(({ id, text }) => affixId.test(id) && typeof text === "string")
    .map(({ id, text }) => [id, text]),
);
const rows = [];
for (const { id, text, option } of readEntries(cnPath)) {
  if (!affixId.test(id) || typeof text !== "string" || option || text.includes("\n")) continue;
  const english = englishNames.get(id);
  rows.push([id, text, english && !english.includes("\n") ? english : null]);
}
if (rows.length === 0) throw new Error("词缀目录没有可用的国服 stat ID");
rows.sort(([a], [b]) => a.localeCompare(b, "en"));
const output = new URL("../packages/core/data/dict/cn-trade-stats.json", import.meta.url);
writeFileSync(output, `[\n${rows.map((row) => JSON.stringify(row)).join(",\n")}\n]\n`);
console.log(`已生成 ${rows.length} 条国服词缀模板`);
