import { readFileSync } from "node:fs";
import { z } from "zod";

const NamesSchema = z.array(z.string().min(1));
const BaseScopeSchema = z.enum(["weapon", "armour", "shield"]);
export type TradeItemScope = "weapon" | "armour" | "shield" | "global";

export const CnTradeItemsSchema = z.object({
  bases: z.array(z.tuple([z.string().min(1), NamesSchema])),
  uniques: z.array(z.tuple([z.string().min(1), z.string().min(1), NamesSchema, NamesSchema])),
  baseScopes: z.record(BaseScopeSchema).optional(),
});

export const OfficialTradeItemsSchema = z.object({
  result: z.array(
    z.object({
      id: z.string(),
      entries: z.array(
        z.object({
          type: z.string().optional(),
          name: z.string().optional(),
          text: z.string().optional(),
          flags: z.object({ unique: z.boolean().optional() }).optional(),
        }),
      ),
    }),
  ),
});

type Snapshot = z.infer<typeof CnTradeItemsSchema>;
type Unique = Snapshot["uniques"][number];
type BaseIndex = Map<string, Set<string>>;
let catalog: ReturnType<typeof loadCatalog> | undefined;

export function normalizeTradeName(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function loadCatalog() {
  const file = new URL("../../data/dict/cn-trade-items.json", import.meta.url);
  const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
  const snapshot = CnTradeItemsSchema.parse(raw);
  const canonicalBases = new Map<string, string>();
  const baseAliases: BaseIndex = new Map();
  const uniqueNames = new Map<string, Unique[]>();
  const uniqueAliases = new Map<string, Unique[]>();

  for (const [type, aliases] of snapshot.bases) {
    canonicalBases.set(normalizeTradeName(type), type);
    for (const alias of aliases) {
      const key = normalizeTradeName(alias);
      const choices = baseAliases.get(key) ?? new Set<string>();
      choices.add(type);
      baseAliases.set(key, choices);
    }
  }
  for (const row of snapshot.uniques) {
    const [name, , aliases] = row;
    const key = normalizeTradeName(name);
    uniqueNames.set(key, [...(uniqueNames.get(key) ?? []), row]);
    for (const alias of new Set(aliases.map(normalizeTradeName))) {
      uniqueAliases.set(alias, [...(uniqueAliases.get(alias) ?? []), row]);
    }
  }
  const baseScopes = new Map<string, TradeItemScope>();
  for (const [base, scope] of Object.entries(snapshot.baseScopes ?? {})) {
    baseScopes.set(normalizeTradeName(base), scope);
  }
  return { canonicalBases, baseAliases, uniqueNames, uniqueAliases, baseScopes };
}

export function resolveCnTradeItemScope(baseType: string | null | undefined): TradeItemScope {
  if (!baseType) return "global";
  catalog ??= loadCatalog();
  const key = normalizeTradeName(baseType);
  const direct = catalog.baseScopes.get(key);
  if (direct) return direct;
  const resolved = resolveCnTradeItem("", baseType);
  if (resolved.type) {
    const mapped = catalog.baseScopes.get(normalizeTradeName(resolved.type));
    if (mapped) return mapped;
  }
  return "global";
}

export function resolveCnTradeItem(uniqueName: string, baseName: string) {
  catalog ??= loadCatalog();
  const { canonicalBases, baseAliases, uniqueNames, uniqueAliases } = catalog;
  const baseKey = normalizeTradeName(baseName);
  const aliases = baseAliases.get(baseKey);
  const canonical = canonicalBases.get(baseKey);
  const base = canonical ?? (aliases?.size === 1 ? [...aliases][0] : undefined);
  const nameKey = normalizeTradeName(uniqueName);
  const uniques = uniqueNames.get(nameKey) ?? uniqueAliases.get(nameKey) ?? [];
  const exact = uniques.filter(([, type]) => normalizeTradeName(type) === baseKey);
  const matching = exact.length
    ? exact
    : uniques.filter(
        ([, type, , oldBases]) =>
          aliases?.has(type) || oldBases.some((alias) => normalizeTradeName(alias) === baseKey),
      );
  const candidates = matching.length ? matching : uniques;
  if (candidates.length === 0) return { name: null, type: base ?? null };
  const names = new Set(candidates.map(([name]) => name));
  const types = new Set(matching.map(([, type]) => type));
  if (names.size !== 1) return { name: null, type: base ?? null };
  return {
    name: names.values().next().value ?? null,
    type: types.size === 1 ? (types.values().next().value ?? null) : null,
  };
}
