import {
  BuildDeleteInputSchema,
  BuildExportInputSchema,
  BuildImportInputSchema,
  BuildInspectInputSchema,
  BuildSaveInputSchema,
  BuildSelectInputSchema,
  NinjaAnalyzeHttpSchema,
  NinjaImportHttpSchema,
} from "@poe2-copilot/contracts";
import type { Poe2CoreService } from "@poe2-copilot/core";
import type { Hono } from "hono";
import type { EventHub } from "../events.js";
import { makeEvent } from "../events.js";
import {
  internalError,
  invalidInput,
  jsonResponse,
  parseWithSchema,
  readJsonBody,
  runTool,
} from "../http.js";

export interface BuildRouteDeps {
  service: Poe2CoreService;
  hub: EventHub;
}

export function registerBuildRoutes(app: Hono, deps: BuildRouteDeps): void {
  app.post("/api/v1/ninja/import-har", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const input = parseWithSchema(NinjaImportHttpSchema, body.data);
    return input.ok
      ? runTool(() => deps.service.ninjaImportHar(input.data))
      : jsonResponse(input.result, 400);
  });
  app.post("/api/v1/ninja/analyze-meta", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const input = parseWithSchema(NinjaAnalyzeHttpSchema, body.data);
    return input.ok
      ? runTool(() => deps.service.ninjaAnalyzeMeta(input.data))
      : jsonResponse(input.result, 400);
  });
  app.get("/api/v1/builds", () => runTool(() => deps.service.buildList()));

  app.post("/api/v1/builds/delete", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(BuildDeleteInputSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    return runTool(async () => {
      const result = await deps.service.buildDelete(parsed.data);
      if (result.ok && result.data) deps.hub.broadcast(makeEvent("build_deleted", result.data));
      return result;
    });
  });

  app.post("/api/v1/builds/select", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(BuildSelectInputSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    return runTool(async () => {
      const result = await deps.service.buildSelect(parsed.data);
      if (result.ok && result.data)
        deps.hub.broadcast(makeEvent("build_selection_changed", result.data));
      return result;
    });
  });

  app.post("/api/v1/builds/export", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(BuildExportInputSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    return runTool(() => deps.service.buildExport(parsed.data));
  });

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

  app.post("/api/v1/builds/:buildId/save", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    if (
      typeof body.data === "object" &&
      body.data !== null &&
      "buildId" in body.data &&
      body.data.buildId !== c.req.param("buildId")
    ) {
      return jsonResponse(invalidInput("请求体 buildId 与路径不一致"), 400);
    }
    const parsed = parseWithSchema(BuildSaveInputSchema, {
      ...(typeof body.data === "object" && body.data !== null ? body.data : {}),
      buildId: c.req.param("buildId"),
    });
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    const result = await deps.service.buildSave(parsed.data);
    if (result.ok && result.data)
      deps.hub.broadcast(makeEvent("build_imported", { build: result.data.build }));
    return jsonResponse(result);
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
