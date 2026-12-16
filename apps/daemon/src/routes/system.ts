import {
  type DesktopUpdate,
  type McpCommand,
  okResult,
  type ToolResult,
} from "@poe2-copilot/contracts";
import type { Poe2CoreService } from "@poe2-copilot/core";
import type { Hono } from "hono";
import { jsonResponse, runTool } from "../http.js";
import type { McpSessions } from "../mcp-sessions.js";

export interface SystemRouteDeps {
  service: Poe2CoreService;
  /** packages/mcp-server/dist/index.js 的绝对路径，用于一键复制 MCP 配置。 */
  mcpEntryPath: string;
  mcpCommand?: McpCommand;
  mcpHttpUrl?: () => string | undefined;
  desktopVersion?: string;
  checkUpdate?: (refresh?: boolean) => Promise<ToolResult<DesktopUpdate>>;
  sessions: McpSessions;
}

export function registerSystemRoutes(app: Hono, deps: SystemRouteDeps): void {
  app.get("/api/v1/system/status", () =>
    runTool(async () => {
      const result = await deps.service.systemStatus();
      if (result.ok && result.data) {
        const mcpHttpUrl = deps.mcpHttpUrl?.();
        result.data = {
          ...result.data,
          mcpClients: deps.sessions.list(),
          ...(mcpHttpUrl ? { mcpHttpUrl } : {}),
          ...(deps.desktopVersion ? { desktopVersion: deps.desktopVersion } : {}),
        };
      }
      return result;
    }),
  );

  app.get("/api/v1/system/doctor", () => runTool(() => deps.service.systemDoctor()));
  const checkUpdate = deps.checkUpdate;
  if (checkUpdate)
    app.get("/api/v1/system/update", (c) =>
      runTool(() => checkUpdate(c.req.query("refresh") === "1")),
    );

  app.get("/api/v1/system/mcp-config", () =>
    jsonResponse(
      okResult(
        {
          mcpServers: {
            "poe2-copilot": deps.mcpCommand ?? {
              command: "node",
              args: [deps.mcpEntryPath],
            },
          },
        },
        { source: "local_store", durationMs: 0 },
        [
          "把该 JSON 粘贴到 AGY / Codex 等 Agent 的 MCP 配置中即可接入本机能力；配置指向本机 MCP 入口。",
        ],
      ),
    ),
  );
}
