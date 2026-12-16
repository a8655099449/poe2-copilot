import type { AgentActivityEntry, AgentActivitySnapshot } from "@poe2-copilot/contracts";
import { useRef, useState } from "react";
import { useLanguage } from "../lib/i18n.js";

const activityLabels: Record<AgentActivityEntry["kind"], { text: string; color: string }> = {
  plan: { text: "分析计划", color: "text-gold" },
  progress: { text: "分析进度", color: "text-magic" },
  tool: { text: "工具动作", color: "text-slate-300" },
  result: { text: "任务结果", color: "text-good" },
  error: { text: "任务失败", color: "text-red-300" },
};

export function AgentActivityDialog({
  activity,
  connected,
}: {
  activity: AgentActivitySnapshot | null;
  connected: boolean;
}) {
  const { t, language } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const [taskId, setTaskId] = useState("");
  const entries = activity?.entries.toReversed() ?? [];
  const tasks = new Map<string, string>();
  for (const entry of entries) {
    if (!tasks.has(entry.taskId)) tasks.set(entry.taskId, entry.task);
  }
  const selected = tasks.has(taskId) ? taskId : "";
  const visible = selected ? entries.filter((entry) => entry.taskId === selected) : entries;

  return (
    <>
      <button
        type="button"
        aria-label={t("AI 活动")}
        title={t("AI 活动")}
        aria-haspopup="dialog"
        className="workspace-sidebar-action"
        onClick={() => dialog.current?.showModal()}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M6 12h3l2-4 2 8 2-4h3" />
        </svg>
      </button>

      <dialog
        ref={dialog}
        aria-labelledby="agent-activity-title"
        className="poe-card-frame m-auto w-[calc(100%-1.5rem)] max-w-2xl overflow-hidden bg-abyss text-slate-200 shadow-2xl backdrop:bg-black/70"
      >
        <div className="flex max-h-[min(40rem,80dvh)] min-h-[min(19rem,80dvh)] flex-col">
          <header className="poe-card-title justify-between">
            <h2 id="agent-activity-title">{t("AI 活动")}</h2>
            <button type="button" className="poe-btn" onClick={() => dialog.current?.close()}>
              {t("关闭")}
            </button>
          </header>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gold-dim/20 px-4 py-2.5 text-xs">
            <span role="status" className={connected ? "text-good" : "text-slate-400"}>
              {connected ? t("实时接收") : t("连接已断开")}
            </span>
            {tasks.size > 1 && (
              <select
                aria-label={t("按任务筛选")}
                className="poe-input w-auto max-w-full"
                value={selected}
                onChange={(event) => setTaskId(event.target.value)}
              >
                <option value="">{t("所有任务")}</option>
                {[...tasks].map(([id, task]) => (
                  <option key={id} value={id}>
                    {task}
                  </option>
                ))}
              </select>
            )}
          </div>
          {visible.length > 0 ? (
            <div className="min-h-0 flex-1 overflow-auto overscroll-contain" aria-live="polite">
              <ol className="divide-y divide-gold-dim/15 px-4">
                {visible.map((entry) => {
                  const { text, color } = activityLabels[entry.kind];
                  const date = new Date(entry.at);
                  return (
                    <li key={entry.id} className="space-y-1.5 py-3">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-xs">
                        <span className={`font-medium ${color}`}>{t(text)}</span>
                        <span className="min-w-0 break-all text-slate-300">{entry.task}</span>
                        <span className="min-w-0 break-all text-slate-400">{entry.clientName}</span>
                        <time
                          dateTime={entry.at}
                          title={date.toLocaleString(language)}
                          className="ml-auto shrink-0 text-slate-400 tabular-nums"
                        >
                          {date.toLocaleTimeString(language)}
                        </time>
                      </div>
                      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                        {entry.message}
                      </p>
                    </li>
                  );
                })}
              </ol>
            </div>
          ) : (
            <div className="grid flex-1 content-center gap-2 p-6 text-center">
              <p className="text-sm text-slate-300">
                {connected && activity === null ? t("正在加载活动记录…") : t("暂无 AI 活动")}
              </p>
              <p className="text-xs text-slate-400">
                {connected
                  ? t("MCP 工具调用和外部 AI 上报的计划、进度会显示在这里。")
                  : t("等待本地服务重新连接。")}
              </p>
            </div>
          )}
          {activity?.truncated && (
            <p className="border-t border-gold-dim/20 px-4 py-2 text-xs text-slate-400">
              {t("仅保留最近")} {entries.length} {t("条活动")}
            </p>
          )}
        </div>
      </dialog>
    </>
  );
}
