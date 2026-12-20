import { readFileSync } from "node:fs";
import type { TradeItemLinkInput, TradeItemLinkQuery } from "@poe2-copilot/contracts";
import { z } from "zod";
import type { TradeItemScope } from "./trade-item-catalog.js";
import { translateModLine } from "./wegame-mods.js";

const GROUPS = ["explicit", "implicit", "enchant", "rune"] as const;
type AffixGroup = (typeof GROUPS)[number];
type StatFilter = TradeItemLinkQuery["stats"][number]["filters"][number];

const WEAPON_LOCAL_STATS = new Set(["stat_210067635", "stat_691932474"]);
const ARMOUR_LOCAL_STATS = new Set([
  "stat_1062208444",
  "stat_124859000",
  "stat_3484657501",
  "stat_53045048",
  "stat_4052037485",
]);
const SHIELD_LOCAL_STATS = new Set(["stat_2481353198"]);

const POLARITY_FLIPS: readonly [RegExp, string][] = [
  [/降低/g, "提高"],
  [/总降/g, "总增"],
  [/reduced/g, "increased"],
  [/less/g, "more"],
];

interface StatTemplate {
  id: string;
  statKey: string;
  pattern: RegExp;
  isLocal: boolean;
  isRange: boolean;
  isCn: boolean;
  order: number;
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

function stripLocalSuffix(normalized: string): { text: string; isLocal: boolean } {
  if (normalized.endsWith("(区域)")) {
    return { text: normalized.slice(0, -"(区域)".length), isLocal: true };
  }
  if (normalized.endsWith("(local)")) {
    return { text: normalized.slice(0, -"(local)".length), isLocal: true };
  }
  return { text: normalized, isLocal: false };
}

function statBucketKey(group: string, normalized: string): string {
  const signature = normalized.replace(/\d+(?:\.\d+)?/g, "#").replace(/-#/g, "#");
  return `${group}:${signature}`;
}

function prefersLocal(statSuffix: string, scope: TradeItemScope): boolean {
  if (WEAPON_LOCAL_STATS.has(statSuffix)) return scope === "weapon";
  if (SHIELD_LOCAL_STATS.has(statSuffix)) return scope === "shield";
  if (ARMOUR_LOCAL_STATS.has(statSuffix)) return scope === "armour" || scope === "shield";
  return false;
}

function flipPolarity(normalized: string): string | null {
  let flipped = normalized;
  for (const [pattern, replacement] of POLARITY_FLIPS) {
    flipped = flipped.replace(pattern, replacement);
  }
  return flipped !== normalized ? flipped : null;
}

function templates(): Map<string, StatTemplate[]> {
  if (catalog) return catalog;
  const dataFile = new URL("../../data/dict/cn-trade-stats.json", import.meta.url);
  const decoded: unknown = JSON.parse(readFileSync(dataFile, "utf8"));
  const parsed = CatalogSchema.safeParse(decoded);
  if (!parsed.success) throw new Error("国服市集词缀目录格式错误");

  const index = new Map<string, StatTemplate[]>();
  for (let order = 0; order < parsed.data.length; order += 1) {
    const row = parsed.data[order];
    if (!row) continue;
    const [id, cn, en] = row;
    const dot = id.indexOf(".");
    if (dot < 0) continue;
    const group = id.slice(0, dot);
    const statSuffix = id.slice(dot + 1);
    const variants: { text: string; isCn: boolean }[] = [{ text: cn, isCn: true }];
    if (en !== null && en !== cn) variants.push({ text: en, isCn: false });
    for (const { text, isCn } of variants) {
      const stripped = stripLocalSuffix(normalize(text));
      const key = statBucketKey(group, stripped.text);
      const isRange = stripped.text.includes("#-#") || stripped.text.includes("#to#");
      const pattern = stripped.text
        .split("#")
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("(-?\\d+(?:\\.\\d+)?)");
      const template: StatTemplate = {
        id,
        statKey: statSuffix,
        pattern: new RegExp(`^${pattern}$`),
        isLocal: stripped.isLocal,
        isRange,
        isCn,
        order,
      };
      const entries = index.get(key);
      if (entries) entries.push(template);
      else index.set(key, [template]);
    }
  }
  catalog = index;
  return index;
}

function resolveCandidate(
  group: AffixGroup,
  normalized: string,
  index: Map<string, StatTemplate[]>,
  scope: TradeItemScope,
  negate: boolean,
  explicitLocal: boolean,
  inputIsCn: boolean,
): StatFilter | null {
  const category = /^(grantsskill|获得技能):/.test(normalized) ? "skill" : group;
  const candidates = index.get(statBucketKey(category, normalized)) ?? [];
  const matched: { template: StatTemplate; match: RegExpExecArray }[] = [];
  for (const template of candidates) {
    const match = template.pattern.exec(normalized);
    if (match !== null) matched.push({ template, match });
  }
  if (matched.length === 0) return null;

  let pool = matched;
  const hasLocal = pool.some(({ template }) => template.isLocal);
  const hasGlobal = pool.some(({ template }) => !template.isLocal);
  if (hasLocal && hasGlobal) {
    if (explicitLocal) {
      pool = pool.filter(({ template }) => template.isLocal);
    } else {
      const wantLocal = pool.some(
        ({ template }) => template.isLocal && prefersLocal(template.statKey, scope),
      );
      pool = pool.filter(({ template }) => template.isLocal === wantLocal);
    }
  }

  const hasExactScript = pool.some(({ template }) => template.isCn === inputIsCn);
  if (hasExactScript) {
    pool = pool.filter(({ template }) => template.isCn === inputIsCn);
  }

  pool.sort((a, b) => a.template.order - b.template.order);
  const chosen = pool[0];
  if (!chosen) return null;

  const { template, match } = chosen;
  let value: StatFilter["value"] = {};
  if (match.length === 2) {
    const num = Number(match[1]);
    if (Number.isFinite(num) && num >= 0) {
      value = negate ? (num > 0 ? { max: -num } : { max: 0 }) : { min: num };
    }
  } else if (match.length === 3 && template.isRange && !negate) {
    const low = Number(match[1]);
    const high = Number(match[2]);
    if (Number.isFinite(low) && Number.isFinite(high) && low >= 0 && high >= 0) {
      value = { min: (low + high) / 2 };
    }
  }

  return {
    id: template.id,
    value,
    disabled: group === "implicit" || group === "rune",
  };
}

function matchAffix(
  group: AffixGroup,
  line: string,
  index: Map<string, StatTemplate[]>,
  scope: TradeItemScope,
): StatFilter | null {
  const inputIsCn = /\p{Script=Han}/u.test(line);
  const stripped = stripLocalSuffix(normalize(line));
  const direct = resolveCandidate(
    group,
    stripped.text,
    index,
    scope,
    false,
    stripped.isLocal,
    inputIsCn,
  );
  if (direct !== null) return direct;
  const flipped = flipPolarity(stripped.text);
  if (flipped !== null) {
    return resolveCandidate(group, flipped, index, scope, true, stripped.isLocal, inputIsCn);
  }
  return null;
}

export function matchTradeItemAffixes(
  affixes: NonNullable<TradeItemLinkInput["affixes"]>,
  scope: TradeItemScope = "global",
) {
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
      let filter = matchAffix(group, line, index, scope);
      if (filter === null && /\p{Script=Han}/u.test(line)) {
        const english = translateModLine(line).en;
        if (english !== null) filter = matchAffix(group, english, index, scope);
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
        (filter.value.min ?? -Infinity) > (previous.value.min ?? -Infinity) ||
        (filter.value.max ?? Infinity) < (previous.value.max ?? Infinity)
      ) {
        stats.set(filter.id, filter);
      }
    }
  }
  return { filters: [...stats.values()], unmatched };
}
