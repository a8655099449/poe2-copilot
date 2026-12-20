import {
  type DesktopUpdate,
  errResult,
  okResult,
  ReleaseRepositorySchema,
  ReleaseVersionSchema,
  type ToolResult,
  WindowsUpdateInstallerSchema,
  windowsInstallerName,
  windowsTauriUpdateBundleName,
  windowsUpdateBundleName,
} from "@poe2-copilot/contracts";
import { z } from "zod";
import { buildToolError } from "./result.js";

const ReleaseSchema = z.object({
  tag_name: z.string(),
  body: z.string().nullable(),
  draft: z.literal(false),
  prerelease: z.literal(false),
  download_url: z.string().url().optional(),
  release_url: z.string().url().optional(),
  assets: z.array(
    z.object({
      name: z.string(),
      state: z.string(),
      size: z.unknown().optional(),
      digest: z.string().nullish(),
      browser_download_url: z.string().url().optional(),
    }),
  ),
});
const DEFAULT_SELF_HOSTED_UPDATE_URL = "https://poe2-assets.kkjss.top/latest.json";
const CACHE_MS = 5 * 60_000;

export interface UpdateServiceOptions {
  version: string;
  repository: string;
  fetch?: typeof fetch;
  now?: () => number;
}

function isNewer(latest: string, current: string): boolean {
  const installed = current.split(".").map(BigInt);
  for (const [index, segment] of latest.split(".").map(BigInt).entries()) {
    const base = installed[index] ?? 0n;
    if (segment !== base) return segment > base;
  }
  return false;
}

function resolveBundleDownloadUrl(
  bundleName: string,
  assetDownloadUrl: string | undefined,
  installerDownloadUrl: string | undefined,
  installerName: string,
  releasesBase: string,
  encodedTag: string,
): string {
  if (assetDownloadUrl?.startsWith("https://")) return assetDownloadUrl;
  if (
    installerDownloadUrl?.startsWith("https://") &&
    installerDownloadUrl.endsWith(`/${installerName}`)
  ) {
    const prefix = installerDownloadUrl.slice(0, -(installerName.length + 1));
    if (prefix.startsWith("https://")) return `${prefix}/${bundleName}`;
  }
  return `${releasesBase}/download/${encodedTag}/${bundleName}`;
}

export function createUpdateCheck(
  options: UpdateServiceOptions,
): (refresh?: boolean) => Promise<ToolResult<DesktopUpdate>> {
  const currentVersion = ReleaseVersionSchema.parse(options.version);
  const repository = ReleaseRepositorySchema.parse(options.repository);
  const now = options.now ?? Date.now;
  const request = options.fetch ?? fetch;
  let cached: DesktopUpdate | undefined;
  let checkedAt = 0;
  let pending: Promise<ToolResult<DesktopUpdate>> | undefined;

  async function fetchLatest(started: number): Promise<ToolResult<DesktopUpdate>> {
    const githubUrl = `https://api.github.com/repos/${repository}/releases/latest`;
    const envOverride = process.env.POE2_UPDATE_MANIFEST_URL?.trim();
    const primaryUrl =
      envOverride ||
      (repository === "a8655099449/poe2-copilot" ? DEFAULT_SELF_HOSTED_UPDATE_URL : githubUrl);
    const candidates = primaryUrl === githubUrl ? [githubUrl] : [primaryUrl, githubUrl];
    let lastUnpublished: ToolResult<DesktopUpdate> | undefined;
    try {
      for (const candidateUrl of candidates) {
        try {
          const response = await request(candidateUrl, {
            headers: { accept: "application/vnd.github+json" },
            redirect: "error",
            signal: AbortSignal.timeout(5000),
          });
          let data: DesktopUpdate;
          let truncated = false;
          if (response.status === 404) {
            await response.body?.cancel();
            data = { status: "unpublished", currentVersion };
            if (candidateUrl === primaryUrl && candidates.length > 1) {
              lastUnpublished = okResult(data, {
                source: "local_store",
                durationMs: now() - started,
                truncated: false,
              });
              continue;
            }
          } else {
            if (!response.ok) {
              await response.body?.cancel();
              throw new Error("Update manifest lookup failed");
            }
            const release = ReleaseSchema.parse(await response.json());
            const latestVersion = ReleaseVersionSchema.parse(release.tag_name.replace(/^v/, ""));
            if (isNewer(latestVersion, currentVersion)) {
              const name = windowsInstallerName(latestVersion);
              const asset = release.assets.find(
                (item) => item.name === name && item.state === "uploaded",
              );
              if (!asset) throw new Error("Missing Windows installer");
              const installer = WindowsUpdateInstallerSchema.safeParse({
                size: asset.size,
                sha256: asset.digest?.match(/^sha256:([a-f0-9]{64})$/)?.[1],
              });
              const releases = `https://github.com/${repository}/releases`;
              const tag = encodeURIComponent(release.tag_name);
              const body = release.body ?? "";
              const tauriBundleName = windowsTauriUpdateBundleName(latestVersion);
              const legacyBundleName = windowsUpdateBundleName(latestVersion);
              const bundleAsset =
                release.assets.find(
                  (item) => item.name === tauriBundleName && item.state === "uploaded",
                ) ??
                release.assets.find(
                  (item) => item.name === legacyBundleName && item.state === "uploaded",
                );
              const bundle = WindowsUpdateInstallerSchema.safeParse({
                size: bundleAsset?.size,
                sha256: bundleAsset?.digest?.match(/^sha256:([a-f0-9]{64})$/)?.[1],
              });
              truncated = body.length > 4000;
              data = {
                status: "available",
                currentVersion,
                latestVersion,
                releaseUrl: release.release_url?.startsWith("https://")
                  ? release.release_url
                  : `${releases}/tag/${tag}`,
                downloadUrl: release.download_url?.startsWith("https://")
                  ? release.download_url
                  : `${releases}/download/${tag}/${name}`,
                notes: body.slice(0, 4000),
                ...(installer.success ? { installer: installer.data } : {}),
                ...(bundle.success && bundleAsset
                  ? {
                      bundle: {
                        ...bundle.data,
                        url: resolveBundleDownloadUrl(
                          bundleAsset.name,
                          bundleAsset.browser_download_url,
                          release.download_url,
                          name,
                          releases,
                          tag,
                        ),
                      },
                    }
                  : {}),
              };
            } else {
              data = { status: "current", currentVersion, latestVersion };
            }
          }
          cached = data;
          checkedAt = now();
          cachedTruncated = truncated;
          return okResult(data, {
            source: "local_store",
            durationMs: now() - started,
            truncated,
          });
        } catch {
          if (candidateUrl === candidates[candidates.length - 1]) throw new Error("All failed");
        }
      }
      if (lastUnpublished) {
        cached = lastUnpublished.data;
        checkedAt = now();
        cachedTruncated = false;
        return lastUnpublished;
      }
      throw new Error("Update check failed");
    } catch {
      return errResult(
        buildToolError("INTERNAL_ERROR", "暂时无法读取 GitHub 公开发行版本，请稍后重试。"),
        { source: "local_store", durationMs: now() - started },
      );
    }
  }
  let cachedTruncated = false;
  return (refresh = false) => {
    const started = now();
    if (!refresh && cached && started - checkedAt < CACHE_MS) {
      return Promise.resolve(
        okResult(cached, { source: "local_store", durationMs: 0, truncated: cachedTruncated }),
      );
    }
    pending ??= fetchLatest(started).finally(() => {
      pending = undefined;
    });
    return pending;
  };
}
