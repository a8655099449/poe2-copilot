export type JsonRecord = Record<string, unknown>;

export function asRecord(value: unknown): JsonRecord | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as JsonRecord;
}

export function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

export function readString(node: JsonRecord | null, key: string): string | null {
  if (node === null) return null;
  const value = node[key];
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

/** WeGame 数值字段大多是数字字符串（如 life: "1791"），少数是 number。 */
export function readNumber(node: JsonRecord | null, key: string): number | null {
  if (node === null) return null;
  const value = node[key];
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function readInt(node: JsonRecord | null, key: string): number | null {
  const value = readNumber(node, key);
  return value === null ? null : Math.trunc(value);
}
