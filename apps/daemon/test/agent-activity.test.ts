import { AGENT_ACTIVITY_PATH, type AgentActivityReceipt } from "@poe2-copilot/contracts";
import { expect, it } from "vitest";
import { WebSocket } from "ws";
import { apiPost, connectWs, startTestDaemon, waitForEvent } from "./helpers.js";

it("通过本机 HTTP 上报后实时推送，并在新连接上补录", async () => {
  const ctx = await startTestDaemon();
  const url = `${ctx.daemon.url.replace("http://", "ws://")}/ws`;
  try {
    const ws = await connectWs(url);
    const waiting = waitForEvent(ws, ({ type }) => type === "agent_activity_reported");
    const plan = {
      taskId: "t15",
      task: "T15 防御诊断",
      kind: "plan",
      message: "先比较当前四抗。",
    };
    const result = await apiPost<AgentActivityReceipt>(ctx.daemon.url, AGENT_ACTIVITY_PATH, plan);
    expect(result.ok).toBe(true);
    const entry = { ...plan, ...result.data, clientName: "本地接口" };
    expect((await waiting).payload).toEqual({ entry });
    ws.close();

    const reconnected = new WebSocket(url, { origin: "http://localhost:5173" });
    const snapshot = await waitForEvent(
      reconnected,
      ({ type }) => type === "agent_activity_snapshot",
    );
    expect(snapshot.payload).toEqual({ entries: [entry], truncated: false });
    reconnected.close();
  } finally {
    await ctx.dispose();
  }
});

it("拒绝外部浏览器来源的读取和写入", async () => {
  const ctx = await startTestDaemon();
  try {
    const origin = "https://example.com";
    const response = await fetch(ctx.daemon.url + AGENT_ACTIVITY_PATH, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: "{}",
    });
    expect(response.status).toBe(403);
    const ws = new WebSocket(`${ctx.daemon.url.replace("http://", "ws://")}/ws`, { origin });
    await new Promise<void>((resolve, reject) => {
      ws.once("error", () => resolve());
      ws.once("open", () => reject(new Error("外部页面意外连接成功")));
    });
  } finally {
    await ctx.dispose();
  }
});
