import { afterEach, expect, it, vi } from "vitest";
import { desktopDevUrl, devWatchStatus } from "../src/dev-mode.js";

afterEach(() => vi.unstubAllGlobals());

it("仅未打包的非 smoke 开发窗口读取本机 Vite 地址", () => {
  const url = "http://127.0.0.1:5173";
  expect(desktopDevUrl(false, false, url)).toBe(`${url}/`);
  expect(desktopDevUrl(false, false)).toBeUndefined();
  expect(desktopDevUrl(true, false, url)).toBeUndefined();
  expect(desktopDevUrl(false, true, url)).toBeUndefined();
  expect(() => desktopDevUrl(false, false, "https://example.com")).toThrow();
  expect(() => desktopDevUrl(false, false, "http://127.0.0.1.example.com:5173")).toThrow();
});

it("开发态托盘复用 Vite 代理访问现有剪贴板监听 API", async () => {
  const mockFetch = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify({ ok: true, data: { watching: true } })));
  vi.stubGlobal("fetch", mockFetch);
  expect(await devWatchStatus("http://127.0.0.1:5173")).toBe(true);
  expect(mockFetch).toHaveBeenCalledWith(
    new URL("http://127.0.0.1:5173/api/v1/clipboard/watch"),
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  mockFetch.mockResolvedValue(
    new Response(JSON.stringify({ ok: true, data: { watching: false } })),
  );
  expect(await devWatchStatus("http://127.0.0.1:5173", false)).toBe(false);
  expect(mockFetch).toHaveBeenLastCalledWith(
    new URL("http://127.0.0.1:5173/api/v1/clipboard/watch"),
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ enabled: false, intervalMs: 1500 }),
    }),
  );
  mockFetch.mockRejectedValue(new Error("daemon restarting"));
  expect(await devWatchStatus("http://127.0.0.1:5173")).toBeUndefined();
});
