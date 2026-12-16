import { expect, it, vi } from "vitest";
import { McpSessions } from "../src/mcp-sessions.js";

it("renews multiple MCP sessions independently and expires after 20 seconds", () => {
  let now = 100_000;
  const changed = vi.fn();
  const registry = new McpSessions(changed, () => now);
  const c1 = registry.renew({ clientName: "Codex", clientVersion: "1" });
  const c2 = registry.renew({ clientName: "AGY", clientVersion: null });
  expect(c2.clients).toHaveLength(2);
  now += 5000;
  const renewed = registry.renew({ id: c1.id, clientName: "Codex", clientVersion: "1" });
  expect(renewed.clients[0]?.connectedAt).toBe(c1.clients[0]?.connectedAt);
  expect(renewed.clients[0]?.lastSeenAt).not.toBe(c1.clients[0]?.lastSeenAt);
  now += 15001;
  registry.expire();
  expect(registry.list().map((s) => s.id)).toEqual([c1.id]);
  expect(changed).toHaveBeenLastCalledWith(registry.list());
  registry.remove(c1.id);
  expect(changed).toHaveBeenLastCalledWith([]);
});
