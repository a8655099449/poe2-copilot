import { describe, expect, it } from "vitest";
import { McpSessionInputSchema, UiActionSchema } from "../src/index.js";

describe("MCP connection and UI contracts", () => {
  it("validates action variants and rejects invalid view or node IDs", () => {
    expect(UiActionSchema.safeParse({ type: "focus_view", view: "talent" }).success).toBe(true);
    expect(UiActionSchema.safeParse({ type: "focus_view", view: "settings" }).success).toBe(false);
    expect(
      UiActionSchema.safeParse({ type: "preview_tree", buildId: "b", nodes: [-1] }).success,
    ).toBe(false);
    expect(
      UiActionSchema.safeParse({
        type: "preview_item",
        buildId: "b",
        slot: "Ring 1",
        mods: ["test"],
      }).success,
    ).toBe(true);
    expect(
      UiActionSchema.safeParse({ type: "notify", message: "test", level: "success" }).success,
    ).toBe(true);
  });

  it("validates client identification and heartbeat IDs", () => {
    expect(
      McpSessionInputSchema.safeParse({ clientName: "Codex", clientVersion: null }).success,
    ).toBe(true);
    expect(
      McpSessionInputSchema.safeParse({ clientName: "Codex", clientVersion: "1", id: "bad" })
        .success,
    ).toBe(false);
  });
});
