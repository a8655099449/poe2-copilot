import type {
  AgentActivitySnapshot,
  AgentActivityUpdate,
  AssetPackStatus,
  BuildDeleteOutput,
  BuildSelectOutput,
  BuildSummary,
  DesktopInstallerState,
  McpClientSession,
  ParsedItem,
  UiAction,
} from "@poe2-copilot/contracts";
import { WebSocket } from "ws";

export interface DaemonEventPayloads {
  build_imported: { build: BuildSummary };
  build_selection_changed: BuildSelectOutput;
  build_deleted: BuildDeleteOutput;
  clipboard_parsed: { item: ParsedItem; rawLength: number; origin?: "manual" | "read" | "watch" };
  mcp_clients_changed: { clients: McpClientSession[] };
  ui_action: UiAction;
  agent_activity_snapshot: AgentActivitySnapshot;
  agent_activity_reported: AgentActivityUpdate;
  asset_pack_progress: { pack: AssetPackStatus };
  desktop_update_state: { installer: DesktopInstallerState };
  daemon_heartbeat: { uptimeMs: number };
}

export type DaemonEventType = keyof DaemonEventPayloads;

export type DaemonEvent = {
  [K in DaemonEventType]: { type: K; at: string; payload: DaemonEventPayloads[K] };
}[DaemonEventType];

export function makeEvent<K extends DaemonEventType>(
  type: K,
  payload: DaemonEventPayloads[K],
): DaemonEvent {
  return { type, at: new Date().toISOString(), payload } as DaemonEvent;
}

/** 极简 WS 广播总线：只保留已连接的本地客户端，发送失败即剔除，绝不阻塞业务。 */
export class EventHub {
  private readonly clients = new Set<WebSocket>();

  add(ws: WebSocket): void {
    this.clients.add(ws);
    ws.on("close", () => this.clients.delete(ws));
    ws.on("error", () => this.clients.delete(ws));
  }

  get size(): number {
    return this.clients.size;
  }

  broadcast(event: DaemonEvent): number {
    let delivered = 0;
    const message = JSON.stringify(event);
    for (const ws of this.clients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      try {
        ws.send(message);
        delivered++;
      } catch {
        this.clients.delete(ws);
      }
    }
    return delivered;
  }

  closeAll(): void {
    for (const ws of this.clients) {
      try {
        ws.terminate();
      } catch {
        // 客户端已断开，忽略。
      }
    }
    this.clients.clear();
  }
}
