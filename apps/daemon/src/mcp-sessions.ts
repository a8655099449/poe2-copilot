import { randomUUID } from "node:crypto";
import type { McpClientSession, McpSessionInputSchema } from "@poe2-copilot/contracts";
import type { z } from "zod";

const TTL_MS = 20_000;

export class McpSessions {
  private readonly entries = new Map<string, McpClientSession>();

  constructor(
    private readonly onChanged: (clients: McpClientSession[]) => void,
    private readonly now: () => number = Date.now,
  ) {}

  private snapshot(): McpClientSession[] {
    return [...this.entries.values()];
  }

  expire(): void {
    const now = this.now();
    let changed = false;
    for (const [id, session] of this.entries) {
      if (now - Date.parse(session.lastSeenAt) > TTL_MS) {
        this.entries.delete(id);
        changed = true;
      }
    }
    if (changed) this.onChanged(this.snapshot());
  }

  list(): McpClientSession[] {
    this.expire();
    return this.snapshot();
  }

  renew(input: z.infer<typeof McpSessionInputSchema>) {
    this.expire();
    const id = input.id ?? randomUUID();
    const previous = this.entries.get(id);
    const now = new Date(this.now()).toISOString();
    this.entries.set(id, {
      id,
      clientName: input.clientName,
      clientVersion: input.clientVersion,
      connectedAt: previous?.connectedAt ?? now,
      lastSeenAt: now,
    });
    const clients = this.snapshot();
    this.onChanged(clients);
    return { id, clients };
  }

  remove(id: string) {
    if (this.entries.delete(id)) this.onChanged(this.snapshot());
    return { id, clients: this.list() };
  }
}
