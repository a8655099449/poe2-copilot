import type { AssetPackId, AssetPackStatus } from "@poe2-copilot/contracts";
import { type ChangeEvent, useRef, useState } from "react";
import type { AssetPacksController } from "../api/useAssetPacks.js";
import { useLanguage } from "../lib/i18n.js";

function formatMegabytes(bytes: number): string {
  if (bytes <= 0) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatSpeed(bytesPerSecond: number): string {
  if (bytesPerSecond <= 0) return "";
  if (bytesPerSecond >= 1024 * 1024) {
    return `${(bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/s`;
  }
  return `${Math.round(bytesPerSecond / 1024)} KB/s`;
}

function statusBadge(
  pack: AssetPackStatus,
  t: (text: string, ...args: (string | number)[]) => string,
): { label: string; tone: string } {
  if (pack.state === "downloading") {
    return {
      label: `${t("下载中")} ${pack.progressPct}%`,
      tone: "border-cyan-500/45 bg-cyan-950/35 text-cyan-200",
    };
  }
  if (pack.state === "verifying") {
    return {
      label: t("SHA-256 校验解包中…"),
      tone: "border-gold/55 bg-gold/10 text-gold",
    };
  }
  if (pack.state === "error") {
    return {
      label: t("下载失败"),
      tone: "border-ember/55 bg-red-950/35 text-ember",
    };
  }
  if (pack.state === "installed") {
    if (pack.source === "bundled") {
      return {
        label: t("已内置就绪"),
        tone: "border-good/45 bg-good/10 text-good",
      };
    }
    if (pack.source === "imported") {
      return {
        label: t("已导入离线包"),
        tone: "border-good/45 bg-good/10 text-good",
      };
    }
    return {
      label: pack.installedVersion ? `${t("已缓存")} v${pack.installedVersion}` : t("已缓存就绪"),
      tone: "border-good/45 bg-good/10 text-good",
    };
  }
  return {
    label: t("按需未下载"),
    tone: "border-slate-600/60 bg-black/40 text-slate-400",
  };
}

export function AssetPacksCard({ state }: { state: AssetPacksController }) {
  const { t } = useLanguage();
  const [importingPack, setImportingPack] = useState<AssetPackId | null>(null);
  const fileInputs = useRef<Partial<Record<AssetPackId, HTMLInputElement | null>>>({});

  const handleFileSelected = async (
    packId: AssetPackId,
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setImportingPack(packId);
    await state.importArchive(packId, file);
    setImportingPack(null);
  };

  return (
    <section
      className="poe-card-frame poe-card-frame-compact space-y-2.5 p-2.5"
      aria-labelledby="settings-asset-packs-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gold-dim/25 pb-2">
        <div>
          <h3 id="settings-asset-packs-heading" className="text-xs font-semibold text-gold">
            {t("离线资源包管理（按需懒加载）")}
          </h3>
          <p className="mt-0.5 text-[11px] text-slate-400">
            {t(
              "首次使用按需拉取并经 SHA-256 校验后永久离线缓存；网络受限时可直接手动导入 .tar.gz 离线包。",
            )}
          </p>
        </div>
        <button type="button" className="poe-btn text-xs" onClick={() => void state.refresh()}>
          {t("刷新状态")}
        </button>
      </div>

      {state.loading && state.packs.length === 0 ? (
        <p className="text-xs text-slate-400">{t("正在读取本地资源包状态…")}</p>
      ) : (
        <div className="space-y-2">
          {state.packs.map((pack) => {
            const badge = statusBadge(pack, t);
            const busy =
              pack.state === "downloading" ||
              pack.state === "verifying" ||
              importingPack === pack.packId;
            const speed = formatSpeed(pack.bytesPerSecond);
            return (
              <div
                key={pack.packId}
                className="rounded border border-gold-dim/25 bg-black/35 p-2 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-slate-100">{t(pack.title)}</span>
                      <span className="font-mono text-[10px] text-slate-500">{pack.packId}</span>
                      <span className={`poe-chip text-[10px] ${badge.tone}`}>{badge.label}</span>
                      <span className="text-[11px] text-slate-400">
                        ~{formatMegabytes(pack.totalBytes || pack.estimatedSizeBytes)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">{t(pack.description)}</p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {pack.state === "downloading" ? (
                      <button
                        type="button"
                        className="poe-btn text-xs"
                        onClick={() => void state.cancel(pack.packId)}
                      >
                        {t("暂停")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={
                          pack.state === "installed" ? "poe-btn text-xs" : "poe-btn-gold text-xs"
                        }
                        disabled={busy}
                        onClick={() => void state.install(pack.packId)}
                      >
                        {pack.state === "error"
                          ? t("断点重试")
                          : pack.state === "installed"
                            ? t("检查热更")
                            : t("一键下载")}
                      </button>
                    )}
                    <input
                      ref={(el) => {
                        fileInputs.current[pack.packId] = el;
                      }}
                      type="file"
                      accept=".tar.gz,.tgz,application/gzip"
                      className="sr-only"
                      aria-label={t("导入 {0} 离线包", t(pack.title))}
                      onChange={(event) => void handleFileSelected(pack.packId, event)}
                    />
                    <button
                      type="button"
                      className="poe-btn text-xs"
                      disabled={busy}
                      onClick={() => fileInputs.current[pack.packId]?.click()}
                    >
                      {importingPack === pack.packId ? t("导入中…") : t("导入离线包")}
                    </button>
                  </div>
                </div>

                {(pack.state === "downloading" || pack.state === "verifying") && (
                  <div className="mt-2 space-y-1">
                    <div className="h-1.5 w-full overflow-hidden rounded bg-slate-800">
                      <div
                        className="h-full bg-gold transition-all duration-150"
                        style={{ width: `${Math.max(3, pack.progressPct)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-400">
                      <span>
                        {formatMegabytes(pack.receivedBytes)} / {formatMegabytes(pack.totalBytes)}
                      </span>
                      <span>
                        {speed || (pack.state === "verifying" ? t("正在校验 SHA-256") : "")}
                      </span>
                    </div>
                  </div>
                )}

                {pack.error && <p className="mt-1.5 text-[11px] text-ember">{t(pack.error)}</p>}
              </div>
            );
          })}
        </div>
      )}

      {state.message !== null && (
        <p className={`text-xs ${state.message.ok ? "text-good" : "text-ember"}`}>
          {t(state.message.text)}
        </p>
      )}
    </section>
  );
}
