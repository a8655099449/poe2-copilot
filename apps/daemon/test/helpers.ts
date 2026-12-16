import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ToolResult } from "@poe2-copilot/contracts";
import { createPoe2CoreService, StaticClipboardProvider } from "@poe2-copilot/core";
import { type RawData, WebSocket } from "ws";
import { type DaemonHandle, startDaemon } from "../src/server.js";

export interface TestContext {
  daemon: DaemonHandle;
  clipboard: StaticClipboardProvider;
  dataDir: string;
  dispose(): Promise<void>;
}

export async function startTestDaemon(
  options: {
    webDistDir?: string | null;
    clipboardText?: string | null;
    heartbeatMs?: number;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<TestContext> {
  const dataDir = await mkdtemp(join(tmpdir(), "poe2-daemon-test-"));
  const clipboard = new StaticClipboardProvider(options.clipboardText ?? null);
  const service = createPoe2CoreService({
    dataDir,
    clipboard,
    pobEngine: null,
    platform: "win32",
    ...(options.fetchImpl !== undefined ? { fetch: options.fetchImpl } : {}),
  });
  const daemon = await startDaemon({
    service,
    clipboard,
    port: 0,
    runtimeFile: null,
    heartbeatMs: options.heartbeatMs ?? 0,
    webDistDir: options.webDistDir ?? null,
  });
  return {
    daemon,
    clipboard,
    dataDir,
    async dispose(): Promise<void> {
      await daemon.close();
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}

export function fixturePath(relative: string): string {
  return fileURLToPath(new URL(`../../../fixtures/${relative}`, import.meta.url));
}

export async function apiGet<T>(base: string, path: string): Promise<ToolResult<T>> {
  const response = await fetch(`${base}${path}`);
  return (await response.json()) as ToolResult<T>;
}

export async function apiPost<T>(
  base: string,
  path: string,
  body: unknown,
): Promise<ToolResult<T>> {
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await response.json()) as ToolResult<T>;
}

export function connectWs(url: string): Promise<WebSocket> {
  return new Promise((resolveConnection, rejectConnection) => {
    const ws = new WebSocket(url);
    ws.once("open", () => resolveConnection(ws));
    ws.once("error", rejectConnection);
  });
}

export interface WsEvent {
  type: string;
  at: string;
  payload: unknown;
}

export function waitForEvent(
  ws: WebSocket,
  predicate: (event: WsEvent) => boolean,
  timeoutMs = 4000,
): Promise<WsEvent> {
  return new Promise((resolveEvent, rejectEvent) => {
    const timer = setTimeout(() => {
      ws.off("message", onMessage);
      rejectEvent(new Error("等待 WebSocket 事件超时"));
    }, timeoutMs);
    const onMessage = (data: RawData): void => {
      const event = JSON.parse(data.toString()) as WsEvent;
      if (!predicate(event)) return;
      clearTimeout(timer);
      ws.off("message", onMessage);
      resolveEvent(event);
    };
    ws.on("message", onMessage);
  });
}
