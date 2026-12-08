import { okResult } from "@poe2-copilot/contracts";
import type { Poe2CoreService } from "@poe2-copilot/core";
import type { Hono } from "hono";
import { jsonResponse, runTool } from "../http.js";

export interface SystemRouteDeps {
  service: Poe2CoreService;
  /** packages/mcp-server/dist/index.js 的绝对路径，用于一键复制 MCP 配置。 */
  mcpEntryPath: string;
}

export function registerSystemRoutes(app: Hono, deps: SystemRouteDeps): void {
  app.get("/api/v1/system/status", () => runTool(() => deps.service.systemStatus()));

  app.get("/api/v1/system/doctor", () => runTool(() => deps.service.systemDoctor()));

  app.get("/api/v1/system/mcp-config", () =>
    jsonResponse(
      okResult(
        {
          mcpServers: {
            "poe2-copilot": {
              command: "node",
              args: [deps.mcpEntryPath],
            },
          },
        },
        { source: "local_store", durationMs: 0 },
        [
          "把该 JSON 粘贴到 AGY / Codex 等 Agent 的 MCP 配置中即可接入本机能力；路径指向本仓库 mcp-server 的构建产物。",
        ],
      ),
    ),
  );
}
