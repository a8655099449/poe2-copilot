import type { TreeSkillOverride } from "@poe2-copilot/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  drawTree,
  findNodeAt,
  makeTransform,
  screenToWorld,
  type TreeTransform,
  type TreeView,
} from "../lib/tree-draw.js";
import {
  activeAscendancyOf,
  ascendancyHudOf,
  ascendancyNamesOf,
  centerAscendancyLayout,
  type LayoutNode,
  nodeTierLabel,
  stripKeywordMarkup,
  type TreeLayout,
} from "../lib/tree-layout.js";
import type { SpriteAtlas } from "../lib/tree-sprites.js";
import { useTreeImages } from "../lib/use-tree-data.js";

interface TalentCanvasProps {
  layout: TreeLayout | null;
  sprites: SpriteAtlas | null;
  loading: boolean;
  hashes: readonly number[];
  overrides: readonly TreeSkillOverride[];
  specialisationCount: number | null;
}

interface Tooltip {
  x: number;
  y: number;
  title: string;
  subtitle: string | null;
  lines: string[];
  flavour: string | null;
}

const ICON_SHEET_KEYS = [
  "normalActive",
  "normalInactive",
  "notableActive",
  "notableInactive",
  "keystoneActive",
  "keystoneInactive",
  "frame",
  "jewel",
] as const;

export function TalentCanvas({
  layout,
  sprites,
  loading,
  hashes,
  overrides,
  specialisationCount,
}: TalentCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<TreeView>({ scale: 1, offsetX: 0, offsetY: 0 });
  const transformRef = useRef<TreeTransform | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; ox: number; oy: number } | null>(null);
  const hoveredRef = useRef<number | null>(null);
  const [tooltip, setTooltip] = useState<Tooltip | null>(null);
  const [expanded, setExpanded] = useState(false);

  const allocated = useMemo(() => new Set(hashes), [hashes]);
  const buildOverrides = useMemo(
    () => new Map(overrides.map((entry) => [entry.nodeId, entry])),
    [overrides],
  );
  const ascNames = useMemo(
    () => (layout === null ? new Map() : ascendancyNamesOf(layout)),
    [layout],
  );
  const activeAsc = useMemo(
    () => (layout === null ? null : activeAscendancyOf(layout, allocated)),
    [layout, allocated],
  );
  const centered = useMemo(
    () => (layout === null ? null : centerAscendancyLayout(layout, activeAsc)),
    [layout, activeAsc],
  );
  const viewLayout = centered?.layout ?? null;
  const centeredAsc = centered?.activeAscendancy ?? null;
  const hud = useMemo(
    () => (layout === null ? null : ascendancyHudOf(layout, allocated, specialisationCount)),
    [layout, allocated, specialisationCount],
  );

  const neededImages = useMemo(() => {
    if (sprites === null) return [];
    const list = new Set<string>();
    for (const key of ICON_SHEET_KEYS) {
      const sheet = sprites[key];
      if (sheet !== undefined) list.add(sheet.filename);
    }
    if (activeAsc !== null) {
      const sheet = sprites[activeAsc.spriteKey];
      if (sheet !== undefined) list.add(sheet.filename);
    }
    return [...list];
  }, [sprites, activeAsc]);
  const imageVersion = useTreeImages(neededImages);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (canvas === null || wrap === null || viewLayout === null || sprites === null) return;
    const width = wrap.clientWidth;
    const height = wrap.clientHeight;
    if (width === 0 || height === 0) return;
    const dpr = window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (ctx === null) return;
    const transform = makeTransform(width, height, viewLayout.bounds);
    transformRef.current = transform;
    drawTree({
      ctx,
      layout: viewLayout,
      sprites,
      transform,
      view: viewRef.current,
      allocated,
      overrides: viewLayout.overrides,
      activeAscendancy: centeredAsc,
      hud,
      hoveredId: hoveredRef.current,
    });
  }, [centeredAsc, allocated, hud, viewLayout, sprites]);

  // 雪碧图逐张解码完成后重绘，图片未就绪时先用纯色图形兜底。
  useEffect(() => {
    if (imageVersion > 0) redraw();
  }, [imageVersion, redraw]);

  const fit = useCallback(
    (ids: ReadonlySet<number>) => {
      const treeLayout = viewLayout;
      const wrap = wrapRef.current;
      if (treeLayout === null || wrap === null) return;
      const transform = makeTransform(wrap.clientWidth, wrap.clientHeight, treeLayout.bounds);
      transformRef.current = transform;
      let minX = Number.POSITIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (const id of ids) {
        const node = treeLayout.nodes.get(id);
        if (node === undefined) continue;
        minX = Math.min(minX, node.x);
        minY = Math.min(minY, node.y);
        maxX = Math.max(maxX, node.x);
        maxY = Math.max(maxY, node.y);
      }
      if (!Number.isFinite(minX) && !Number.isFinite(minY)) {
        viewRef.current = { scale: 1, offsetX: 0, offsetY: 0 };
        return;
      }
      if (centeredAsc !== null) {
        const reach = centeredAsc.radius * 0.6;
        minX = Math.min(minX, centeredAsc.cx - reach);
        maxX = Math.max(maxX, centeredAsc.cx + reach);
        minY = Math.min(minY, centeredAsc.cy - reach);
        maxY = Math.max(maxY, centeredAsc.cy + reach);
      }
      const spanX = Math.max(1600, maxX - minX);
      const spanY = Math.max(1600, maxY - minY);
      const scale = Math.max(
        0.4,
        Math.min(
          30,
          Math.min(transform.width / (spanX * 1.2), transform.height / (spanY * 1.2)) /
            transform.base,
        ),
      );
      viewRef.current = {
        scale,
        offsetX: (transform.cx - (minX + maxX) / 2) * transform.base * scale,
        offsetY: (transform.cy - (minY + maxY) / 2) * transform.base * scale,
      };
    },
    [centeredAsc, viewLayout],
  );

  // 仅在天赋树或已点亮集合变化时重新聚焦；滚轮缩放/图片解码重绘不触发回位。
  const fitKeyRef = useRef<{ layout: TreeLayout; allocated: ReadonlySet<number> } | null>(null);
  useEffect(() => {
    if (viewLayout === null) return;
    const last = fitKeyRef.current;
    if (last !== null && last.layout === viewLayout && last.allocated === allocated) return;
    fitKeyRef.current = { layout: viewLayout, allocated };
    fit(allocated);
    redraw();
  }, [allocated, fit, viewLayout, redraw]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (wrap === null) return;
    const observer = new ResizeObserver(() => redraw());
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [redraw]);

  // 浏览器全屏退出（ESC / 系统按键）时同步收起视口覆盖层。
  useEffect(() => {
    const onExit = (): void => {
      if (document.fullscreenElement === null) setExpanded(false);
    };
    document.addEventListener("fullscreenchange", onExit);
    return () => document.removeEventListener("fullscreenchange", onExit);
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  const toggleFullscreen = async (): Promise<void> => {
    const wrap = wrapRef.current;
    if (wrap === null) return;
    if (expanded) {
      setExpanded(false);
      if (document.fullscreenElement !== null) {
        try {
          await document.exitFullscreen();
        } catch {
          return;
        }
      }
      return;
    }
    // 优先浏览器 Fullscreen API；被拒绝时退化为 fixed 视口覆盖层。
    setExpanded(true);
    if (typeof wrap.requestFullscreen === "function" && document.fullscreenElement === null) {
      try {
        await wrap.requestFullscreen();
      } catch {
        return;
      }
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const transform = transformRef.current;
      if (transform === null) return;
      const rect = canvas.getBoundingClientRect();
      const mouseX = event.clientX - rect.left;
      const mouseY = event.clientY - rect.top;
      const view = viewRef.current;
      const anchor = screenToWorld(transform, view, mouseX, mouseY);
      const factor = event.deltaY < 0 ? 1.18 : 1 / 1.18;
      const scale = Math.min(60, Math.max(0.35, view.scale * factor));
      viewRef.current = {
        scale,
        offsetX: mouseX - transform.width / 2 - (anchor.x - transform.cx) * transform.base * scale,
        offsetY: mouseY - transform.height / 2 - (anchor.y - transform.cy) * transform.base * scale,
      };
      redraw();
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [redraw]);

  const showTooltip = (node: LayoutNode, clientX: number, clientY: number): void => {
    const wrap = wrapRef.current;
    if (wrap === null) return;
    const rect = wrap.getBoundingClientRect();
    const buildOverride = buildOverrides.get(node.skill);
    const treeOverride = layout?.overrides.get(node.skill);
    const name = buildOverride?.name ?? treeOverride?.name ?? node.name;
    const stats =
      (buildOverride?.stats.length ?? 0) > 0
        ? buildOverride?.stats
        : (treeOverride?.stats.length ?? 0) > 0
          ? treeOverride?.stats
          : node.stats;
    const ascendancy =
      node.ascendancyId === null ? null : (ascNames.get(node.ascendancyId) ?? null);
    const subtitle = [nodeTierLabel(node), ascendancy].filter((part) => part !== null);
    setTooltip({
      x: Math.min(clientX - rect.left + 16, rect.width - 270),
      y: Math.min(clientY - rect.top + 14, rect.height - 190),
      title: name === null || name.length === 0 ? "天赋节点" : stripKeywordMarkup(name),
      subtitle: subtitle.length === 0 ? null : subtitle.join(" · "),
      lines: (stats ?? [])
        .map(stripKeywordMarkup)
        .filter((line) => line.length > 0)
        .slice(0, 7),
      flavour: node.flavour,
    });
  };

  const hoverAt = (clientX: number, clientY: number): void => {
    const transform = transformRef.current;
    const wrap = wrapRef.current;
    if (viewLayout === null || transform === null || wrap === null) return;
    const rect = wrap.getBoundingClientRect();
    const node = findNodeAt(
      viewLayout,
      transform,
      viewRef.current,
      clientX - rect.left,
      clientY - rect.top,
    );
    const nextId = node?.skill ?? null;
    if (nextId !== hoveredRef.current) {
      hoveredRef.current = nextId;
      redraw();
    }
    if (node === null) setTooltip(null);
    else showTooltip(node, clientX, clientY);
  };

  return (
    <div
      ref={wrapRef}
      className={
        expanded
          ? "fixed inset-0 z-[100] h-screen w-screen overflow-hidden bg-[#080a0f]"
          : "relative h-[620px] w-full overflow-hidden rounded bg-[#080a0f]"
      }
    >
      <canvas
        ref={canvasRef}
        className="h-full w-full cursor-grab active:cursor-grabbing"
        onPointerDown={(event) => {
          dragRef.current = {
            startX: event.clientX,
            startY: event.clientY,
            ox: viewRef.current.offsetX,
            oy: viewRef.current.offsetY,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (drag !== null) {
            viewRef.current = {
              ...viewRef.current,
              offsetX: drag.ox + (event.clientX - drag.startX),
              offsetY: drag.oy + (event.clientY - drag.startY),
            };
            redraw();
            return;
          }
          hoverAt(event.clientX, event.clientY);
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onPointerLeave={() => {
          dragRef.current = null;
          if (hoveredRef.current !== null) {
            hoveredRef.current = null;
            redraw();
          }
          setTooltip(null);
        }}
      />

      <div className="pointer-events-none absolute left-3 top-3 flex flex-col gap-1 text-[10px] tracking-wider text-slate-500">
        <span>WeGame 国服 0.5 天赋树 · {layout?.nodes.size ?? 0} 节点</span>
        <span className="text-gold/70">已点亮 {hashes.length} · 滚轮缩放 · 拖拽平移</span>
      </div>

      <div className="absolute right-3 top-3 z-30 flex flex-col items-end gap-1.5">
        <button type="button" className="poe-btn-gold" onClick={() => void toggleFullscreen()}>
          {expanded ? "退出全屏" : "全屏"}
        </button>
      </div>

      <div className="pointer-events-none absolute right-3 top-14 text-right text-[10px] leading-relaxed text-slate-400">
        {hud !== null && (
          <div className="rounded border border-gold/40 bg-abyss/85 px-3 py-2">
            <div className="text-xs font-semibold text-gold">{hud.name} · 升华</div>
            <div>
              已点升华节点 {hud.allocated} · hashes {hud.hashes}
            </div>
            <div>双武器专精 {hud.specialisation ?? "—"}</div>
          </div>
        )}
      </div>

      <div className="absolute bottom-3 left-3 flex gap-2">
        <button
          type="button"
          className="poe-btn"
          onClick={() => {
            fit(allocated);
            redraw();
          }}
          disabled={hashes.length === 0}
        >
          定位已点亮
        </button>
        <button
          type="button"
          className="poe-btn"
          onClick={() => {
            viewRef.current = { scale: 1, offsetX: 0, offsetY: 0 };
            redraw();
          }}
        >
          重置视角
        </button>
      </div>

      {(loading || layout === null) && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="text-[11px] text-slate-500">
            {loading ? "正在加载 WeGame 天赋树与雪碧图（约 2.5MB）…" : "天赋树数据不可用"}
          </span>
        </div>
      )}

      {tooltip !== null && (
        <div
          className="pointer-events-none absolute z-10 w-[252px] rounded border border-gold-dim/60 bg-panel/95 px-3 py-2 text-[10px] shadow-[0_8px_28px_rgba(0,0,0,0.6)]"
          style={{ left: tooltip.x, top: tooltip.y }}
        >
          <div className="text-[11px] font-semibold leading-snug text-gold">{tooltip.title}</div>
          {tooltip.subtitle !== null && (
            <div className="mt-0.5 text-[9px] tracking-wide text-slate-500">{tooltip.subtitle}</div>
          )}
          <div className="mt-1.5 space-y-0.5">
            {tooltip.lines.map((line) => (
              <div key={line} className="leading-relaxed text-magic/90">
                {line}
              </div>
            ))}
          </div>
          {tooltip.flavour !== null && (
            <div className="mt-1.5 border-t border-gold-dim/20 pt-1 italic leading-relaxed text-unique/80">
              {tooltip.flavour}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
