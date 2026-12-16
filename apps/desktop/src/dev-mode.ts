export function desktopDevUrl(
  packaged: boolean,
  smoke: boolean,
  value?: string,
): string | undefined {
  if (packaged || smoke || !value) return undefined;
  const url = new URL(value);
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password
  ) {
    throw new Error("POE2_DEV_URL 必须为本机 HTTP 开发服务地址");
  }
  return url.href;
}

/** The development daemon is owned by the launcher, so tray actions use its existing API. */
export async function devWatchStatus(url: string, enabled?: boolean): Promise<boolean | undefined> {
  try {
    const response = await fetch(new URL("/api/v1/clipboard/watch", url), {
      ...(enabled === undefined
        ? {}
        : {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ enabled, intervalMs: 1500 }),
          }),
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) return undefined;
    const result: unknown = await response.json();
    if (
      typeof result === "object" &&
      result !== null &&
      "ok" in result &&
      result.ok === true &&
      "data" in result &&
      typeof result.data === "object" &&
      result.data !== null &&
      "watching" in result.data &&
      typeof result.data.watching === "boolean"
    ) {
      return result.data.watching;
    }
  } catch {
    // During a daemon restart the tray remains usable; the next opening refreshes its state.
  }
  return undefined;
}
