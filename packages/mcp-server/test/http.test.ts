import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  MCP_GUIDE_PATH,
  RuntimeInfoSchema,
  type SystemStatusOutput,
} from "@poe2-copilot/contracts";
import { createPoe2CoreService, StaticClipboardProvider } from "@poe2-copilot/core";
import { expect, it, vi } from "vitest";
import { startDaemon } from "../../../apps/daemon/src/server.js";
import {
  apiGet,
  connectWs,
  startTestDaemon,
  waitForEvent,
} from "../../../apps/daemon/test/helpers.js";
import { createMcpHttpHandler, TOOL_NAMES } from "../src/index.js";

it("desktop HTTP MCP starts with the daemon, reports activity and preserves stdio discovery", async () => {
  const temp = await mkdtemp(join(tmpdir(), "poe2-http-mcp-"));
  const runtimeFile = join(temp, "runtime.json");
  const blocker = await startTestDaemon();
  const clipboard = new StaticClipboardProvider(null);
  const service = createPoe2CoreService({ dataDir: temp, pobEngine: null, clipboard });
  const buildList = service.buildList.bind(service);
  let finishList = () => {};
  const pendingList = new Promise<void>((resolve) => {
    finishList = resolve;
  });
  vi.spyOn(service, "buildList").mockImplementationOnce(async () => {
    await pendingList;
    return buildList();
  });
  const daemon = await startDaemon({
    port: blocker.daemon.port,
    fallbackToRandomPort: true,
    mcpHttp: createMcpHttpHandler(),
    mcpCommand: { command: "PoE2 Copilot.exe", args: ["--mcp"] },
    runtimeFile,
    webDistDir: null,
    service,
    clipboard,
  });
  const mcpUrl = `${daemon.url}/mcp`;
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl));
  const client = new Client({ name: "HTTP test Agent", version: "1" });
  const status = () => apiGet<SystemStatusOutput>(daemon.url, "/api/v1/system/status");
  try {
    expect(daemon.port).not.toBe(blocker.daemon.port);
    const info = RuntimeInfoSchema.parse(JSON.parse(await readFile(runtimeFile, "utf8")));
    expect(info.mcpHttpUrl).toBe(mcpUrl);
    expect(info.mcpCommand?.args).toEqual(["--mcp"]);
    expect((await status()).data).toMatchObject({ mcpHttpUrl: mcpUrl, mcpClients: [] });
    const rejected = await fetch(mcpUrl, { headers: { origin: "https://example.com" } });
    expect(rejected.status).toBe(403);
    await rejected.text();

    await client.connect(transport);
    expect(client.getInstructions()).toContain(`${daemon.url}${MCP_GUIDE_PATH}`);
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual([...TOOL_NAMES]);
    await vi.waitFor(async () =>
      expect((await status()).data?.mcpClients).toEqual([
        expect.objectContaining({ clientName: "HTTP test Agent" }),
      ]),
    );

    const ws = await connectWs(`${daemon.url.replace("http", "ws")}/ws`);
    const progress = waitForEvent(ws, ({ type }) => type === "agent_activity_reported");
    const listCall = client.callTool({ name: "build_list", arguments: {} });
    expect((await progress).payload).toMatchObject({
      entry: { kind: "tool", message: "build_list 正在执行" },
    });
    const completed = waitForEvent(ws, ({ type }) => type === "agent_activity_reported");
    finishList();
    const [builds, toolEvent] = await Promise.all([listCall, completed]);
    expect(builds.isError).toBe(false);
    expect(toolEvent.payload).toMatchObject({
      entry: {
        kind: "tool",
        clientName: "HTTP test Agent",
        message: expect.stringMatching(/^build_list 完成 · \d+ ms$/),
      },
    });

    const failedActivity = waitForEvent(ws, ({ type }) => type === "agent_activity_reported");
    const [missing, failure] = await Promise.all([
      client.callTool({
        name: "build_inspect",
        arguments: { buildId: "private-test-build-id", section: "summary" },
      }),
      failedActivity,
    ]);
    expect(missing.isError).toBe(true);
    expect(failure.payload).toMatchObject({
      entry: { message: expect.stringMatching(/^build_inspect 失败（BUILD_NOT_FOUND） · \d+ ms$/) },
    });
    expect(JSON.stringify(failure.payload)).not.toContain("private-test-build-id");

    const waiting = waitForEvent(ws, ({ type }) => type === "agent_activity_reported");
    const result = await client.callTool({
      name: "agent_activity_report",
      arguments: { taskId: "verify", task: "安装验证", kind: "result", message: "HTTP MCP 已启动" },
    });
    expect(result.isError).toBe(false);
    expect((await waiting).payload).toMatchObject({
      entry: { taskId: "verify", clientName: "HTTP test Agent", message: "HTTP MCP 已启动" },
    });
    ws.close();

    await transport.terminateSession();
    await vi.waitFor(async () => expect((await status()).data?.mcpClients).toEqual([]));
  } finally {
    finishList();
    await client.close();
    await daemon.close();
    await service.dispose();
    await blocker.dispose();
    await rm(temp, { recursive: true, force: true });
  }
}, 10_000);
