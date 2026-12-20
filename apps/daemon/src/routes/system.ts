import { mkdir, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  type DesktopInstallerState,
  type DesktopUpdate,
  type DesktopUpdateRuntimeState,
  DesktopUpdateVersionInputSchema,
  type McpCommand,
  okResult,
  ReleaseVersionSchema,
  type ToolResult,
} from "@poe2-copilot/contracts";
import type { Poe2CoreService } from "@poe2-copilot/core";
import type { Context, Hono } from "hono";
import {
  invalidInput,
  isAllowedOrigin,
  jsonResponse,
  parseWithSchema,
  readJsonBody,
  runTool,
} from "../http.js";
import type { McpSessions } from "../mcp-sessions.js";

export interface DesktopSelfUpdateController {
  canSelfUpdate: boolean;
  getInstallerState(): DesktopInstallerState;
  download?(version: string): Promise<ToolResult<DesktopInstallerState>>;
  cancel?(): Promise<ToolResult<DesktopInstallerState>>;
  install?(version: string): Promise<ToolResult<DesktopInstallerState>>;
}

export interface SystemRouteDeps {
  service: Poe2CoreService;
  /** packages/mcp-server/dist/index.js 的绝对路径，用于一键复制 MCP 配置。 */
  mcpEntryPath: string;
  mcpCommand?: McpCommand;
  mcpHttpUrl?: () => string | undefined;
  desktopVersion?: string;
  checkUpdate?: (refresh?: boolean) => Promise<ToolResult<DesktopUpdate>>;
  userDataDir?: string;
  allowProxiedOrigin?: boolean;
  selfUpdater?: DesktopSelfUpdateController;
  sessions: McpSessions;
}

function resolveSkippedUpdatesDir(userDataDir: string | undefined): string | null {
  if (!userDataDir) return null;
  const base = basename(userDataDir) === "builds" ? dirname(userDataDir) : userDataDir;
  return join(base, "skipped-updates");
}

async function listSkippedVersions(skippedDir: string | null): Promise<string[]> {
  if (!skippedDir) return [];
  try {
    const entries = await readdir(skippedDir);
    return entries.filter((entry) => ReleaseVersionSchema.safeParse(entry).success).sort();
  } catch {
    return [];
  }
}

function verifyMutationOrigin(c: Context, allowProxied: boolean): Response | null {
  const allowed = isAllowedOrigin(c.req.header("origin"), {
    allowProxied,
    host: c.req.header("host"),
    forwardedHost: c.req.header("x-forwarded-host"),
  });
  if (!allowed) {
    return jsonResponse(invalidInput("桌面更新控制接口仅接受本机授权来源"), 403);
  }
  return null;
}

export function registerSystemRoutes(app: Hono, deps: SystemRouteDeps): void {
  app.get("/api/v1/system/status", () =>
    runTool(async () => {
      const result = await deps.service.systemStatus();
      if (result.ok && result.data) {
        const mcpHttpUrl = deps.mcpHttpUrl?.();
        result.data = {
          ...result.data,
          mcpClients: deps.sessions.list(),
          ...(mcpHttpUrl ? { mcpHttpUrl } : {}),
          ...(deps.desktopVersion ? { desktopVersion: deps.desktopVersion } : {}),
        };
      }
      return result;
    }),
  );

  app.get("/api/v1/system/doctor", () => runTool(() => deps.service.systemDoctor()));
  const checkUpdate = deps.checkUpdate;
  if (checkUpdate) {
    const skippedDir = resolveSkippedUpdatesDir(deps.userDataDir);
    const allowProxied = deps.allowProxiedOrigin ?? false;
    const canSelfUpdate = deps.selfUpdater?.canSelfUpdate ?? false;
    const readInstaller = (): DesktopInstallerState =>
      deps.selfUpdater?.getInstallerState() ?? { status: "idle" };

    const buildRuntimeState = async (
      installerOverride?: DesktopInstallerState,
    ): Promise<DesktopUpdateRuntimeState> => ({
      canSelfUpdate,
      installer: installerOverride ?? readInstaller(),
      skippedVersions: await listSkippedVersions(skippedDir),
    });

    app.get("/api/v1/system/update", (c) =>
      runTool(() => checkUpdate(c.req.query("refresh") === "1")),
    );

    app.get("/api/v1/system/update/state", () =>
      runTool(async () =>
        okResult(await buildRuntimeState(), { source: "local_store", durationMs: 0 }),
      ),
    );

    app.post("/api/v1/system/update/skip", async (c) => {
      const blocked = verifyMutationOrigin(c, allowProxied);
      if (blocked) return blocked;
      const body = await readJsonBody(c.req.raw);
      if (!body.ok) return jsonResponse(body.result, 400);
      const parsed = parseWithSchema(DesktopUpdateVersionInputSchema, body.data);
      if (!parsed.ok) return jsonResponse(parsed.result, 400);
      if (skippedDir) {
        await mkdir(skippedDir, { recursive: true });
        await writeFile(join(skippedDir, parsed.data.version), "");
      }
      return jsonResponse(
        okResult(await buildRuntimeState(), { source: "local_store", durationMs: 0 }),
      );
    });

    app.post("/api/v1/system/update/download", async (c) => {
      const blocked = verifyMutationOrigin(c, allowProxied);
      if (blocked) return blocked;
      const body = await readJsonBody(c.req.raw);
      if (!body.ok) return jsonResponse(body.result, 400);
      const parsed = parseWithSchema(DesktopUpdateVersionInputSchema, body.data);
      if (!parsed.ok) return jsonResponse(parsed.result, 400);
      if (!canSelfUpdate || !deps.selfUpdater?.download) {
        return jsonResponse(
          invalidInput("当前为独立 Web/CLI 守护进程模式，请使用桌面客户端执行应用内后台更新。"),
          400,
        );
      }
      const res = await deps.selfUpdater.download(parsed.data.version);
      if (!res.ok) return jsonResponse(res, 400);
      return jsonResponse(
        okResult(await buildRuntimeState(res.data), { source: "local_store", durationMs: 0 }),
      );
    });

    app.post("/api/v1/system/update/cancel", async (c) => {
      const blocked = verifyMutationOrigin(c, allowProxied);
      if (blocked) return blocked;
      if (deps.selfUpdater?.cancel) {
        const res = await deps.selfUpdater.cancel();
        if (!res.ok) return jsonResponse(res, 400);
        return jsonResponse(
          okResult(await buildRuntimeState(res.data), { source: "local_store", durationMs: 0 }),
        );
      }
      return jsonResponse(
        okResult(await buildRuntimeState(), { source: "local_store", durationMs: 0 }),
      );
    });

    app.post("/api/v1/system/update/install", async (c) => {
      const blocked = verifyMutationOrigin(c, allowProxied);
      if (blocked) return blocked;
      const body = await readJsonBody(c.req.raw);
      if (!body.ok) return jsonResponse(body.result, 400);
      const parsed = parseWithSchema(DesktopUpdateVersionInputSchema, body.data);
      if (!parsed.ok) return jsonResponse(parsed.result, 400);
      if (!canSelfUpdate || !deps.selfUpdater?.install) {
        return jsonResponse(invalidInput("当前运行模式不支持桌面端自动重启更新。"), 400);
      }
      const res = await deps.selfUpdater.install(parsed.data.version);
      if (!res.ok) return jsonResponse(res, 400);
      return jsonResponse(
        okResult(await buildRuntimeState(res.data), { source: "local_store", durationMs: 0 }),
      );
    });
  }

  app.get("/api/v1/system/mcp-config", () =>
    jsonResponse(
      okResult(
        {
          mcpServers: {
            "poe2-copilot": deps.mcpCommand ?? {
              command: "node",
              args: [deps.mcpEntryPath],
            },
          },
        },
        { source: "local_store", durationMs: 0 },
        [
          "把该 JSON 粘贴到 AGY / Codex 等 Agent 的 MCP 配置中即可接入本机能力；配置指向本机 MCP 入口。",
        ],
      ),
    ),
  );
}
