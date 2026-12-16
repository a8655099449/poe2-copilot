import { ItemShareInputSchema } from "@poe2-copilot/contracts";
import type { Poe2CoreService } from "@poe2-copilot/core";
import type { Hono } from "hono";
import { jsonResponse, parseWithSchema, readJsonBody, runTool } from "../http.js";

export function registerItemRoutes(app: Hono, service: Poe2CoreService): void {
  app.post("/api/v1/items/share", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(ItemShareInputSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    return runTool(() => service.itemShare(parsed.data));
  });
}
