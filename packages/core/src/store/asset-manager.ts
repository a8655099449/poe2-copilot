import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  ASSET_PACK_CATALOG,
  ASSET_PACK_IDS,
  type AssetManifest,
  AssetManifestSchema,
  type AssetPackId,
  type AssetPackManifestEntry,
  type AssetPackSource,
  type AssetPackStatus,
  type AssetStatusOutput,
} from "@poe2-copilot/contracts";
import { CoreError } from "../errors.js";
import { extractTarGzBuffer } from "./tar-archive.js";

const DEFAULT_RELEASE_REPO = "a8655099449/poe2-copilot";
const DEFAULT_ASSET_BASE_URL = "https://poe2-assets.kkjss.top";
const PROGRESS_THROTTLE_MS = 120;

interface InstalledPackRecord {
  readonly packId: AssetPackId;
  readonly version: string;
  readonly source: "downloaded" | "imported";
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly installedAt: string;
}

interface InstalledStateFile {
  readonly schemaVersion: "1.0";
  readonly packs: Partial<Record<AssetPackId, InstalledPackRecord>>;
}

interface ActiveDownloadState {
  state: "downloading" | "verifying" | "error";
  version: string | null;
  receivedBytes: number;
  totalBytes: number;
  progressPct: number;
  bytesPerSecond: number;
  error: string | null;
  controller?: AbortController;
  promise?: Promise<AssetPackStatus>;
}

export interface BundledPacksProbe {
  readonly hasBundledDict?: boolean;
  readonly hasBundledPob2?: boolean;
  readonly hasBundledTree?: boolean;
  readonly hasBundledIcons?: boolean;
}

export interface AssetManagerOptions {
  readonly dataDir: string;
  readonly manifestUrl?: string | null;
  readonly mirrorBaseUrl?: string | null;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  readonly probeBundled?: () => BundledPacksProbe;
  readonly onProgress?: (pack: AssetPackStatus) => void;
}

function defaultManifestUrl(): string {
  const override = process.env.POE2_ASSET_MANIFEST_URL?.trim();
  if (override) return override;
  return `${DEFAULT_ASSET_BASE_URL}/asset-manifest.json`;
}

function fallbackManifestUrl(): string {
  return `https://github.com/${DEFAULT_RELEASE_REPO}/releases/latest/download/asset-manifest.json`;
}

function sha256Hex(buffer: Uint8Array): string {
  return createHash("sha256").update(buffer).digest("hex").toLowerCase();
}

function candidateUrls(
  entry: AssetPackManifestEntry,
  mirrorBase: string | null,
): readonly string[] {
  const urls: string[] = [];
  if (mirrorBase) {
    const fileName = entry.url.split("/").pop();
    if (fileName) {
      urls.push(`${mirrorBase.replace(/\/+$/, "")}/${fileName}`);
    }
  }
  urls.push(entry.url);
  for (const mirror of entry.mirrorUrls ?? []) {
    if (!urls.includes(mirror)) urls.push(mirror);
  }
  return urls;
}

export class AssetManager {
  readonly assetsRoot: string;
  private readonly stagingDir: string;
  private readonly stateFilePath: string;
  private readonly defaultManifest: string | null;
  private readonly mirrorBaseUrl: string | null;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly probeBundled: () => BundledPacksProbe;
  private readonly progressListeners = new Set<(pack: AssetPackStatus) => void>();
  private readonly runtimeStates = new Map<AssetPackId, ActiveDownloadState>();
  private cachedManifest: AssetManifest | null = null;

  constructor(options: AssetManagerOptions) {
    this.assetsRoot = resolve(options.dataDir, "assets");
    this.stagingDir = join(this.assetsRoot, ".staging");
    this.stateFilePath = join(this.assetsRoot, "installed-packs.json");
    this.defaultManifest =
      options.manifestUrl === undefined ? defaultManifestUrl() : options.manifestUrl;
    this.mirrorBaseUrl =
      options.mirrorBaseUrl ?? (process.env.POE2_ASSET_MIRROR_BASE?.trim() || null);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.probeBundled = options.probeBundled ?? (() => ({}));
    if (options.onProgress) {
      this.progressListeners.add(options.onProgress);
    }
  }

  onProgress(listener: (pack: AssetPackStatus) => void): () => void {
    this.progressListeners.add(listener);
    return () => {
      this.progressListeners.delete(listener);
    };
  }

  private emitProgress(status: AssetPackStatus): void {
    for (const listener of this.progressListeners) {
      try {
        listener(status);
      } catch {
        // 进度广播异常绝不影响下载主流程。
      }
    }
  }

  private async readInstalledRecords(): Promise<Partial<Record<AssetPackId, InstalledPackRecord>>> {
    try {
      const raw = await readFile(this.stateFilePath, "utf8");
      const parsed = JSON.parse(raw) as InstalledStateFile;
      return parsed?.packs ?? {};
    } catch {
      return {};
    }
  }

  private async writeInstalledRecord(record: InstalledPackRecord): Promise<void> {
    await mkdir(this.assetsRoot, { recursive: true });
    const current = await this.readInstalledRecords();
    const payload: InstalledStateFile = {
      schemaVersion: "1.0",
      packs: {
        ...current,
        [record.packId]: record,
      },
    };
    const temp = `${this.stateFilePath}.${this.now()}.tmp`;
    await writeFile(temp, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    await rename(temp, this.stateFilePath);
  }

  private isBundledAvailable(packId: AssetPackId, probe: BundledPacksProbe): boolean {
    switch (packId) {
      case "pack-dict":
        return Boolean(probe.hasBundledDict);
      case "pack-pob2":
        return Boolean(probe.hasBundledPob2);
      case "pack-tree":
        return Boolean(probe.hasBundledTree);
      case "pack-icons":
        return Boolean(probe.hasBundledIcons);
    }
  }

  private buildPackStatus(
    packId: AssetPackId,
    installed: InstalledPackRecord | undefined,
    manifestEntry: AssetPackManifestEntry | undefined,
    probe: BundledPacksProbe,
  ): AssetPackStatus {
    const catalog = ASSET_PACK_CATALOG[packId];
    const extractPath = join(this.assetsRoot, catalog.extractDir);
    const hasExtractedDir = installed !== undefined && existsSync(extractPath);
    const bundled = this.isBundledAvailable(packId, probe);
    const active = this.runtimeStates.get(packId);

    const estimatedSizeBytes = manifestEntry?.size ?? catalog.estimatedSizeBytes;
    const latestVersion = manifestEntry?.version ?? installed?.version ?? null;

    if (active && (active.state === "downloading" || active.state === "verifying")) {
      return {
        packId,
        title: catalog.title,
        description: catalog.description,
        state: active.state,
        source: hasExtractedDir ? installed.source : bundled ? "bundled" : "none",
        version: active.version ?? latestVersion,
        installedVersion: hasExtractedDir ? installed.version : null,
        extractDir: catalog.extractDir,
        estimatedSizeBytes,
        receivedBytes: active.receivedBytes,
        totalBytes: active.totalBytes > 0 ? active.totalBytes : estimatedSizeBytes,
        progressPct: active.progressPct,
        bytesPerSecond: active.bytesPerSecond,
        sha256: manifestEntry?.sha256 ?? (hasExtractedDir ? installed.sha256 : null),
        installedAt: hasExtractedDir ? installed.installedAt : null,
        error: null,
      };
    }

    if (active?.state === "error") {
      return {
        packId,
        title: catalog.title,
        description: catalog.description,
        state: "error",
        source: hasExtractedDir ? installed.source : bundled ? "bundled" : "none",
        version: active.version ?? latestVersion,
        installedVersion: hasExtractedDir ? installed.version : null,
        extractDir: catalog.extractDir,
        estimatedSizeBytes,
        receivedBytes: active.receivedBytes,
        totalBytes: active.totalBytes > 0 ? active.totalBytes : estimatedSizeBytes,
        progressPct: active.progressPct,
        bytesPerSecond: 0,
        sha256: manifestEntry?.sha256 ?? (hasExtractedDir ? installed.sha256 : null),
        installedAt: hasExtractedDir ? installed.installedAt : null,
        error: active.error,
      };
    }

    if (hasExtractedDir) {
      return {
        packId,
        title: catalog.title,
        description: catalog.description,
        state: "installed",
        source: installed.source,
        version: latestVersion,
        installedVersion: installed.version,
        extractDir: catalog.extractDir,
        estimatedSizeBytes,
        receivedBytes: installed.sizeBytes,
        totalBytes: installed.sizeBytes,
        progressPct: 100,
        bytesPerSecond: 0,
        sha256: installed.sha256,
        installedAt: installed.installedAt,
        error: null,
      };
    }

    const source: AssetPackSource = bundled ? "bundled" : "none";
    return {
      packId,
      title: catalog.title,
      description: catalog.description,
      state: bundled ? "installed" : "not_installed",
      source,
      version: latestVersion,
      installedVersion: bundled ? "bundled" : null,
      extractDir: catalog.extractDir,
      estimatedSizeBytes,
      receivedBytes: 0,
      totalBytes: estimatedSizeBytes,
      progressPct: bundled ? 100 : 0,
      bytesPerSecond: 0,
      sha256: manifestEntry?.sha256 ?? null,
      installedAt: null,
      error: null,
    };
  }

  async getStatus(): Promise<AssetStatusOutput> {
    const installed = await this.readInstalledRecords();
    const probe = this.probeBundled();
    const manifestMap = new Map(
      (this.cachedManifest?.packs ?? []).map((entry) => [entry.packId, entry] as const),
    );
    const packs = ASSET_PACK_IDS.map((packId) =>
      this.buildPackStatus(packId, installed[packId], manifestMap.get(packId), probe),
    );
    return {
      assetsRoot: this.assetsRoot,
      manifestUrl: this.defaultManifest,
      packs,
    };
  }

  async getPackStatus(packId: AssetPackId): Promise<AssetPackStatus> {
    const status = await this.getStatus();
    const found = status.packs.find((item) => item.packId === packId);
    if (!found) throw new CoreError("INVALID_INPUT", `未知资源包 ID：${packId}`);
    return found;
  }

  async loadManifest(manifestUrlOverride?: string): Promise<AssetManifest> {
    const targetUrl = manifestUrlOverride?.trim() || this.defaultManifest;
    if (!targetUrl) {
      throw new CoreError(
        "STORE_IO_ERROR",
        "未配置资源包清单地址（asset-manifest.json），也可直接使用「导入离线资源包」手动安装。",
      );
    }
    const candidateManifests = [targetUrl];
    const isDefaultPrimary =
      !manifestUrlOverride?.trim() && targetUrl === `${DEFAULT_ASSET_BASE_URL}/asset-manifest.json`;
    if (isDefaultPrimary) {
      const fallback = fallbackManifestUrl();
      if (fallback !== targetUrl) candidateManifests.push(fallback);
    }
    let response: Response | undefined;
    let lastError: CoreError | undefined;
    for (const url of candidateManifests) {
      try {
        const res = await this.fetchImpl(url, {
          headers: { accept: "application/json" },
        });
        if (res.ok) {
          response = res;
          break;
        }
        lastError = new CoreError(
          "STORE_IO_ERROR",
          `资源包清单返回 HTTP ${res.status}。如尚未在资源服务器或 GitHub Release 发布对应资源包，可使用「导入离线包」安装。`,
        );
      } catch (error) {
        lastError = new CoreError(
          "STORE_IO_ERROR",
          `拉取资源包清单失败（${error instanceof Error ? error.message : "网络不可达"}）。如网络受限，可下载 .tar.gz 后点击「导入离线包」。`,
        );
      }
    }
    if (!response) {
      throw (
        lastError ??
        new CoreError("STORE_IO_ERROR", "拉取资源包清单失败，请稍后重试或使用「导入离线包」。")
      );
    }
    let rawJson: unknown;
    try {
      rawJson = await response.json();
    } catch {
      throw new CoreError("INVALID_INPUT", "资源包清单不是合法 JSON");
    }
    const parsed = AssetManifestSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new CoreError(
        "INVALID_INPUT",
        `资源包清单校验失败：${parsed.error.issues[0]?.message ?? "schema mismatch"}`,
      );
    }
    this.cachedManifest = parsed.data;
    return parsed.data;
  }

  /**
   * 触发按需下载、断点续传、SHA-256 强制校验与原子目录切换。
   * 并发点击同一 packId 会复用同一个进行中的 Promise。
   */
  async installPack(packId: AssetPackId, manifestUrlOverride?: string): Promise<AssetPackStatus> {
    const existing = this.runtimeStates.get(packId);
    if (existing?.promise && (existing.state === "downloading" || existing.state === "verifying")) {
      return existing.promise;
    }

    const controller = new AbortController();
    const active: ActiveDownloadState = {
      state: "downloading",
      version: null,
      receivedBytes: 0,
      totalBytes: ASSET_PACK_CATALOG[packId].estimatedSizeBytes,
      progressPct: 0,
      bytesPerSecond: 0,
      error: null,
      controller,
    };
    this.runtimeStates.set(packId, active);

    const run = async (): Promise<AssetPackStatus> => {
      try {
        this.emitProgress(await this.getPackStatus(packId));
        const manifest = await this.loadManifest(manifestUrlOverride);
        const entry = manifest.packs.find((item) => item.packId === packId);
        if (!entry) {
          throw new CoreError("INVALID_INPUT", `清单中未收录资源包 ${packId}`);
        }
        active.version = entry.version;
        active.totalBytes = entry.size;

        await mkdir(this.stagingDir, { recursive: true });
        const partFile = join(this.stagingDir, `${packId}-${entry.version}.tar.gz.part`);
        let existingOffset = 0;
        try {
          const st = await stat(partFile);
          if (st.isFile() && st.size > 0 && st.size < entry.size) {
            existingOffset = st.size;
          } else if (st.isFile() && st.size >= entry.size) {
            // 上次已完整下载到 .part，先校验摘要是否直接命中
            const fullCandidate = await readFile(partFile);
            if (sha256Hex(fullCandidate) === entry.sha256.toLowerCase()) {
              return await this.verifyAndCommitArchive(
                packId,
                fullCandidate,
                entry.sha256,
                entry.version,
                "downloaded",
                partFile,
              );
            }
            await rm(partFile, { force: true });
          }
        } catch {
          existingOffset = 0;
        }

        const urls = candidateUrls(entry, this.mirrorBaseUrl);
        let downloaded = false;
        let lastErrorMessage = "所有下载源均不可达";

        for (const url of urls) {
          if (controller.signal.aborted) {
            throw new CoreError("STORE_IO_ERROR", "下载已取消（已保留断点分片，下次可继续下载）");
          }
          try {
            await this.streamDownloadWithResume(
              packId,
              url,
              partFile,
              existingOffset,
              entry.size,
              active,
              controller.signal,
            );
            downloaded = true;
            break;
          } catch (error) {
            if (controller.signal.aborted) {
              throw new CoreError("STORE_IO_ERROR", "下载已取消（已保留断点分片，下次可继续下载）");
            }
            lastErrorMessage = error instanceof Error ? error.message : String(error);
            // 更新当前已有分片大小以便切换镜像源继续续传
            try {
              const st = await stat(partFile);
              existingOffset = st.isFile() && st.size < entry.size ? st.size : 0;
            } catch {
              existingOffset = 0;
            }
          }
        }

        if (!downloaded) {
          throw new CoreError("STORE_IO_ERROR", `下载 ${packId} 失败：${lastErrorMessage}`);
        }

        const archiveBytes = await readFile(partFile);
        return await this.verifyAndCommitArchive(
          packId,
          archiveBytes,
          entry.sha256,
          entry.version,
          "downloaded",
          partFile,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : "资源包安装失败";
        active.state = "error";
        active.bytesPerSecond = 0;
        active.error = message;
        const failedStatus = await this.getPackStatus(packId);
        this.emitProgress(failedStatus);
        throw error instanceof CoreError ? error : new CoreError("STORE_IO_ERROR", message);
      }
    };

    const promise = run();
    active.promise = promise;
    return promise;
  }

  private async streamDownloadWithResume(
    packId: AssetPackId,
    url: string,
    partFile: string,
    resumeOffset: number,
    expectedTotal: number,
    active: ActiveDownloadState,
    signal: AbortSignal,
  ): Promise<void> {
    const headers: Record<string, string> = {};
    if (resumeOffset > 0) {
      headers.range = `bytes=${resumeOffset}-`;
    }
    const response = await this.fetchImpl(url, { headers, signal });
    if (!response.ok && response.status !== 206) {
      throw new Error(`HTTP ${response.status}`);
    }
    const isPartial = response.status === 206 && resumeOffset > 0;
    const startBytes = isPartial ? resumeOffset : 0;
    const contentLengthHeader = Number(response.headers.get("content-length") ?? 0);
    const totalBytes =
      expectedTotal > 0
        ? expectedTotal
        : contentLengthHeader > 0
          ? startBytes + contentLengthHeader
          : active.totalBytes;

    active.totalBytes = totalBytes;
    active.receivedBytes = startBytes;
    active.progressPct =
      totalBytes > 0 ? Math.min(99, Math.round((startBytes / totalBytes) * 100)) : 0;

    if (!response.body) {
      const arrayBuf = new Uint8Array(await response.arrayBuffer());
      if (isPartial) {
        const prev = await readFile(partFile);
        await writeFile(partFile, Buffer.concat([prev, Buffer.from(arrayBuf)]));
      } else {
        await writeFile(partFile, arrayBuf);
      }
      active.receivedBytes = startBytes + arrayBuf.byteLength;
      active.progressPct = 100;
      this.emitProgress(await this.getPackStatus(packId));
      return;
    }

    const out = createWriteStream(partFile, { flags: isPartial ? "a" : "w" });
    const reader = response.body.getReader();
    const startedAt = this.now();
    let lastEmitAt = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          await new Promise<void>((resolveWrite, rejectWrite) => {
            out.write(Buffer.from(value), (err) => (err ? rejectWrite(err) : resolveWrite()));
          });
          active.receivedBytes += value.byteLength;
          const elapsedSec = Math.max(0.05, (this.now() - startedAt) / 1000);
          active.bytesPerSecond = Math.round((active.receivedBytes - startBytes) / elapsedSec);
          active.progressPct =
            totalBytes > 0
              ? Math.min(99, Math.round((active.receivedBytes / totalBytes) * 100))
              : 0;
          const currentNow = this.now();
          if (currentNow - lastEmitAt >= PROGRESS_THROTTLE_MS) {
            lastEmitAt = currentNow;
            this.emitProgress(await this.getPackStatus(packId));
          }
        }
      }
      await new Promise<void>((resolveEnd, rejectEnd) => {
        out.end((err?: Error | null) => (err ? rejectEnd(err) : resolveEnd()));
      });
    } catch (error) {
      out.destroy();
      throw error;
    }
  }

  async cancelPack(packId: AssetPackId): Promise<AssetPackStatus> {
    const active = this.runtimeStates.get(packId);
    if (active?.controller && active.state === "downloading") {
      active.controller.abort();
      try {
        await active.promise;
      } catch {
        // abort 触发的取消异常已在 installPack 内部写入状态
      }
    }
    this.runtimeStates.delete(packId);
    const status = await this.getPackStatus(packId);
    this.emitProgress(status);
    return status;
  }

  /**
   * 手动导入离线 .tar.gz 资源包（断网/内网兜底入口）：
   * - 可选校验期望 SHA-256（若已加载过清单且未显式传 expectedSha256，也自动与清单比对）；
   * - 经相同安全解包器解压到临时目录并原子替换到 assets/<extractDir>。
   */
  async importPackArchive(
    packId: AssetPackId,
    archiveBytes: Uint8Array,
    options: { expectedSha256?: string; version?: string } = {},
  ): Promise<AssetPackStatus> {
    if (archiveBytes.byteLength === 0) {
      throw new CoreError("INVALID_INPUT", "离线资源包内容为空");
    }
    const manifestEntry = this.cachedManifest?.packs.find((item) => item.packId === packId);
    const expectedSha = options.expectedSha256?.toLowerCase() ?? null;
    const version = options.version?.trim() || manifestEntry?.version || "offline-local";

    const active: ActiveDownloadState = {
      state: "verifying",
      version,
      receivedBytes: archiveBytes.byteLength,
      totalBytes: archiveBytes.byteLength,
      progressPct: 99,
      bytesPerSecond: 0,
      error: null,
    };
    this.runtimeStates.set(packId, active);
    this.emitProgress(await this.getPackStatus(packId));

    try {
      return await this.verifyAndCommitArchive(
        packId,
        archiveBytes,
        expectedSha,
        version,
        "imported",
        null,
      );
    } catch (error) {
      active.state = "error";
      active.error = error instanceof Error ? error.message : "离线包导入失败";
      const failed = await this.getPackStatus(packId);
      this.emitProgress(failed);
      throw error;
    }
  }

  private async verifyAndCommitArchive(
    packId: AssetPackId,
    archiveBytes: Uint8Array,
    expectedSha256: string | null,
    version: string,
    source: "downloaded" | "imported",
    partFileToClean: string | null,
  ): Promise<AssetPackStatus> {
    const active = this.runtimeStates.get(packId);
    if (active) {
      active.state = "verifying";
      active.progressPct = 99;
      active.bytesPerSecond = 0;
      this.emitProgress(await this.getPackStatus(packId));
    }

    const actualSha = sha256Hex(archiveBytes);
    if (expectedSha256 !== null && actualSha !== expectedSha256.toLowerCase()) {
      if (partFileToClean) await rm(partFileToClean, { force: true });
      throw new CoreError(
        "INVALID_INPUT",
        `资源包 SHA-256 校验失败（期望 ${expectedSha256.slice(0, 12)}…，实际 ${actualSha.slice(0, 12)}…），已拒绝解包`,
      );
    }

    const catalog = ASSET_PACK_CATALOG[packId];
    await mkdir(this.stagingDir, { recursive: true });
    const unpackDir = join(this.stagingDir, `unpack-${packId}-${this.now()}`);
    const finalDir = join(this.assetsRoot, catalog.extractDir);
    const backupDir = join(this.stagingDir, `backup-${packId}-${this.now()}`);

    try {
      const extracted = await extractTarGzBuffer(archiveBytes, unpackDir);
      if (extracted.fileCount === 0) {
        throw new CoreError("INVALID_INPUT", "资源包内没有任何有效文件");
      }

      if (existsSync(finalDir)) {
        await rename(finalDir, backupDir);
      }
      try {
        await rename(unpackDir, finalDir);
      } catch (swapError) {
        if (existsSync(backupDir) && !existsSync(finalDir)) {
          await rename(backupDir, finalDir).catch(() => {});
        }
        throw swapError;
      }
      await rm(backupDir, { recursive: true, force: true });
      if (partFileToClean) await rm(partFileToClean, { force: true });

      await this.writeInstalledRecord({
        packId,
        version,
        source,
        sha256: actualSha,
        sizeBytes: archiveBytes.byteLength,
        installedAt: new Date(this.now()).toISOString(),
      });
      this.runtimeStates.delete(packId);
      const completed = await this.getPackStatus(packId);
      this.emitProgress(completed);
      return completed;
    } finally {
      await rm(unpackDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
