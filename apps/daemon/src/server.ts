import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getRequestListener } from "@hono/node-server";
import {
  type ClipboardProvider,
  type CoreServiceOptions,
  createPoe2CoreService,
  type Poe2CoreService,
  WindowsClipboardProvider,
} from "@poe2-copilot/core";
import { Hono } from "hono";
import { WebSocketServer } from "ws";
import { EventHub, makeEvent } from "./events.js";
import { invalidInput, jsonResponse } from "./http.js";
import { registerBuildRoutes } from "./routes/builds.js";
import { registerClipboardRoutes } from "./routes/clipboard.js";
import { registerSimRoutes } from "./routes/sim.js";
import { registerSystemRoutes } from "./routes/system.js";
import { resolveWebDistDir, serveWebAsset } from "./static.js";
import { ClipboardWatcher } from "./watcher.js";

export const DEFAULT_DAEMON_PORT = 18_888;
const LOOPBACK_HOST = "127.0.0.1";

export interface DaemonOptions {
  /** 测试可直接注入 Fake service；缺省按真实环境创建（含 PoB2 引擎探测）。 */
  service?: Poe2CoreService;
  coreOptions?: CoreServiceOptions;
  /** 与 core 共用同一个剪贴板实现；缺省 WindowsClipboardProvider。 */
  clipboard?: ClipboardProvider;
  port?: number;
  /** null 表示禁用静态托管（测试用）；undefined 时自动探测 apps/web/dist。 */
  webDistDir?: string | null;
  heartbeatMs?: number;
}

export interface DaemonHandle {
  server: Server;
  port: number;
  url: string;
  hub: EventHub;
  watcher: ClipboardWatcher;
  close(): Promise<void>;
}

function resolveMcpEntryPath(): string {
  const override = process.env.POE2_MCP_ENTRY;
  if (override !== undefined && override.trim().length > 0) return resolve(override);
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "../../../packages/mcp-server/dist/index.js");
}

export async function startDaemon(options: DaemonOptions = {}): Promise<DaemonHandle> {
  const clipboard =
    options.clipboard ?? options.coreOptions?.clipboard ?? new WindowsClipboardProvider();
  const service =
    options.service ??
    createPoe2CoreService({
      ...(options.coreOptions ?? {}),
      clipboard,
    });
  const hub = new EventHub();
  const now = options.coreOptions?.now ?? Date.now;
  const startedAt = now();
  const watcher = new ClipboardWatcher({
    clipboard,
    parse: (text) => service.clipboardParseText({ rawText: text }),
    onParsed: (output) =>
      hub.broadcast(
        makeEvent("clipboard_parsed", { item: output.item, rawLength: output.rawLength }),
      ),
  });
  const webDistDir = resolveWebDistDir(options.webDistDir);

  const app = new Hono();
  registerSystemRoutes(app, { service, mcpEntryPath: resolveMcpEntryPath() });
  registerBuildRoutes(app, { service, hub });
  registerClipboardRoutes(app, { service, hub, watcher });
  registerSimRoutes(app, { service });
  app.get("/ws", () => jsonResponse(invalidInput("/ws 仅接受 WebSocket 升级请求"), 426));
  app.all("/api/*", (c) =>
    jsonResponse(invalidInput(`未知接口 ${c.req.method} ${c.req.path}`), 404),
  );
  app.all("*", (c) => serveWebAsset(webDistDir, c.req.path));

  const listener = getRequestListener(app.fetch);
  const server = createServer((req, res) => {
    listener(req, res);
  });

  const wss = new WebSocketServer({ noServer: true });
  wss.on("connection", (ws) => {
    hub.add(ws);
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(makeEvent("daemon_heartbeat", { uptimeMs: Date.now() - startedAt })));
    }
  });
  server.on("upgrade", (req, socket, head) => {
    let pathname = "/";
    try {
      pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== "/ws") {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  const heartbeatMs = options.heartbeatMs ?? 30_000;
  const heartbeatTimer =
    heartbeatMs > 0
      ? setInterval(() => {
          hub.broadcast(makeEvent("daemon_heartbeat", { uptimeMs: Date.now() - startedAt }));
        }, heartbeatMs)
      : null;
  heartbeatTimer?.unref();

  const port = options.port ?? DEFAULT_DAEMON_PORT;
  await new Promise<void>((resolveListen, rejectListen) => {
    const onError = (error: Error): void => rejectListen(error);
    server.once("error", onError);
    server.listen(port, LOOPBACK_HOST, () => {
      server.off("error", onError);
      resolveListen();
    });
  });
  const address = server.address();
  const actualPort = typeof address === "object" && address !== null ? address.port : port;

  return {
    server,
    port: actualPort,
    url: `http://${LOOPBACK_HOST}:${actualPort}`,
    hub,
    watcher,
    async close(): Promise<void> {
      watcher.stop();
      if (heartbeatTimer !== null) clearInterval(heartbeatTimer);
      hub.closeAll();
      wss.close();
      const closed = new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
      server.closeAllConnections();
      await closed;
    },
  };
}
