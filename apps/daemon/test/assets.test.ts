import { createHash } from "node:crypto";
import type { AssetPackStatus, AssetStatusOutput, ToolResult } from "@poe2-copilot/contracts";
import { createTarGzBuffer } from "@poe2-copilot/core";
import { afterEach, describe, expect, it } from "vitest";
import { apiGet, connectWs, startTestDaemon, type TestContext, waitForEvent } from "./helpers.js";

let ctx: TestContext | null = null;

afterEach(async () => {
  if (ctx !== null) {
    await ctx.dispose();
    ctx = null;
  }
});

describe("/api/v1/assets/* 资源包接口与外置静态托管", () => {
  it("返回 4 个资源包初始状态，并支持手动导入离线 .tar.gz 后直接通过 /tree/* 静态读取", async () => {
    ctx = await startTestDaemon({ webDistDir: null });

    const initial = await apiGet<AssetStatusOutput>(ctx.daemon.url, "/api/v1/assets/status");
    expect(initial.ok).toBe(true);
    expect(initial.data?.packs.map((p) => p.packId)).toEqual([
      "pack-dict",
      "pack-pob2",
      "pack-tree",
      "pack-icons",
    ]);

    const ws = await connectWs(`${ctx.daemon.url.replace("http://", "ws://")}/ws`);
    try {
      const progressPromise = waitForEvent(
        ws,
        (event) =>
          event.type === "asset_pack_progress" &&
          (event.payload as { pack?: AssetPackStatus })?.pack?.state === "installed",
      );

      const archive = createTarGzBuffer([
        { path: "wegame_tree.json", data: Buffer.from('{"nodes":{"100":{"name":"生命"}}}') },
      ]);
      const digest = createHash("sha256").update(archive).digest("hex");

      const importRes = await fetch(
        `${ctx.daemon.url}/api/v1/assets/import/pack-tree?sha256=${digest}&version=0.1.16`,
        {
          method: "POST",
          headers: { "content-type": "application/gzip" },
          body: new Uint8Array(archive),
        },
      );
      expect(importRes.status).toBe(200);
      const imported = (await importRes.json()) as ToolResult<AssetPackStatus>;
      expect(imported.ok).toBe(true);
      expect(imported.data?.state).toBe("installed");
      expect(imported.data?.source).toBe("imported");

      const wsEvent = await progressPromise;
      expect((wsEvent.payload as { pack: AssetPackStatus }).pack.packId).toBe("pack-tree");

      // 即使 webDistDir=null（极简包或无内置 tree），外置解包后的 /tree/wegame_tree.json 也可直接静态访问
      const treeRes = await fetch(`${ctx.daemon.url}/tree/wegame_tree.json`);
      expect(treeRes.status).toBe(200);
      expect(await treeRes.text()).toContain("生命");
    } finally {
      ws.close();
    }
  });

  it("跨源第三方 Origin 调用 /api/v1/assets/import 被 403 拦截", async () => {
    ctx = await startTestDaemon({ webDistDir: null });
    const res = await fetch(`${ctx.daemon.url}/api/v1/assets/import/pack-dict`, {
      method: "POST",
      headers: {
        origin: "https://evil.example.com",
        "content-type": "application/gzip",
      },
      body: new Uint8Array([1, 2, 3]),
    });
    expect(res.status).toBe(403);
  });
});
