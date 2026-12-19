import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { jsonResponse } from "./http.js";

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

/** 默认约定：apps/web/dist 与 apps/daemon/(src|dist) 同级。 */
export function resolveWebDistDir(candidate: string | null | undefined): string | null {
  if (candidate === null) return null;
  const dir = candidate ?? resolve(dirname(fileURLToPath(import.meta.url)), "../../web/dist");
  return existsSync(resolve(dir, "index.html")) ? resolve(dir) : null;
}

function notFoundResponse(message: string): Response {
  return jsonResponse(
    {
      ok: false,
      error: { code: "INVALID_INPUT", message, retryable: false },
      meta: { schemaVersion: "1.0", source: "local_store", durationMs: 0 },
      hints: ["前端尚未构建时请先执行 pnpm --filter @poe2-copilot/web build。"],
    },
    404,
  );
}

async function readAsset(
  rootDir: string,
  relativePath: string,
): Promise<{ data: Buffer; path: string } | null> {
  const target = resolve(
    rootDir,
    `.${relativePath.startsWith("/") ? relativePath : `/${relativePath}`}`,
  );
  if (target !== rootDir && !target.startsWith(rootDir + sep)) return null;
  try {
    return { data: await readFile(target), path: target };
  } catch {
    return null;
  }
}

async function readExternalPackAsset(
  assetsRootDir: string | null | undefined,
  relativePath: string,
): Promise<{ data: Buffer; path: string } | null> {
  if (!assetsRootDir) return null;
  if (relativePath.startsWith("/icons/") || relativePath.startsWith("/tree/")) {
    return readAsset(assetsRootDir, relativePath);
  }
  if (relativePath.startsWith("/locales/")) {
    return (
      (await readAsset(assetsRootDir, `/dict${relativePath}`)) ??
      (await readAsset(assetsRootDir, relativePath))
    );
  }
  return null;
}

/**
 * 静态托管已安装外置资源包（userData/assets）与 apps/web/dist：
 * - /icons/*、/tree/*、/locales/* 优先命中本地按需下载的外置资源包，支持独立热更；
 * - 未安装或未命中时回退到内置 webDistDir；
 * - 无扩展名的未知路径回退 index.html（SPA 路由）。
 */
export async function serveWebAsset(
  rootDir: string | null,
  pathname: string,
  assetsRootDir?: string | null,
): Promise<Response> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return notFoundResponse("请求路径不是合法 URL 编码");
  }
  const relative = decoded === "/" || decoded === "" ? "/index.html" : decoded;
  const externalAsset = await readExternalPackAsset(assetsRootDir, relative);
  if (externalAsset !== null) {
    const ext = extname(externalAsset.path).toLowerCase();
    return new Response(new Uint8Array(externalAsset.data), {
      status: 200,
      headers: {
        "content-type": MIME_TYPES[ext] ?? "application/octet-stream",
        "cache-control": "no-cache",
      },
    });
  }
  if (rootDir === null) {
    return notFoundResponse("apps/web/dist 未构建，当前仅提供 /api 与 /ws 服务");
  }
  const asset = await readAsset(rootDir, relative);
  if (asset !== null) {
    const ext = extname(asset.path).toLowerCase();
    const headers: Record<string, string> = {
      "content-type": MIME_TYPES[ext] ?? "application/octet-stream",
      "cache-control": relative.startsWith("/assets/")
        ? "public, max-age=31536000, immutable"
        : "no-cache",
    };
    return new Response(new Uint8Array(asset.data), { status: 200, headers });
  }
  if (extname(relative) === "") {
    const fallback = await readAsset(rootDir, "/index.html");
    if (fallback !== null) {
      return new Response(new Uint8Array(fallback.data), {
        status: 200,
        headers: {
          "content-type": MIME_TYPES[".html"] ?? "text/html",
          "cache-control": "no-cache",
        },
      });
    }
  }
  return notFoundResponse(`静态资源不存在：${decoded}`);
}
