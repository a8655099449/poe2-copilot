import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import {
  CnTradeItemsSchema,
  normalizeTradeName,
  OfficialTradeItemsSchema,
} from "../src/service/trade-item-catalog.ts";

const [cnPath, enPath, localizationPath] = process.argv.slice(2);
if (!cnPath || !enPath || !localizationPath) {
  throw new Error(
    "用法：node --experimental-strip-types packages/core/scripts/sync-cn-trade-items.mts <国服物品目录.json> <英文物品目录.json> <Marketwright trade-item-localization.json>",
  );
}

function read(path: string | URL): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

const groups = new Set(["accessory", "armour", "flask", "jewel", "weapon"]);
const entries = (path: string) =>
  OfficialTradeItemsSchema.parse(read(path))
    .result.filter(({ id }) => groups.has(id))
    .flatMap(({ entries }) => entries);
const cn = entries(cnPath);
const en = entries(enPath);
const localized = z
  .object({
    items: z.record(z.object({ zh_CN: z.string().optional() })),
  })
  .parse(read(localizationPath)).items;
const names = z.record(z.string());
const legacy = z
  .object({
    bases: names,
    uniques: names,
    baseAliases: names.default({}),
    uniqueAliases: names.default({}),
  })
  .parse(read(new URL("../data/dict/items.json", import.meta.url)));

function invert(map: Record<string, string>): Map<string, string[]> {
  const reversed = new Map<string, string[]>();
  for (const [alias, english] of Object.entries(map)) {
    reversed.set(english, [...(reversed.get(english) ?? []), alias]);
  }
  return reversed;
}

const oldBases = invert(legacy.baseAliases);
const oldUniques = invert(legacy.uniqueAliases);
const bases = new Map<string, Set<string>>();
const uniques = new Map<
  string,
  {
    name: string;
    type: string;
    names: Set<string>;
    bases: Set<string>;
  }
>();
const uniqueLabels = new Map<string, Set<string>>();

for (const entry of cn) {
  const { type, name, flags } = entry;
  if (!type) continue;
  if (!flags?.unique) {
    if (!bases.has(type)) bases.set(type, new Set());
    continue;
  }
  if (!name) continue;
  const key = [name, type].join("\0");
  if (!uniques.has(key)) uniques.set(key, { name, type, names: new Set(), bases: new Set() });
  for (const label of new Set([entry.text, [name, type].join(" ")])) {
    if (!label) continue;
    const normalized = normalizeTradeName(label);
    const keys = uniqueLabels.get(normalized) ?? new Set<string>();
    keys.add(key);
    uniqueLabels.set(normalized, keys);
  }
}

function addAliases(
  config: Set<string>,
  canonical: string,
  ...aliases: (string | undefined)[]
): void {
  for (const alias of aliases) {
    if (alias && normalizeTradeName(alias) !== normalizeTradeName(canonical)) config.add(alias);
  }
}

for (const entry of en) {
  const { type, name, flags } = entry;
  if (!type) continue;
  if (!flags?.unique) {
    const official = localized[type]?.zh_CN;
    const aliases = official === undefined ? undefined : bases.get(official);
    if (official && aliases)
      addAliases(aliases, official, type, legacy.bases[type], ...(oldBases.get(type) ?? []));
    continue;
  }
  if (!name) continue;
  const localizedName =
    localized[entry.text ?? ""]?.zh_CN ?? localized[[name, type].join(" ")]?.zh_CN;
  if (!localizedName) continue;
  const key = uniqueLabels.get(normalizeTradeName(localizedName));
  const match = key?.size === 1 ? uniques.get(key.values().next().value ?? "") : undefined;
  if (!match) continue;
  addAliases(match.names, match.name, name, legacy.uniques[name], ...(oldUniques.get(name) ?? []));
  addAliases(match.bases, match.type, type, legacy.bases[type], ...(oldBases.get(type) ?? []));
}

const output = CnTradeItemsSchema.parse({
  bases: [...bases]
    .sort(([a], [b]) => a.localeCompare(b, "zh-Hans"))
    .map(([type, aliases]) => [type, [...aliases].sort()]),
  uniques: [...uniques]
    .sort(([a], [b]) => a.localeCompare(b, "zh-Hans"))
    .map(([, row]) => [row.name, row.type, [...row.names].sort(), [...row.bases].sort()]),
});
const linkedBases = output.bases.filter(([, aliases]) => aliases.length > 0).length;
const linkedUniques = output.uniques.filter(([, , aliases]) => aliases.length > 0).length;
if (!linkedBases || !linkedUniques) throw new Error("目录没有通过核验的中英文配对，已保留旧快照");
const destination = new URL("../data/dict/cn-trade-items.json", import.meta.url);
writeFileSync(
  destination,
  [
    "{",
    '  "bases": [',
    output.bases.map((entry) => `    ${JSON.stringify(entry)}`).join(",\n"),
    "  ],",
    '  "uniques": [',
    output.uniques.map((entry) => `    ${JSON.stringify(entry)}`).join(",\n"),
    "  ]",
    "}",
    "",
  ].join("\n"),
  "utf8",
);
console.log(
  JSON.stringify({
    bases: output.bases.length,
    uniquePairs: output.uniques.length,
    linkedBases,
    linkedUniques,
  }),
);
