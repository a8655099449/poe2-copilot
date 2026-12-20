import { expect, it, vi } from "vitest";
import { createUpdateCheck } from "../src/index.js";

const options = { version: "0.2.9", repository: "example/windows-releases" };
const latest = (tag: string, asset: string) =>
  Response.json({
    tag_name: tag,
    body: "更新：MCP 随客户端启动。",
    draft: false,
    prerelease: false,
    assets: [{ name: asset, state: "uploaded" }],
  });

it("比较版本段，只链接公共发行仓库的安装包，并合并并发检查", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => latest("v0.2.10", "PoE2-Copilot-Setup-0.2.10-x64.exe"));
  const check = createUpdateCheck({ ...options, fetch: request });
  const [first, second] = await Promise.all([check(), check()]);
  expect(first).toEqual(second);
  expect(first.data).toEqual({
    status: "available",
    currentVersion: "0.2.9",
    latestVersion: "0.2.10",
    notes: "更新：MCP 随客户端启动。",
    releaseUrl: "https://github.com/example/windows-releases/releases/tag/v0.2.10",
    downloadUrl:
      "https://github.com/example/windows-releases/releases/download/v0.2.10/PoE2-Copilot-Setup-0.2.10-x64.exe",
  });
  await check();
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith(
    "https://api.github.com/repos/example/windows-releases/releases/latest",
    expect.objectContaining({ redirect: "error" }),
  );
});

it("区分暂无发行、已是最新和缺少安装包", async () => {
  const noRelease = createUpdateCheck({
    ...options,
    fetch: async () => new Response(null, { status: 404 }),
  });
  const older = createUpdateCheck({
    ...options,
    fetch: async () => latest("v0.2.8", "PoE2-Copilot-Setup-0.2.8-x64.exe"),
  });
  const missing = createUpdateCheck({
    ...options,
    fetch: async () => latest("v0.2.10", "other.exe"),
  });
  expect((await noRelease()).data?.status).toBe("unpublished");
  expect((await older()).data?.status).toBe("current");
  expect((await missing()).error?.code).toBe("INTERNAL_ERROR");
});

it("返回发行附件的校验信息，手动检查刷新缓存", async () => {
  const digest = "a".repeat(64);
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(latest("v0.2.9", "PoE2-Copilot-Setup-0.2.9-x64.exe"))
    .mockResolvedValueOnce(
      Response.json({
        tag_name: "v0.2.10",
        body: "",
        draft: false,
        prerelease: false,
        assets: [
          {
            name: "PoE2-Copilot-Setup-0.2.10-x64.exe",
            state: "uploaded",
            size: 1234,
            digest: `sha256:${digest}`,
          },
          {
            name: "PoE2-Copilot-Update-0.2.10-x64.zip",
            state: "uploaded",
            size: 2048,
            digest: `sha256:${digest}`,
          },
        ],
      }),
    );
  const check = createUpdateCheck({ ...options, fetch: request });
  expect((await check()).data?.status).toBe("current");
  expect((await check()).data?.status).toBe("current");
  expect((await check(true)).data).toMatchObject({
    status: "available",
    installer: { size: 1234, sha256: digest },
    bundle: {
      size: 2048,
      sha256: digest,
      url: "https://github.com/example/windows-releases/releases/download/v0.2.10/PoE2-Copilot-Update-0.2.10-x64.zip",
    },
  });
  expect(request).toHaveBeenCalledTimes(2);
});

it("直接从 v0.1.3 选择 GitHub 最新正式版 v0.1.5", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(latest("v0.1.4", "PoE2-Copilot-Setup-0.1.4-x64.exe"))
    .mockResolvedValueOnce(latest("v0.1.5", "PoE2-Copilot-Setup-0.1.5-x64.exe"));
  const check = createUpdateCheck({ ...options, version: "0.1.3", fetch: request });
  expect((await check()).data).toMatchObject({ status: "available", latestVersion: "0.1.4" });
  expect((await check(true)).data).toMatchObject({
    status: "available",
    latestVersion: "0.1.5",
    downloadUrl:
      "https://github.com/example/windows-releases/releases/download/v0.1.5/PoE2-Copilot-Setup-0.1.5-x64.exe",
  });
});

it("优先匹配 Tauri .tar.gz 原位更新包并解析自建加速站下载地址", async () => {
  const installerSha = "b".repeat(64);
  const tarBundleSha = "c".repeat(64);
  const zipBundleSha = "d".repeat(64);
  const check = createUpdateCheck({
    version: "0.1.20",
    repository: "a8655099449/poe2-copilot",
    fetch: async () =>
      Response.json({
        tag_name: "v0.1.21",
        body: "支持应用内后台自动安装与一键重启。",
        draft: false,
        prerelease: false,
        release_url: "https://github.com/a8655099449/poe2-copilot/releases/tag/v0.1.21",
        download_url: "https://poe2-assets.kkjss.top/PoE2-Copilot-Setup-0.1.21-x64.exe",
        assets: [
          {
            name: "PoE2-Copilot-Setup-0.1.21-x64.exe",
            state: "uploaded",
            size: 5_100_000,
            digest: `sha256:${installerSha}`,
          },
          {
            name: "PoE2-Copilot-Update-0.1.21-x64.zip",
            state: "uploaded",
            size: 9_900_000,
            digest: `sha256:${zipBundleSha}`,
          },
          {
            name: "PoE2-Copilot-Update-0.1.21-x64.tar.gz",
            state: "uploaded",
            size: 3_800_000,
            digest: `sha256:${tarBundleSha}`,
          },
        ],
      }),
  });

  expect((await check()).data).toEqual({
    status: "available",
    currentVersion: "0.1.20",
    latestVersion: "0.1.21",
    notes: "支持应用内后台自动安装与一键重启。",
    releaseUrl: "https://github.com/a8655099449/poe2-copilot/releases/tag/v0.1.21",
    downloadUrl: "https://poe2-assets.kkjss.top/PoE2-Copilot-Setup-0.1.21-x64.exe",
    installer: {
      size: 5_100_000,
      sha256: installerSha,
    },
    bundle: {
      url: "https://poe2-assets.kkjss.top/PoE2-Copilot-Update-0.1.21-x64.tar.gz",
      size: 3_800_000,
      sha256: tarBundleSha,
    },
  });
});
