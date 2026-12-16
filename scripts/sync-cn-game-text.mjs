import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const [
  checkout,
  luajit = join(root, "vendor", "luajit", process.platform === "win32" ? "luajit.exe" : "luajit"),
] = process.argv.slice(2);
if (!checkout)
  throw new Error("Usage: node scripts/sync-cn-game-text.mjs <PobTools-zh checkout> [LuaJIT]");

const coreDir = "packages/core/data/dict";
const webDir = "apps/web/src/data/dict";
const read = (path) => JSON.parse(readFileSync(resolve(root, path), "utf8"));
const write = (path, value) =>
  writeFileSync(resolve(root, path), JSON.stringify(value) + "\n", "utf8");
const isCn = (value) => typeof value === "string" && /[\u3400-\u9fff]/.test(value);

function collect(map, key, value) {
  const choices = map.get(key) ?? new Set();
  choices.add(value);
  map.set(key, choices);
}

function unambiguous(map) {
  return [...map].flatMap(([key, choices]) =>
    choices.size === 1 ? [[key, choices.values().next().value]] : [],
  );
}

function namesWithAliases(current, older, updates) {
  const next = { ...current, ...Object.fromEntries(updates) };
  const keysByCn = new Map();
  const previous = new Map();
  for (const [en, cn] of Object.entries(next)) collect(keysByCn, cn, en);
  for (const [cn, en] of Object.entries(older ?? {})) collect(previous, cn, en);
  for (const [en, cn] of Object.entries(current)) {
    if (isCn(cn) && next[en] !== cn) collect(previous, cn, en);
  }
  const aliases = Object.fromEntries(unambiguous(previous).filter(([cn]) => !keysByCn.has(cn)));
  return [next, aliases];
}

const trade = read(`${coreDir}/cn-trade-items.json`);
const stats = read(`${coreDir}/cn-trade-stats.json`);
const bases = new Map();
const uniques = new Map();
const englishKey = /^[\x20-\x7e]+$/;
for (const [name, aliases] of trade.bases)
  for (const alias of aliases)
    if (englishKey.test(alias) && /[A-Za-z]/.test(alias)) collect(bases, alias, name);
for (const [name, , aliases] of trade.uniques)
  for (const alias of aliases)
    if (englishKey.test(alias) && /[A-Za-z]/.test(alias)) collect(uniques, alias, name);

const wegame = read("apps/web/public/tree/wegame_tree.json");
// The WeGame tree identifies each base class by its art and each ascendancy by its internal ID.
const ascendancyNames = {
  Witch1: "Infernalist",
  Witch2: "Blood Mage",
  Witch3: "Lich",
  Witch3b: "Abyssal Lich",
  Ranger1: "Deadeye",
  Ranger3: "Pathfinder",
  Warrior1: "Titan",
  Warrior2: "Warbringer",
  Warrior3: "Smith of Kitava",
  Sorceress1: "Stormweaver",
  Sorceress2: "Chronomancer",
  Sorceress3: "Disciple of Varashta",
  Huntress1: "Amazon",
  Huntress2: "Spirit Walker",
  Huntress3: "Ritualist",
  Mercenary1: "Tactician",
  Mercenary2: "Witchhunter",
  Mercenary3: "Gemling Legionnaire",
  Monk1: "Martial Artist",
  Monk2: "Invoker",
  Monk3: "Acolyte of Chayula",
  Druid1: "Oracle",
  Druid2: "Shaman",
};
const officialClasses = wegame.classes.flatMap((c) => {
  const en = /\/([A-Za-z]+)BaseIllustration\.png$/.exec(c.image)?.[1];
  return en && isCn(c.name) ? [[en, c.name]] : [];
});
const officialAscendancies = wegame.classes.flatMap((c) =>
  c.ascendancies.flatMap(({ id, name }) =>
    ascendancyNames[id] && isCn(name) ? [[ascendancyNames[id], name]] : [],
  ),
);

const cnGems = read(
  join(resolve(checkout), "pob-zh-engine/dist/Data/poe2/zh-rCN/gems.json"),
).entries;
const engineGems = new Set(
  read(`${coreDir}/pob-gems.json`).flatMap(({ name, baseTypeName }) => [name, baseTypeName]),
);
const gemNames = new Map(
  [...engineGems].flatMap((name) => (isCn(cnGems[name]) ? [[name, cnGems[name]]] : [])),
);
const officialSkills = new Map();
for (const [id, chinese, english] of stats) {
  if (!id.startsWith("skill.") || !english) continue;
  const en = /^Grants Skill:\s*(?:Level #\s+)?([^#]+)$/i.exec(english)?.[1]?.trim();
  const cn = /^(?:获得|赋予)技能[:：]\s*(?:等级 #\s+)?([^#]+)$/.exec(chinese)?.[1]?.trim();
  if (en && isCn(cn)) collect(officialSkills, en, cn);
}
for (const [english, chinese] of unambiguous(officialSkills)) gemNames.set(english, chinese);

// Keep the canonical labels in both dictionaries and retain mappings from old imports.
for (const dir of [coreDir, webDir]) {
  const items = read(`${dir}/items.json`);
  [items.bases, items.baseAliases] = namesWithAliases(
    items.bases,
    items.baseAliases,
    unambiguous(bases),
  );
  [items.uniques, items.uniqueAliases] = namesWithAliases(
    items.uniques,
    items.uniqueAliases,
    unambiguous(uniques),
  );
  write(`${dir}/items.json`, items);
  const classes = read(`${dir}/classes.json`);
  [classes.classes, classes.classAliases] = namesWithAliases(
    classes.classes,
    classes.classAliases,
    officialClasses,
  );
  [classes.ascendancies, classes.ascendancyAliases] = namesWithAliases(
    classes.ascendancies,
    classes.ascendancyAliases,
    officialAscendancies,
  );
  write(`${dir}/classes.json`, classes);
  const gems = read(`${dir}/gems.json`);
  [gems.gems, gems.aliases] = namesWithAliases(gems.gems, gems.aliases, gemNames);
  write(`${dir}/gems.json`, gems);
}

// Single-value trade pairs can carry the number without guessing the order of multiple values.
const stripContext = (line) => line.replace(/\s*\((?:Local|区域)\)$/i, "").trim();
const statPairs = new Map();
for (const [id, chinese, english] of stats) {
  if (!english || id.startsWith("skill.") || !isCn(chinese)) continue;
  const en = stripContext(english);
  const cn = stripContext(chinese);
  const count = en.split("#").length - 1;
  if (count <= 1 && count === cn.split("#").length - 1 && !/[\r\n]/.test(en + cn))
    collect(statPairs, en, cn);
}
const mods = read(`${webDir}/mods.json`);
mods.cnTradeRules = unambiguous(statPairs).sort(
  ([a], [b]) => Number(a.includes("#")) - Number(b.includes("#")),
);
write(`${webDir}/mods.json`, mods);

const flavourSource = String.raw`
local function json(s)
  return '"' .. s:gsub('[%z\1-\31\\"]', function(ch)
    if ch == '\\' then return '\\\\' end
    if ch == '"' then return '\\"' end
    return string.format('\\u%04x', ch:byte())
  end) .. '"'
end
for _, item in ipairs(dofile("vendor/pob2/src/Data/FlavourText.lua")) do
  if item.name and item.text and #item.text > 0 then
    print('[' .. json(item.name) .. ',' .. json(table.concat(item.text, "\n")) .. ']')
  end
end`;
const flavourByName = new Map();
for (const line of execFileSync(luajit, ["-e", flavourSource], { cwd: root, encoding: "utf8" })
  .trim()
  .split(/\r?\n/)) {
  const [name, en] = JSON.parse(line);
  collect(flavourByName, name, en);
}
const itemNames = read(`${webDir}/items.json`);
const cnUniqueToEn = new Map();
for (const [en, cn] of Object.entries(itemNames.uniques)) collect(cnUniqueToEn, cn, en);
for (const [alias, en] of Object.entries(itemNames.uniqueAliases)) collect(cnUniqueToEn, alias, en);
const enFor = new Map(unambiguous(cnUniqueToEn));
const cnFlavourByName = new Map();
function collectFlavour(value) {
  if (!value || typeof value !== "object") return;
  if (typeof value.name === "string" && Array.isArray(value.flavourText)) {
    const name = enFor.get(value.name);
    const lines = value.flavourText.filter(isCn).map((line) => line.trim());
    if (name && lines.length > 0) collect(cnFlavourByName, name, lines.join("\n"));
  }
  for (const child of Object.values(value)) collectFlavour(child);
}
for (const fixture of ["sample_blood_mage_97.json", "sample_martial_artist_79.json"])
  collectFlavour(read(`fixtures/wegame/${fixture}`));
const cnFlavour = new Map(unambiguous(cnFlavourByName));
const existingFlavour = (() => {
  try {
    return read(`${webDir}/item-flavour.json`);
  } catch {
    return {};
  }
})();
const entries = unambiguous(flavourByName).sort(([a], [b]) => a.localeCompare(b, "en"));
write(
  `${webDir}/item-flavour.json`,
  Object.fromEntries(
    entries.map(([name, en]) => [
      name,
      [en, cnFlavour.get(name) ?? existingFlavour[name]?.[1] ?? null],
    ]),
  ),
);
console.log(
  JSON.stringify({
    bases: unambiguous(bases).length,
    uniques: unambiguous(uniques).length,
    gems: gemNames.size,
    tradeStats: mods.cnTradeRules.length,
    flavour: entries.length,
    chineseFlavour: cnFlavour.size,
  }),
);
