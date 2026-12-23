import {
  type AgentActivityEntry,
  type AgentActivitySnapshot,
  type DesktopInstallerState,
  DesktopInstallerStateSchema,
} from "@poe2-copilot/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BuildListOutput,
  BuildSummary,
  DaemonEvent,
  McpClientSession,
  SequencedUiAction,
  SystemStatusOutput,
  UiAction,
} from "../types.js";
import { api, errorText } from "./client.js";

export interface DaemonState {
  status: SystemStatusOutput | null;
  builds: BuildSummary[];
  activeBuildId: string | null;
  playerBuildId: string | null;
  wsConnected: boolean;
  lastEvent: DaemonEvent | null;
  mcpClients: McpClientSession[];
  agentActivity: AgentActivitySnapshot | null;
  desktopInstallerState: DesktopInstallerState | null;
  uiAction: SequencedUiAction | null;
  error: string | null;
  refresh: () => Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isAgentActivityEntry(value: unknown): value is AgentActivityEntry {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.at === "string" &&
    typeof value.clientName === "string" &&
    typeof value.taskId === "string" &&
    typeof value.task === "string" &&
    typeof value.message === "string" &&
    typeof value.kind === "string" &&
    ["plan", "progress", "tool", "result", "error"].includes(value.kind)
  );
}

function isMcpClient(value: unknown): value is McpClientSession {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.clientName === "string" &&
    (value.clientVersion === null || typeof value.clientVersion === "string") &&
    typeof value.connectedAt === "string" &&
    typeof value.lastSeenAt === "string"
  );
}

function isUiAction(value: unknown): value is UiAction {
  if (!isRecord(value)) return false;
  const optionalString = (field: string): boolean =>
    value[field] === undefined || typeof value[field] === "string";
  switch (value.type) {
    case "focus_view":
      return (
        optionalString("buildId") &&
        optionalString("message") &&
        (value.view === undefined || value.view === "overview" || value.view === "talent")
      );
    case "preview_tree":
      return (
        typeof value.buildId === "string" &&
        Array.isArray(value.nodes) &&
        value.nodes.every((node: unknown) => typeof node === "number" && Number.isInteger(node)) &&
        optionalString("summary")
      );
    case "preview_item":
      return (
        typeof value.buildId === "string" &&
        typeof value.slot === "string" &&
        ["itemText", "name", "base", "rarity", "message"].every(optionalString) &&
        (value.mods === undefined ||
          (Array.isArray(value.mods) &&
            value.mods.every((mod: unknown) => typeof mod === "string")))
      );
    case "preview_plan":
      return (
        typeof value.buildId === "string" &&
        typeof value.planId === "string" &&
        optionalString("message")
      );
    case "notify":
      return (
        typeof value.message === "string" &&
        (value.level === undefined ||
          value.level === "info" ||
          value.level === "warn" ||
          value.level === "success")
      );
    default:
      return false;
  }
}

export function useDaemon(): DaemonState {
  const [status, setStatus] = useState<SystemStatusOutput | null>(null);
  const [builds, setBuilds] = useState<BuildSummary[]>([]);
  const [activeBuildId, setActiveBuildId] = useState<string | null>(null);
  const [playerBuildId, setPlayerBuildId] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState<DaemonEvent | null>(null);
  const [mcpClients, setMcpClients] = useState<McpClientSession[]>([]);
  const [agentActivity, setAgentActivity] = useState<AgentActivitySnapshot | null>(null);
  const [desktopInstallerState, setDesktopInstallerState] = useState<DesktopInstallerState | null>(
    null,
  );
  const [uiAction, setUiAction] = useState<SequencedUiAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const clientsRevision = useRef(0);
  const refreshRevision = useRef(0);

  const refresh = useCallback(async (): Promise<void> => {
    const revision = ++refreshRevision.current;
    const clientsAtStart = clientsRevision.current;
    const [statusResult, buildsResult] = await Promise.all([
      api.get<SystemStatusOutput>("/api/v1/system/status"),
      api.get<BuildListOutput>("/api/v1/builds"),
    ]);
    if (revision !== refreshRevision.current) return;
    if (statusResult.ok && statusResult.data !== undefined) {
      setStatus(statusResult.data);
      // 旧 HTTP 快照不能覆盖请求期间已经收到的 WS 更新。
      if (clientsAtStart === clientsRevision.current) {
        const clients = statusResult.data.mcpClients;
        setMcpClients(Array.isArray(clients) ? clients.filter(isMcpClient) : []);
      }
      setError(null);
    } else {
      if (clientsAtStart === clientsRevision.current) setMcpClients([]);
      setError(errorText(statusResult) || "无法连接本地守护服务");
    }
    if (buildsResult.ok && buildsResult.data !== undefined) {
      setBuilds(buildsResult.data.builds);
      setActiveBuildId(buildsResult.data.activeBuildId);
      setPlayerBuildId(buildsResult.data.playerBuildId ?? null);
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    let socket: WebSocket | null = null;
    let retryTimer: number | null = null;

    const connect = (): void => {
      const protocol = window.location.protocol === "https:" ? "wss" : "ws";
      const current = new WebSocket(`${protocol}://${window.location.host}/ws`);
      socket = current;
      current.onopen = () => {
        if (disposed) return;
        setWsConnected(true);
        void refresh();
      };
      current.onmessage = (message) => {
        if (disposed) return;
        try {
          const event: unknown = JSON.parse(String(message.data));
          if (!isRecord(event) || typeof event.type !== "string" || typeof event.at !== "string")
            return;
          const { type, at, payload } = event;
          setLastEvent({ type, at, payload });
          if (
            type === "build_imported" ||
            type === "build_selection_changed" ||
            type === "build_deleted"
          )
            void refresh();
          if (
            type === "mcp_clients_changed" &&
            isRecord(payload) &&
            Array.isArray(payload.clients) &&
            payload.clients.every(isMcpClient)
          ) {
            clientsRevision.current += 1;
            setMcpClients(payload.clients);
          }
          if (type === "ui_action" && isUiAction(payload)) {
            setUiAction((previous) => ({ ...payload, seq: (previous?.seq ?? 0) + 1 }));
          }
          if (
            type === "agent_activity_snapshot" &&
            isRecord(payload) &&
            Array.isArray(payload.entries) &&
            payload.entries.every(isAgentActivityEntry) &&
            typeof payload.truncated === "boolean"
          ) {
            setAgentActivity({ entries: payload.entries, truncated: payload.truncated });
          }
          if (
            type === "agent_activity_reported" &&
            isRecord(payload) &&
            isAgentActivityEntry(payload.entry) &&
            (payload.evictedId === undefined || typeof payload.evictedId === "string")
          ) {
            const { entry, evictedId } = payload;
            setAgentActivity((previous) => ({
              entries: [
                ...(previous?.entries ?? []).filter(
                  ({ id }) => id !== evictedId && id !== entry.id,
                ),
                entry,
              ],
              truncated: (previous?.truncated ?? false) || evictedId !== undefined,
            }));
          }
          if (type === "desktop_update_state" && isRecord(payload)) {
            const parsedInstaller = DesktopInstallerStateSchema.safeParse(payload.installer);
            if (parsedInstaller.success) {
              setDesktopInstallerState(parsedInstaller.data);
            }
          }
        } catch {
          // 非 JSON 心跳/调试消息直接忽略。
        }
      };
      current.onclose = () => {
        if (disposed) return;
        setWsConnected(false);
        clientsRevision.current += 1;
        setMcpClients([]);
        retryTimer = window.setTimeout(connect, 2000);
      };
      current.onerror = () => current.close();
    };

    void refresh();
    connect();
    return () => {
      disposed = true;
      refreshRevision.current += 1;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      socket?.close();
    };
  }, [refresh]);

  return {
    status: status === null ? null : { ...status, mcpClients },
    builds,
    activeBuildId,
    playerBuildId,
    wsConnected,
    lastEvent,
    mcpClients,
    agentActivity,
    desktopInstallerState,
    uiAction,
    error,
    refresh,
  };
}
