import { BuildImportInputSchema, BuildInspectInputSchema } from "@poe2-copilot/contracts";
import type { Poe2CoreService } from "@poe2-copilot/core";
import type { Hono } from "hono";
import type { EventHub } from "../events.js";
import { makeEvent } from "../events.js";
import { internalError, jsonResponse, parseWithSchema, readJsonBody, runTool } from "../http.js";

export interface BuildRouteDeps {
  service: Poe2CoreService;
  hub: EventHub;
}

export function registerBuildRoutes(app: Hono, deps: BuildRouteDeps): void {
  app.get("/api/v1/builds", () => runTool(() => deps.service.buildList()));

  app.post("/api/v1/builds/import", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(BuildImportInputSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    try {
      const result = await deps.service.buildImport(parsed.data);
      if (result.ok && result.data !== undefined) {
        deps.hub.broadcast(makeEvent("build_imported", { build: result.data.build }));
      }
      return jsonResponse(result);
    } catch (error) {
      return jsonResponse(internalError(error), 500);
    }
  });

  app.get("/api/v1/builds/:buildId/inspect", async (c) => {
    const candidate: Record<string, unknown> = { buildId: c.req.param("buildId") };
    const section = c.req.query("section");
    if (section !== undefined) candidate.section = section;
    const slot = c.req.query("slot");
    if (slot !== undefined) candidate.slot = slot;
    const parsed = parseWithSchema(BuildInspectInputSchema, candidate);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    return runTool(() => deps.service.buildInspect(parsed.data));
  });
}
