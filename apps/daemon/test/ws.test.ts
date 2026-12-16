import { readFileSync } from "node:fs";
import type { BuildImportOutput, ClipboardParseTextOutput } from "@poe2-copilot/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WebSocket } from "ws";
import { isAllowedOrigin } from "../src/http.js";
import {
  apiPost,
  connectWs,
  fixturePath,
  startTestDaemon,
  type TestContext,
  type WsEvent,
  waitForEvent,
} from "./helpers.js";

describe("daemon WebSocket", () => {
  let ctx: TestContext;
  let ws: WebSocket;

  beforeAll(async () => {
    ctx = await startTestDaemon({ heartbeatMs: 300 });
    ws = await connectWs(`${ctx.daemon.url.replace("http://", "ws://")}/ws`);
  });

  afterAll(async () => {
    ws.close();
    await ctx.dispose();
  });

  it("周期性广播 daemon_heartbeat", async () => {
    const event = await waitForEvent(
      ws,
      (candidate: WsEvent) => candidate.type === "daemon_heartbeat",
    );
    const payload = event.payload as { uptimeMs: number };
    expect(payload.uptimeMs).toBeGreaterThanOrEqual(0);
  });

  it("成功导入构筑后广播 build_imported", async () => {
    const waiting = waitForEvent(ws, (candidate: WsEvent) => candidate.type === "build_imported");
    const payload = readFileSync(fixturePath("wegame/sample_blood_mage_97.json"), "utf8");
    const result = await apiPost<BuildImportOutput>(ctx.daemon.url, "/api/v1/builds/import", {
      sourceType: "wegame_json",
      payload,
    });
    expect(result.ok).toBe(true);
    const event = await waiting;
    const data = event.payload as { build: { buildId: string; level: number | null } };
    expect(data.build.buildId).toBe(result.data?.build.buildId);
    expect(data.build.level).toBe(97);
  });

  it("clipboard/parse 成功时广播 clipboard_parsed", async () => {
    const waiting = waitForEvent(ws, (candidate: WsEvent) => candidate.type === "clipboard_parsed");
    const rawText = readFileSync(fixturePath("clipboard/04_waystone_t15.txt"), "utf8");
    const result = await apiPost<ClipboardParseTextOutput>(
      ctx.daemon.url,
      "/api/v1/clipboard/parse",
      { rawText },
    );
    expect(result.ok).toBe(true);
    const event = await waiting;
    const data = event.payload as { item: { kind: string }; rawLength: number };
    expect(data.item.kind).toBe("waystone");
    expect(data.rawLength).toBe(rawText.length);
  });

  it("云端代理模式下仅放行与 Host/Forwarded-Host 同源的 HTTPS 来源，本地默认拒绝非回环来源", () => {
    expect(isAllowedOrigin("http://127.0.0.1:5173")).toBe(true);
    expect(isAllowedOrigin("https://preview.run.app")).toBe(false);
    expect(
      isAllowedOrigin("https://preview.run.app", {
        allowProxied: true,
        host: "preview.run.app",
      }),
    ).toBe(true);
    expect(
      isAllowedOrigin("https://preview.run.app", {
        allowProxied: true,
        host: "127.0.0.1:18888",
        forwardedHost: "preview.run.app",
      }),
    ).toBe(true);
    expect(
      isAllowedOrigin("https://evil.example.com", {
        allowProxied: true,
        host: "preview.run.app",
      }),
    ).toBe(false);
  });
});
