import type { BuildImportOutput } from "@poe2-copilot/contracts";
import { useEffect, useState } from "react";
import { api, errorText } from "./api/client.js";
import { useBuildData } from "./api/useBuildData.js";
import { useDaemon } from "./api/useDaemon.js";
import { EmptyState } from "./components/EmptyState.js";
import { ImportDialog } from "./components/ImportDialog.js";
import { TopBar } from "./components/TopBar.js";
import type { ViewKey } from "./types.js";
import { OverviewView } from "./views/OverviewView.js";
import { SkillsView } from "./views/SkillsView.js";
import { TalentView } from "./views/TalentView.js";

const VIEWS: readonly { key: ViewKey; label: string }[] = [
  { key: "overview", label: "BD 构成与体检" },
  { key: "skills", label: "技能与 DPS" },
  { key: "talent", label: "天赋星图与珠宝" },
];

export function App() {
  const daemon = useDaemon();
  const [view, setView] = useState<ViewKey>("overview");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [sampleBusy, setSampleBusy] = useState(false);
  const [copyingMcp, setCopyingMcp] = useState(false);
  const { data: viewData, reload } = useBuildData(selectedId);

  useEffect(() => {
    if (daemon.builds.length === 0) {
      setSelectedId(null);
      return;
    }
    const stillExists = daemon.builds.some((build) => build.buildId === selectedId);
    if (!stillExists) {
      setSelectedId(daemon.activeBuildId ?? daemon.builds[0]?.buildId ?? null);
    }
  }, [daemon.builds, daemon.activeBuildId, selectedId]);

  // 导入完成后服务端 activeBuild 会切换；构建列表刷新存在竞态，必须跟随服务端 active 选中新角色。
  useEffect(() => {
    if (daemon.activeBuildId !== null) setSelectedId(daemon.activeBuildId);
  }, [daemon.activeBuildId]);

  useEffect(() => {
    if (notice === null) return;
    const timer = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const selectedBuild = daemon.builds.find((build) => build.buildId === selectedId) ?? null;

  const handleImported = (buildId: string): void => {
    setImportOpen(false);
    setSelectedId(buildId);
    setView("overview");
    setNotice("角色导入成功，已切换为当前构筑。");
    void daemon.refresh();
  };

  const quickSample = async (file: string, label: string): Promise<void> => {
    setSampleBusy(true);
    try {
      const response = await fetch(file);
      if (!response.ok) throw new Error(`内置样本加载失败（${response.status}）`);
      const payload = await response.text();
      const result = await api.post<BuildImportOutput>("/api/v1/builds/import", {
        sourceType: "wegame_json",
        payload,
        alias: label,
      });
      if (result.ok && result.data !== undefined) {
        handleImported(result.data.build.buildId);
      } else {
        setNotice(`样本导入失败：${errorText(result)}`);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "样本导入失败");
    } finally {
      setSampleBusy(false);
    }
  };

  const shareImport = async (url: string): Promise<void> => {
    setSampleBusy(true);
    try {
      const result = await api.post<BuildImportOutput>("/api/v1/builds/import", {
        sourceType: "wegame_share",
        payload: url,
      });
      if (result.ok && result.data !== undefined) {
        handleImported(result.data.build.buildId);
        setNotice("WeGame 分享链接导入成功（零 Cookie 匿名拉取）。");
      } else {
        setNotice(`分享链接导入失败：${errorText(result)}`);
      }
    } finally {
      setSampleBusy(false);
    }
  };

  const copyMcpConfig = async (): Promise<void> => {
    setCopyingMcp(true);
    try {
      const result = await api.get<{ mcpServers: Record<string, unknown> }>(
        "/api/v1/system/mcp-config",
      );
      if (!result.ok || result.data === undefined) {
        setNotice(`读取 MCP 配置失败：${errorText(result)}`);
        return;
      }
      await navigator.clipboard.writeText(JSON.stringify(result.data, null, 2));
      setNotice("MCP 配置已复制，可直接粘贴到 AGY / Codex 的 MCP 设置。");
    } catch {
      setNotice("复制失败：浏览器剪贴板不可用，请改用 CLI 中的 poe2 system status 查看路径。");
    } finally {
      setCopyingMcp(false);
    }
  };

  return (
    <div className="min-h-screen">
      <TopBar
        status={daemon.status}
        builds={daemon.builds}
        selectedId={selectedId}
        onSelect={setSelectedId}
        wsConnected={daemon.wsConnected}
        onOpenImport={() => setImportOpen(true)}
        onCopyMcp={() => void copyMcpConfig()}
        copying={copyingMcp}
      />

      <main className="mx-auto max-w-[1440px] px-4 pb-10 pt-4">
        {daemon.builds.length === 0 ? (
          <EmptyState
            daemonError={daemon.error}
            busy={sampleBusy}
            onQuickSample={(file, label) => void quickSample(file, label)}
            onOpenImport={() => setImportOpen(true)}
            onShareImport={(url) => void shareImport(url)}
          />
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-gold-dim/20 pb-1">
              <nav className="flex gap-1">
                {VIEWS.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    className={`poe-tab ${view === entry.key ? "poe-tab-active" : ""}`}
                    onClick={() => setView(entry.key)}
                  >
                    {entry.label}
                  </button>
                ))}
              </nav>
              <div className="flex items-center gap-2">
                {viewData.loading && <span className="text-[11px] text-gold">加载中...</span>}
                <button
                  type="button"
                  className="poe-btn"
                  onClick={() => {
                    void daemon.refresh();
                    reload();
                  }}
                >
                  刷新数据
                </button>
              </div>
            </div>

            {viewData.error !== null && (
              <div className="mb-3 rounded border border-red-500/40 bg-red-950/30 px-3 py-2 text-[11px] text-red-300">
                {viewData.error}
              </div>
            )}

            {selectedBuild === null ? (
              <div className="poe-card p-6 text-center text-xs text-slate-500">
                请选择需要查看的角色。
              </div>
            ) : view === "overview" ? (
              <OverviewView
                build={selectedBuild}
                data={viewData}
                lastEvent={daemon.lastEvent}
                pobEngineReady={daemon.status?.pobEngineReady ?? false}
              />
            ) : view === "skills" ? (
              <SkillsView
                build={selectedBuild}
                skills={viewData.skills}
                official={viewData.officialPanel}
              />
            ) : (
              <TalentView
                tree={viewData.tree}
                official={viewData.officialPanel}
                buildId={selectedBuild.buildId}
                pobEngineReady={daemon.status?.pobEngineReady ?? false}
                isPob2Build={!selectedBuild.sourceType.startsWith("wegame")}
              />
            )}
          </>
        )}
      </main>

      <ImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={handleImported}
      />

      {notice !== null && (
        <div className="fixed bottom-5 right-5 z-50 rounded border border-gold-dim/60 bg-panel px-4 py-2.5 text-xs text-slate-200 shadow-xl">
          {notice}
        </div>
      )}
    </div>
  );
}
