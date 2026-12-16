#!/usr/bin/env node
import type { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Poe2CoreService } from "@poe2-copilot/core";
import { discoverDaemon } from "./daemon-client.js";
import { createMcpServer } from "./server.js";

export { createMcpHttpHandler } from "./http.js";
export { createMcpServer, SERVER_INFO } from "./server.js";
export { smokeTestMcpHttp } from "./smoke.js";
export type { ToolDefinition, ToolName } from "./tools.js";
export { createToolDefinitions, TOOL_NAMES } from "./tools.js";

export async function startStdioServer(
  service?: Poe2CoreService,
  onShutdown?: () => void,
  stdin: Readable = process.stdin,
): Promise<McpServer> {
  const daemon = service ? undefined : await discoverDaemon();
  const server = createMcpServer(service, daemon);
  const transport = new StdioServerTransport(stdin);
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    void server
      .close()
      .catch(() => {})
      .finally(() => {
        process.off("SIGINT", shutdown);
        process.off("SIGTERM", shutdown);
        stdin.off("end", shutdown);
        stdin.off("close", shutdown);
        onShutdown?.();
      });
  };
  const onClose = server.server.onclose;
  server.server.onclose = () => {
    onClose?.();
    shutdown();
  };
  stdin.once("end", shutdown);
  stdin.once("close", shutdown);
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  await server.connect(transport);
  if (stdin.readableEnded || stdin.destroyed) shutdown();
  return server;
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  startStdioServer().catch(() => {
    process.stderr.write("poe2-copilot MCP server 启动失败\n");
    process.exitCode = 1;
  });
}
