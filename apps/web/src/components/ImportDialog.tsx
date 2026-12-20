import type { BuildImportOutput } from "@poe2-copilot/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, errorText } from "../api/client.js";
import { detectBuildImport, IMPORT_SOURCE_LABELS } from "../lib/build-import.js";
import { useLanguage } from "../lib/i18n.js";
import { saveWeGameShareSource } from "../lib/wegame-refresh.js";
import { NinjaHarPreview } from "./NinjaHarPreview.js";

interface ImportDialogProps {
  open: boolean;
  onClose(): void;
  onImported(buildId: string): void;
}

const SAMPLES = [
  { label: "示例 · 79 级武僧", file: "/samples/sample_martial_artist_79.json" },
  { label: "示例 · 97 级血法师", file: "/samples/sample_blood_mage_97.json" },
] as const;

export function ImportDialog({ open, onClose, onImported }: ImportDialogProps) {
  const { t } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [alias, setAlias] = useState("");
  const [payload, setPayload] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [characterId, setCharacterId] = useState("");
  const har = fileName?.toLowerCase().endsWith(".har") === true;
  const [busy, setBusy] = useState<"import" | "load" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const detected = useMemo(
    () => detectBuildImport(payload, fileName ?? undefined),
    [payload, fileName],
  );

  useEffect(() => {
    const element = dialog.current;
    if (open && element && !element.open) {
      element.showModal();
      input.current?.focus();
    }
  }, [open]);

  if (!open) return null;

  const reset = (): void => {
    setCharacterId("");
    setAlias("");
    setPayload("");
    setFileName(null);
    setError(null);
  };

  const close = (): void => {
    if (busy !== null) return;
    reset();
    onClose();
  };

  const doImport = async (): Promise<void> => {
    if (detected === null || busy !== null || (har && !characterId)) return;
    setBusy("import");
    setError(null);
    const result = await api.post<BuildImportOutput>("/api/v1/builds/import", {
      ...detected,
      ...(har ? { characterId } : {}),
      ...(alias.trim().length > 0 ? { alias: alias.trim() } : {}),
    });
    setBusy(null);
    if (!result.ok || result.data === undefined) {
      setError(
        `${errorText(result)}${result.hints?.length ? `（${result.hints.join(" ")}）` : ""}`,
      );
      return;
    }
    if (detected.sourceType === "wegame_share") {
      saveWeGameShareSource(result.data.build.buildId, detected.payload);
    }
    reset();
    onImported(result.data.build.buildId);
  };

  const loadContent = async (
    read: () => Promise<string>,
    name: string | null,
    sampleAlias?: string,
  ): Promise<void> => {
    setBusy("load");
    setError(null);
    try {
      const text = await read();
      setCharacterId("");
      setPayload(text);
      setFileName(name);
      if (sampleAlias !== undefined) setAlias(sampleAlias);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "读取导入内容失败。");
    } finally {
      setBusy(null);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="import-title"
      className="poe-card-frame fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-2xl overflow-hidden text-slate-200 backdrop:bg-black/70"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <form
        className="flex max-h-[90dvh] flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          void doImport();
        }}
      >
        <div className="poe-card-title shrink-0 justify-between">
          <h2 id="import-title">{t("新建角色")}</h2>
          <button type="button" className="poe-btn" disabled={busy !== null} onClick={close}>
            {t("关闭")}
          </button>
        </div>

        <div className="min-h-0 space-y-3 overflow-y-auto p-3 sm:p-4">
          <div>
            <label
              htmlFor="import-content"
              className="mb-1.5 block text-xs font-semibold text-gold"
            >
              {t("导入内容")}
            </label>
            {har ? (
              <button type="button" className="poe-btn" disabled={busy !== null} onClick={reset}>
                清除已选文件
              </button>
            ) : (
              <textarea
                id="import-content"
                ref={input}
                className="poe-input block h-32 resize-y font-mono"
                value={payload}
                readOnly={busy !== null}
                spellCheck={false}
                aria-describedby="import-format"
                onChange={(event) => {
                  setPayload(event.target.value);
                  setFileName(null);
                  setError(null);
                }}
                placeholder={t("粘贴角色链接、分享码，或选择本地角色文件")}
              />
            )}
            <p
              id="import-format"
              role="status"
              className="mt-1.5 break-words text-xs text-slate-400"
            >
              {detected
                ? t("已识别为 {0}", t(IMPORT_SOURCE_LABELS[detected.sourceType]))
                : payload.trim()
                  ? t("未识别格式，请粘贴完整的链接、分享码或文件内容。")
                  : t("自动识别 WeGame、poe.ninja、PoB2 及本应用导出的角色文件。")}
              {fileName !== null && ` · ${fileName}`}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="poe-btn"
              disabled={busy !== null}
              onClick={() => fileInput.current?.click()}
            >
              {t("选择本地文件")}
            </button>
            <input
              ref={fileInput}
              type="file"
              accept=".json,.xml,.har,application/json,text/xml"
              hidden
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file?.name.toLowerCase().endsWith(".har") && file.size > 64 * 1024 * 1024) {
                  setError("请选择不超过 64 MiB 的 HAR 文件。");
                  return;
                }
                if (file) void loadContent(() => file.text(), file.name);
              }}
            />
            {SAMPLES.map((sample) => (
              <button
                key={sample.file}
                type="button"
                className="poe-btn"
                disabled={busy !== null}
                onClick={() =>
                  void loadContent(
                    async () => {
                      const response = await fetch(sample.file);
                      if (!response.ok) throw new Error(`内置样本加载失败（${response.status}）`);
                      return response.text();
                    },
                    null,
                    sample.label,
                  )
                }
              >
                {t(sample.label)}
              </button>
            ))}
          </div>

          {har && (
            <NinjaHarPreview
              payload={payload}
              characterId={characterId}
              onSelect={setCharacterId}
            />
          )}
          <details className="text-xs text-slate-400">
            <summary className="w-fit cursor-pointer">{t("角色别名（可选）")}</summary>
            <input
              className="poe-input mt-2"
              aria-label={t("角色别名")}
              value={alias}
              readOnly={busy !== null}
              onChange={(event) => setAlias(event.target.value)}
              placeholder={t("留空时使用来源角色名")}
            />
          </details>

          {error !== null && (
            <p
              role="alert"
              className="break-words rounded border border-red-500/50 bg-red-950/30 px-3 py-2 text-xs text-red-300"
            >
              {t(error)}
            </p>
          )}
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t border-gold-dim/20 px-4 py-3">
          <button
            type="submit"
            className="poe-btn-gold"
            disabled={busy !== null || detected === null || (har && !characterId)}
          >
            {busy === "import" ? t("创建中…") : busy === "load" ? t("读取中…") : t("创建角色")}
          </button>
        </div>
      </form>
    </dialog>
  );
}
