import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { downloadInstaller } from "../src/update-files.js";

const url = "https://github.com/example/releases/download/v0.1.3/setup.exe";
const assetUrl = "https://release-assets.githubusercontent.com/example/setup.exe";
const bytes = Buffer.from("installer");
const installer = { size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "poe2-update-download-"));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

it("streams a GitHub release asset, reports progress and verifies its digest", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: assetUrl } }))
    .mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.subarray(0, 3));
            controller.enqueue(bytes.subarray(3));
            controller.close();
          },
        }),
      ),
    );
  const path = join(directory, "update.exe");
  const progress = vi.fn();
  await downloadInstaller(url, path, installer, AbortSignal.timeout(2000), progress, request);
  expect(await readFile(path)).toEqual(bytes);
  expect(progress.mock.calls).toEqual([[3], [bytes.length]]);
  expect(request.mock.calls.map(([target]) => String(target))).toEqual([url, assetUrl]);
});

it("rejects a redirect from GitHub to an untrusted host", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      new Response(null, { status: 302, headers: { location: "https://example.com/setup.exe" } }),
    );
  await expect(
    downloadInstaller(
      url,
      join(directory, "update.exe"),
      installer,
      AbortSignal.timeout(2000),
      () => {},
      request,
    ),
  ).rejects.toThrow("跳转地址无效");
  expect(request).toHaveBeenCalledTimes(1);
});

it("rejects a download that does not match GitHub's SHA-256", async () => {
  const request: typeof fetch = async () => new Response(Buffer.from("different"));
  await expect(
    downloadInstaller(
      url,
      join(directory, "update.exe"),
      installer,
      AbortSignal.timeout(2000),
      () => {},
      request,
    ),
  ).rejects.toThrow("SHA-256");
});

it("resumes a truncated transfer from the bytes already written", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(bytes.subarray(0, 3)))
    .mockResolvedValueOnce(
      new Response(bytes.subarray(3), {
        status: 206,
        headers: { "content-range": `bytes 3-${bytes.length - 1}/${bytes.length}` },
      }),
    );
  const path = join(directory, "resumed.exe");
  await downloadInstaller(url, path, installer, AbortSignal.timeout(2000), vi.fn(), request);
  expect(new Headers(request.mock.calls[1]?.[1]?.headers).get("range")).toBe("bytes=3-");
  expect(await readFile(path)).toEqual(bytes);
});

it("starts a fresh full transfer when the server ignores Range", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(bytes.subarray(0, 3)))
    .mockResolvedValueOnce(new Response(bytes));
  const path = join(directory, "restarted.exe");
  await downloadInstaller(url, path, installer, AbortSignal.timeout(2000), vi.fn(), request);
  expect(await readFile(path)).toEqual(bytes);
});

it("rejects mismatched range responses before writing more data", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(bytes.subarray(0, 3)))
    .mockResolvedValueOnce(
      new Response(bytes.subarray(4), {
        status: 206,
        headers: { "content-range": `bytes 4-${bytes.length - 1}/${bytes.length}` },
      }),
    );
  const path = join(directory, "incorrect-range.exe");
  await expect(
    downloadInstaller(url, path, installer, AbortSignal.timeout(2000), vi.fn(), request),
  ).rejects.toThrow("断点位置");
  expect(await readFile(path)).toEqual(bytes.subarray(0, 3));
});
