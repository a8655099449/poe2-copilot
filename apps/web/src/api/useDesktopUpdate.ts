import {
  DESKTOP_UPDATE_POLL_INTERVAL_MS,
  type DesktopInstallerState,
  type DesktopUpdate,
  type DesktopUpdateBridge,
  type DesktopUpdateRuntimeState,
  DesktopUpdateRuntimeStateSchema,
  ReleaseVersionSchema,
  type ToolResult,
} from "@poe2-copilot/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  didTransitionToReady,
  isUpdateBackgroundBusy,
  shouldAutoOpenUpdatePrompt,
} from "../lib/desktop-update-flow.js";
import { api, errorText } from "./client.js";

declare global {
  interface Window {
    poe2Updates?: DesktopUpdateBridge;
  }
}

const skippedVersionsKey = "poe2.skipped-update-versions";

function readLocalSkippedVersions(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(skippedVersionsKey) ?? "[]");
    const parsed = ReleaseVersionSchema.array().safeParse(raw);
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function writeLocalSkippedVersions(versions: Iterable<string>): void {
  try {
    localStorage.setItem(skippedVersionsKey, JSON.stringify([...new Set(versions)].sort()));
  } catch {
    // Ignore storage quota errors in restricted webviews.
  }
}

export function useDesktopUpdate(
  version?: string,
  wsInstallerState?: DesktopInstallerState | null,
) {
  const bridge = window.poe2Updates;
  const [canSelfUpdate, setCanSelfUpdate] = useState<boolean>(bridge !== undefined);
  const [installer, setInstaller] = useState<DesktopInstallerState>({ status: "idle" });
  const [update, setUpdate] = useState<DesktopUpdate | null>(null);
  const [promptVersion, setPromptVersion] = useState<string | null>(null);
  const [skippedList, setSkippedList] = useState<string[]>(() => readLocalSkippedVersions());
  const [backgroundReadyVersion, setBackgroundReadyVersion] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dismissedVersions = useRef(new Set<string>());
  const skippedVersionsPromise = useRef<Promise<Set<string>> | null>(null);
  const sequence = useRef(0);
  const checkInFlight = useRef(false);
  const wsRevision = useRef(0);
  const prevInstallerRef = useRef<DesktopInstallerState>({ status: "idle" });
  const promptVersionRef = useRef<string | null>(null);
  promptVersionRef.current = promptVersion;

  const loadSkippedVersions = useCallback(() => {
    skippedVersionsPromise.current ??= (async () => {
      const local = readLocalSkippedVersions();
      const nativeBridge = window.poe2Updates;
      if (nativeBridge) {
        try {
          const fromBridge = await nativeBridge.getSkippedVersions();
          const merged = new Set([...local, ...fromBridge]);
          setSkippedList([...merged].sort());
          return merged;
        } catch {
          return new Set(local);
        }
      }
      const seqBefore = wsRevision.current;
      const runtimeRes = await api.get<DesktopUpdateRuntimeState>("/api/v1/system/update/state");
      if (runtimeRes.ok && runtimeRes.data) {
        const parsed = DesktopUpdateRuntimeStateSchema.safeParse(runtimeRes.data);
        if (parsed.success) {
          setCanSelfUpdate(parsed.data.canSelfUpdate);
          if (wsRevision.current === seqBefore) {
            setInstaller(parsed.data.installer);
          }
          const merged = new Set([...local, ...parsed.data.skippedVersions]);
          const sorted = [...merged].sort();
          setSkippedList(sorted);
          writeLocalSkippedVersions(sorted);
          return merged;
        }
      }
      return new Set(local);
    })();
    return skippedVersionsPromise.current;
  }, []);

  const applyResult = useCallback(
    async (result: ToolResult<DesktopUpdate>, manual: boolean, requestId: number) => {
      const skipped = await loadSkippedVersions();
      if (requestId !== sequence.current) return;
      if (!result.ok || !result.data) {
        setError(errorText(result) || "更新检查未返回结果");
        return;
      }
      setError(null);
      setUpdate(result.data);
      const nextPrompt = shouldAutoOpenUpdatePrompt({
        update: result.data,
        manual,
        skippedVersions: skipped,
        dismissedVersions: dismissedVersions.current,
      });
      if (result.data.status !== "available") {
        setPromptVersion(null);
        return;
      }
      if (nextPrompt !== null) {
        setPromptVersion(nextPrompt);
      }
    },
    [loadSkippedVersions],
  );

  const check = useCallback(
    async (manual = true, refresh = manual) => {
      if (checkInFlight.current) return;
      checkInFlight.current = true;
      const requestId = ++sequence.current;
      setChecking(true);
      setError(null);
      try {
        const result = await api.get<DesktopUpdate>(
          refresh ? "/api/v1/system/update?refresh=1" : "/api/v1/system/update",
        );
        await applyResult(result, manual, requestId);
      } finally {
        checkInFlight.current = false;
        setChecking(false);
      }
    },
    [applyResult],
  );

  useEffect(() => {
    if (!version) return;
    void check(false);
    const nativeBridge = window.poe2Updates;
    if (nativeBridge) {
      return nativeBridge.subscribeCheck((result) => {
        if (!checkInFlight.current) void applyResult(result, false, ++sequence.current);
      });
    }
    const poll = window.setInterval(() => void check(false, true), DESKTOP_UPDATE_POLL_INTERVAL_MS);
    return () => window.clearInterval(poll);
  }, [version, check, applyResult]);

  useEffect(() => {
    const nativeBridge = window.poe2Updates;
    if (!nativeBridge) return;
    setCanSelfUpdate(true);
    let active = true;
    let changed = false;
    const unsubscribe = nativeBridge.subscribe((next) => {
      changed = true;
      wsRevision.current += 1;
      setInstaller(next);
    });
    void nativeBridge
      .getState()
      .then((next) => {
        if (active && !changed) setInstaller(next);
      })
      .catch(() => {});
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!wsInstallerState) return;
    wsRevision.current += 1;
    setInstaller(wsInstallerState);
  }, [wsInstallerState]);

  // 后台下载/安装进行中时做轻量轮询兜底，防止 WebSocket 短暂重连期间漏掉完成事件。
  useEffect(() => {
    if (!version || window.poe2Updates || !isUpdateBackgroundBusy(installer)) return;
    const timer = window.setInterval(() => {
      const seqBefore = wsRevision.current;
      void api.get<DesktopUpdateRuntimeState>("/api/v1/system/update/state").then((res) => {
        if (res.ok && res.data && wsRevision.current === seqBefore) {
          setCanSelfUpdate(res.data.canSelfUpdate);
          setInstaller(res.data.installer);
        }
      });
    }, 1200);
    return () => window.clearInterval(timer);
  }, [version, installer]);

  useEffect(() => {
    const readyVer = didTransitionToReady(prevInstallerRef.current, installer);
    prevInstallerRef.current = installer;
    if (readyVer !== null && promptVersionRef.current !== readyVer) {
      setBackgroundReadyVersion(readyVer);
    } else if (installer.status !== "ready") {
      setBackgroundReadyVersion(null);
    }
  }, [installer]);

  useEffect(() => {
    if (promptVersion !== null && promptVersion === backgroundReadyVersion) {
      setBackgroundReadyVersion(null);
    }
  }, [promptVersion, backgroundReadyVersion]);

  const download = useCallback((release: string) => {
    const nativeBridge = window.poe2Updates;
    if (nativeBridge) {
      void nativeBridge
        .download(release)
        .catch(() => setInstaller({ status: "error", message: "更新下载启动失败，请重试。" }));
      return;
    }
    const seqBefore = wsRevision.current;
    void api
      .post<DesktopUpdateRuntimeState>("/api/v1/system/update/download", { version: release })
      .then((res) => {
        if (!res.ok || !res.data) {
          setInstaller({
            status: "error",
            message: errorText(res) || "无法启动后台下载，请稍后重试。",
          });
          return;
        }
        setCanSelfUpdate(res.data.canSelfUpdate);
        if (wsRevision.current === seqBefore) {
          setInstaller(res.data.installer);
        }
      });
  }, []);

  const cancelDownload = useCallback(() => {
    const nativeBridge = window.poe2Updates;
    if (nativeBridge) {
      void nativeBridge
        .cancel()
        .catch(() => setInstaller({ status: "error", message: "取消下载失败，请重试。" }));
      return;
    }
    const seqBefore = wsRevision.current;
    void api.post<DesktopUpdateRuntimeState>("/api/v1/system/update/cancel").then((res) => {
      if (res.ok && res.data && wsRevision.current === seqBefore) {
        setInstaller(res.data.installer);
      }
    });
  }, []);

  const install = useCallback((release: string) => {
    setBackgroundReadyVersion(null);
    const nativeBridge = window.poe2Updates;
    if (nativeBridge) {
      void nativeBridge
        .install(release)
        .catch(() => setInstaller({ status: "error", message: "重启更新失败，请重试。" }));
      return;
    }
    const seqBefore = wsRevision.current;
    void api
      .post<DesktopUpdateRuntimeState>("/api/v1/system/update/install", { version: release })
      .then((res) => {
        if (!res.ok || !res.data) {
          setInstaller({
            status: "error",
            message: errorText(res) || "无法执行更新并重启，请重试。",
          });
          return;
        }
        if (wsRevision.current === seqBefore) {
          setInstaller(res.data.installer);
        }
      });
  }, []);

  const dismissPrompt = useCallback(() => {
    if (promptVersionRef.current) {
      dismissedVersions.current.add(promptVersionRef.current);
    }
    setPromptVersion(null);
  }, []);

  const openPrompt = useCallback(() => {
    if (update?.status === "available") {
      setPromptVersion(update.latestVersion);
    }
  }, [update]);

  const skipVersion = useCallback(
    (release: string) => {
      dismissPrompt();
      void loadSkippedVersions()
        .then(async (skipped) => {
          skipped.add(release);
          const sorted = [...skipped].sort();
          setSkippedList(sorted);
          writeLocalSkippedVersions(sorted);
          const nativeBridge = window.poe2Updates;
          if (nativeBridge) {
            await nativeBridge.skipVersion(release);
            return;
          }
          const res = await api.post<DesktopUpdateRuntimeState>("/api/v1/system/update/skip", {
            version: release,
          });
          if (res.ok && res.data) {
            for (const ver of res.data.skippedVersions) skipped.add(ver);
            const mergedSorted = [...skipped].sort();
            setSkippedList(mergedSorted);
            writeLocalSkippedVersions(mergedSorted);
          }
        })
        .catch(() => setError("无法保存跳过版本设置，重启前仍会跳过此版本。"));
    },
    [dismissPrompt, loadSkippedVersions],
  );

  const prompt =
    version && update?.status === "available" && update.latestVersion === promptVersion
      ? update
      : null;

  return {
    update,
    checking,
    error,
    check,
    prompt,
    openPrompt,
    installer,
    native: bridge !== undefined || canSelfUpdate,
    skippedVersions: skippedList,
    backgroundReadyVersion,
    dismissBackgroundReady: () => setBackgroundReadyVersion(null),
    download,
    cancelDownload,
    install,
    dismissPrompt,
    skipVersion,
  };
}
