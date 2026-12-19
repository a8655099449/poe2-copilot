import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AssetManifest, AssetPackStatus } from "@poe2-copilot/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AssetManager, createTarGzBuffer, extractTarGzBuffer } from "../src/index.js";

function sha256(buf: Uint8Array): string {
  return createHash("sha256").update(buf).digest("hex");
}

let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "poe2-assets-test-"));
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

describe("tar-archive 安全解包与确定性打包", () => {
  it("打包并解压嵌套文件，输出内容字节级一致", async () => {
    const archive = createTarGzBuffer([
      { path: "locales/mods-cn.json", data: Buffer.from('{"cnTradeRules":[],"rules":[]}') },
      { path: "nested/deep/file.txt", data: Buffer.from("poe2-cn") },
    ]);
    const out = join(tempDir, "unpacked");
    const result = await extractTarGzBuffer(archive, out);
    expect(result.fileCount).toBe(2);
    expect(await readFile(join(out, "nested/deep/file.txt"), "utf8")).toBe("poe2-cn");
  });

  it("拒绝 ../ 路径穿越归档条目", async () => {
    expect(() => createTarGzBuffer([{ path: "../escape.txt", data: Buffer.from("pwn") }])).toThrow(
      /路径穿越/,
    );
  });
});

describe("AssetManager 按需下载、断点续传、SHA-256 校验与离线导入", () => {
  it("主源失败时自动回退镜像源，并支持 HTTP Range 断点续传与 SHA-256 校验", async () => {
    const archive = createTarGzBuffer([
      { path: "wegame_tree.json", data: Buffer.from('{"nodes":{}}') },
      { path: "wegame_sprites.json", data: Buffer.from("{}") },
    ]);
    const digest = sha256(archive);
    const manifest: AssetManifest = {
      schemaVersion: "1.0",
      generatedAt: "2026-12-18T00:00:00.000Z",
      packs: [
        {
          packId: "pack-tree",
          version: "0.1.16",
          url: "https://primary.invalid/poe2-pack-tree-0.1.16.tar.gz",
          mirrorUrls: ["https://mirror.local/poe2-pack-tree-0.1.16.tar.gz"],
          size: archive.byteLength,
          sha256: digest,
          extractDir: "tree",
          minAppVersion: "0.1.16",
        },
      ],
    };

    // 预置前 40 字节的 .part 断点分片，验证 Range: bytes=40- 续传
    const stagingDir = join(tempDir, "assets", ".staging");
    await mkdir(stagingDir, { recursive: true });
    const splitAt = Math.min(40, Math.floor(archive.byteLength / 2));
    await writeFile(join(stagingDir, "pack-tree-0.1.16.tar.gz.part"), archive.subarray(0, splitAt));

    const seenRanges: string[] = [];
    const progressEvents: AssetPackStatus[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("asset-manifest.json")) {
        return new Response(JSON.stringify(manifest), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.startsWith("https://primary.invalid/")) {
        throw new Error("connect ETIMEDOUT");
      }
      const headers = new Headers(init?.headers);
      const range = headers.get("range");
      if (range) seenRanges.push(range);
      if (range === `bytes=${splitAt}-`) {
        const tail = archive.subarray(splitAt);
        return new Response(tail, {
          status: 206,
          headers: { "content-length": String(tail.byteLength) },
        });
      }
      return new Response(archive, {
        status: 200,
        headers: { "content-length": String(archive.byteLength) },
      });
    };

    const manager = new AssetManager({
      dataDir: tempDir,
      manifestUrl: "https://mirror.local/asset-manifest.json",
      fetchImpl: mockFetch,
      onProgress: (pack) => progressEvents.push(pack),
    });

    const installed = await manager.installPack("pack-tree");
    expect(seenRanges).toContain(`bytes=${splitAt}-`);
    expect(installed.state).toBe("installed");
    expect(installed.source).toBe("downloaded");
    expect(installed.installedVersion).toBe("0.1.16");
    expect(installed.sha256).toBe(digest);
    expect(progressEvents.some((item) => item.state === "verifying")).toBe(true);
    expect(await readFile(join(tempDir, "assets", "tree", "wegame_tree.json"), "utf8")).toBe(
      '{"nodes":{}}',
    );
  });

  it("SHA-256 摘要不匹配时拒绝解包并清理损坏分片", async () => {
    const archive = createTarGzBuffer([{ path: "icons.txt", data: Buffer.from("tampered") }]);
    const manifest: AssetManifest = {
      schemaVersion: "1.0",
      generatedAt: "2026-12-18T00:00:00.000Z",
      packs: [
        {
          packId: "pack-icons",
          version: "0.1.16",
          url: "https://mirror.local/poe2-pack-icons-0.1.16.tar.gz",
          size: archive.byteLength,
          sha256: "0".repeat(64),
          extractDir: "icons",
          minAppVersion: "0.1.16",
        },
      ],
    };

    const manager = new AssetManager({
      dataDir: tempDir,
      manifestUrl: "https://mirror.local/asset-manifest.json",
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("asset-manifest.json")) {
          return new Response(JSON.stringify(manifest), { status: 200 });
        }
        return new Response(archive, { status: 200 });
      },
    });

    await expect(manager.installPack("pack-icons")).rejects.toThrow(/SHA-256 校验失败/);
    const status = await manager.getPackStatus("pack-icons");
    expect(status.state).toBe("error");
  });

  it("支持断网手动导入离线 .tar.gz 资源包", async () => {
    const archive = createTarGzBuffer([
      { path: "locales/mods-cn.json", data: Buffer.from('{"cnTradeRules":[],"rules":[]}') },
    ]);
    const digest = sha256(archive);
    const manager = new AssetManager({
      dataDir: tempDir,
      manifestUrl: null,
    });

    const status = await manager.importPackArchive("pack-dict", archive, {
      expectedSha256: digest,
      version: "0.1.16-offline",
    });
    expect(status.state).toBe("installed");
    expect(status.source).toBe("imported");
    expect(status.installedVersion).toBe("0.1.16-offline");
    expect(
      await readFile(join(tempDir, "assets", "dict", "locales", "mods-cn.json"), "utf8"),
    ).toContain("cnTradeRules");
  });
});
