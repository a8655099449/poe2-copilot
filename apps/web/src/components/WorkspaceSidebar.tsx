import type { AgentActivitySnapshot } from "@poe2-copilot/contracts";
import { useLanguage } from "../lib/i18n.js";
import { AgentActivityDialog } from "./AgentActivityDialog.js";

export function WorkspaceSidebar({
  onHome,
  onCharacters,
  onBackpack,
  onSettings,
  homeActive,
  charactersActive,
  settingsOpen,
  backpackOpen,
  updateAvailable,
  updateReadyVersion,
  onRestartUpdate,
  activity,
  connected,
}: {
  onHome: () => void;
  onCharacters: () => void;
  onBackpack: () => void;
  onSettings: () => void;
  homeActive: boolean;
  charactersActive: boolean;
  settingsOpen: boolean;
  backpackOpen: boolean;
  updateAvailable: boolean;
  updateReadyVersion: string | null;
  onRestartUpdate: (version: string) => void;
  activity: AgentActivitySnapshot | null;
  connected: boolean;
}) {
  const { t } = useLanguage();
  return (
    <nav
      aria-label={t("工作台导航")}
      className="poe-card-frame poe-card-frame-compact workspace-sidebar fixed inset-y-0 left-0 z-40 w-(--sidebar-width)"
    >
      <div className="workspace-sidebar-brand">
        <img src="/app-logo.png" alt="PoE2 Copilot" className="size-9 object-contain" />
      </div>
      <button
        type="button"
        aria-label={t("首页")}
        title={t("首页")}
        aria-current={homeActive ? "page" : undefined}
        className="workspace-sidebar-action"
        onClick={onHome}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-[21px]"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m3 10 9-7 9 7M5 9v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 21v-7h4v7" />
        </svg>
      </button>
      <button
        type="button"
        aria-label={t("角色选择")}
        title={t("角色选择")}
        aria-current={charactersActive ? "page" : undefined}
        className="workspace-sidebar-action"
        onClick={onCharacters}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-[21px]"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="9" cy="7" r="3" />
          <path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2H3m13-16a3 3 0 0 1 0 6m2 4a4 4 0 0 1 3 4v2" />
        </svg>
      </button>
      <button
        type="button"
        aria-label={t("背包")}
        aria-haspopup="dialog"
        aria-expanded={backpackOpen}
        title={t("背包")}
        className="workspace-sidebar-action"
        onClick={onBackpack}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-[21px]"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M8 6V5a4 4 0 0 1 8 0v1M7 6h10a3 3 0 0 1 3 3v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9a3 3 0 0 1 3-3Z" />
          <path d="M8 14h8v4H8zm0-4h8" />
        </svg>
      </button>
      <AgentActivityDialog activity={activity} connected={connected} />
      <div className="workspace-sidebar-settings">
        {updateReadyVersion && (
          <button
            type="button"
            aria-label={t("更新并重启")}
            title={t("更新并重启至 v{0}", updateReadyVersion)}
            className="poe-btn-gold min-h-11 w-full px-0 text-center text-[10px] leading-tight"
            onClick={() => onRestartUpdate(updateReadyVersion)}
          >
            <span>
              {t("更新")}
              <br />
              {t("并重启")}
            </span>
          </button>
        )}
        <button
          type="button"
          aria-label={t("设置")}
          aria-haspopup="dialog"
          aria-expanded={settingsOpen}
          title={updateAvailable ? t("设置 · 有新版本") : t("设置")}
          className="workspace-sidebar-action"
          onClick={onSettings}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="size-[21px]"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m10 3-.6 2.5-1.6.9-2.5-.7-2 3.5 1.8 1.8v1.9l-1.8 1.8 2 3.5 2.5-.7 1.6.9.6 2.6h4l.6-2.6 1.6-.9 2.5.7 2-3.5-1.8-1.8V11l1.8-1.8-2-3.5-2.5.7-1.6-.9L14 3Z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          {updateAvailable && <span className="workspace-sidebar-update" aria-hidden="true" />}
        </button>
      </div>
    </nav>
  );
}
