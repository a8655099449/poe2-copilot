/**
 * 统一外部链接打开入口：
 * - 桌面端优先通过本地 Daemon `/api/v1/system/open-external` 由 Tauri 原生调起系统默认浏览器，
 *   彻底绕过 Windows WebView2 对 `<a target="_blank">` / 下载链接的拦截或吞点击问题；
 * - 普通浏览器或旧版 Daemon 自动回退 `window.open`。
 */
export async function openExternalUrl(url: string): Promise<void> {
  const trimmed = url.trim();
  if (!trimmed) return;
  try {
    const response = await fetch("/api/v1/system/open-external", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: trimmed }),
    });
    if (response.ok) return;
  } catch {
    /* fallback to browser window.open */
  }
  window.open(trimmed, "_blank", "noopener,noreferrer");
}
