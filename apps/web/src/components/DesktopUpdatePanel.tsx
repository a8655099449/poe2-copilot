import { openExternalUrl } from "../api/openExternal.js";
import type { useDesktopUpdate } from "../api/useDesktopUpdate.js";
import { useLanguage } from "../lib/i18n.js";
import { DesktopUpdateControls } from "./DesktopUpdateControls.js";
import { ReleaseNotes } from "./ReleaseNotes.js";

export function DesktopUpdatePanel({
  version,
  state,
}: {
  version?: string | undefined;
  state: ReturnType<typeof useDesktopUpdate>;
}) {
  const { t } = useLanguage();
  const { update, checking, error, check, skippedVersions } = state;
  const isSkipped =
    update?.status === "available" && skippedVersions.includes(update.latestVersion);
  const message = !version
    ? "当前运行方式未接入应用更新。"
    : (error ??
      (update?.status === "available"
        ? isSkipped
          ? t("发现新版本 v{0}（已跳过自动弹窗）", update.latestVersion)
          : t("发现新版本 v{0}", update.latestVersion)
        : update?.status === "current"
          ? "当前已是最新版本"
          : update?.status === "unpublished"
            ? "暂无可用的公开发行版本"
            : null));
  return (
    <section className="poe-card-frame poe-card-frame-compact space-y-2.5 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <h3 className="text-xs font-semibold text-gold">{t("应用更新")}</h3>
          {version && <span className="text-xs text-slate-400">v{version}</span>}
        </div>
        <button
          type="button"
          className="poe-btn"
          disabled={checking || !version}
          onClick={() => void check()}
        >
          {checking ? t("检查中…") : t("检查更新")}
        </button>
      </div>
      {message && (
        <p className="text-xs text-slate-300" role="status">
          {t(message)}
        </p>
      )}
      {update?.status === "available" && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <DesktopUpdateControls update={update} state={state} />
            {!isSkipped && state.installer.status === "idle" && (
              <button
                type="button"
                className="poe-btn"
                onClick={() => state.skipVersion(update.latestVersion)}
              >
                {t("跳过此版本")}
              </button>
            )}
            <a
              href={update.releaseUrl}
              target="_blank"
              rel="noreferrer"
              className="poe-btn"
              onClick={(event) => {
                event.preventDefault();
                void openExternalUrl(update.releaseUrl);
              }}
            >
              {t("查看发行页")}
            </a>
          </div>
          {update.notes.trim() && (
            <details className="group border-t border-gold-dim/25 pt-2">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-0.5 text-xs font-medium text-gold hover:text-gold/80">
                {t("版本更新日志")}
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  className="size-3.5 transition-transform group-open:rotate-180"
                >
                  <path
                    d="m4 6 4 4 4-4"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </summary>
              <div className="mt-2 border-l border-gold-dim/40 pl-2.5">
                <ReleaseNotes notes={update.notes} releaseUrl={update.releaseUrl} />
              </div>
            </details>
          )}
        </>
      )}
    </section>
  );
}
