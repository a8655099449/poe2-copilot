import { existsSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getRequestListener } from "@hono/node-server";
import { MCP_HTTP_PATH, type McpCommand, type RuntimeInfo } from "@poe2-copilot/contracts";
import {
  AgentActivityService,
  type ClipboardProvider,
  type CoreServiceOptions,
  createPoe2CoreService,
  createUpdateCheck,
  defaultDataDir,
  defaultRuntimeFile,
  type Poe2CoreService,
  WindowsClipboardProvider,
} from "@poe2-copilot/core";
import { Hono } from "hono";
import { WebSocketServer } from "ws";
import { EventHub, makeEvent } from "./events.js";
import { invalidInput, isAllowedOrigin, jsonResponse } from "./http.js";
import { McpSessions } from "./mcp-sessions.js";
import { registerAgentActivityRoutes } from "./routes/agent-activity.js";
import { registerAssetRoutes } from "./routes/assets.js";
import { registerBuildRoutes } from "./routes/builds.js";
import { registerClipboardRoutes } from "./routes/clipboard.js";
import { registerItemRoutes } from "./routes/items.js";
import { registerMcpRoutes } from "./routes/mcp.js";
import { registerSimRoutes } from "./routes/sim.js";
import { type DesktopSelfUpdateController, registerSystemRoutes } from "./routes/system.js";
import { registerTradeRoutes } from "./routes/trade.js";
import { clearRuntime, publishRuntime } from "./runtime.js";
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
  host?: string;
  allowProxiedOrigin?: boolean;
  fallbackToRandomPort?: boolean;
  /** null 表示禁用静态托管（测试用）；undefined 时自动探测 apps/web/dist。 */
  webDistDir?: string | null;
  heartbeatMs?: number;
  mcpCommand?: McpCommand;
  desktopUpdate?: { version: string; repository: string; fetchImpl?: typeof fetch };
  desktopSelfUpdater?: DesktopSelfUpdateController;
  mcpHttp?: {
    handle(req: IncomingMessage, res: ServerResponse, daemonUrl: string): Promise<void>;
    close(): Promise<void>;
  };
  runtimeFile?: string | null;
}

export interface DaemonHandle {
  server: Server;
  port: number;
  url: string;
  hub: EventHub;
  watcher: ClipboardWatcher;
  checkUpdate?: ReturnType<typeof createUpdateCheck>;
  close(): Promise<void>;
}

function resolveMcpEntryPath(): string {
  const override = process.env.POE2_MCP_ENTRY;
  if (override !== undefined && override.trim().length > 0) return resolve(override);
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "../../../packages/mcp-server/dist/index.js");
}

export async function startDaemon(options: DaemonOptions = {}): Promise<DaemonHandle> {
  const webDistDir = resolveWebDistDir(options.webDistDir);
  const clipboard =
    options.clipboard ?? options.coreOptions?.clipboard ?? new WindowsClipboardProvider();
  const service =
    options.service ??
    createPoe2CoreService({
      probeBundledPacks: () => ({
        hasBundledDict:
          webDistDir !== null && existsSync(join(webDistDir, "locales", "mods-cn.json")),
        hasBundledTree:
          webDistDir !== null && existsSync(join(webDistDir, "tree", "wegame_tree.json")),
        hasBundledIcons: webDistDir !== null && existsSync(join(webDistDir, "icons")),
      }),
      ...(options.coreOptions ?? {}),
      clipboard,
    });
  const hub = new EventHub();
  const unsubscribeAssets = service.onAssetProgress?.((pack) =>
    hub.broadcast(makeEvent("asset_pack_progress", { pack })),
  );
  const now = options.coreOptions?.now ?? Date.now;
  const startedAt = now();
  const activity = new AgentActivityService(
    (update) => hub.broadcast(makeEvent("agent_activity_reported", update)),
    now,
  );
  const sessions = new McpSessions(
    (clients) => hub.broadcast(makeEvent("mcp_clients_changed", { clients })),
    now,
  );
  const watcher = new ClipboardWatcher({
    clipboard,
    parse: (text) => service.clipboardParseText({ rawText: text }),
    onParsed: (output) =>
      hub.broadcast(
        makeEvent("clipboard_parsed", {
          item: output.item,
          rawLength: output.rawLength,
          origin: "watch",
        }),
      ),
  });
  const mcpHttp = options.mcpHttp;
  const desktopUpdate = options.desktopUpdate;
  const checkUpdate = desktopUpdate ? createUpdateCheck(desktopUpdate) : undefined;
  const assetsRootDir =
    service.assetsRoot ?? resolve(options.coreOptions?.dataDir ?? defaultDataDir(), "assets");
  let url: string | undefined;

  const resolvedUserDataDir = resolve(options.coreOptions?.dataDir ?? defaultDataDir());
  const app = new Hono();
  registerSystemRoutes(app, {
    service,
    mcpEntryPath: resolveMcpEntryPath(),
    sessions,
    userDataDir: resolvedUserDataDir,
    allowProxiedOrigin: options.allowProxiedOrigin ?? false,
    ...(options.desktopSelfUpdater ? { selfUpdater: options.desktopSelfUpdater } : {}),
    ...(options.mcpCommand ? { mcpCommand: options.mcpCommand } : {}),
    ...(mcpHttp ? { mcpHttpUrl: () => (url ? url + MCP_HTTP_PATH : undefined) } : {}),
    ...(desktopUpdate && checkUpdate ? { desktopVersion: desktopUpdate.version, checkUpdate } : {}),
  });
  registerMcpRoutes(app, sessions, hub, service);
  registerAgentActivityRoutes(app, activity, options.allowProxiedOrigin ?? false);
  registerAssetRoutes(app, { service, allowProxiedOrigin: options.allowProxiedOrigin ?? false });
  registerBuildRoutes(app, { service, hub });
  registerClipboardRoutes(app, { service, hub, watcher });
  registerSimRoutes(app, { service });
  registerTradeRoutes(app, { service, allowProxiedOrigin: options.allowProxiedOrigin ?? false });
  registerItemRoutes(app, service);
  app.get("/ws", () => jsonResponse(invalidInput("/ws 仅接受 WebSocket 升级请求"), 426));
  app.all("/api/*", (c) =>
    jsonResponse(invalidInput(`未知接口 ${c.req.method} ${c.req.path}`), 404),
  );
  app.all("*", (c) => serveWebAsset(webDistDir, c.req.path, assetsRootDir));

  const listener = getRequestListener(app.fetch);
  const server = createServer((req, res) => {
    if (mcpHttp && url && req.url?.split("?", 1)[0] === MCP_HTTP_PATH) {
      void mcpHttp.handle(req, res, url).catch(() => res.destroy());
      return;
    }
    listener(req, res);
  });

  const wss = new WebSocketServer({ noServer: true });
  wss.on("connection", (ws) => {
    hub.add(ws);
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(makeEvent("daemon_heartbeat", { uptimeMs: Date.now() - startedAt })));
      ws.send(JSON.stringify(makeEvent("mcp_clients_changed", { clients: sessions.list() })));
      ws.send(JSON.stringify(makeEvent("agent_activity_snapshot", activity.snapshot())));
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
    const rawForwarded = req.headers["x-forwarded-host"];
    const forwardedHost = Array.isArray(rawForwarded) ? rawForwarded[0] : rawForwarded;
    if (
      pathname !== "/ws" ||
      !isAllowedOrigin(req.headers.origin, {
        allowProxied: options.allowProxiedOrigin ?? false,
        host: req.headers.host,
        forwardedHost,
      })
    ) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  const sessionTimer = setInterval(() => sessions.expire(), 1000);
  sessionTimer.unref();
  const heartbeatMs = options.heartbeatMs ?? 30_000;
  const heartbeatTimer =
    heartbeatMs > 0
      ? setInterval(() => {
          hub.broadcast(makeEvent("daemon_heartbeat", { uptimeMs: Date.now() - startedAt }));
        }, heartbeatMs)
      : null;
  heartbeatTimer?.unref();

  const listenHost = options.host?.trim() || LOOPBACK_HOST;
  const listen = (port: number): Promise<void> =>
    new Promise((resolveListen, rejectListen) => {
      const onListening = (): void => {
        server.off("error", onError);
        resolveListen();
      };
      const onError = (error: Error): void => {
        server.off("listening", onListening);
        rejectListen(error);
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, listenHost);
    });
  const runtimeFile =
    options.runtimeFile === undefined ? defaultRuntimeFile() : options.runtimeFile;
  let runtime: RuntimeInfo;
  const stopTimers = (): void => {
    clearInterval(sessionTimer);
    if (heartbeatTimer !== null) clearInterval(heartbeatTimer);
  };
  try {
    const port = options.port ?? DEFAULT_DAEMON_PORT;
    try {
      await listen(port);
    } catch (error) {
      if (
        !options.fallbackToRandomPort ||
        !(error instanceof Error) ||
        !("code" in error) ||
        error.code !== "EADDRINUSE"
      )
        throw error;
      await listen(0);
    }
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("无法获取本地监听端口");
    const urlHost = listenHost === "0.0.0.0" ? LOOPBACK_HOST : listenHost;
    url = `http://${urlHost}:${address.port}`;
    runtime = {
      url,
      port: address.port,
      pid: process.pid,
      dataDir: resolve(options.coreOptions?.dataDir ?? defaultDataDir()),
      ...(options.mcpCommand ? { mcpCommand: options.mcpCommand } : {}),
      ...(mcpHttp ? { mcpHttpUrl: url + MCP_HTTP_PATH } : {}),
      updatedAt: new Date().toISOString(),
    };
    if (runtimeFile !== null) {
      if (options.service && !options.coreOptions?.dataDir) {
        const status = await service.systemStatus();
        if (status.ok && status.data) runtime.dataDir = status.data.dataDir;
      }
      await publishRuntime(runtimeFile, runtime);
    }
  } catch (error) {
    stopTimers();
    await mcpHttp?.close();
    hub.closeAll();
    server.close();
    server.closeAllConnections();
    wss.close();
    if (!options.service) await service.dispose();
    throw error;
  }
  // systemStatus 会触发适配器的 ping/warmup；端口已监听，无需等待冷启动。
  if (options.service === undefined) void service.systemStatus().catch(() => {});

  return {
    server,
    port: runtime.port,
    url: runtime.url,
    hub,
    watcher,
    ...(checkUpdate ? { checkUpdate } : {}),
    async close(): Promise<void> {
      unsubscribeAssets?.();
      watcher.stop();
      stopTimers();
      if (runtimeFile !== null) await clearRuntime(runtimeFile, runtime);
      await mcpHttp?.close();
      hub.closeAll();
      wss.close();
      const closed = new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
      server.closeAllConnections();
      await closed;
      if (options.service === undefined) await service.dispose();
    },
  };
}
