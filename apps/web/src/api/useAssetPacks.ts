import {
  type AssetPackId,
  type AssetPackStatus,
  AssetPackStatusSchema,
  type AssetStatusOutput,
  type ToolResult,
} from "@poe2-copilot/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DaemonEvent } from "../types.js";
import { api, errorText } from "./client.js";

export interface AssetPacksController {
  readonly packs: readonly AssetPackStatus[];
  readonly assetsRoot: string | null;
  readonly loading: boolean;
  readonly message: { readonly ok: boolean; readonly text: string } | null;
  getPack(packId: AssetPackId): AssetPackStatus | null;
  refresh(): Promise<void>;
  install(packId: AssetPackId): Promise<boolean>;
  cancel(packId: AssetPackId): Promise<void>;
  importArchive(packId: AssetPackId, file: File): Promise<boolean>;
}

const AUTO_INSTALL_PRIORITY: readonly AssetPackId[] = [
  "pack-dict",
  "pack-tree",
  "pack-icons",
  "pack-pob2",
];

function parseProgressPayload(payload: unknown): AssetPackStatus | null {
  if (!payload || typeof payload !== "object" || !("pack" in payload)) return null;
  const parsed = AssetPackStatusSchema.safeParse((payload as { pack: unknown }).pack);
  return parsed.success ? parsed.data : null;
}

export function useAssetPacks(
  lastEvent: DaemonEvent | null,
  onPackInstalled?: (pack: AssetPackStatus) => void,
): AssetPacksController {
  const [packs, setPacks] = useState<readonly AssetPackStatus[]>([]);
  const [assetsRoot, setAssetsRoot] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const onInstalledRef = useRef(onPackInstalled);
  onInstalledRef.current = onPackInstalled;
  const autoInstallStartedRef = useRef(false);
  const autoInstallCancelledRef = useRef(false);

  const upsertPack = useCallback((updated: AssetPackStatus) => {
    setPacks((previous) => {
      const exists = previous.some((entry) => entry.packId === updated.packId);
      if (!exists) return [...previous, updated];
      return previous.map((entry) => (entry.packId === updated.packId ? updated : entry));
    });
  }, []);

  const refresh = useCallback(async () => {
    const res = await api.get<AssetStatusOutput>("/api/v1/assets/status");
    if (res.ok && res.data !== undefined) {
      setPacks(res.data.packs);
      setAssetsRoot(res.data.assetsRoot);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (lastEvent?.type !== "asset_pack_progress") return;
    const updated = parseProgressPayload(lastEvent.payload);
    if (!updated) return;
    upsertPack(updated);
    if (updated.state === "installed") {
      onInstalledRef.current?.(updated);
    }
  }, [lastEvent, upsertPack]);

  const install = useCallback(
    async (packId: AssetPackId): Promise<boolean> => {
      setMessage(null);
      const res = await api.post<AssetPackStatus>(
        `/api/v1/assets/install/${encodeURIComponent(packId)}`,
      );
      if (res.ok && res.data !== undefined) {
        upsertPack(res.data);
        if (res.data.state === "installed") {
          setMessage({ ok: true, text: `${res.data.title} 已安装就绪，支持永久离线运行。` });
          onInstalledRef.current?.(res.data);
          return true;
        }
        return false;
      }
      const err = errorText(res);
      setMessage({ ok: false, text: err });
      await refresh();
      return false;
    },
    [refresh, upsertPack],
  );

  const cancel = useCallback(
    async (packId: AssetPackId): Promise<void> => {
      autoInstallCancelledRef.current = true;
      const res = await api.post<AssetPackStatus>(
        `/api/v1/assets/cancel/${encodeURIComponent(packId)}`,
      );
      if (res.ok && res.data !== undefined) {
        upsertPack(res.data);
        setMessage({ ok: true, text: "已暂停下载（保留断点进度，下次点击可继续下载）。" });
      }
    },
    [upsertPack],
  );

  // 启动后自动按优先级静默补齐缺失的离线资源包（每次启动仅触发一轮；用户手动暂停后不再继续自动拉取）。
  useEffect(() => {
    if (loading || autoInstallStartedRef.current || packs.length === 0) return;
    const missing = AUTO_INSTALL_PRIORITY.filter((packId) => {
      const pack = packs.find((entry) => entry.packId === packId);
      return pack?.state === "not_installed";
    });
    if (missing.length === 0) {
      autoInstallStartedRef.current = true;
      return;
    }
    autoInstallStartedRef.current = true;
    void (async () => {
      for (const packId of missing) {
        if (autoInstallCancelledRef.current) break;
        await install(packId);
      }
    })();
  }, [loading, packs, install]);

  const importArchive = useCallback(
    async (packId: AssetPackId, file: File): Promise<boolean> => {
      setMessage(null);
      try {
        const buffer = await file.arrayBuffer();
        const response = await fetch(`/api/v1/assets/import/${encodeURIComponent(packId)}`, {
          method: "POST",
          headers: { "content-type": "application/gzip" },
          body: buffer,
        });
        const res = (await response.json()) as ToolResult<AssetPackStatus>;
        if (res.ok && res.data !== undefined) {
          upsertPack(res.data);
          setMessage({ ok: true, text: `已成功导入离线资源包：${res.data.title}。` });
          onInstalledRef.current?.(res.data);
          return true;
        }
        setMessage({ ok: false, text: errorText(res) });
        await refresh();
        return false;
      } catch {
        setMessage({
          ok: false,
          text: "离线资源包上传或校验失败，请确认为合法的 .tar.gz 资源包。",
        });
        return false;
      }
    },
    [refresh, upsertPack],
  );

  const getPack = useCallback(
    (packId: AssetPackId): AssetPackStatus | null =>
      packs.find((entry) => entry.packId === packId) ?? null,
    [packs],
  );

  return {
    packs,
    assetsRoot,
    loading,
    message,
    getPack,
    refresh,
    install,
    cancel,
    importArchive,
  };
}
