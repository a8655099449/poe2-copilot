import { randomUUID } from "node:crypto";
import { AGENT_ACTIVITY_LIMIT, type AgentActivityHttpInput } from "@poe2-copilot/contracts";
import { expect, it, vi } from "vitest";
import { AgentActivityService } from "../src/index.js";

const plan: AgentActivityHttpInput = {
  taskId: "t15",
  task: "T15 防御诊断",
  kind: "plan",
  message: "检查抗性和一击线",
  clientName: "Codex",
};

it("接受并发布新记录，重试相同事件时只返回原回执", () => {
  const publish = vi.fn();
  const id = randomUUID();
  const activity = new AgentActivityService(
    publish,
    () => 0,
    () => id,
  );
  const first = activity.report(plan);
  expect(first).toMatchObject({
    ok: true,
    data: { id, at: "1970-01-01T00:00:00.000Z" },
    meta: { source: "local_store", durationMs: 0 },
  });
  expect(activity.report({ ...plan, eventId: id })).toEqual(first);
  expect(activity.report({ ...plan, eventId: id, kind: "error" })).toMatchObject({
    ok: false,
    error: { code: "INVALID_INPUT" },
  });
  expect(publish).toHaveBeenCalledExactlyOnceWith({ entry: { ...plan, ...first.data } });
});

it("仅保留最近的摘要，按接收顺序补录并通知前端被淘汰的记录", () => {
  const publish = vi.fn();
  const activity = new AgentActivityService(publish);
  const first = activity.report(plan);
  for (let index = 0; index < AGENT_ACTIVITY_LIMIT; index++) {
    activity.report({ ...plan, kind: "progress", message: String(index) });
  }
  const snapshot = activity.snapshot();
  expect(snapshot.truncated).toBe(true);
  expect(snapshot.entries).toHaveLength(AGENT_ACTIVITY_LIMIT);
  expect(snapshot.entries[0]?.message).toBe("0");
  expect(snapshot.entries.at(-1)?.message).toBe(String(AGENT_ACTIVITY_LIMIT - 1));
  expect(publish).toHaveBeenLastCalledWith({
    entry: snapshot.entries.at(-1),
    evictedId: first.data?.id,
  });
});
