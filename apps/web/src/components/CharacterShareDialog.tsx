import { useEffect, useRef } from "react";
import { useLanguage } from "../lib/i18n.js";

export function CharacterShareDialog({ code, onClose }: { code: string; onClose(): void }) {
  const { t } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    input.current?.focus();
    input.current?.select();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="character-share-title"
      className="poe-card-frame fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-lg overflow-auto text-slate-200 backdrop:bg-black/70"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="poe-card-title justify-between">
        <h2 id="character-share-title">{t("角色分享码")}</h2>
        <button type="button" className="poe-btn" onClick={onClose}>
          {t("关闭")}
        </button>
      </div>
      <div className="space-y-2.5 p-4">
        <p className="text-xs text-slate-300">
          {t("自动复制未成功。按 Ctrl+C 复制已选中的分享码，对方可粘贴到「新建角色」。")}
        </p>
        <textarea
          ref={input}
          className="poe-input block h-28 resize-y font-mono"
          aria-label={t("分享码")}
          readOnly
          value={code}
        />
      </div>
    </dialog>
  );
}
