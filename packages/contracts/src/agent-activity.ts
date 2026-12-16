import { z } from "zod";

export const AGENT_ACTIVITY_PATH = "/api/v1/agent/activity";
export const AGENT_ACTIVITY_LIMIT = 50;

export const AgentActivityReportInputSchema = z
  .object({
    taskId: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,64}$/)
      .describe("同一任务的稳定标识"),
    task: z.string().trim().min(1).max(80).describe("面向玩家的任务名称"),
    kind: z.enum(["plan", "progress", "tool", "result", "error"], {
      errorMap: () => ({ message: "活动类别须为 plan、progress、tool、result 或 error" }),
    }),
    message: z.string().trim().min(1).max(600).describe("面向玩家的简短摘要，不含凭证或原始日志"),
    eventId: z.string().uuid().optional().describe("可选，重试同一条记录时复用"),
  })
  .strict();

export const AgentActivityHttpInputSchema = AgentActivityReportInputSchema.extend({
  clientName: z.string().trim().min(1).max(80).optional(),
});
export type AgentActivityHttpInput = z.infer<typeof AgentActivityHttpInputSchema>;

export const AgentActivityReceiptSchema = z.object({
  id: z.string().uuid(),
  at: z.string().datetime(),
});
export type AgentActivityReceipt = z.infer<typeof AgentActivityReceiptSchema>;

export const AgentActivityEntrySchema = AgentActivityReportInputSchema.omit({ eventId: true })
  .merge(AgentActivityReceiptSchema)
  .extend({ clientName: z.string().min(1).max(80) });
export type AgentActivityEntry = z.infer<typeof AgentActivityEntrySchema>;

export const AgentActivitySnapshotSchema = z.object({
  entries: z.array(AgentActivityEntrySchema).max(AGENT_ACTIVITY_LIMIT),
  truncated: z.boolean(),
});
export type AgentActivitySnapshot = z.infer<typeof AgentActivitySnapshotSchema>;

export interface AgentActivityUpdate {
  entry: AgentActivityEntry;
  evictedId?: string;
}
