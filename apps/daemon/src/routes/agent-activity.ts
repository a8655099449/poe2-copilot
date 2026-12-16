import { AGENT_ACTIVITY_PATH, AgentActivityHttpInputSchema } from "@poe2-copilot/contracts";
import type { AgentActivityService } from "@poe2-copilot/core";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { invalidInput, isAllowedOrigin, jsonResponse, readJsonBody } from "../http.js";

export function registerAgentActivityRoutes(
  app: Hono,
  activity: AgentActivityService,
  allowProxiedOrigin = false,
): void {
  app.post(
    AGENT_ACTIVITY_PATH,
    bodyLimit({
      maxSize: 8192,
      onError: () => jsonResponse(invalidInput("AI 活动请求超过大小限制"), 413),
    }),
    async (c) => {
      if (
        !isAllowedOrigin(c.req.header("origin"), {
          allowProxied: allowProxiedOrigin,
          host: c.req.header("host"),
          forwardedHost: c.req.header("x-forwarded-host"),
        })
      ) {
        return jsonResponse(invalidInput("AI 活动仅接受本机来源"), 403);
      }
      const contentType = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
      if (contentType !== "application/json") {
        return jsonResponse(invalidInput("AI 活动请求须使用 application/json"), 415);
      }
      const body = await readJsonBody(c.req.raw);
      if (!body.ok) return jsonResponse(body.result, 400);
      const parsed = AgentActivityHttpInputSchema.safeParse(body.data);
      if (!parsed.success) return jsonResponse(invalidInput("AI 活动参数不符合契约"), 400);
      const result = activity.report(parsed.data);
      return jsonResponse(result, result.ok ? 200 : 400);
    },
  );
}
