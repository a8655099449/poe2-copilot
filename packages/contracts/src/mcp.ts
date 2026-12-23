import { z } from "zod";

export const MCP_HTTP_PATH = "/mcp";
export const MCP_GUIDE_PATH = "/docs/mcp-guide.md";

export const McpHttpUrlSchema = z
  .string()
  .url()
  .regex(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/mcp$/);

export const McpClientSessionSchema = z.object({
  id: z.string().min(1),
  clientName: z.string().min(1),
  clientVersion: z.string().nullable(),
  connectedAt: z.string().datetime(),
  lastSeenAt: z.string().datetime(),
});
export type McpClientSession = z.infer<typeof McpClientSessionSchema>;

export const McpSessionInputSchema = z.object({
  id: z.string().uuid().optional(),
  clientName: z.string().min(1).max(256),
  clientVersion: z.string().max(256).nullable(),
});
export const McpSessionOutputSchema = z.object({
  id: z.string().uuid(),
  clients: z.array(McpClientSessionSchema),
});
export const McpCommandSchema = z.object({
  command: z.string().min(1),
  args: z.array(z.string()),
});
export type McpCommand = z.infer<typeof McpCommandSchema>;

export const RuntimeInfoSchema = z.object({
  url: z.string().url(),
  port: z.number().int().min(1).max(65535),
  pid: z.number().int().positive(),
  dataDir: z.string(),
  mcpCommand: McpCommandSchema.optional(),
  mcpHttpUrl: McpHttpUrlSchema.optional(),
  updatedAt: z.string().datetime(),
});
export type RuntimeInfo = z.infer<typeof RuntimeInfoSchema>;

export const UiFocusViewInputSchema = z.object({
  buildId: z.string().min(1).optional(),
  view: z.enum(["overview", "talent"]).optional(),
  message: z.string().optional(),
});
export const UiPreviewTreeInputSchema = z.object({
  buildId: z.string().min(1),
  nodes: z.array(z.number().int().nonnegative()),
  summary: z.string().optional(),
});
export const UiPreviewItemInputSchema = z.object({
  buildId: z.string().min(1),
  slot: z.string().min(1),
  itemText: z.string().optional(),
  name: z.string().optional(),
  base: z.string().optional(),
  rarity: z.string().optional(),
  mods: z.array(z.string()).optional(),
  message: z.string().optional(),
});
export const UiPreviewPlanInputSchema = z.object({
  buildId: z.string().min(1),
  planId: z.string().min(1),
  message: z.string().optional(),
});
export const UiActionSchema = z.discriminatedUnion("type", [
  UiFocusViewInputSchema.extend({ type: z.literal("focus_view") }),
  UiPreviewTreeInputSchema.extend({ type: z.literal("preview_tree") }),
  UiPreviewItemInputSchema.extend({ type: z.literal("preview_item") }),
  UiPreviewPlanInputSchema.extend({ type: z.literal("preview_plan") }),
  z.object({
    type: z.literal("notify"),
    message: z.string().min(1),
    level: z.enum(["info", "warn", "success"]).optional(),
  }),
]);
export type UiAction = z.infer<typeof UiActionSchema>;
export const UiActionOutputSchema = z.object({
  deliveredClients: z.number().int().nonnegative(),
  action: UiActionSchema,
});
export type UiActionOutput = z.infer<typeof UiActionOutputSchema>;
