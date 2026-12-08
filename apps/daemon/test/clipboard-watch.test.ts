import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WebSocket } from "ws";
import {
  apiPost,
  connectWs,
  fixturePath,
  startTestDaemon,
  type TestContext,
  waitForEvent,
} from "./helpers.js";

describe("daemon 剪贴板变化监听", () => {
  let ctx: TestContext;
  let ws: WebSocket;

  beforeAll(async () => {
    ctx = await startTestDaemon();
    ws = await connectWs(`${ctx.daemon.url.replace("http://", "ws://")}/ws`);
  });

  afterAll(async () => {
    ws.close();
    await ctx.dispose();
  });

  it("开启监听后，剪贴板变化且能解析时广播 clipboard_parsed", async () => {
    const enabled = await apiPost<{ watching: boolean; intervalMs: number | null }>(
      ctx.daemon.url,
      "/api/v1/clipboard/watch",
      { enabled: true, intervalMs: 800 },
    );
    expect(enabled.data?.watching).toBe(true);

    const waiting = waitForEvent(ws, (candidate) => candidate.type === "clipboard_parsed", 6000);
    ctx.clipboard.setText(readFileSync(fixturePath("clipboard/02_rare_weapon.txt"), "utf8"));
    const event = await waiting;
    const payload = event.payload as { item: { name: string }; rawLength: number };
    expect(payload.rawLength).toBeGreaterThan(0);
    expect(payload.item.name.length).toBeGreaterThan(0);
  });

  it("关闭监听后不再广播", async () => {
    const stopped = await apiPost<{ watching: boolean }>(
      ctx.daemon.url,
      "/api/v1/clipboard/watch",
      {
        enabled: false,
      },
    );
    expect(stopped.data?.watching).toBe(false);
    expect(ctx.daemon.watcher.status()).toEqual({ watching: false, intervalMs: null });
  });
});
