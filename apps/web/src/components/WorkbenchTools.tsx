import {
  type BackpackItem,
  DEFAULT_CN_TRADE_LEAGUE,
  POE2_GAME_VERSION,
  type UpgradePlan,
} from "@poe2-copilot/contracts";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { AssetPacksController } from "../api/useAssetPacks.js";
import type { useDesktopUpdate } from "../api/useDesktopUpdate.js";
import { severityClass } from "../format.js";
import type { BuildDraft, PackTarget } from "../lib/backpack.js";
import { useLanguage } from "../lib/i18n.js";
import type { BuildViewData, DaemonEvent, McpClientSession, SystemStatusOutput } from "../types.js";
import { AssetPacksCard } from "./AssetPacksCard.js";
import { BackpackPanel } from "./BackpackPanel.js";
import { ClipboardPanel } from "./ClipboardPanel.js";
import { DesktopUpdatePanel } from "./DesktopUpdatePanel.js";
import { TradeAuthCard } from "./TradeAuthCard.js";

const TITLES = {
  settings: "设置",
  backpack: "角色背包",
  clipboard: "剪贴板鉴宝",
  diagnosis: "T15 猝死体检",
} as const;

export type WorkbenchPanel = keyof typeof TITLES;
export type McpCopyMode = "guide" | "workbuddy" | "stdio";

interface WorkbenchToolsProps {
  panel: WorkbenchPanel | null;
  onPanelChange(panel: WorkbenchPanel | null): void;
  status: SystemStatusOutput | null;
  desktopUpdate: ReturnType<typeof useDesktopUpdate>;
  assetPacks: AssetPacksController;
  wsConnected: boolean;
  mcpClients: McpClientSession[];
  copying: boolean;
  notice: string | null;
  tradeLeague: string;
  affixMinPercent: number;
  onAffixMinPercentChange(percent: number): void;
  onTradeLeagueChange(league: string): void;
  onCopyMcp(mode: McpCopyMode): void;
  onRefresh(): void;
  buildId: string | null;
  buildReady: boolean;
  data: BuildViewData;
  draft: BuildDraft;
  backpackTarget: PackTarget | null;
  backpackCategory: BackpackItem["kind"];
  onTargetSelected(): void;
  lastEvent: DaemonEvent | null;
  onChange(draft: BuildDraft): void;
  onPack(item: BackpackItem): void;
  onOpenCraft(slot: string): void;
  activePlan?: UpgradePlan | null | undefined;
}

function Diagnosis({ defense, officialPanel, vulnerabilities }: BuildViewData) {
  const { t, game } = useLanguage();
  return (
    <div className="space-y-3 text-xs">
      {defense && (
        <div className="poe-card-frame poe-card-frame-compact p-2.5">
          <p className="mb-1 text-slate-400">{t("PoB2 一击线（T15 参考线 8000）")}</p>
          {Object.entries(defense.maxHit).map(([type, value]) => (
            <div
              key={type}
              className={
                value === null ? "text-slate-400" : value < 8000 ? "text-ember" : "text-good"
              }
            >
              {type} · {value ?? "—"} ·{" "}
              {value === null ? t("未知") : value < 8000 ? t("危险") : t("参考达标")}
            </div>
          ))}
        </div>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {vulnerabilities.length === 0 && (
          <p className="col-span-full text-slate-400">
            {officialPanel === null && defense === null
              ? t("尚无可诊断数据。请导入角色快照或启用 Headless PoB2。")
              : t("体检未发现已知短板。")}
          </p>
        )}
        {vulnerabilities.map((item) => (
          <div
            key={`${item.code}-${item.label}`}
            className="poe-card-frame poe-card-frame-compact p-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">{t(item.label)}</span>
              <span className={`poe-chip shrink-0 ${severityClass(item.severity)}`}>
                {game.severity(item.severity)}
              </span>
            </div>
            <p className="mt-1">{t(item.detail)}</p>
            {item.metric != null && (
              <p className="mt-1">
                {t("当前值")} {item.metric}
                {item.threshold != null ? ` / 目标 ${item.threshold}` : ""}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function ConnectionStatus({ ready, children }: { ready: boolean; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-slate-300">
      <span
        aria-hidden="true"
        className={`size-1.5 shrink-0 rounded-full ${ready ? "bg-good" : "bg-slate-500"}`}
      />
      {children}
    </span>
  );
}

export function WorkbenchTools({
  panel,
  onPanelChange,
  status,
  desktopUpdate,
  assetPacks,
  wsConnected,
  mcpClients,
  copying,
  notice,
  tradeLeague,
  affixMinPercent,
  onAffixMinPercentChange,
  onTradeLeagueChange,
  onCopyMcp,
  onRefresh,
  buildId,
  buildReady,
  data,
  draft,
  backpackTarget,
  backpackCategory,
  onTargetSelected,
  lastEvent,
  onChange,
  onPack,
  onOpenCraft,
  activePlan,
}: WorkbenchToolsProps) {
  const { t, language, setLanguage } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const ready = status?.pobEngineReady ?? false;
  const [clipboardFromBackpack, setClipboardFromBackpack] = useState(false);
  const [showMcpClients, setShowMcpClients] = useState(false);
  const returnToBackpack = panel === "clipboard" && clipboardFromBackpack;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (panel === null) {
      if (element.open) element.close();
    } else {
      if (!element.open) element.showModal();
      content.current?.scrollTo({ top: 0 });
      title.current?.focus({ preventScroll: true });
    }
  }, [panel]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="workbench-panel-title"
      onCancel={(event) => {
        event.preventDefault();
        onPanelChange(null);
      }}
      className="poe-card-frame fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-1.5rem)] max-w-2xl overflow-hidden text-slate-200 open:flex open:flex-col backdrop:bg-black/70"
    >
      <div className="poe-card-title shrink-0 flex-wrap justify-between px-3">
        <h2 ref={title} id="workbench-panel-title" tabIndex={-1} className="outline-none">
          {panel === null ? "" : t(TITLES[panel])}
        </h2>
        <div className="flex items-center gap-1.5">
          {panel !== null && panel !== "settings" && panel !== "backpack" && (
            <button
              type="button"
              className="poe-btn"
              onClick={() => onPanelChange(returnToBackpack ? "backpack" : "settings")}
            >
              {returnToBackpack ? t("返回背包") : t("返回设置")}
            </button>
          )}
          <button type="button" className="poe-btn" onClick={() => onPanelChange(null)}>
            {t("关闭")}
          </button>
        </div>
      </div>
      <div ref={content} className="min-h-0 overflow-y-auto p-3">
        {notice !== null && (
          <p role="status" className="mb-3 text-xs text-slate-300">
            {t(notice)}
          </p>
        )}
        {panel === "settings" && (
          <div className="space-y-2.5">
            <section className="poe-card-frame poe-card-frame-compact p-2.5">
              <label className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-gold">
                {t("界面语言")}
                <select
                  className="poe-input max-w-48"
                  value={language}
                  onChange={(event) =>
                    setLanguage(event.currentTarget.value === "en" ? "en" : "zh-CN")
                  }
                >
                  <option value="zh-CN" lang="zh-CN">
                    简体中文
                  </option>
                  <option value="en" lang="en">
                    English
                  </option>
                </select>
              </label>
            </section>
            <section className="poe-card-frame poe-card-frame-compact space-y-2.5 p-2.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-gold-dim/25 pb-2">
                <h3 className="text-xs font-semibold text-gold">{t("系统与接入")}</h3>
                <ConnectionStatus ready={ready}>
                  {ready
                    ? t("PoB2 内核就绪{0}", status?.pobVersion ? ` · ${status.pobVersion}` : "")
                    : t("PoB2 静态模式")}
                </ConnectionStatus>
                <ConnectionStatus ready={wsConnected}>
                  {wsConnected ? t("WS 实时连接") : t("WS 连接断开")}
                </ConnectionStatus>
                {mcpClients.length === 0 ? (
                  <ConnectionStatus ready={Boolean(status?.mcpHttpUrl)}>
                    {status?.mcpHttpUrl ? t("MCP 服务已启动 · 等待连接") : t("MCP 待连接")}
                  </ConnectionStatus>
                ) : (
                  <button
                    type="button"
                    aria-expanded={showMcpClients}
                    aria-controls="settings-mcp-clients"
                    className="inline-flex items-center gap-1 rounded focus-visible:outline-2 focus-visible:outline-gold"
                    onClick={() => setShowMcpClients((visible) => !visible)}
                  >
                    <ConnectionStatus ready>
                      {t("MCP 已连接 ·")} {mcpClients.length}
                    </ConnectionStatus>
                    <span aria-hidden="true" className="text-xs text-gold">
                      {showMcpClients ? "▾" : "▸"}
                    </span>
                  </button>
                )}
              </div>
              {mcpClients.length > 0 && (
                <ul
                  id="settings-mcp-clients"
                  hidden={!showMcpClients}
                  className="space-y-1 break-words border-l border-gold-dim/30 pl-3 text-xs text-slate-300"
                >
                  {mcpClients.map((client) => (
                    <li key={client.id}>
                      {client.clientName} · {client.clientVersion ?? t("版本未知")} ·{" "}
                      {new Date(client.connectedAt).toLocaleString(language)}
                    </li>
                  ))}
                </ul>
              )}
              {status?.mcpHttpUrl && (
                <label className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  {t("MCP HTTP 地址")}
                  <input
                    className="poe-input min-w-0 flex-1 font-mono"
                    readOnly
                    value={status.mcpHttpUrl}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                </label>
              )}
              <div className="flex flex-wrap gap-2">
                <button type="button" className="poe-btn" onClick={onRefresh}>
                  {t("刷新数据")}
                </button>
                <button
                  type="button"
                  className="poe-btn-gold"
                  disabled={copying}
                  onClick={() => onCopyMcp("guide")}
                >
                  {t("复制 AI 接入说明")}
                </button>
                {status?.mcpHttpUrl && (
                  <button
                    type="button"
                    className="poe-btn"
                    disabled={copying}
                    onClick={() => onCopyMcp("workbuddy")}
                  >
                    {t("复制 WorkBuddy 配置")}
                  </button>
                )}
                <button
                  type="button"
                  className="poe-btn"
                  disabled={copying}
                  onClick={() => onCopyMcp("stdio")}
                >
                  {t("复制 stdio 配置")}
                </button>
              </div>
            </section>
            <section className="poe-card-frame poe-card-frame-compact flex flex-wrap items-center justify-between gap-2 p-2.5">
              <h3 className="text-xs font-semibold text-gold">{t("当前版本")}</h3>
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="poe-chip border-gold-dim/45 bg-gold/10 text-gold">
                  {t("流放之路 2 · {0}", POE2_GAME_VERSION)}
                </span>
                {status?.desktopVersion && (
                  <span className="poe-chip">{t("客户端 v{0}", status.desktopVersion)}</span>
                )}
                {status?.pobVersion && <span className="poe-chip">PoB2 {status.pobVersion}</span>}
              </div>
            </section>
            <DesktopUpdatePanel version={status?.desktopVersion} state={desktopUpdate} />
            <section className="poe-card-frame poe-card-frame-compact grid gap-3 p-2.5 sm:grid-cols-2 sm:gap-4">
              <div className="min-w-0 space-y-1.5">
                <label
                  htmlFor="settings-trade-league"
                  className="block text-xs font-semibold text-gold"
                >
                  {t("国服集市联赛")}
                </label>
                <input
                  id="settings-trade-league"
                  type="text"
                  className="poe-input"
                  value={tradeLeague}
                  placeholder={t(data.cnLeague ?? DEFAULT_CN_TRADE_LEAGUE)}
                  maxLength={80}
                  aria-describedby="settings-trade-league-hint"
                  onChange={(event) => onTradeLeagueChange(event.target.value)}
                />
                <p id="settings-trade-league-hint" className="text-xs text-slate-400">
                  {t("留空时跟随角色联赛，未知时使用「瓦尔克拉斯征服者」。")}
                </p>
              </div>
              <div className="min-w-0 space-y-1.5 border-t border-gold-dim/25 pt-2.5 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4">
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-gold">
                  <label htmlFor="settings-affix-min">{t("词缀数值下限")}</label>
                  <output htmlFor="settings-affix-min" className="tabular-nums">
                    {affixMinPercent}%
                  </output>
                </div>
                <input
                  id="settings-affix-min"
                  type="range"
                  className="block h-7 w-full accent-gold"
                  min={0}
                  max={100}
                  step={1}
                  aria-describedby="settings-affix-min-hint"
                  aria-valuetext={`${affixMinPercent}%`}
                  value={affixMinPercent}
                  onChange={(event) => onAffixMinPercentChange(event.currentTarget.valueAsNumber)}
                />
                <p id="settings-affix-min-hint" className="text-xs text-slate-400">
                  {t("按原装备词缀数值向下取整。0% 只要求有该词缀。")}
                </p>
              </div>
            </section>
            <TradeAuthCard />
            <AssetPacksCard state={assetPacks} />
            {buildId !== null && (
              <section className="poe-card-frame poe-card-frame-compact space-y-2.5 p-2.5">
                <h3 className="text-xs font-semibold text-gold">{t("角色工具")}</h3>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="poe-btn"
                    disabled={!buildReady}
                    onClick={() => {
                      setClipboardFromBackpack(false);
                      onPanelChange("clipboard");
                    }}
                  >
                    {t("剪贴板鉴宝")}
                  </button>
                  <button
                    type="button"
                    className="poe-btn"
                    disabled={!buildReady}
                    onClick={() => onPanelChange("diagnosis")}
                  >
                    {t("T15 猝死体检 (")}
                    {data.vulnerabilities.length})
                  </button>
                </div>
              </section>
            )}
          </div>
        )}
        {panel === "backpack" && buildId === null && (
          <p className="px-1 py-2 text-xs text-slate-400">{t("导入角色后可以使用背包。")}</p>
        )}
        {buildId !== null && (
          <div key={buildId} inert={!buildReady}>
            {panel === "backpack" && (
              <BackpackPanel
                key={JSON.stringify([backpackTarget, backpackCategory])}
                buildId={buildId}
                draft={draft}
                engineReady={ready}
                change={onChange}
                onPack={onPack}
                target={backpackTarget}
                defaultCategory={backpackCategory}
                onSelectTarget={onTargetSelected}
                onOpenCraft={onOpenCraft}
                activePlan={activePlan}
                onOpenClipboard={() => {
                  setClipboardFromBackpack(true);
                  onPanelChange("clipboard");
                }}
              />
            )}
            <div hidden={panel !== "clipboard"}>
              <ClipboardPanel
                lastEvent={lastEvent}
                buildId={buildId}
                pobEngineReady={ready}
                onPack={onPack}
              />
            </div>
            {panel === "diagnosis" && <Diagnosis {...data} />}
          </div>
        )}
      </div>
    </dialog>
  );
}
