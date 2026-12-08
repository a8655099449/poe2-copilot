import { useState } from "react";

interface EmptyStateProps {
  daemonError: string | null;
  busy: boolean;
  onQuickSample(file: string, label: string): void;
  onOpenImport(): void;
  onShareImport(url: string): void;
}

export function EmptyState({
  daemonError,
  busy,
  onQuickSample,
  onOpenImport,
  onShareImport,
}: EmptyStateProps) {
  const [shareUrl, setShareUrl] = useState("");
  const ready = shareUrl.trim().length > 0 && !busy;

  return (
    <div className="mx-auto mt-10 max-w-3xl">
      <div className="poe-card p-8 text-center">
        <div className="mb-2 text-xs tracking-[0.35em] text-gold-dim">NO CHARACTER LOADED</div>
        <h1 className="mb-3 text-2xl font-bold text-gold">尚未导入国服角色</h1>
        <p className="mx-auto mb-5 max-w-xl text-xs leading-relaxed text-slate-400">
          把 WeGame PoE2 助手中的「分享构筑」链接粘贴到下面即可一键导入（零 Cookie、匿名拉取）；
          也可先用内置脱敏样本体验。本副屏只展示确定性数据，绝不读取 Cookie 或游戏进程。
        </p>

        <div className="mx-auto mb-5 flex max-w-xl flex-col gap-2 rounded border border-gold/50 bg-gold/[0.06] p-3 text-left sm:flex-row">
          <input
            className="poe-input"
            value={shareUrl}
            onChange={(event) => setShareUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && ready) onShareImport(shareUrl.trim());
            }}
            placeholder="粘贴 WeGame 分享链接：https://www.wegame.com.cn/helper/poe2/#/share/…"
          />
          <button
            type="button"
            className="poe-btn-gold whitespace-nowrap"
            disabled={!ready}
            onClick={() => onShareImport(shareUrl.trim())}
          >
            {busy ? "导入中..." : "分享链接一键导入"}
          </button>
        </div>

        <div className="flex flex-wrap justify-center gap-3">
          <button
            type="button"
            className="poe-btn"
            disabled={busy}
            onClick={() =>
              onQuickSample("/samples/sample_martial_artist_79.json", "示例 · 79 级武僧")
            }
          >
            体验示例 · 79 级武僧
          </button>
          <button
            type="button"
            className="poe-btn"
            disabled={busy}
            onClick={() =>
              onQuickSample("/samples/sample_blood_mage_97.json", "示例 · 97 级血法师")
            }
          >
            体验示例 · 97 级血法师
          </button>
          <button type="button" className="poe-btn" onClick={onOpenImport}>
            其它导入方式（文件 / PoB2 XML）
          </button>
        </div>
        {busy && <div className="mt-4 text-[11px] text-gold">正在导入...</div>}
        {daemonError !== null && (
          <div className="mt-6 rounded border border-red-500/40 bg-red-950/30 px-3 py-2 text-[11px] text-red-300">
            守护服务未连接：{daemonError}
            <div className="mt-1 text-slate-400">
              请先运行 <span className="font-mono text-gold">pnpm dev:daemon</span>（默认
              127.0.0.1:18888），或使用 <span className="font-mono text-gold">pnpm dev</span>{" "}
              同时启动前后端。
            </div>
          </div>
        )}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {[
          {
            title: "① 分享即导入",
            body: "WeGame 助手复制分享链接 → 粘贴 → 官方接口匿名拉取角色快照，自动剥离账号标识。",
          },
          { title: "② 确定性计算", body: "Headless PoB2 精确模拟；官方快照缺失一击线时绝不伪造。" },
          {
            title: "③ 交给 Agent",
            body: "MCP / CLI 把同一份 ToolResult 开放给 AGY / Codex 编排。",
          },
        ].map((step) => (
          <div key={step.title} className="poe-card p-4">
            <div className="mb-1 text-xs font-semibold text-gold">{step.title}</div>
            <div className="text-[11px] leading-relaxed text-slate-400">{step.body}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
