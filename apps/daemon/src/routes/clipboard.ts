import {
  ClipboardParseTextInputSchema,
  ClipboardReadLatestInputSchema,
  ClipboardWatchInputSchema,
  okResult,
} from "@poe2-copilot/contracts";
import type { Poe2CoreService } from "@poe2-copilot/core";
import type { Hono } from "hono";
import type { EventHub } from "../events.js";
import { makeEvent } from "../events.js";
import { jsonResponse, parseWithSchema, readJsonBody } from "../http.js";
import type { ClipboardWatcher } from "../watcher.js";

export interface ClipboardRouteDeps {
  service: Poe2CoreService;
  hub: EventHub;
  watcher: ClipboardWatcher;
}

export function registerClipboardRoutes(app: Hono, deps: ClipboardRouteDeps): void {
  app.post("/api/v1/clipboard/parse", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(ClipboardParseTextInputSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    const result = await deps.service.clipboardParseText(parsed.data);
    if (result.ok && result.data !== undefined) {
      deps.hub.broadcast(
        makeEvent("clipboard_parsed", {
          item: result.data.item,
          rawLength: result.data.rawLength,
          origin: "manual",
        }),
      );
    }
    return jsonResponse(result);
  });

  app.post("/api/v1/clipboard/read", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(ClipboardReadLatestInputSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    const result = await deps.service.clipboardReadLatest(parsed.data);
    if (result.ok && result.data?.item != null) {
      deps.hub.broadcast(
        makeEvent("clipboard_parsed", {
          item: result.data.item,
          rawLength: result.data.rawLength,
          origin: "read",
        }),
      );
    }
    return jsonResponse(result);
  });

  app.post("/api/v1/clipboard/watch", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(ClipboardWatchInputSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    if (parsed.data.enabled) {
      deps.watcher.start(parsed.data.intervalMs);
    } else {
      deps.watcher.stop();
    }
    const status = deps.watcher.status();
    return jsonResponse(
      okResult(status, { source: "local_store", durationMs: 0 }, [
        status.watching
          ? `已开启剪贴板只读监听（每 ${status.intervalMs} ms 轮询，仅在文本变化且可解析时通过 WebSocket 推送）。`
          : "剪贴板监听已关闭。",
      ]),
    );
  });

  app.get("/api/v1/clipboard/watch", () =>
    jsonResponse(okResult(deps.watcher.status(), { source: "local_store", durationMs: 0 })),
  );
}
