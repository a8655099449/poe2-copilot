import {
  type BackpackItem,
  type BuildDeleteOutput,
  BuildDeleteOutputSchema,
  type BuildExportOutput,
  type BuildImportOutput,
  type BuildSaveOutput,
  type BuildSelectOutput,
  BuildSelectOutputSchema,
  DEFAULT_CN_TRADE_LEAGUE,
  DEFAULT_TRADE_AFFIX_MIN_PERCENT,
  MCP_GUIDE_PATH,
  McpHttpUrlSchema,
  type PlanExportHtmlOutput,
  type PlanItemStatus,
  type PlanSummary,
  type SimCalcStatsInput,
  TradeItemLinkInputSchema,
  type TradeSearchCandidate,
  type UpgradePlan,
} from "@poe2-copilot/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  api,
  applyPlanToBuild,
  createPlan,
  deletePlan,
  errorText,
  exportPlanHtml,
  getPlan,
  listPlans,
  updatePlanItemState,
} from "./api/client.js";
import { useAssetPacks } from "./api/useAssetPacks.js";
import { useBuildData } from "./api/useBuildData.js";
import { useBuildSimulation } from "./api/useBuildSimulation.js";
import { useDaemon } from "./api/useDaemon.js";
import { useDesktopUpdate } from "./api/useDesktopUpdate.js";
import { BargainSearchModal } from "./components/BargainSearchModal.js";
import { CharacterShareDialog } from "./components/CharacterShareDialog.js";
import { CustomItemModal } from "./components/CustomItemModal.js";
import { DamageAnalysisDialog } from "./components/DamageAnalysisDialog.js";
import { DesktopUpdateDialog } from "./components/DesktopUpdateDialog.js";
import { notifyIconsPackInstalled } from "./components/GameIcon.js";
import { ImportDialog } from "./components/ImportDialog.js";
import { SurvivalAnalysisDialog } from "./components/SurvivalAnalysisDialog.js";
import { TopBar } from "./components/TopBar.js";
import { TradeItemMenuProvider } from "./components/TradeItemMenu.js";
import { UpgradePlanPanel } from "./components/UpgradePlanPanel.js";
import {
  type McpCopyMode,
  type WorkbenchPanel,
  WorkbenchTools,
} from "./components/WorkbenchTools.js";
import { WorkspaceSidebar } from "./components/WorkspaceSidebar.js";
import { type BuildDraft, jewelGear, type PackTarget, packItem } from "./lib/backpack.js";
import { characterDisplayName } from "./lib/character-display.js";
import { useLanguage } from "./lib/i18n.js";
import { ensureCnModsDictLoaded, translateClass } from "./lib/poe2-cn-dict.js";
import { mergeCandidateIntoPlanInput } from "./lib/upgrade-plan.js";
import { getWeGameShareSource, saveWeGameShareSource } from "./lib/wegame-refresh.js";
import type { ItemPreview, TreePreview, ViewKey } from "./types.js";
import { type CharacterAction, CharacterSelectView } from "./views/CharacterSelectView.js";
import { OverviewView } from "./views/OverviewView.js";
import { TalentView } from "./views/TalentView.js";

const CN_LEAGUE_STORAGE_KEY = "poe2-copilot.cn-trade-league";
const AFFIX_MIN_PERCENT_STORAGE_KEY = "poe2-copilot.trade-affix-min-percent";

export function App() {
  const { t, game, language } = useLanguage();
  const daemon = useDaemon();
  const desktopUpdate = useDesktopUpdate(
    daemon.status?.desktopVersion,
    daemon.desktopInstallerState,
  );
  const assetPacks = useAssetPacks(daemon.lastEvent, (installed) => {
    if (installed.packId === "pack-pob2") {
      void daemon.refresh();
      setSimulationRevision((value) => value + 1);
    }
    if (installed.packId === "pack-dict") {
      void ensureCnModsDictLoaded();
    }
    if (installed.packId === "pack-icons") {
      notifyIconsPackInstalled();
    }
  });
  const [view, setView] = useState<ViewKey>("overview");
  const [showCharacters, setShowCharacters] = useState(true);
  const [characterAction, setCharacterAction] = useState<CharacterAction | null>(null);
  const [characterError, setCharacterError] = useState<string | null>(null);
  const [shareCodeFallback, setShareCodeFallback] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, BuildDraft>>({});
  const [saving, setSaving] = useState(false);
  const [saveAsAlias, setSaveAsAlias] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [preferredId, setPreferredId] = useState<string | null>(null);
  const selectedId =
    preferredId ??
    daemon.activeBuildId ??
    daemon.playerBuildId ??
    daemon.builds[0]?.buildId ??
    null;
  const [importOpen, setImportOpen] = useState(false);
  const [refreshingWeGame, setRefreshingWeGame] = useState(false);
  const [weGamePromptBuildId, setWeGamePromptBuildId] = useState<string | null>(null);
  const [weGamePromptUrl, setWeGamePromptUrl] = useState("");
  const [analysisModal, setAnalysisModal] = useState<"damage" | "survival" | null>(null);
  const [panel, setPanel] = useState<WorkbenchPanel | null>(null);
  const [backpackTarget, setBackpackTarget] = useState<PackTarget | null>(null);
  const [backpackCategory, setBackpackCategory] = useState<BackpackItem["kind"]>("gear");
  const [notice, setNotice] = useState<string | null>(null);
  const [aiNotice, setAiNotice] = useState<{
    message: string;
    level: "info" | "warn" | "success";
    seq: number;
  } | null>(null);
  const [treePreview, setTreePreview] = useState<TreePreview | null>(null);
  const [craft, setCraft] = useState<{
    buildId: string;
    slot: string;
    preview?: ItemPreview;
    fromBackpack?: boolean;
  } | null>(null);
  const [plans, setPlans] = useState<PlanSummary[]>([]);
  const [activePlan, setActivePlan] = useState<UpgradePlan | null>(null);
  const [planPanelOpen, setPlanPanelOpen] = useState(false);
  const [planBusy, setPlanBusy] = useState(false);
  const [bargainSlot, setBargainSlot] = useState<string | null>(null);
  const [exportingHtml, setExportingHtml] = useState(false);
  const [lastExport, setLastExport] = useState<PlanExportHtmlOutput | null>(null);
  const [copyingMcp, setCopyingMcp] = useState(false);
  const [tradeLeague, setTradeLeague] = useState(() => {
    const stored = TradeItemLinkInputSchema.shape.league.safeParse(
      localStorage.getItem(CN_LEAGUE_STORAGE_KEY),
    );
    return stored.success ? stored.data : "";
  });
  const [affixMinPercent, setAffixMinPercent] = useState(() => {
    const raw = localStorage.getItem(AFFIX_MIN_PERCENT_STORAGE_KEY);
    const stored = TradeItemLinkInputSchema.shape.affixMinPercent.safeParse(
      raw?.trim() ? Number(raw) : undefined,
    );
    return stored.success ? stored.data : DEFAULT_TRADE_AFFIX_MIN_PERCENT;
  });
  const { data: viewData, reload } = useBuildData(showCharacters ? null : selectedId);
  const effectiveTradeLeague = tradeLeague.trim() || viewData.cnLeague || DEFAULT_CN_TRADE_LEAGUE;

  const baseline: BuildDraft = {
    activeWeaponSet: viewData.activeWeaponSet,
    gear: viewData.gear,
    hashes: viewData.tree?.hashes ?? [],
    jewels: viewData.tree?.jewels ?? [],
    skills: viewData.skills,
    backpack: viewData.backpack,
  };
  const draft = selectedId ? (drafts[selectedId] ?? baseline) : baseline;
  const draftReady = !viewData.loading && viewData.summary?.buildId === selectedId;
  const pobEngineReady = daemon.status?.pobEngineReady ?? false;
  const previewHashes = treePreview?.buildId === selectedId ? treePreview.nodes : draft.hashes;
  const nodesOverride =
    draftReady && JSON.stringify(previewHashes) !== JSON.stringify(baseline.hashes)
      ? previewHashes
      : undefined;
  const gearOverride =
    draftReady && JSON.stringify(draft.gear) !== JSON.stringify(baseline.gear)
      ? draft.gear
      : undefined;
  const jewelsOverride =
    draftReady && JSON.stringify(draft.jewels) !== JSON.stringify(baseline.jewels)
      ? draft.jewels
      : undefined;
  const skillsOverride =
    draftReady && JSON.stringify(draft.skills) !== JSON.stringify(baseline.skills)
      ? draft.skills
      : undefined;
  const weaponSetOverride =
    draftReady && draft.activeWeaponSet !== baseline.activeWeaponSet
      ? draft.activeWeaponSet
      : undefined;
  const usingDraft = !!(
    nodesOverride ||
    gearOverride ||
    jewelsOverride ||
    skillsOverride ||
    weaponSetOverride
  );
  const [simulationRevision, setSimulationRevision] = useState(0);
  const refreshSimulation = () => setSimulationRevision((value) => value + 1);
  const baselineInput = useMemo<SimCalcStatsInput | null>(
    () =>
      !showCharacters && selectedId && pobEngineReady
        ? { buildId: selectedId, preset: "mapping" }
        : null,
    [pobEngineReady, selectedId, showCharacters],
  );
  const draftInput = useMemo<SimCalcStatsInput | null>(
    () =>
      baselineInput && usingDraft
        ? {
            ...baselineInput,
            nodesOverride,
            gearOverride,
            jewelsOverride,
            skillsOverride,
            weaponSetOverride,
          }
        : null,
    [
      baselineInput,
      usingDraft,
      nodesOverride,
      gearOverride,
      jewelsOverride,
      skillsOverride,
      weaponSetOverride,
    ],
  );
  const baselineSimulation = useBuildSimulation(baselineInput, simulationRevision + revision);
  const draftSimulation = useBuildSimulation(draftInput, simulationRevision + revision, 350);
  const simulation = usingDraft ? draftSimulation : baselineSimulation;
  const activeWeaponSet = draft.activeWeaponSet ?? viewData.activeWeaponSet;
  const activeDefense = simulation.stats ?? (usingDraft ? null : viewData.defense);
  const openEquipmentPicker = (target: PackTarget) => {
    setBackpackTarget(target);
    setBackpackCategory(target.kind);
    setPanel("backpack");
  };
  const dirty =
    selectedId !== null &&
    drafts[selectedId] !== undefined &&
    (viewData.loading || JSON.stringify(draft) !== JSON.stringify(baseline));
  const changeDraft = (value: BuildDraft) => {
    if (selectedId && !saving && !viewData.loading && viewData.summary?.buildId === selectedId)
      setDrafts((previous) => {
        const next = { ...previous };
        if (JSON.stringify(value) === JSON.stringify(baseline)) delete next[selectedId];
        else next[selectedId] = value;
        return next;
      });
  };
  const pack = (item: BackpackItem) => {
    if (selectedId && !saving && !viewData.loading && viewData.summary?.buildId === selectedId)
      setDrafts((previous) => {
        const current = previous[selectedId] ?? baseline;
        return { ...previous, [selectedId]: { ...current, backpack: [...current.backpack, item] } };
      });
  };
  const save = async (mode: "overwrite" | "save_as", customAlias?: string) => {
    if (!selectedId || viewData.loading || saving || viewData.summary?.buildId !== selectedId)
      return;
    const alias = mode === "save_as" ? customAlias?.trim() : undefined;
    if (mode === "save_as" && !alias) return;
    setSaving(true);
    const result = await api.post<BuildSaveOutput>(
      `/api/v1/builds/${encodeURIComponent(selectedId)}/save`,
      {
        mode,
        ...(alias !== undefined ? { alias } : {}),
        ...(JSON.stringify(draft.gear) !== JSON.stringify(baseline.gear)
          ? { gear: draft.gear }
          : {}),
        ...(JSON.stringify(draft.hashes) !== JSON.stringify(baseline.hashes)
          ? { treeHashes: draft.hashes }
          : {}),
        ...(JSON.stringify(draft.jewels) !== JSON.stringify(baseline.jewels)
          ? { treeJewels: draft.jewels }
          : {}),
        ...(JSON.stringify(draft.skills) !== JSON.stringify(baseline.skills)
          ? { skills: draft.skills }
          : {}),
        ...(weaponSetOverride !== undefined ? { activeWeaponSet: weaponSetOverride } : {}),
        backpack: draft.backpack,
      },
    );
    setSaving(false);
    if (!result.ok || !result.data) {
      setNotice(errorText(result));
      return;
    }
    setSaveAsAlias(null);
    setDrafts((previous) => {
      const next = { ...previous };
      delete next[selectedId];
      return next;
    });
    setPreferredId(result.data.build.buildId);
    setTreePreview(null);
    setRevision((value) => value + 1);
    reload();
    void daemon.refresh();
    setNotice(mode === "save_as" ? "已另存为新方案。" : "存档已保存，PoB2 数据已同步。");
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: 重复 AI 定位指令和角色切换也需要滚动
  useEffect(() => {
    if (!showCharacters && view === "talent") {
      document.getElementById("talent-section")?.scrollIntoView({ behavior: "smooth" });
    } else {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [showCharacters, view, selectedId, daemon.uiAction?.seq, viewData.summary?.buildId]);

  // 外部导入时跟随服务端的激活构筑；AI 显式选中的构筑不被异步列表刷新覆盖。
  useEffect(() => {
    if (daemon.lastEvent?.type === "build_deleted") {
      const deleted = BuildDeleteOutputSchema.safeParse(daemon.lastEvent.payload);
      if (deleted.success) {
        const { buildId } = deleted.data;
        setPreferredId((id) => (id === buildId ? null : id));
        setDrafts((previous) => {
          if (previous[buildId] === undefined) return previous;
          const next = { ...previous };
          delete next[buildId];
          return next;
        });
        setTreePreview((preview) => (preview?.buildId === buildId ? null : preview));
        setCraft((preview) => (preview?.buildId === buildId ? null : preview));
      }
    }
    const selection =
      daemon.lastEvent?.type === "build_selection_changed"
        ? BuildSelectOutputSchema.safeParse(daemon.lastEvent.payload)
        : null;
    if (
      daemon.lastEvent?.type === "build_imported" ||
      (selection?.success && selection.data.selection === "active")
    ) {
      setPreferredId(null);
      reload();
      setTreePreview(null);
      setCraft(null);
    }
  }, [daemon.lastEvent, reload]);

  const refreshPlans = useCallback(async (targetBuildId: string | null) => {
    if (!targetBuildId) {
      setPlans([]);
      return;
    }
    const res = await listPlans(targetBuildId);
    if (res.ok && res.data) {
      setPlans(res.data.plans);
    }
  }, []);

  useEffect(() => {
    if (showCharacters || !selectedId) {
      setPlans([]);
      return;
    }
    void refreshPlans(selectedId);
    setActivePlan((prev) => (prev && prev.buildId !== selectedId ? null : prev));
  }, [showCharacters, selectedId, refreshPlans]);

  const { uiAction, refresh } = daemon;
  useEffect(() => {
    if (uiAction === null) return;
    const { seq } = uiAction;
    if ("buildId" in uiAction && uiAction.buildId !== undefined) {
      setPreferredId(uiAction.buildId);
      // MCP 可能刚导入构筑，主动同步列表，保留视图指令指定的 ID。
      void refresh();
    }
    switch (uiAction.type) {
      case "focus_view":
        setShowCharacters(false);
        setImportOpen(false);
        setPanel(null);
        if (uiAction.view !== undefined) setView(uiAction.view);
        setTreePreview((previous) =>
          uiAction.view === "overview" ||
          (uiAction.buildId !== undefined && previous?.buildId !== uiAction.buildId)
            ? null
            : previous,
        );
        setCraft(null);
        setAiNotice({ message: uiAction.message ?? "已切换至推荐视图。", level: "info", seq });
        break;
      case "preview_tree":
        setShowCharacters(false);
        setImportOpen(false);
        setPanel(null);
        setView("talent");
        setCraft(null);
        setTreePreview(uiAction);
        setAiNotice({
          message: uiAction.summary ?? "正在预览推荐天赋路线（仅临时沙盒）。",
          level: "info",
          seq,
        });
        break;
      case "preview_item":
        setShowCharacters(false);
        setImportOpen(false);
        setPanel(null);
        setView("overview");
        setTreePreview(null);
        setCraft({ buildId: uiAction.buildId, slot: uiAction.slot, preview: uiAction });
        setAiNotice({
          message: uiAction.message ?? `正在模拟 ${uiAction.slot} 的推荐装备。`,
          level: "info",
          seq,
        });
        break;
      case "preview_plan":
        setShowCharacters(false);
        setImportOpen(false);
        setPanel(null);
        setView("overview");
        setTreePreview(null);
        setCraft(null);
        void Promise.all([getPlan(uiAction.planId), refreshPlans(uiAction.buildId)]).then(
          ([planRes]) => {
            if (planRes.ok && planRes.data) {
              setActivePlan(planRes.data.plan);
              setAiNotice({
                message:
                  uiAction.message ?? `已激活换装方案「${planRes.data.plan.title}」绿光预览。`,
                level: "success",
                seq,
              });
            } else {
              setAiNotice({
                message: errorText(planRes) || "换装方案读取失败。",
                level: "warn",
                seq,
              });
            }
          },
        );
        break;
      case "notify":
        setAiNotice({ message: uiAction.message, level: uiAction.level ?? "info", seq });
        break;
    }
  }, [uiAction, refresh, refreshPlans]);

  useEffect(() => {
    if (notice === null) return;
    const timer = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const selectedBuild = daemon.builds.find((build) => build.buildId === selectedId) ?? null;

  const handleImported = (buildId: string): void => {
    setImportOpen(false);
    setPreferredId(buildId);
    setView("overview");
    setTreePreview(null);
    setCraft(null);
    setShowCharacters(true);
    setCharacterError(null);
    setNotice("角色已创建。");
    void daemon.refresh();
  };

  const syncWeGameBuild = async (targetBuildId: string, shareInput: string): Promise<void> => {
    const trimmed = shareInput.trim();
    if (!trimmed || refreshingWeGame) return;
    const oldBuild = daemon.builds.find((item) => item.buildId === targetBuildId) ?? selectedBuild;
    const wasPlayer = daemon.playerBuildId === targetBuildId;
    setRefreshingWeGame(true);
    setNotice(null);
    try {
      const result = await api.post<BuildImportOutput>("/api/v1/builds/import", {
        sourceType: "wegame_share",
        payload: trimmed,
        ...(oldBuild?.alias ? { alias: oldBuild.alias } : {}),
      });
      if (!result.ok || result.data === undefined) {
        setNotice(`${t("WeGame 刷新失败：")}${errorText(result)}`);
        return;
      }
      const newId = result.data.build.buildId;
      saveWeGameShareSource(newId, trimmed);
      setWeGamePromptBuildId(null);
      setWeGamePromptUrl("");
      setDrafts((previous) => {
        const next = { ...previous };
        delete next[targetBuildId];
        return next;
      });
      setTreePreview(null);
      setCraft(null);
      setPreferredId(newId);
      if (wasPlayer) {
        await api.post<BuildSelectOutput>("/api/v1/builds/select", {
          selection: "player",
          buildId: newId,
        });
      }
      if (newId !== targetBuildId) {
        await api.post<BuildDeleteOutput>("/api/v1/builds/delete", {
          buildId: targetBuildId,
          confirm: true,
        });
      }
      await daemon.refresh();
      setRevision((value) => value + 1);
      setNotice("已从 WeGame 重新同步最新角色数据。");
    } finally {
      setRefreshingWeGame(false);
    }
  };

  const handleRefreshWeGame = (): void => {
    if (!selectedBuild || refreshingWeGame || selectedBuild.sourceType !== "wegame_share") return;
    const saved = getWeGameShareSource(selectedBuild.buildId);
    if (saved) {
      void syncWeGameBuild(selectedBuild.buildId, saved);
    } else {
      setWeGamePromptUrl("");
      setWeGamePromptBuildId(selectedBuild.buildId);
    }
  };

  const openCharacters = () => {
    setShowCharacters(true);
    setPanel(null);
    setTreePreview(null);
    setCraft(null);
  };

  const selectCharacter = async (selection: "active" | "player", id: string) => {
    if (characterAction) return;
    const buildId = selection === "player" && daemon.playerBuildId === id ? null : id;
    setCharacterAction({ buildId: id, kind: selection === "active" ? "select" : "player" });
    setCharacterError(null);
    const result = await api.post<BuildSelectOutput>("/api/v1/builds/select", {
      selection,
      buildId,
    });
    if (!result.ok || !result.data) {
      setCharacterError(errorText(result) || "角色选择保存失败。");
    } else {
      await daemon.refresh();
      if (selection === "active") {
        setPreferredId(null);
        setView("overview");
        setTreePreview(null);
        setCraft(null);
        setShowCharacters(false);
      } else {
        setNotice(buildId === null ? "已取消玩家角色标记。" : "已设为玩家角色。");
      }
    }
    setCharacterAction(null);
  };

  const shareCharacter = async (buildId: string) => {
    if (characterAction) return;
    setCharacterAction({ buildId, kind: "share" });
    setCharacterError(null);
    const result = await api.post<BuildExportOutput>("/api/v1/builds/export", {
      buildId,
      detail: "share",
    });
    const code = result.data?.shareCode;
    if (!result.ok || !code) {
      setCharacterError(errorText(result) || "角色分享码生成失败。");
    } else {
      try {
        await navigator.clipboard.writeText(code);
        setNotice("角色分享码已复制。");
      } catch {
        setShareCodeFallback(code);
      }
    }
    setCharacterAction(null);
  };

  const deleteCharacter = async (buildId: string): Promise<string | null> => {
    setCharacterAction({ buildId, kind: "delete" });
    setCharacterError(null);
    const result = await api.post<BuildDeleteOutput>("/api/v1/builds/delete", {
      buildId,
      confirm: true,
    });
    if (result.ok && result.data) {
      setPreferredId((id) => (id === buildId ? null : id));
      setDrafts((previous) => {
        const next = { ...previous };
        delete next[buildId];
        return next;
      });
      await daemon.refresh();
      setNotice(result.hints?.[0] ?? "角色已删除。");
    }
    setCharacterAction(null);
    return result.ok ? null : errorText(result) || t("角色删除失败。");
  };

  const copyMcpConfig = async (mode: McpCopyMode): Promise<void> => {
    setCopyingMcp(true);
    try {
      const httpUrl = McpHttpUrlSchema.safeParse(daemon.status?.mcpHttpUrl);
      if (mode === "workbuddy" && !httpUrl.success) {
        setNotice("本机 MCP 服务尚未就绪，请刷新数据后重试。");
        return;
      }
      const useHttp = mode !== "stdio" && httpUrl.success;
      let config: { mcpServers: Record<string, unknown> };
      if (useHttp) {
        config = {
          mcpServers: { "poe2-copilot": { type: "streamableHttp", url: httpUrl.data } },
        };
      } else {
        const result = await api.get<typeof config>("/api/v1/system/mcp-config");
        if (!result.ok || result.data === undefined) {
          setNotice(`读取 MCP 配置失败：${errorText(result)}`);
          return;
        }
        config = result.data;
      }
      const json = JSON.stringify(config, null, 2);
      if (mode === "guide") {
        const guideUrl = new URL(
          MCP_GUIDE_PATH,
          httpUrl.success ? httpUrl.data : window.location.href,
        );
        await navigator.clipboard.writeText(
          [
            "请先阅读 PoE2 Copilot MCP 使用指南",
            guideUrl.href,
            "",
            "然后使用下方配置接入 MCP。连接后调用 system_status 和 build_list 验证连接。若无法读取本机文档，接入后通过 tools/list 查看工具和参数。连接失败时请说明卡在哪一步。",
            "",
            "```json",
            json,
            "```",
          ].join("\n"),
        );
        setNotice("AI 接入说明已复制，可直接粘贴到 AI 对话。");
      } else {
        await navigator.clipboard.writeText(json);
        setNotice(
          mode === "workbuddy"
            ? "配置已复制。请在 WorkBuddy 的「自定义连接器 → 配置 MCP」中粘贴并启用。"
            : "stdio 配置已复制，可粘贴到支持 stdio 的 MCP 设置。",
        );
      }
    } catch {
      setNotice("复制失败，请检查剪贴板权限后重试。");
    } finally {
      setCopyingMcp(false);
    }
  };

  const currentBuildPlan =
    activePlan && selectedBuild && activePlan.buildId === selectedBuild.buildId
      ? activePlan
      : null;

  const handleSelectPlan = async (planId: string): Promise<void> => {
    setPlanBusy(true);
    const res = await getPlan(planId);
    setPlanBusy(false);
    if (res.ok && res.data) {
      setActivePlan(res.data.plan);
      setNotice(`已开启方案「${res.data.plan.title}」绿光预览。`);
    } else {
      setNotice(errorText(res));
    }
  };

  const handleTogglePlanItem = async (slot: string, nextStatus: PlanItemStatus): Promise<void> => {
    if (!currentBuildPlan) return;
    setPlanBusy(true);
    const res = await updatePlanItemState(currentBuildPlan.planId, slot, nextStatus);
    setPlanBusy(false);
    if (res.ok && res.data) {
      setActivePlan(res.data.plan);
      void refreshPlans(currentBuildPlan.buildId);
    } else {
      setNotice(errorText(res));
    }
  };

  const handleApplyPlan = async (planId: string, onlyBought: boolean): Promise<void> => {
    if (!selectedId) return;
    setPlanBusy(true);
    const res = await applyPlanToBuild(planId, { onlyBought });
    setPlanBusy(false);
    if (!res.ok || !res.data) {
      setNotice(errorText(res));
      return;
    }
    setDrafts((previous) => {
      const next = { ...previous };
      delete next[selectedId];
      return next;
    });
    if (!onlyBought) {
      setActivePlan(null);
      setPlanPanelOpen(false);
    }
    setRevision((value) => value + 1);
    reload();
    void daemon.refresh();
    void refreshPlans(selectedId);
    setNotice(
      `已将 ${res.data.appliedSlots.length} 个部位写入角色存档（${res.data.movedToBackpack} 件旧装已移入背包）。`,
    );
  };

  const handleDeletePlan = async (planId: string): Promise<void> => {
    setPlanBusy(true);
    const res = await deletePlan(planId);
    setPlanBusy(false);
    if (!res.ok) {
      setNotice(errorText(res));
      return;
    }
    if (activePlan?.planId === planId) {
      setActivePlan(null);
    }
    void refreshPlans(selectedId);
    setNotice("换装方案已删除。");
  };

  const handleExportHtml = async (explicitPlanId?: string): Promise<void> => {
    const targetPlanId = explicitPlanId ?? currentBuildPlan?.planId;
    if (!targetPlanId && !selectedId) return;
    setExportingHtml(true);
    const res = await exportPlanHtml(
      targetPlanId
        ? { planId: targetPlanId, embedTree: true }
        : { buildId: selectedId ?? "", embedTree: true },
    );
    setExportingHtml(false);
    if (!res.ok || !res.data) {
      setNotice(errorText(res));
      return;
    }
    setLastExport(res.data);
    setNotice(`已导出离线网页：${res.data.fileName}`);
  };

  const handleAddCandidateToPlan = async (
    slot: string,
    candidate: TradeSearchCandidate,
    budgetLabel: string,
  ): Promise<void> => {
    if (!selectedBuild) return;
    const title = viewData.summary
      ? characterDisplayName(viewData.summary, game, language)
      : selectedBuild.alias || selectedBuild.characterName || "角色";
    const input = mergeCandidateIntoPlanInput({
      buildId: selectedBuild.buildId,
      buildTitle: title,
      existingPlan: currentBuildPlan,
      slot,
      candidate,
      currentGear: draft.gear,
      budgetLabel,
    });
    const res = await createPlan(input);
    if (!res.ok || !res.data) {
      setNotice(errorText(res));
      return;
    }
    setActivePlan(res.data.plan);
    void refreshPlans(selectedBuild.buildId);
    setBargainSlot(null);
    setNotice(`已将 ${candidate.name || candidate.baseType || slot} 加入换装方案并开启绿光预览。`);
  };

  const effectiveTopBarSimulation =
    currentBuildPlan?.afterStats != null
      ? {
          pending: false,
          stats: currentBuildPlan.afterStats,
          error: "",
          warnings: currentBuildPlan.afterStats.engineWarnings ?? [],
        }
      : simulation;
  const effectiveTopBarDefense = currentBuildPlan?.afterStats ?? activeDefense;
  const activePlanProgress = currentBuildPlan
    ? {
        bought: currentBuildPlan.slotChanges.filter((c) => c.status === "bought").length,
        total: currentBuildPlan.slotChanges.length,
      }
    : null;

  return (
    <TradeItemMenuProvider
      league={effectiveTradeLeague}
      affixMinPercent={affixMinPercent}
      {...(!showCharacters && selectedBuild !== null
        ? { onOpenBargainSearch: (slot: string) => setBargainSlot(slot) }
        : {})}
    >
      <div className="min-h-screen pl-(--sidebar-width) [--sidebar-width:60px]">
        <WorkspaceSidebar
          activity={daemon.agentActivity}
          connected={daemon.wsConnected}
          homeActive={!showCharacters && view === "overview"}
          charactersActive={showCharacters}
          onCharacters={openCharacters}
          settingsOpen={panel === "settings"}
          backpackOpen={panel === "backpack"}
          onBackpack={() => {
            setBackpackTarget(null);
            setPanel("backpack");
          }}
          updateAvailable={desktopUpdate.update?.status === "available"}
          updateReadyVersion={
            desktopUpdate.installer.status === "ready" ? desktopUpdate.installer.version : null
          }
          onRestartUpdate={desktopUpdate.install}
          onSettings={() => setPanel("settings")}
          onHome={() => {
            if (selectedId === null) {
              openCharacters();
              return;
            }
            setShowCharacters(false);
            setView("overview");
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        />
        <TopBar
          inCharacterSelect={showCharacters}
          selected={selectedBuild}
          onCharacters={openCharacters}
          refreshingWeGame={refreshingWeGame}
          onRefreshWeGame={handleRefreshWeGame}
          dirty={dirty}
          saving={saving || viewData.loading}
          onSave={() => void save("overwrite")}
          onSaveAs={() =>
            setSaveAsAlias(
              t(
                "{0} - 新方案",
                viewData.summary
                  ? characterDisplayName(viewData.summary, game, language)
                  : t("角色"),
              ),
            )
          }
          official={viewData.officialPanel}
          defense={effectiveTopBarDefense}
          pobEngineReady={pobEngineReady || currentBuildPlan?.afterStats != null}
          usingDraft={usingDraft || currentBuildPlan !== null}
          simulation={effectiveTopBarSimulation}
          onOpenDamage={() => setAnalysisModal("damage")}
          onOpenSurvival={() => setAnalysisModal("survival")}
          planCount={plans.length}
          activePlanProgress={activePlanProgress}
          exportingHtml={exportingHtml}
          onOpenPlanPanel={() => setPlanPanelOpen(true)}
          onExportHtml={() => void handleExportHtml()}
        />

        <div className="mx-auto max-w-[1568px]">
          <main className="min-w-0 px-3 pb-20 pt-3 sm:px-4">
            {aiNotice !== null && (
              <div
                key={aiNotice.seq}
                role="status"
                className={`mb-4 flex items-start gap-3 rounded border px-4 py-3 text-sm ${aiNotice.level === "warn" ? "border-orange-500/50 bg-orange-950/40 text-orange-200" : aiNotice.level === "success" ? "border-emerald-500/50 bg-emerald-950/40 text-emerald-200" : "border-cyan-500/50 bg-cyan-950/40 text-cyan-200"} ${uiAction?.type === "notify" && (craft !== null || importOpen) ? "fixed right-4 top-[calc(1rem+env(titlebar-area-height,0px))] z-[200] max-w-[min(480px,90vw)] backdrop-blur-xl shadow-xl" : ""}`}
              >
                <span className="flex-1 whitespace-pre-wrap break-words">
                  <b>{t("AI 助手：")}</b>
                  {t(aiNotice.message)}
                </span>
                <button
                  type="button"
                  className="poe-btn shrink-0"
                  aria-label={t("关闭 AI 通知")}
                  onClick={() => setAiNotice(null)}
                >
                  {t("关闭 ×")}
                </button>
              </div>
            )}
            {showCharacters ? (
              <CharacterSelectView
                builds={daemon.builds}
                selectedId={selectedId}
                playerBuildId={daemon.playerBuildId}
                draftIds={Object.keys(drafts)}
                error={characterError ? t(characterError) : daemon.error ? t(daemon.error) : null}
                loading={daemon.status === null && daemon.error === null}
                pending={characterAction}
                onCreate={() => setImportOpen(true)}
                onSelect={(id) => void selectCharacter("active", id)}
                onPlayer={(id) => void selectCharacter("player", id)}
                onShare={(id) => void shareCharacter(id)}
                onDelete={deleteCharacter}
              />
            ) : (
              <>
                {viewData.loading && <p className="mb-2 text-xs text-gold">{t("加载中...")}</p>}

                {viewData.error !== null && (
                  <div className="mb-3 rounded border border-red-500/40 bg-red-950/30 px-3 py-2 text-[11px] text-red-300">
                    {t(viewData.error)}
                  </div>
                )}

                {selectedBuild === null ? (
                  <div className="poe-card-frame p-6 text-center text-xs text-slate-500">
                    {t("请选择需要查看的角色。")}
                  </div>
                ) : (
                  <div inert={viewData.loading || saving}>
                    <OverviewView
                      key={`${selectedBuild.buildId}:${revision}`}
                      draft={draft}
                      onChange={changeDraft}
                      build={selectedBuild}
                      data={viewData}
                      onSelect={openEquipmentPicker}
                      simulation={simulation}
                      usingDraft={usingDraft}
                      pobEngineReady={pobEngineReady}
                      onRefreshSimulation={refreshSimulation}
                      onOpenDamageAnalysis={() => setAnalysisModal("damage")}
                      onOpenSurvivalAnalysis={() => setAnalysisModal("survival")}
                      activePlan={currentBuildPlan}
                      onOpenPlanPanel={() => setPlanPanelOpen(true)}
                      onOpenBargainSearch={(slot) => setBargainSlot(slot)}
                    />
                    <section
                      id="talent-section"
                      aria-label={t("天赋与珠宝")}
                      className="mt-3 lg:scroll-mt-20"
                    >
                      <TalentView
                        key={`${selectedBuild.buildId}:${revision}`}
                        draftHashes={
                          viewData.loading ||
                          JSON.stringify(draft.hashes) === JSON.stringify(baseline.hashes)
                            ? null
                            : draft.hashes
                        }
                        draftJewels={draft.jewels}
                        onRemoveJewel={(jewel) =>
                          changeDraft({
                            ...draft,
                            jewels: draft.jewels.filter((entry) => entry !== jewel),
                            backpack: [
                              ...draft.backpack,
                              packItem(jewelGear(jewel), "unequipped", "jewel"),
                            ],
                          })
                        }
                        onHashesChange={(hashes, removed) => {
                          setTreePreview(null);
                          changeDraft({
                            ...draft,
                            hashes: hashes ?? baseline.hashes,
                            jewels: draft.jewels.filter((jewel) => !removed.includes(jewel)),
                            backpack: [
                              ...draft.backpack,
                              ...removed.map((jewel) =>
                                packItem(jewelGear(jewel), "unequipped", "jewel"),
                              ),
                            ],
                          });
                        }}
                        tree={viewData.tree}
                        baselineSimulation={baselineSimulation}
                        simulation={simulation}
                        usingDraft={usingDraft}
                        refreshSimulation={refreshSimulation}
                        buildId={selectedBuild.buildId}
                        buildLevel={selectedBuild.level}
                        sourceType={selectedBuild.sourceType}
                        progressPhrase={viewData.progressPhrase}
                        officialSpirit={
                          viewData.officialPanel?.spirit ?? viewData.spirit?.max ?? null
                        }
                        ascendancy={translateClass(
                          selectedBuild.ascendancy?.trim() || selectedBuild.className,
                        )}
                        onDismissPreview={() => setTreePreview(null)}
                        pobEngineReady={daemon.status?.pobEngineReady ?? false}
                        preview={
                          treePreview?.buildId === selectedBuild.buildId ? treePreview : null
                        }
                        onSelectJewel={(slot) => openEquipmentPicker({ kind: "jewel", slot })}
                        assetPacks={assetPacks}
                      />
                    </section>
                  </div>
                )}
              </>
            )}
          </main>
        </div>

        <WorkbenchTools
          desktopUpdate={desktopUpdate}
          assetPacks={assetPacks}
          panel={panel}
          onPanelChange={setPanel}
          status={daemon.status}
          wsConnected={daemon.wsConnected}
          mcpClients={daemon.mcpClients}
          copying={copyingMcp}
          notice={notice}
          tradeLeague={tradeLeague}
          affixMinPercent={affixMinPercent}
          onAffixMinPercentChange={(percent) => {
            setAffixMinPercent(percent);
            localStorage.setItem(AFFIX_MIN_PERCENT_STORAGE_KEY, String(percent));
          }}
          onTradeLeagueChange={(league) => {
            setTradeLeague(league);
            localStorage.setItem(CN_LEAGUE_STORAGE_KEY, league.trim());
          }}
          onCopyMcp={(transport) => void copyMcpConfig(transport)}
          onRefresh={() => {
            void daemon.refresh();
            reload();
          }}
          buildId={selectedBuild?.buildId ?? null}
          buildReady={!viewData.loading && !saving && viewData.summary?.buildId === selectedId}
          data={viewData}
          draft={draft}
          backpackTarget={backpackTarget}
          backpackCategory={backpackCategory}
          onTargetSelected={() => {
            setBackpackTarget(null);
            setPanel(null);
          }}
          lastEvent={daemon.lastEvent}
          onChange={changeDraft}
          onPack={pack}
          onOpenCraft={(slot) => {
            if (selectedBuild !== null) {
              setPanel(null);
              setCraft({ buildId: selectedBuild.buildId, slot, fromBackpack: true });
            }
          }}
          activePlan={currentBuildPlan}
        />

        <UpgradePlanPanel
          open={planPanelOpen && !showCharacters && selectedBuild !== null}
          onClose={() => setPlanPanelOpen(false)}
          plans={plans}
          activePlan={currentBuildPlan}
          busy={planBusy || exportingHtml}
          onSelectPlan={(planId) => void handleSelectPlan(planId)}
          onClearPreview={() => {
            setActivePlan(null);
            setNotice("已退出换装方案预览，恢复角色原装备显示。");
          }}
          onToggleItemStatus={(slot, nextStatus) => void handleTogglePlanItem(slot, nextStatus)}
          onOpenBargainForSlot={(slot) => setBargainSlot(slot)}
          onExportHtml={(planId) => void handleExportHtml(planId)}
          onApplyToBuild={(planId, onlyBought) => void handleApplyPlan(planId, onlyBought)}
          onDeletePlan={(planId) => void handleDeletePlan(planId)}
        />

        {selectedBuild !== null && (
          <BargainSearchModal
            open={bargainSlot !== null && !showCharacters}
            initialSlot={bargainSlot}
            buildId={selectedBuild.buildId}
            league={effectiveTradeLeague}
            defense={activeDefense}
            official={viewData.officialPanel}
            onClose={() => setBargainSlot(null)}
            onOpenSettings={() => setPanel("settings")}
            onAddToPlan={handleAddCandidateToPlan}
          />
        )}

        {lastExport !== null && (
          <div
            role="status"
            className="poe-card-frame fixed bottom-16 right-5 z-50 flex max-w-[min(460px,calc(100vw-2.5rem))] flex-col gap-2 bg-abyss/95 p-3.5 text-xs text-slate-200 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-semibold text-gold">{t("1:1 离线单文件网页已生成")}</p>
                <p className="mt-0.5 break-all font-mono text-[11px] text-slate-400">
                  {lastExport.filePath}
                </p>
              </div>
              <button
                type="button"
                className="poe-btn whitespace-nowrap shrink-0"
                onClick={() => setLastExport(null)}
              >
                {t("关闭")}
              </button>
            </div>
            {lastExport.previewUrl && (
              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <a
                  href={`${lastExport.previewUrl}?download=1`}
                  download={lastExport.fileName}
                  className="poe-btn whitespace-nowrap shrink-0 no-underline"
                >
                  {t("下载 .html 文件")}
                </a>
                <a
                  href={lastExport.previewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="poe-btn-gold whitespace-nowrap shrink-0 no-underline"
                >
                  {t("打开离线网页预览 ↗")}
                </a>
              </div>
            )}
          </div>
        )}

        <ImportDialog
          open={importOpen}
          onClose={() => setImportOpen(false)}
          onImported={handleImported}
        />
        {weGamePromptBuildId !== null && (
          <div className="fixed inset-0 z-[180] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
            <div className="poe-card-frame w-full max-w-md space-y-3 bg-abyss/95 p-5 text-xs">
              <h3 className="text-sm font-semibold text-gold">{t("填写 WeGame 分享链接")}</h3>
              <p className="leading-relaxed text-slate-300">
                {t(
                  "该角色是升级前导入的存档，暂未记录分享链接。填写一次后将仅保存在本地，后续点击「刷新」即可一键同步。",
                )}
              </p>
              <input
                type="text"
                value={weGamePromptUrl}
                onChange={(event) => setWeGamePromptUrl(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && weGamePromptUrl.trim()) {
                    void syncWeGameBuild(weGamePromptBuildId, weGamePromptUrl);
                  }
                }}
                placeholder="https://www.wegame.com.cn/helper/poe2/#/share/..."
                className="w-full rounded border border-gold-dim/50 bg-black/70 px-3 py-2 text-xs text-slate-100 outline-none focus:border-gold"
              />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  className="poe-btn"
                  disabled={refreshingWeGame}
                  onClick={() => setWeGamePromptBuildId(null)}
                >
                  {t("取消")}
                </button>
                <button
                  type="button"
                  className="poe-btn-gold"
                  disabled={refreshingWeGame || !weGamePromptUrl.trim()}
                  onClick={() => void syncWeGameBuild(weGamePromptBuildId, weGamePromptUrl)}
                >
                  {refreshingWeGame ? t("同步中…") : t("保存并刷新")}
                </button>
              </div>
            </div>
          </div>
        )}
        <DamageAnalysisDialog
          open={analysisModal === "damage" && !showCharacters && selectedBuild !== null}
          onClose={() => setAnalysisModal(null)}
          weaponSet={activeWeaponSet}
          official={viewData.officialPanel}
          pobEngineReady={pobEngineReady}
          usingDraft={usingDraft}
          simulation={simulation}
          onRefresh={refreshSimulation}
        />
        <SurvivalAnalysisDialog
          open={analysisModal === "survival" && !showCharacters && selectedBuild !== null}
          onClose={() => setAnalysisModal(null)}
          weaponSet={activeWeaponSet}
          official={viewData.officialPanel}
          defense={activeDefense}
          spirit={usingDraft ? null : viewData.spirit}
          characterStats={simulation.stats?.characterStats}
          vulnerabilities={usingDraft ? [] : viewData.vulnerabilities}
          pobEngineReady={pobEngineReady}
          usingDraft={usingDraft}
          simulation={simulation}
          onRefresh={refreshSimulation}
        />
        {shareCodeFallback !== null && (
          <CharacterShareDialog
            code={shareCodeFallback}
            onClose={() => setShareCodeFallback(null)}
          />
        )}

        {craft !== null && craft.buildId === selectedId && (
          <CustomItemModal
            key={`${craft.buildId}:${craft.preview?.seq ?? "manual"}:${craft.slot}`}
            buildId={craft.buildId}
            pobEngineReady={daemon.status?.pobEngineReady ?? false}
            initialSlot={craft.slot}
            preview={craft.preview ?? null}
            onPack={(item) => {
              pack(item);
              if (craft.fromBackpack) {
                setBackpackCategory(item.kind);
                setCraft(null);
                setPanel("backpack");
              }
            }}
            working={draft}
            fixedSlot={craft.fromBackpack === true && backpackTarget !== null}
            onClose={() => {
              setCraft(null);
              if (craft.fromBackpack) setPanel("backpack");
            }}
          />
        )}

        {saveAsAlias !== null && (
          <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/75 p-4">
            <form
              role="dialog"
              aria-modal="true"
              aria-label={t("另存为新方案")}
              className="poe-card-frame max-h-[90dvh] w-full max-w-md overflow-y-auto shadow-2xl"
              onSubmit={(event) => {
                event.preventDefault();
                void save("save_as", saveAsAlias);
              }}
            >
              <div className="poe-card-title justify-between">
                <span>{t("另存为新方案")}</span>
                <button type="button" className="poe-btn" onClick={() => setSaveAsAlias(null)}>
                  {t("取消")}
                </button>
              </div>
              <div className="space-y-3 p-4 text-xs">
                <p className="text-slate-400">
                  {t("将当前装备、天赋、珠宝与背包状态另存为一条独立角色存档，不覆盖原构筑。")}
                </p>
                <label className="block space-y-1">
                  <span className="text-slate-300">{t("新方案别名")}</span>
                  <input
                    type="text"
                    value={saveAsAlias}
                    onChange={(event) => setSaveAsAlias(event.target.value)}
                    className="poe-input"
                    placeholder={t("例如：血法师 - 暴击暴伤方案")}
                  />
                </label>
                <div className="flex justify-end gap-2 pt-1">
                  <button type="button" className="poe-btn" onClick={() => setSaveAsAlias(null)}>
                    {t("取消")}
                  </button>
                  <button
                    type="submit"
                    className="poe-btn-gold"
                    disabled={saving || saveAsAlias.trim().length === 0}
                  >
                    {saving ? t("保存中...") : t("确认另存为")}
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}

        {notice !== null && panel === null && (
          <div className="fixed bottom-5 right-20 z-50 max-w-[calc(100vw-6rem)] rounded border border-gold-dim/60 bg-panel px-4 py-2.5 text-xs text-slate-200 shadow-xl">
            {t(notice)}
          </div>
        )}
        {desktopUpdate.backgroundReadyVersion !== null &&
          desktopUpdate.prompt === null &&
          panel === null && (
            <div
              role="status"
              className="poe-card-frame fixed bottom-5 right-5 z-40 flex max-w-[min(420px,calc(100vw-5rem))] flex-wrap items-center gap-3 bg-abyss/95 px-4 py-3 text-xs text-slate-200 shadow-2xl"
            >
              <div className="min-w-44 flex-1">
                <p className="font-semibold text-gold">
                  {t("v{0} 已在后台安装完成", desktopUpdate.backgroundReadyVersion)}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  {t("点击「更新并重启」即可打开新版本客户端。")}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="poe-btn"
                  onClick={desktopUpdate.dismissBackgroundReady}
                >
                  {t("稍后")}
                </button>
                <button
                  type="button"
                  className="poe-btn-gold"
                  onClick={() => {
                    const readyVer = desktopUpdate.backgroundReadyVersion;
                    if (readyVer) desktopUpdate.install(readyVer);
                  }}
                >
                  {t("更新并重启")}
                </button>
              </div>
            </div>
          )}
        <DesktopUpdateDialog
          update={desktopUpdate.prompt}
          state={desktopUpdate}
          onDismiss={desktopUpdate.dismissPrompt}
        />
      </div>
    </TradeItemMenuProvider>
  );
}
