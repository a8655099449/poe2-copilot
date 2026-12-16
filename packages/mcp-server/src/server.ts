import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { MCP_GUIDE_PATH, type ToolResult } from "@poe2-copilot/contracts";
import { createPoe2CoreService, type Poe2CoreService } from "@poe2-copilot/core";
import { type DaemonClient, SessionHeartbeat } from "./daemon-client.js";
import { createToolDefinitions, type ToolDefinition } from "./tools.js";

export const SERVER_INFO = { name: "poe2-copilot", version: "0.1.0" } as const;

async function runWithActivity(
  tool: ToolDefinition,
  args: unknown,
  daemon: DaemonClient,
  clientName: string,
): Promise<ToolResult<unknown>> {
  const started = performance.now();
  const report = (message: string) =>
    daemon
      .reportActivity(
        { taskId: "mcp-tool-calls", task: "MCP 工具调用", clientName, kind: "tool", message },
        1000,
      )
      .catch(() => {});
  let inProgress: ReturnType<typeof report> | undefined;
  const timer = setTimeout(() => {
    inProgress = report(`${tool.name} 正在执行`);
  }, 1000);
  let outcome = "失败（INTERNAL_ERROR）";
  try {
    const result = await tool.handler(args);
    outcome = result.ok ? "完成" : `失败（${result.error?.code ?? "INTERNAL_ERROR"}）`;
    return result;
  } finally {
    clearTimeout(timer);
    const elapsed = Math.round(performance.now() - started);
    const complete = () => report(`${tool.name} ${outcome} · ${elapsed} ms`);
    // Keep long-call progress ordered without delaying the tool response.
    if (inProgress) void inProgress.then(complete);
    else void complete();
  }
}

/**
 * 注册同源工具。MCP 层只做入参校验、转发和序列化 ToolResult。
 */
export function createMcpServer(service?: Poe2CoreService, daemon?: DaemonClient): McpServer {
  const local = service ?? (daemon ? undefined : createPoe2CoreService());
  const server = new McpServer(SERVER_INFO, {
    ...(daemon
      ? {
          instructions: [
            `PoE2 Copilot MCP 使用指南 ${new URL(MCP_GUIDE_PATH, daemon.url).href}`,
            "先调用 system_status 和 build_list 确认当前构筑，再按任务选择工具。",
            "客户端会自动显示 MCP 工具调用。处理多步任务时，通过 agent_activity_report 上报玩家可见的计划、关键进展和最终结果或失败。同一任务复用 taskId，只发送简短摘要。上报失败时继续完成主要任务。",
          ].join("\n"),
        }
      : {}),
  });
  const clientName = () => server.server.getClientVersion()?.name?.trim().slice(0, 80) || "MCP";
  for (const tool of createToolDefinitions(local, daemon, clientName)) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema.shape,
      },
      async (args: unknown) => {
        const result =
          daemon && tool.name !== "agent_activity_report"
            ? await runWithActivity(tool, args, daemon, clientName())
            : await tool.handler(args);
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result) }],
          isError: !result.ok,
        };
      },
    );
  }
  const session = daemon ? new SessionHeartbeat(daemon) : undefined;
  server.server.oninitialized = () => {
    const client = server.server.getClientVersion();
    if (client) session?.start(client.name, client.version);
  };
  let closed: Promise<void> | undefined;
  const cleanup = () => {
    closed ??= (async () => {
      await session?.close();
      if (!service) await local?.dispose();
    })();
    return closed;
  };
  server.server.onclose = () => {
    void cleanup().catch(() => {});
  };
  // Ensure callers awaiting close also await unregister/dispose.
  const close = server.close.bind(server);
  let closing: Promise<void> | undefined;
  server.close = () => {
    closing ??= Promise.resolve().then(async () => {
      await close();
      await cleanup();
    });
    return closing;
  };
  return server;
}
