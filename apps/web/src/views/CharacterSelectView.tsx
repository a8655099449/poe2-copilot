import type { BuildSummary } from "@poe2-copilot/contracts";
import { useEffect, useRef, useState } from "react";
import { GameIcon } from "../components/GameIcon.js";
import { sourceLabel } from "../format.js";
import { characterDisplayName } from "../lib/character-display.js";
import { characterPortrait } from "../lib/character-portraits.js";
import { useLanguage } from "../lib/i18n.js";
import { loadTreeAssets, type TreeAssets } from "../lib/use-tree-data.js";

function Portrait({ portrait }: { portrait: ReturnType<typeof characterPortrait> }) {
  const [failedSprite, setFailedSprite] = useState<string | null>(null);
  const { sprite, fallbackUrl } = portrait;
  if (sprite && sprite.url !== failedSprite) {
    const { width, height, rect } = sprite;
    return (
      <span className="character-card-sprite" style={{ aspectRatio: `${rect.w} / ${rect.h}` }}>
        <img
          alt=""
          loading="lazy"
          src={sprite.url}
          onError={() => setFailedSprite(sprite.url)}
          style={{
            width: `${(width / rect.w) * 100}%`,
            transform: `translate(${(-rect.x / width) * 100}%, ${(-rect.y / height) * 100}%)`,
          }}
        />
      </span>
    );
  }
  return (
    <GameIcon
      sources={[fallbackUrl]}
      alt=""
      loading="lazy"
      className="character-card-image"
      fallback={<img className="character-card-fallback" alt="" src="/app-logo.png" />}
    />
  );
}

export type CharacterAction = { buildId: string; kind: "select" | "player" | "share" | "delete" };

function DeleteCharacterDialog({
  name,
  pending,
  onCancel,
  onDelete,
}: {
  name: string;
  pending: boolean;
  onCancel(): void;
  onDelete(): Promise<string | null>;
}) {
  const { t } = useLanguage();
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal();
  }, []);
  const confirm = async () => {
    setError(null);
    const failure = await onDelete();
    if (failure === null) onCancel();
    else setError(failure);
  };
  return (
    <dialog
      ref={ref}
      aria-labelledby="delete-character-title"
      aria-describedby="delete-character-message"
      className="poe-card-frame fixed inset-0 m-auto w-[calc(100%-1.5rem)] max-w-sm text-slate-200 backdrop:bg-black/70"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) onCancel();
      }}
    >
      <div className="poe-card-title">
        <h2 id="delete-character-title">{t("删除角色")}</h2>
      </div>
      <div className="space-y-3 p-4">
        <p id="delete-character-message" className="text-sm break-words">
          {t("永久删除「{0}」的本地存档和未保存修改？", name)}
        </p>
        {error && (
          <p role="alert" className="text-xs text-ember">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="poe-btn" disabled={pending} onClick={onCancel}>
            {t("取消")}
          </button>
          <button
            type="button"
            className="poe-btn text-ember!"
            disabled={pending}
            onClick={() => void confirm()}
          >
            {t(pending ? "正在删除…" : "确认删除")}
          </button>
        </div>
      </div>
    </dialog>
  );
}

interface CharacterSelectViewProps {
  builds: BuildSummary[];
  selectedId: string | null;
  playerBuildId: string | null;
  draftIds: string[];
  error: string | null;
  loading: boolean;
  pending: CharacterAction | null;
  onCreate(): void;
  onSelect(buildId: string): void;
  onPlayer(buildId: string): void;
  onShare(buildId: string): void;
  onDelete(buildId: string): Promise<string | null>;
}

export function CharacterSelectView({
  builds,
  selectedId,
  playerBuildId,
  draftIds,
  error,
  loading,
  pending,
  onCreate,
  onSelect,
  onPlayer,
  onShare,
  onDelete,
}: CharacterSelectViewProps) {
  const { t, game, language } = useLanguage();
  const [treeAssets, setTreeAssets] = useState<TreeAssets | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ buildId: string; name: string } | null>(null);
  const hasBuilds = builds.length > 0;
  useEffect(() => {
    if (!hasBuilds) return;
    let active = true;
    void loadTreeAssets()
      .then((assets) => {
        if (active) setTreeAssets(assets);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [hasBuilds]);
  const ordered = builds.toReversed();
  ordered.sort((a, b) => Number(b.buildId === playerBuildId) - Number(a.buildId === playerBuildId));

  return (
    <section aria-labelledby="character-select-title" className="mx-auto max-w-6xl pt-4 sm:pt-9">
      <header className="character-select-header mb-5 flex flex-wrap items-center justify-between gap-3 pb-4">
        <h1 id="character-select-title" className="text-2xl font-semibold tracking-wide text-gold">
          {t("角色选择")}
        </h1>
        <button
          type="button"
          className="poe-btn-gold"
          onClick={onCreate}
          disabled={pending !== null}
        >
          <span aria-hidden="true">＋</span> {t("新建角色")}
        </button>
      </header>

      {error && (
        <p role="alert" className="mb-3 text-sm text-ember">
          {error}
        </p>
      )}
      {loading ? (
        <p role="status" className="poe-card-frame p-5 text-sm text-slate-300">
          {t("正在读取角色存档…")}
        </p>
      ) : ordered.length === 0 ? (
        <div className="poe-card-frame p-6 text-slate-300">
          <h2 className="text-sm font-semibold text-gold">{t("暂无角色")}</h2>
          <p className="mt-2 text-xs">
            {t("点击「新建角色」，粘贴角色链接、分享码或选择本地文件。")}
          </p>
        </div>
      ) : (
        <ul className="character-roster">
          {ordered.map((build) => {
            const { buildId } = build;
            const className = game.className(build.className);
            const ascendancy = game.className(build.ascendancy);
            const name = characterDisplayName(build, game, language);
            const portrait = characterPortrait(build.className, build.ascendancy, treeAssets);
            const isPlayer = playerBuildId === buildId;
            const isCurrent = selectedId === buildId;
            const unsaved = draftIds.includes(buildId);
            return (
              <li
                key={buildId}
                className="poe-card-frame poe-card-frame-compact character-card"
                data-current={isCurrent || undefined}
              >
                <button
                  type="button"
                  aria-label={t("进入工作台 · {0}", name)}
                  className="character-card-main"
                  disabled={pending !== null}
                  onClick={() => onSelect(buildId)}
                >
                  <div className="character-card-art" aria-hidden="true">
                    <Portrait portrait={portrait} />
                    <span className="character-card-level">
                      {build.level === null ? t("等级未知") : `Lv. ${build.level}`}
                    </span>
                  </div>
                  <div className="character-card-details">
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px]">
                      <span className="text-gold/85">
                        {build.sourceType.startsWith("poe_ninja_")
                          ? "poe.ninja"
                          : sourceLabel(build.sourceType)}
                      </span>
                      {isPlayer && <span className="character-player-label">{t("玩家角色")}</span>}
                    </div>
                    <h2 className="truncate text-base font-semibold text-slate-100" title={name}>
                      {name}
                    </h2>
                    <p className="mt-1 truncate text-xs text-slate-400">
                      {[className || "职业未知", ascendancy].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                </button>
                <div className="character-card-actions">
                  {unsaved && <p className="w-full text-[11px] text-gold">{t("有未保存的修改")}</p>}
                  <button
                    type="button"
                    className="poe-btn-gold"
                    disabled={pending !== null}
                    title={unsaved ? t("复制已保存版本的分享码") : undefined}
                    onClick={() => onShare(buildId)}
                  >
                    {pending?.buildId === buildId && pending.kind === "share"
                      ? t("生成中…")
                      : t("复制分享码")}
                  </button>
                  <button
                    type="button"
                    className="poe-btn"
                    aria-label={`${isPlayer ? "取消玩家角色" : "设为玩家角色"} · ${name}`}
                    disabled={pending !== null}
                    onClick={() => onPlayer(buildId)}
                  >
                    {isPlayer ? t("取消标记") : t("设为玩家角色")}
                  </button>
                  <button
                    type="button"
                    className="poe-btn ml-auto inline-grid place-items-center px-2! hover:text-ember"
                    aria-label={t("删除角色 · {0}", name)}
                    aria-haspopup="dialog"
                    title={t("删除角色")}
                    disabled={pending !== null}
                    onClick={() => setDeleteTarget({ buildId, name })}
                  >
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 24 24"
                      className="size-4"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v6m4-6v6" />
                    </svg>
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {deleteTarget && (
        <DeleteCharacterDialog
          name={deleteTarget.name}
          pending={pending?.kind === "delete"}
          onCancel={() => setDeleteTarget(null)}
          onDelete={() => onDelete(deleteTarget.buildId)}
        />
      )}
    </section>
  );
}
