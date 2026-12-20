import type { DesktopUpdate } from "@poe2-copilot/contracts";
import { openExternalUrl } from "../api/openExternal.js";
import type { useDesktopUpdate } from "../api/useDesktopUpdate.js";
import {
  canInstallInBackground,
  computeDownloadPercent,
  formatUpdateDownloadSpeed,
} from "../lib/desktop-update-flow.js";
import { useLanguage } from "../lib/i18n.js";

export function DesktopUpdateControls({
  update,
  state,
}: {
  update: Extract<DesktopUpdate, { status: "available" }>;
  state: ReturnType<typeof useDesktopUpdate>;
}) {
  const { t } = useLanguage();
  const { installer, native, download, cancelDownload, install } = state;

  if (installer.status === "downloading") {
    const percent = computeDownloadPercent(installer.received, installer.total);
    return (
      <div className="flex min-w-48 flex-1 flex-wrap items-center gap-2">
        <div className="min-w-40 flex-1 space-y-1">
          <div className="flex flex-wrap justify-between gap-x-2 text-xs text-slate-300">
            <span>
              {percent === undefined
                ? t("准备下载 v{0}…", installer.version)
                : t("下载 v{0} · {1}%", installer.version, percent)}
            </span>
            {percent !== undefined && installer.bytesPerSecond > 0 && (
              <span className="tabular-nums text-slate-400">
                {formatUpdateDownloadSpeed(installer.bytesPerSecond)}
              </span>
            )}
          </div>
          <progress
            aria-label={t("更新下载进度")}
            className="block h-2 w-full accent-gold"
            max={100}
            value={percent}
          />
        </div>
        <button type="button" className="poe-btn" onClick={cancelDownload}>
          {t("取消下载")}
        </button>
      </div>
    );
  }

  if (
    installer.status === "verifying" ||
    installer.status === "preparing" ||
    installer.status === "installing"
  ) {
    return (
      <span role="status" className="inline-flex items-center gap-2 text-xs text-gold">
        <span
          aria-hidden="true"
          className="inline-block size-2 animate-pulse rounded-full bg-gold"
        />
        {installer.status === "verifying"
          ? t("正在校验 v{0}…", installer.version)
          : installer.status === "preparing"
            ? t("正在后台安装 v{0}…", installer.version)
            : t("正在重启并打开新版本 v{0}…", installer.version)}
      </span>
    );
  }

  if (installer.status === "ready") {
    const latest = installer.version === update.latestVersion;
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span role="status" className="text-xs text-emerald-300">
          {t("v{0} 已在后台安装完成", installer.version)}
          {!installer.signed ? ` · ${t("SHA-256 已校验")}` : ""}
        </span>
        <button type="button" className="poe-btn-gold" onClick={() => install(installer.version)}>
          {latest ? t("更新并重启") : t("更新并重启至 v{0}", installer.version)}
        </button>
        {!latest && (update.installer || update.bundle) && (
          <button type="button" className="poe-btn" onClick={() => download(update.latestVersion)}>
            {t("下载 v")}
            {update.latestVersion}
          </button>
        )}
      </div>
    );
  }

  if (!canInstallInBackground(update, native)) {
    return (
      <a
        href={update.downloadUrl}
        target="_blank"
        rel="noreferrer"
        className="poe-btn-gold"
        onClick={(event) => {
          event.preventDefault();
          void openExternalUrl(update.downloadUrl);
        }}
      >
        {t("下载安装包")}
      </a>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {installer.status === "error" && (
        <p role="alert" className="basis-full text-xs text-red-300">
          {t(installer.message)}
        </p>
      )}
      <button type="button" className="poe-btn-gold" onClick={() => download(update.latestVersion)}>
        {installer.status === "error" ? t("重试下载") : t("立即下载")}
      </button>
      {installer.status === "error" && (
        <a
          href={update.downloadUrl}
          target="_blank"
          rel="noreferrer"
          className="poe-btn"
          onClick={(event) => {
            event.preventDefault();
            void openExternalUrl(update.downloadUrl);
          }}
        >
          {t("手动下载安装包")}
        </a>
      )}
    </div>
  );
}
