import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MCP_GUIDE_PATH } from "@poe2-copilot/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apiGet, startTestDaemon, type TestContext } from "./helpers.js";

const INDEX_HTML = '<!doctype html><html><body><div id="root">poe2-copilot-web</div></body></html>';

describe("daemon 静态托管 apps/web/dist", () => {
  let ctx: TestContext;
  let webDistDir: string;

  beforeAll(async () => {
    webDistDir = await mkdtemp(join(tmpdir(), "poe2-web-dist-"));
    await mkdir(join(webDistDir, "assets"), { recursive: true });
    await mkdir(join(webDistDir, "docs"), { recursive: true });
    await copyFile(
      new URL(`../../web/public${MCP_GUIDE_PATH}`, import.meta.url),
      join(webDistDir, MCP_GUIDE_PATH),
    );
    await writeFile(join(webDistDir, "index.html"), INDEX_HTML, "utf8");
    await writeFile(join(webDistDir, "assets", "app.js"), "console.log('poe2');", "utf8");
    ctx = await startTestDaemon({ webDistDir });
  });

  afterAll(async () => {
    await ctx.dispose();
    await rm(webDistDir, { recursive: true, force: true });
  });

  it("GET / 返回 index.html", async () => {
    const response = await fetch(`${ctx.daemon.url}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(await response.text()).toContain("poe2-copilot-web");
  });

  it("静态资源命中真实文件并带长期缓存", async () => {
    const response = await fetch(`${ctx.daemon.url}/assets/app.js`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("javascript");
    expect(response.headers.get("cache-control")).toContain("immutable");
  });

  it("提供可直接读取的 MCP 指南", async () => {
    const response = await fetch(`${ctx.daemon.url}${MCP_GUIDE_PATH}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await response.text()).toContain("PoE2 Copilot MCP 使用指南");
  });

  it("未知无扩展名路径回退 SPA index.html", async () => {
    const response = await fetch(`${ctx.daemon.url}/talent/star-map`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("poe2-copilot-web");
  });

  it("缺失的静态资源返回 404 信封且不泄露文件系统路径", async () => {
    const response = await fetch(`${ctx.daemon.url}/assets/missing.js`);
    expect(response.status).toBe(404);
    const body = (await response.json()) as { ok: boolean; error?: { code: string } };
    expect(body.ok).toBe(false);
    expect(body.error?.code).toBe("INVALID_INPUT");
  });

  it("/api 路由优先于静态托管", async () => {
    const status = await apiGet<{ realm: string }>(ctx.daemon.url, "/api/v1/system/status");
    expect(status.ok).toBe(true);
    expect(status.data?.realm).toBe("cn");
  });
});
