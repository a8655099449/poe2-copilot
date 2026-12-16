import { McpSessionInputSchema, okResult, UiActionSchema } from "@poe2-copilot/contracts";
import type { Poe2CoreService } from "@poe2-copilot/core";
import type { Hono } from "hono";
import { type EventHub, makeEvent } from "../events.js";
import { jsonResponse, parseWithSchema, readJsonBody, runTool } from "../http.js";
import type { McpSessions } from "../mcp-sessions.js";

export function registerMcpRoutes(
  app: Hono,
  sessions: McpSessions,
  hub: EventHub,
  service: Poe2CoreService,
): void {
  app.post("/api/v1/mcp/sessions", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(McpSessionInputSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    return jsonResponse(
      okResult(sessions.renew(parsed.data), { source: "local_store", durationMs: 0 }),
    );
  });

  app.delete("/api/v1/mcp/sessions/:id", (c) =>
    jsonResponse(
      okResult(sessions.remove(c.req.param("id")), { source: "local_store", durationMs: 0 }),
    ),
  );

  app.post("/api/v1/ui/action", async (c) => {
    const started = Date.now();
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(UiActionSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    const action = parsed.data;
    return runTool(async () => {
      if ("buildId" in action && action.buildId !== undefined) {
        const build = await service.buildInspect({ buildId: action.buildId, section: "summary" });
        if (!build.ok)
          return { ok: false, meta: build.meta, ...(build.error ? { error: build.error } : {}) };
      }
      const deliveredClients = hub.broadcast(makeEvent("ui_action", action));
      return okResult(
        { deliveredClients, action },
        { source: "local_store", durationMs: Date.now() - started },
        deliveredClients === 0 ? ["当前未检测到打开的客户端界面"] : undefined,
      );
    });
  });
}
