import {
  SimCalcStatsInputSchema,
  SimDiagnoseDefenseInputSchema,
  SimDiffItemInputSchema,
  SimDiffTreeInputSchema,
  SimStatWeightsInputSchema,
} from "@poe2-copilot/contracts";
import type { Poe2CoreService } from "@poe2-copilot/core";
import type { Hono } from "hono";
import { jsonResponse, parseWithSchema, readJsonBody, runTool } from "../http.js";

export interface SimRouteDeps {
  service: Poe2CoreService;
}

export function registerSimRoutes(app: Hono, deps: SimRouteDeps): void {
  app.post("/api/v1/sim/calc-stats", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(SimCalcStatsInputSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    return runTool(() => deps.service.simCalcStats(parsed.data));
  });

  app.post("/api/v1/sim/diagnose-defense", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(SimDiagnoseDefenseInputSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    return runTool(() => deps.service.simDiagnoseDefense(parsed.data));
  });

  app.post("/api/v1/sim/stat-weights", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(SimStatWeightsInputSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    return runTool(() => deps.service.simStatWeights(parsed.data));
  });

  app.post("/api/v1/sim/diff-item", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(SimDiffItemInputSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    return runTool(() => deps.service.simDiffItem(parsed.data));
  });

  app.post("/api/v1/sim/diff-tree", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsed = parseWithSchema(SimDiffTreeInputSchema, body.data);
    if (!parsed.ok) return jsonResponse(parsed.result, 400);
    return runTool(() => deps.service.simDiffTree(parsed.data));
  });
}
