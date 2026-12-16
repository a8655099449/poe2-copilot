import { randomUUID } from "node:crypto";
import {
  AGENT_ACTIVITY_LIMIT,
  type AgentActivityEntry,
  type AgentActivityHttpInput,
  type AgentActivityReceipt,
  type AgentActivitySnapshot,
  type AgentActivityUpdate,
  errResult,
  okResult,
  type ToolResult,
} from "@poe2-copilot/contracts";
import { buildToolError } from "./result.js";

export class AgentActivityService {
  private readonly entries: AgentActivityEntry[] = [];
  private truncated = false;

  constructor(
    private readonly onReport: (update: AgentActivityUpdate) => void,
    private readonly now: () => number = Date.now,
    private readonly makeId: () => string = randomUUID,
  ) {}

  report(input: AgentActivityHttpInput): ToolResult<AgentActivityReceipt> {
    const started = this.now();
    const { eventId, clientName = "本地接口", ...report } = input;
    const previous = eventId ? this.entries.find((entry) => entry.id === eventId) : undefined;
    if (previous) {
      const meta = { source: "local_store" as const, durationMs: this.now() - started };
      if (
        previous.clientName !== clientName ||
        previous.taskId !== report.taskId ||
        previous.task !== report.task ||
        previous.kind !== report.kind ||
        previous.message !== report.message
      ) {
        return errResult(buildToolError("INVALID_INPUT", "eventId 已用于另一条活动记录"), meta);
      }
      return okResult({ id: previous.id, at: previous.at }, meta);
    }

    const receipt = { id: eventId ?? this.makeId(), at: new Date(started).toISOString() };
    const entry = { ...report, ...receipt, clientName };
    this.entries.push(entry);
    const evicted = this.entries.length > AGENT_ACTIVITY_LIMIT ? this.entries.shift() : undefined;
    if (evicted) this.truncated = true;
    this.onReport({ entry, ...(evicted ? { evictedId: evicted.id } : {}) });
    return okResult(receipt, { source: "local_store", durationMs: this.now() - started });
  }

  snapshot(): AgentActivitySnapshot {
    return { entries: [...this.entries], truncated: this.truncated };
  }
}
