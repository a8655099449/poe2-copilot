import type { BuildImportOutput } from "@poe2-copilot/contracts";
import { useState } from "react";
import { api, errorText } from "../api/client.js";

interface ImportDialogProps {
  open: boolean;
  onClose(): void;
  onImported(buildId: string): void;
}

const SAMPLES = [
  { label: "示例 · 79 级武僧", file: "/samples/sample_martial_artist_79.json" },
  { label: "示例 · 97 级血法师", file: "/samples/sample_blood_mage_97.json" },
] as const;

type SourceType =
  | "wegame_json"
  | "raw_xml"
  | "wegame_share"
  | "poe_ninja_url"
  | "poe_ninja_json"
  | "pob_code";

function detectLinkSourceType(raw: string): "poe_ninja_url" | "wegame_share" {
  return raw.toLowerCase().includes("poe.ninja/") ? "poe_ninja_url" : "wegame_share";
}

function detectTextSourceType(
  raw: string,
  fileName?: string,
): "raw_xml" | "poe_ninja_json" | "wegame_json" | "pob_code" {
  const lower = fileName?.toLowerCase() ?? "";
  const trimmed = raw.trimStart();
  if (lower.endsWith(".xml") || trimmed.startsWith("<")) return "raw_xml";
  if (lower.endsWith(".har") || raw.includes("pathOfBuildingExport")) return "poe_ninja_json";
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return "wegame_json";
  if (trimmed.length > 0 && /^[A-Za-z0-9\-_+/=\s]+$/.test(trimmed)) return "pob_code";
  return "wegame_json";
}

export function ImportDialog({ open, onClose, onImported }: ImportDialogProps) {
  const [alias, setAlias] = useState("");
  const [payload, setPayload] = useState("");
  const [shareUrl, setShareUrl] = useState("");
  const [sourceType, setSourceType] = useState<SourceType>("wegame_json");
  const [fileName, setFileName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const reset = (): void => {
    setAlias("");
    setPayload("");
    setShareUrl("");
    setFileName(null);
    setError(null);
    setSourceType("wegame_json");
  };

  const close = (): void => {
    reset();
    onClose();
  };

  const doImport = async (type: SourceType, data: string): Promise<void> => {
    setBusy(true);
    setError(null);
    const result = await api.post<BuildImportOutput>("/api/v1/builds/import", {
      sourceType: type,
      payload: data,
      ...(alias.trim().length > 0 ? { alias: alias.trim() } : {}),
    });
    setBusy(false);
    if (!result.ok || result.data === undefined) {
      setError(
        `${errorText(result)}${result.hints?.length ? `（${result.hints.join(" ")}）` : ""}`,
      );
      return;
    }
    const buildId = result.data.build.buildId;
    reset();
    onImported(buildId);
  };

  const onFile = async (file: File | undefined): Promise<void> => {
    if (file === undefined) return;
    const text = await file.text();
    const type = detectTextSourceType(text, file.name);
    setPayload(text);
    setSourceType(type);
    setFileName(file.name);
    setError(null);
  };

  const onSample = async (file: string, label: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(file);
      if (!response.ok) throw new Error(`内置样本加载失败（${response.status}）`);
      const text = await response.text();
      setBusy(false);
      setAlias(label);
      setPayload(text);
      setSourceType("wegame_json");
      setFileName(null);
    } catch (caught) {
      setBusy(false);
      setError(caught instanceof Error ? caught.message : "内置样本加载失败");
    }
  };

  const shareReady = shareUrl.trim().length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="poe-card flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden">
        <div className="poe-card-title justify-between">
          <span>导入角色</span>
          <button type="button" className="poe-btn px-2 py-0.5" onClick={close}>
            关闭
          </button>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          <div className="rounded border border-gold/50 bg-gold/[0.06] p-3">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-gold">
                ① 推荐 · WeGame 分享链接一键导入
              </span>
              <span className="poe-chip">零 Cookie · 匿名拉取</span>
            </div>
            <div className="flex gap-2">
              <input
                className="poe-input"
                value={shareUrl}
                onChange={(event) => setShareUrl(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && shareReady && !busy) {
                    const trimmed = shareUrl.trim();
                    void doImport(detectLinkSourceType(trimmed), trimmed);
                  }
                }}
                placeholder="WeGame 分享链接 / share_code 或 poe.ninja PoE2 角色链接"
              />
              <button
                type="button"
                className="poe-btn-gold whitespace-nowrap"
                disabled={busy || !shareReady}
                onClick={() => {
                  const trimmed = shareUrl.trim();
                  void doImport(detectLinkSourceType(trimmed), trimmed);
                }}
              >
                {busy ? "导入中..." : "一键导入"}
              </button>
            </div>
            <p className="mt-1.5 text-[10px] leading-relaxed text-slate-500">
              在 WeGame PoE2
              助手中点击「分享构筑」复制链接即可；本工具匿名请求官方分享接口，导入前自动剥离 openid
              / role_id 等账号标识，绝不读取 Cookie 或游戏进程。
            </p>
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-slate-400" htmlFor="import-alias">
              角色别名（可选，分享链接导入同样生效）
            </label>
            <input
              id="import-alias"
              className="poe-input"
              value={alias}
              onChange={(event) => setAlias(event.target.value)}
              placeholder="例如：我的 T15 武僧"
            />
          </div>

          <div className="rounded border border-gold-dim/25 p-3">
            <div className="mb-2 text-xs font-semibold text-slate-300">
              ② 本地文件 / 内置样本 / 手动粘贴
            </div>
            <div className="flex flex-wrap gap-2">
              {SAMPLES.map((sample) => (
                <button
                  key={sample.file}
                  type="button"
                  className="poe-btn"
                  disabled={busy}
                  onClick={() => void onSample(sample.file, sample.label)}
                >
                  {sample.label}
                </button>
              ))}
              <label className="poe-btn">
                选择本地文件（.json / .xml / .har）
                <input
                  type="file"
                  accept=".json,.xml,.har,application/json,text/xml"
                  className="hidden"
                  onChange={(event) => void onFile(event.target.files?.[0])}
                />
              </label>
            </div>
            {fileName !== null && (
              <div className="mt-2 text-[11px] text-slate-400">已载入：{fileName}</div>
            )}

            <div className="mt-3">
              <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
                <span>PoB2 分享码 / WeGame 快照 JSON / PoB2 XML</span>
                <span className="poe-chip">
                  {sourceType === "raw_xml"
                    ? "PoB2 XML"
                    : sourceType === "pob_code"
                      ? "PoB2 分享码"
                      : sourceType === "poe_ninja_json"
                        ? "poe.ninja JSON/HAR"
                        : "WeGame JSON"}
                </span>
              </div>
              <textarea
                className="poe-input h-32 resize-none font-mono"
                value={payload}
                onChange={(event) => {
                  const text = event.target.value;
                  setPayload(text);
                  setFileName(null);
                  setSourceType(detectTextSourceType(text));
                }}
                placeholder="粘贴 PoB2 分享码（Copy PoB code）、WeGame 快照 JSON、poe.ninja .har 或 PoB2 XML"
              />
              <div className="mt-2 flex justify-end">
                <button
                  type="button"
                  className="poe-btn"
                  disabled={busy || payload.trim().length === 0}
                  onClick={() => void doImport(sourceType, payload)}
                >
                  {busy ? "导入中..." : "导入以上内容"}
                </button>
              </div>
            </div>
          </div>

          {error !== null && (
            <div className="rounded border border-red-500/50 bg-red-950/30 px-3 py-2 text-[11px] text-red-300">
              {error}
            </div>
          )}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-gold-dim/20 px-4 py-3">
          <button type="button" className="poe-btn" onClick={close} disabled={busy}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
}
