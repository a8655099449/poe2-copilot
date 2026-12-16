import type { DesktopUpdate } from "@poe2-copilot/contracts";
import { useEffect, useRef } from "react";
import type { useDesktopUpdate } from "../api/useDesktopUpdate.js";
import { useLanguage } from "../lib/i18n.js";
import { DesktopUpdateControls } from "./DesktopUpdateControls.js";
import { ReleaseNotes } from "./ReleaseNotes.js";

export function DesktopUpdateDialog({
  update,
  state,
  onDismiss,
}: {
  update: Extract<DesktopUpdate, { status: "available" }> | null;
  state: ReturnType<typeof useDesktopUpdate>;
  onDismiss(): void;
}) {
  const { t } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const downloading =
    state.installer.status === "downloading" ||
    state.installer.status === "verifying" ||
    state.installer.status === "preparing";
  const updateStarted =
    "version" in state.installer && state.installer.version === update?.latestVersion;
  useEffect(() => {
    const element = dialog.current;
    if (update && !element?.open) element?.showModal();
    else if (!update && element?.open) element.close();
  }, [update]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="desktop-update-title"
      aria-describedby="desktop-update-version"
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
      className="poe-card-frame fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-1.5rem)] max-w-xl overflow-hidden text-slate-200 shadow-2xl backdrop:bg-black/70 open:flex open:flex-col"
    >
      {update && (
        <>
          <div className="poe-card-title shrink-0 justify-between">
            <h2 id="desktop-update-title">{t("发现新版本")}</h2>
            <button
              type="button"
              className="poe-btn"
              aria-label={t("关闭更新提示")}
              onClick={onDismiss}
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <div className="min-h-0 overflow-y-auto px-4 py-4 sm:px-5">
            <p className="text-base font-semibold text-gold">v{update.latestVersion}</p>
            <p id="desktop-update-version" className="mt-1 text-xs text-slate-400">
              {t("当前版本 v")}
              {update.currentVersion}
            </p>
            <section
              aria-labelledby="desktop-update-notes"
              className="mt-4 border-t border-gold-dim/30 pt-3"
            >
              <h3 id="desktop-update-notes" className="mb-2 text-xs font-semibold text-gold">
                {t("更新内容")}
              </h3>
              <ReleaseNotes notes={update.notes} releaseUrl={update.releaseUrl} />
            </section>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-gold-dim/30 px-4 py-3">
            {!updateStarted && (
              <button
                type="button"
                className="poe-btn mr-auto"
                onClick={() => state.skipVersion(update.latestVersion)}
              >
                {t("跳过此版本")}
              </button>
            )}
            <button type="button" className="poe-btn" onClick={onDismiss}>
              {state.installer.status === "preparing"
                ? t("后台准备")
                : downloading
                  ? t("后台下载")
                  : t("稍后")}
            </button>
            <DesktopUpdateControls update={update} state={state} />
          </div>
        </>
      )}
    </dialog>
  );
}
