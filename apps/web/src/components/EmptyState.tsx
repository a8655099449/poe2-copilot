interface EmptyStateProps {
  daemonError: string | null;
  busy: boolean;
  onQuickSample(file: string, label: string): void;
  onOpenImport(): void;
}

export function EmptyState({ daemonError, busy, onQuickSample, onOpenImport }: EmptyStateProps) {
  return (
    <div className="mx-auto mt-10 max-w-3xl">
      <div className="poe-card p-8 text-center">
        <div className="mb-2 text-xs tracking-[0.35em] text-gold-dim">NO CHARACTER LOADED</div>
        <h1 className="mb-3 text-2xl font-bold text-gold">尚未导入国服角色</h1>
        <p className="mx-auto mb-6 max-w-xl text-xs leading-relaxed text-slate-400">
          本副屏只展示确定性数据：WeGame 官方快照或 PoB2 存档。先用 1 分钟体验内置脱敏样本，
          或通过零 Cookie 书签导出你自己的角色快照（docs/wegame-sync-guide.md）。
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <button
            type="button"
            className="poe-btn-gold"
            disabled={busy}
            onClick={() =>
              onQuickSample("/samples/sample_martial_artist_79.json", "示例 · 79 级武僧")
            }
          >
            一键导入示例 · 79 级武僧
          </button>
          <button
            type="button"
            className="poe-btn-gold"
            disabled={busy}
            onClick={() =>
              onQuickSample("/samples/sample_blood_mage_97.json", "示例 · 97 级血法师")
            }
          >
            一键导入示例 · 97 级血法师
          </button>
          <button type="button" className="poe-btn" onClick={onOpenImport}>
            导入我的角色
          </button>
        </div>
        {busy && <div className="mt-4 text-[11px] text-gold">正在导入内置样本...</div>}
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
            title: "① 采集",
            body: "游戏内 Ctrl+C 复制装备 / 换界石；或零 Cookie 书签导出角色快照。",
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
