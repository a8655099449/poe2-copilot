import { describe, expect, it } from "vitest";
import {
  AgentActivityHttpInputSchema,
  AgentActivityReportInputSchema,
  AgentActivitySnapshotSchema,
} from "../src/index.js";

const plan = {
  taskId: "t15-defense",
  task: "T15 防御诊断",
  kind: "plan",
  message: "  先检查抗性和一击线。  ",
};

describe("AI 活动契约", () => {
  it("接受面向玩家的简短摘要，HTTP 可携带客户端名称", () => {
    expect(AgentActivityReportInputSchema.parse(plan).message).toBe("先检查抗性和一击线。");
    expect(AgentActivityHttpInputSchema.parse({ ...plan, clientName: "Codex" }).clientName).toBe(
      "Codex",
    );
    expect(AgentActivitySnapshotSchema.parse({ entries: [], truncated: false }).entries).toEqual(
      [],
    );
  });

  it.each([
    { taskId: "task with spaces" },
    { kind: "invalid" },
    { message: " " },
    { message: "字".repeat(601) },
    { eventId: "invalid" },
    { raw: "未定义字段" },
  ])("拒绝无效或超限记录 %o", (overrides) => {
    expect(AgentActivityReportInputSchema.safeParse({ ...plan, ...overrides }).success).toBe(false);
  });
});
