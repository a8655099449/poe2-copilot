import {
  AGENT_ACTIVITY_PATH,
  type AgentActivityHttpInput,
  type AgentActivityReceipt,
  AgentActivityReceiptSchema,
  errResult,
  type ToolResult,
  toolResultSchema,
} from "@poe2-copilot/contracts";
import { DEFAULT_DAEMON_URL, readDaemonUrl } from "@poe2-copilot/core";

const responseSchema = toolResultSchema(AgentActivityReceiptSchema);

export async function sendAgentActivity(
  input: AgentActivityHttpInput,
): Promise<ToolResult<AgentActivityReceipt>> {
  const started = Date.now();
  const url = (await readDaemonUrl()) ?? DEFAULT_DAEMON_URL;
  try {
    const response = await fetch(url + AGENT_ACTIVITY_PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...input, clientName: input.clientName ?? "CLI" }),
      redirect: "error",
      signal: AbortSignal.timeout(4000),
    });
    const parsed = responseSchema.safeParse(await response.json());
    if (parsed.success) {
      const { ok, data, error, meta, hints } = parsed.data;
      if (ok ? data !== undefined : error !== undefined) {
        return {
          ok,
          meta,
          ...(data ? { data } : {}),
          ...(error ? { error } : {}),
          ...(hints ? { hints } : {}),
        };
      }
    }
  } catch {
    // Do not echo request data or retry a write with unknown delivery.
  }
  return errResult(
    {
      code: "UNSUPPORTED_OPERATION",
      message: "本地守护服务未返回 AI 活动上报结果。",
      retryable: true,
      suggestedNextAction: "请确认已启动支持 AI 活动的 PoE2 Copilot 客户端。",
    },
    { source: "local_store", durationMs: Date.now() - started },
  );
}
