import { readFileSync } from "node:fs";
import type { TradeItemLinkInput, TradeItemLinkQuery } from "@poe2-copilot/contracts";
import { z } from "zod";
import { translateModLine } from "./wegame-mods.js";

const GROUPS = ["explicit", "implicit", "enchant", "rune"] as const;
type AffixGroup = (typeof GROUPS)[number];
type StatFilter = TradeItemLinkQuery["stats"][number]["filters"][number];

interface StatTemplate {
  id: string;
  pattern: RegExp;
}

const CatalogSchema = z.array(z.tuple([z.string(), z.string(), z.string().nullable()]));
let catalog: Map<string, StatTemplate[]> | undefined;

function normalize(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[−–]/g, "-")
    .replace(/\s+/g, "")
    .replace(/^赋予技能:/, "获得技能:")
    .replace(/\+(?=[#\d])/g, "");
}

function statKey(group: string, normalized: string): string {
  const signature = normalized.replace(/\d+(?:\.\d+)?/g, "#").replace(/-#/g, "#");
  return `${group}:${signature}`;
}

function templates(): Map<string, StatTemplate[]> {
  if (catalog) return catalog;
  const dataFile = new URL("../../data/dict/cn-trade-stats.json", import.meta.url);
  const decoded: unknown = JSON.parse(readFileSync(dataFile, "utf8"));
  const parsed = CatalogSchema.safeParse(decoded);
  if (!parsed.success) throw new Error("国服市集词缀目录格式错误");

  const index = new Map<string, StatTemplate[]>();
  for (const [id, cn, en] of parsed.data) {
    const group = id.slice(0, id.indexOf("."));
    for (const name of new Set([cn, en])) {
      if (name === null) continue;
      const normalized = normalize(name);
      const key = statKey(group, normalized);
      const pattern = normalized
        .split("#")
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("(-?\\d+(?:\\.\\d+)?)");
      const template = { id, pattern: new RegExp(`^${pattern}$`) };
      const entries = index.get(key);
      if (entries) entries.push(template);
      else index.set(key, [template]);
    }
  }
  catalog = index;
  return index;
}

function matchAffix(group: AffixGroup, line: string, index: Map<string, StatTemplate[]>) {
  const normalized = normalize(line);
  const category = /^(grantsskill|获得技能):/.test(normalized) ? "skill" : group;
  const candidates = index.get(statKey(category, normalized)) ?? [];
  let result: StatFilter | null = null;
  for (const { id, pattern } of candidates) {
    const match = pattern.exec(normalized);
    if (match === null) continue;
    if (result !== null && result.id !== id) return null;
    const min = match.length === 2 ? Number(match[1]) : Number.NaN;
    result = {
      id,
      value: Number.isFinite(min) && min >= 0 ? { min } : {},
      disabled: group === "implicit" || group === "rune",
    };
  }
  return result;
}

export function matchTradeItemAffixes(affixes: NonNullable<TradeItemLinkInput["affixes"]>) {
  const useClassifiedMods = GROUPS.some((group) => (affixes[`${group}Mods`]?.length ?? 0) > 0);
  const stats = new Map<string, StatFilter>();
  let unmatched = 0;
  for (const group of GROUPS) {
    const lines = useClassifiedMods
      ? (affixes[`${group}Mods`] ?? [])
      : group === "explicit"
        ? (affixes.mods ?? [])
        : [];
    for (const line of new Set(lines)) {
      const index = templates();
      let filter = matchAffix(group, line, index);
      if (filter === null && /\p{Script=Han}/u.test(line)) {
        const english = translateModLine(line).en;
        if (english !== null) filter = matchAffix(group, english, index);
      }
      if (filter === null) {
        unmatched += 1;
        continue;
      }
      const previous = stats.get(filter.id);
      // Granted skills can share an ID across affix groups. Prefer the enabled source.
      if (previous && !previous.disabled && filter.disabled) continue;
      if (
        !previous ||
        previous.disabled !== filter.disabled ||
        (filter.value.min ?? -Infinity) > (previous.value.min ?? -Infinity)
      ) {
        stats.set(filter.id, filter);
      }
    }
  }
  return { filters: [...stats.values()], unmatched };
}
