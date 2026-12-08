#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createPoe2CoreService, type Poe2CoreService } from "@poe2-copilot/core";
import { createToolDefinitions } from "./tools.js";

export type { ToolDefinition, ToolName } from "./tools.js";
export { createToolDefinitions, TOOL_NAMES } from "./tools.js";

export const SERVER_INFO = { name: "poe2-copilot", version: "0.1.0" } as const;

/**
 * 注册全部 11 个同源工具。MCP 层只做入参校验 + 调用 core + 序列化 ToolResult，无业务逻辑。
 */
export function createMcpServer(service: Poe2CoreService = createPoe2CoreService()): McpServer {
  const server = new McpServer({ name: SERVER_INFO.name, version: SERVER_INFO.version });
  for (const tool of createToolDefinitions(service)) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema.shape,
      },
      async (args: unknown) => {
        const result = await tool.handler(args);
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result) }],
          isError: !result.ok,
        };
      },
    );
  }
  return server;
}

export async function startStdioServer(service?: Poe2CoreService): Promise<McpServer> {
  const server = createMcpServer(service);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  return server;
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  startStdioServer().catch((error: unknown) => {
    process.stderr.write(
      `poe2-copilot MCP server 启动失败: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  });
}
