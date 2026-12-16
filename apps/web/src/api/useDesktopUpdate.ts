import {
  DESKTOP_UPDATE_POLL_INTERVAL_MS,
  type DesktopInstallerState,
  type DesktopUpdate,
  type DesktopUpdateBridge,
  ReleaseVersionSchema,
  type ToolResult,
} from "@poe2-copilot/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText } from "./client.js";

declare global {
  interface Window {
    poe2Updates?: DesktopUpdateBridge;
  }
}

const skippedVersionsKey = "poe2.skipped-update-versions";

export function useDesktopUpdate(version?: string) {
  const bridge = window.poe2Updates;
  const [installer, setInstaller] = useState<DesktopInstallerState>({ status: "idle" });
  const [update, setUpdate] = useState<DesktopUpdate | null>(null);
  const [promptVersion, setPromptVersion] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dismissedVersions = useRef(new Set<string>());
  const skippedVersions = useRef<Promise<Set<string>> | null>(null);
  const sequence = useRef(0);
  const checkInFlight = useRef(false);

  const loadSkippedVersions = useCallback(() => {
    skippedVersions.current ??= Promise.resolve()
      .then(() => {
        const native = window.poe2Updates;
        if (native) return native.getSkippedVersions();
        return ReleaseVersionSchema.array().parse(
          JSON.parse(localStorage.getItem(skippedVersionsKey) ?? "[]"),
        );
      })
      .then((versions) => new Set(versions))
      .catch(() => new Set<string>());
    return skippedVersions.current;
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
      if (result.data.status !== "available") {
        setPromptVersion(null);
        return;
      }
      const latest = result.data.latestVersion;
      if (manual || (!skipped.has(latest) && !dismissedVersions.current.has(latest)))
        setPromptVersion(latest);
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
    const native = window.poe2Updates;
    if (native) {
      return native.subscribeCheck((result) => {
        if (!checkInFlight.current) void applyResult(result, false, ++sequence.current);
      });
    }
    const poll = window.setInterval(() => void check(false, true), DESKTOP_UPDATE_POLL_INTERVAL_MS);
    return () => window.clearInterval(poll);
  }, [version, check, applyResult]);

  useEffect(() => {
    const bridge = window.poe2Updates;
    if (!bridge) return;
    let active = true;
    let changed = false;
    const unsubscribe = bridge.subscribe((next) => {
      changed = true;
      setInstaller(next);
    });
    void bridge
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

  const run = (action: Promise<void> | undefined) => {
    void action?.catch(() => setInstaller({ status: "error", message: "更新操作失败，请重试。" }));
  };
  const dismissPrompt = () => {
    if (promptVersion) dismissedVersions.current.add(promptVersion);
    setPromptVersion(null);
  };
  const skipVersion = (release: string) => {
    dismissPrompt();
    void loadSkippedVersions()
      .then(async (skipped) => {
        if (skipped.has(release)) return;
        if (bridge) await bridge.skipVersion(release);
        else localStorage.setItem(skippedVersionsKey, JSON.stringify([...skipped, release]));
        skipped.add(release);
      })
      .catch(() => setError("无法保存跳过版本设置，重启前仍会跳过此版本。"));
  };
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
    installer,
    native: bridge !== undefined,
    download: (release: string) => run(bridge?.download(release)),
    cancelDownload: () => run(bridge?.cancel()),
    install: (release: string) => run(bridge?.install(release)),
    dismissPrompt,
    skipVersion,
  };
}
