import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const input = process.argv[2];
if (!input) throw new Error("Usage: node scripts/sync-pobtools-dict.mjs <PobTools-zh checkout>");
const locale = join(resolve(input), "pob-zh-engine", "dist", "Data", "poe2", "zh-rCN");
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const save = (path, value) => writeFileSync(path, JSON.stringify(value) + "\n", "utf8");
const entries = (name) => read(join(locale, name + ".json")).entries;
const templates = [];
const escapeRegExp = (text) => text.replace(/[\\^$.*+?()[\]{}|\-\s#&~]/g, "\\$&");
for (const [en, cn] of Object.entries(entries("stats"))) {
  if (typeof cn !== "string" || !/[\u4e00-\u9fff]/.test(cn)) continue;
  const vars = [...en.matchAll(/\{(\d+)\}/g)].map((m) => m[1]);
  const chinese = [...cn.matchAll(/\{(\d+)\}/g)].map((m) => m[1]);
  if (
    vars.length > 9 ||
    new Set(vars).size !== vars.length ||
    new Set(chinese).size !== chinese.length ||
    vars.length !== chinese.length ||
    !vars.every((v) => chinese.includes(v))
  )
    continue;
  if (/[{}]/.test((en + cn).replace(/\{\d+\}/g, ""))) continue;
  const pattern =
    "^" +
    en
      .split(/(\{\d+\})/)
      .map((part) => (/^\{\d+\}$/.test(part) ? "([+-]?\\d+(?:\\.\\d+)?)" : escapeRegExp(part)))
      .join("") +
    "$";
  const replacement = cn.replace(/\{(\d+)\}/g, (_, key) => "$" + (vars.indexOf(key) + 1));
  const sample = en.replace(/\{(\d+)\}/g, (_, key) => String(11 + Number(key)));
  templates.push({ pattern, replacement, sample });
}
for (const dir of ["packages/core/data/dict", "apps/web/src/data/dict"]) {
  const items = read(join(dir, "items.json"));
  items.bases = { ...entries("items"), ...items.bases };
  items.uniques = { ...entries("uniques"), ...items.uniques };
  save(join(dir, "items.json"), items);
  const gems = read(join(dir, "gems.json"));
  gems.gems = { ...entries("gems"), ...gems.gems };
  save(join(dir, "gems.json"), gems);
  if (dir.includes("web")) {
    const mods = read(join(dir, "mods.json"));
    const existing = new Set(
      mods.rules.map(([pattern, replacement]) => pattern + "\0" + replacement),
    );
    for (const t of templates) {
      const key = t.pattern + "\0" + t.replacement;
      if (!existing.has(key)) {
        mods.rules.push([t.pattern, t.replacement]);
        existing.add(key);
      }
    }
    save(join(dir, "mods.json"), mods);
  } else {
    const reverse = read(join(dir, "pob-mod-rules.json"));
    const existing = new Set(reverse.map((rule) => rule.cn));
    for (const t of templates)
      if (!existing.has(t.replacement)) {
        reverse.push({ cn: t.replacement, enRegex: t.pattern, enSample: t.sample });
        existing.add(t.replacement);
      }
    save(join(dir, "pob-mod-rules.json"), reverse);
  }
}
console.log(
  "Merged",
  templates.length,
  "compatible templates; existing CN-specific overrides retained.",
);
