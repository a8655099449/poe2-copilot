import type { BuildListOutput, SystemStatusOutput } from "@poe2-copilot/contracts";
import { useCallback, useEffect, useState } from "react";
import type { BuildSummary, DaemonEvent } from "../types.js";
import { api, errorText } from "./client.js";

export interface DaemonState {
  status: SystemStatusOutput | null;
  builds: BuildSummary[];
  activeBuildId: string | null;
  wsConnected: boolean;
  lastEvent: DaemonEvent | null;
  error: string | null;
  refresh: () => Promise<void>;
}

export function useDaemon(): DaemonState {
  const [status, setStatus] = useState<SystemStatusOutput | null>(null);
  const [builds, setBuilds] = useState<BuildSummary[]>([]);
  const [activeBuildId, setActiveBuildId] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState<DaemonEvent | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    const [statusResult, buildsResult] = await Promise.all([
      api.get<SystemStatusOutput>("/api/v1/system/status"),
      api.get<BuildListOutput>("/api/v1/builds"),
    ]);
    if (statusResult.ok && statusResult.data !== undefined) {
      setStatus(statusResult.data);
      setError(null);
    } else {
      setError(errorText(statusResult) || "无法连接本地守护服务");
    }
    if (buildsResult.ok && buildsResult.data !== undefined) {
      setBuilds(buildsResult.data.builds);
      setActiveBuildId(buildsResult.data.activeBuildId);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    let disposed = false;
    let socket: WebSocket | null = null;
    let retryTimer: number | null = null;

    const connect = (): void => {
      const protocol = window.location.protocol === "https:" ? "wss" : "ws";
      socket = new WebSocket(`${protocol}://${window.location.host}/ws`);
      socket.onopen = () => setWsConnected(true);
      socket.onmessage = (message) => {
        try {
          setLastEvent(JSON.parse(String(message.data)) as DaemonEvent);
        } catch {
          // 非 JSON 心跳/调试消息直接忽略。
        }
      };
      socket.onclose = () => {
        setWsConnected(false);
        if (!disposed) retryTimer = window.setTimeout(connect, 2000);
      };
      socket.onerror = () => socket?.close();
    };

    connect();
    return () => {
      disposed = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      socket?.close();
    };
  }, []);

  useEffect(() => {
    if (lastEvent?.type === "build_imported") void refresh();
  }, [lastEvent, refresh]);

  return { status, builds, activeBuildId, wsConnected, lastEvent, error, refresh };
}
