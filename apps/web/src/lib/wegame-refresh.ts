const STORAGE_KEY = "poe2-copilot.wegame-share-sources";

function readMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string" && v.trim().length > 0) out[k] = v.trim();
    }
    return out;
  } catch {
    return {};
  }
}

function writeMap(map: Record<string, string>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* ignore storage quota failures */
  }
}

export function getWeGameShareSource(buildId: string): string | null {
  return readMap()[buildId] ?? null;
}

export function saveWeGameShareSource(buildId: string, shareInput: string): void {
  const trimmed = shareInput.trim();
  if (!buildId || !trimmed) return;
  const map = readMap();
  map[buildId] = trimmed;
  writeMap(map);
}

export function moveWeGameShareSource(oldBuildId: string, newBuildId: string): void {
  if (!oldBuildId || !newBuildId || oldBuildId === newBuildId) return;
  const map = readMap();
  const value = map[oldBuildId];
  if (value === undefined) return;
  map[newBuildId] = value;
  delete map[oldBuildId];
  writeMap(map);
}
