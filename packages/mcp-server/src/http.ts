import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { DaemonClient } from "./daemon-client.js";
import { createMcpServer } from "./server.js";

const MAX_SESSIONS = 32;
const IDLE_TIMEOUT = 30 * 60_000;
const MAX_BODY_BYTES = 16 * 1024 * 1024;

interface HttpSession {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  activeResponses: number;
  lastActive: number;
}

function rpcError(res: ServerResponse, status: number, code: number, message: string): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify({ jsonrpc: "2.0", error: { code, message }, id: null }));
}

function acceptsLocalRequest(req: IncomingMessage, daemonUrl: string): boolean {
  const url = new URL(daemonUrl);
  const hosts = [url.host, `localhost:${url.port}`];
  return (
    hosts.some((host) => host === req.headers.host) &&
    (req.headers.origin === undefined ||
      hosts.some((host) => `http://${host}` === req.headers.origin))
  );
}

async function readPost(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if (!Buffer.isBuffer(chunk)) continue;
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      res.setHeader("connection", "close");
      rpcError(res, 413, -32000, "MCP request body too large");
      req.resume();
      return;
    }
    chunks.push(chunk);
  }
  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
    return body;
  } catch {
    rpcError(res, 400, -32700, "Invalid MCP JSON");
  }
}

export interface McpHttpHandler {
  handle(req: IncomingMessage, res: ServerResponse, daemonUrl: string): Promise<void>;
  close(): Promise<void>;
}

/** The desktop supplies the same loopback listener used by its REST API and UI. */
export function createMcpHttpHandler(): McpHttpHandler {
  const sessions = new Map<string, HttpSession>();
  let closing = false;
  const expiry = setInterval(() => {
    const cutoff = Date.now() - IDLE_TIMEOUT;
    for (const session of sessions.values()) {
      if (session.activeResponses === 0 && session.lastActive < cutoff) {
        void session.server.close().catch(() => {});
      }
    }
  }, 60_000);
  expiry.unref();

  function serve(
    session: HttpSession,
    req: IncomingMessage,
    res: ServerResponse,
    body: unknown,
  ): Promise<void> {
    session.activeResponses += 1;
    session.lastActive = Date.now();
    res.once("close", () => {
      session.activeResponses -= 1;
      session.lastActive = Date.now();
    });
    return session.transport.handleRequest(req, res, body);
  }

  return {
    async handle(req, res, daemonUrl): Promise<void> {
      try {
        if (!acceptsLocalRequest(req, daemonUrl)) {
          return rpcError(res, 403, -32000, "Invalid MCP Host or Origin");
        }
        if (closing) return rpcError(res, 503, -32000, "MCP server is shutting down");
        const id = req.headers["mcp-session-id"];
        const existing = typeof id === "string" ? sessions.get(id) : undefined;
        if (id !== undefined && !existing) {
          return rpcError(res, 404, -32001, "MCP session not found");
        }
        const body = req.method === "POST" ? await readPost(req, res) : undefined;
        if (res.writableEnded) return;
        if (closing) return rpcError(res, 503, -32000, "MCP server is shutting down");
        if (existing) return await serve(existing, req, res, body);
        if (req.method !== "POST" || !isInitializeRequest(body)) {
          return rpcError(res, 400, -32000, "Initialize an MCP session first");
        }
        if (sessions.size >= MAX_SESSIONS) {
          return rpcError(res, 503, -32000, "Too many open MCP sessions");
        }

        const sessionId = randomUUID();
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => sessionId,
          enableJsonResponse: true,
        });
        const server = createMcpServer(undefined, new DaemonClient(daemonUrl));
        const session = { transport, server, activeResponses: 0, lastActive: Date.now() };
        transport.onclose = () => sessions.delete(sessionId);
        sessions.set(sessionId, session);
        try {
          await server.connect(transport);
          await serve(session, req, res, body);
        } finally {
          if (!transport.sessionId) await server.close();
        }
      } catch {
        if (!res.headersSent) rpcError(res, 500, -32603, "MCP request failed");
        else if (!res.writableEnded) res.end();
      }
    },
    async close(): Promise<void> {
      closing = true;
      clearInterval(expiry);
      await Promise.allSettled([...sessions.values()].map(({ server }) => server.close()));
    },
  };
}
