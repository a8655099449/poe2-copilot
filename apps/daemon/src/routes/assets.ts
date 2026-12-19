import {
  AssetImportQuerySchema,
  AssetPackIdSchema,
  type AssetPackStatus,
} from "@poe2-copilot/contracts";
import type { Poe2CoreService } from "@poe2-copilot/core";
import type { Hono } from "hono";
import { z } from "zod";
import {
  invalidInput,
  isAllowedOrigin,
  jsonResponse,
  parseWithSchema,
  readJsonBody,
  runTool,
} from "../http.js";

const MAX_OFFLINE_ARCHIVE_BYTES = 64 * 1024 * 1024;
const InstallBodySchema = z.object({
  manifestUrl: z.string().min(1).optional(),
});

export interface AssetRouteDeps {
  service: Poe2CoreService;
  allowProxiedOrigin?: boolean;
}

export function registerAssetRoutes(app: Hono, deps: AssetRouteDeps): void {
  const verifyOrigin = (
    origin: string | undefined,
    host: string | undefined,
    forwardedHost: string | undefined,
  ): boolean =>
    isAllowedOrigin(origin, {
      allowProxied: deps.allowProxiedOrigin ?? false,
      host,
      forwardedHost,
    });

  app.get("/api/v1/assets/status", () => runTool(() => deps.service.assetStatus()));

  app.post("/api/v1/assets/install/:packId", async (c) => {
    if (
      !verifyOrigin(c.req.header("origin"), c.req.header("host"), c.req.header("x-forwarded-host"))
    ) {
      return jsonResponse(invalidInput("资源包下载仅接受本机授权来源"), 403);
    }
    const packParsed = parseWithSchema(AssetPackIdSchema, c.req.param("packId"));
    if (!packParsed.ok) return jsonResponse(packParsed.result, 400);
    const body = await readJsonBody(c.req.raw);
    if (!body.ok) return jsonResponse(body.result, 400);
    const parsedBody = parseWithSchema(InstallBodySchema, body.data);
    if (!parsedBody.ok) return jsonResponse(parsedBody.result, 400);
    return runTool(() =>
      deps.service.assetInstall({
        packId: packParsed.data,
        ...(parsedBody.data.manifestUrl !== undefined
          ? { manifestUrl: parsedBody.data.manifestUrl }
          : {}),
      }),
    );
  });

  app.post("/api/v1/assets/cancel/:packId", (c) => {
    if (
      !verifyOrigin(c.req.header("origin"), c.req.header("host"), c.req.header("x-forwarded-host"))
    ) {
      return jsonResponse(invalidInput("资源包取消仅接受本机授权来源"), 403);
    }
    const packParsed = parseWithSchema(AssetPackIdSchema, c.req.param("packId"));
    if (!packParsed.ok) return jsonResponse(packParsed.result, 400);
    return runTool(() => deps.service.assetCancel({ packId: packParsed.data }));
  });

  app.post("/api/v1/assets/import/:packId", async (c) => {
    if (
      !verifyOrigin(c.req.header("origin"), c.req.header("host"), c.req.header("x-forwarded-host"))
    ) {
      return jsonResponse(invalidInput("离线资源包导入仅接受本机授权来源"), 403);
    }
    const packParsed = parseWithSchema(AssetPackIdSchema, c.req.param("packId"));
    if (!packParsed.ok) return jsonResponse(packParsed.result, 400);
    const queryParsed = parseWithSchema(AssetImportQuerySchema, {
      sha256: c.req.query("sha256") || undefined,
      version: c.req.query("version") || undefined,
    });
    if (!queryParsed.ok) return jsonResponse(queryParsed.result, 400);

    const contentLength = Number(c.req.header("content-length") ?? 0);
    if (contentLength > MAX_OFFLINE_ARCHIVE_BYTES) {
      return jsonResponse(invalidInput("离线资源包体积超过 64MB 安全上限"), 413);
    }
    const rawBuffer = new Uint8Array(await c.req.raw.arrayBuffer());
    if (rawBuffer.byteLength === 0) {
      return jsonResponse(invalidInput("离线资源包请求体为空"), 400);
    }
    if (rawBuffer.byteLength > MAX_OFFLINE_ARCHIVE_BYTES) {
      return jsonResponse(invalidInput("离线资源包体积超过 64MB 安全上限"), 413);
    }

    return runTool(
      (): Promise<import("@poe2-copilot/contracts").ToolResult<AssetPackStatus>> =>
        deps.service.assetImport(packParsed.data, rawBuffer, {
          ...(queryParsed.data.sha256 !== undefined
            ? { expectedSha256: queryParsed.data.sha256 }
            : {}),
          ...(queryParsed.data.version !== undefined ? { version: queryParsed.data.version } : {}),
        }),
    );
  });
}
