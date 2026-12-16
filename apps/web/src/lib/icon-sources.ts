import localIcons from "../data/dict/local-icons.json" with { type: "json" };

const LOCAL_ICONS: Readonly<Record<string, string>> = localIcons;
const POE_CDN_PAIR = new Map([
  ["web.poecdn.com", "poecdn.game.qq.com"],
  ["poecdn.game.qq.com", "web.poecdn.com"],
]);

export function iconSources(candidates: readonly (string | null | undefined)[]): string[] {
  const local = new Set<string>();
  const remote = new Set<string>();
  for (const candidate of candidates) {
    const src = candidate?.trim();
    if (!src) continue;
    if (src.startsWith("/") && !src.startsWith("//")) {
      local.add(src);
      continue;
    }
    const direct = Object.hasOwn(LOCAL_ICONS, src) ? LOCAL_ICONS[src] : undefined;
    if (direct !== undefined) {
      local.add(`/icons/${direct}`);
      continue;
    }
    const url = URL.parse(src);
    if (url?.protocol === "https:" || url?.protocol === "http:") {
      const mirror = POE_CDN_PAIR.get(url.hostname);
      const alternate =
        mirror && url.pathname.startsWith("/gen/image/")
          ? LOCAL_ICONS[`https://${mirror}${url.pathname}${url.search}`]
          : undefined;
      if (alternate !== undefined) local.add(`/icons/${alternate}`);
      else remote.add(src);
    }
  }
  return [...local, ...remote];
}
