import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  AgentActivityReceiptSchema,
  BuildImportOutputSchema,
  MCP_GUIDE_PATH,
  SimCalcStatsOutputSchema,
  SystemStatusOutputSchema,
  toolResultSchema,
} from "@poe2-copilot/contracts";
import { z } from "zod";

const resultSchema = toolResultSchema(z.unknown());

export async function smokeTestMcpHttp(url: string, xml: string) {
  const client = new Client({ name: "poe2-desktop-smoke", version: "1" });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { signal: AbortSignal.timeout(45_000) },
  });
  const call = async <T extends z.ZodTypeAny>(
    name: string,
    args: Record<string, unknown>,
    schema: T,
  ): Promise<z.infer<T>> => {
    const response = await client.callTool({ name, arguments: args });
    const content = Array.isArray(response.content) ? response.content[0] : undefined;
    if (content?.type !== "text") throw new Error(`${name} 缺少文本结果`);
    const parsed = resultSchema.parse(JSON.parse(content.text));
    if (!parsed.ok || parsed.data === undefined)
      throw new Error(`${name} 失败（${parsed.error?.code ?? "INVALID_RESPONSE"}）`);
    return schema.parse(parsed.data);
  };
  try {
    const guide = await fetch(new URL(MCP_GUIDE_PATH, url));
    if (!guide.ok || !(await guide.text()).includes("PoE2 Copilot MCP 使用指南"))
      throw new Error("安装资源缺少 MCP 使用指南");
    await client.connect(transport);
    const { tools } = await client.listTools();
    const status = await call("system_status", {}, SystemStatusOutputSchema);
    if (!status.pobEngineReady || status.mcpHttpUrl !== url)
      throw new Error("PoB2 未就绪或 MCP URL 与守护服务不一致");
    const imported = await call(
      "build_import",
      { sourceType: "raw_xml", payload: xml },
      BuildImportOutputSchema,
    );
    const calc = await call(
      "sim_calc_stats",
      { buildId: imported.build.buildId },
      SimCalcStatsOutputSchema,
    );
    if ((calc.fullDps ?? 0) <= 0) throw new Error("PoB2 未返回有效 DPS");
    const activity = await call(
      "agent_activity_report",
      {
        taskId: "desktop-smoke",
        task: "打包自检",
        kind: "result",
        message: "MCP 与 PoB2 已就绪。",
      },
      AgentActivityReceiptSchema,
    );
    return {
      url,
      toolCount: tools.length,
      engineVersion: status.pobVersion,
      calc,
      activityId: activity.id,
    };
  } finally {
    await transport.terminateSession().catch(() => {});
    await client.close();
  }
}
