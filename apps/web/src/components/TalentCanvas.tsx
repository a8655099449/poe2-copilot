import type { TreeSkillOverride } from "@poe2-copilot/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ascendancyHudOf,
  drawTree,
  findNodeAt,
  makeTransform,
  screenToWorld,
  type TreeTransform,
  type TreeView,
} from "../lib/tree-draw.js";
import type { LayoutNode, TreeLayout } from "../lib/tree-layout.js";

interface TalentCanvasProps {
  layout: TreeLayout | null;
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

export function TalentCanvas({
  layout,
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
  const fittedRef = useRef(false);
  const hoveredRef = useRef<number | null>(null);
  const [tooltip, setTooltip] = useState<Tooltip | null>(null);

  const allocated = useMemo(() => new Set(hashes), [hashes]);
  const overrideMap = useMemo(
    () => new Map(overrides.map((entry) => [entry.nodeId, entry])),
    [overrides],
  );
  const hud = useMemo(
    () => (layout === null ? null : ascendancyHudOf(layout, allocated, specialisationCount)),
    [layout, allocated, specialisationCount],
  );

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (canvas === null || wrap === null || layout === null) return;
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
    const transform = makeTransform(width, height, layout.bounds);
    transformRef.current = transform;
    drawTree({
      ctx,
      layout,
      transform,
      view: viewRef.current,
      allocated,
      overrides: overrideMap,
      hoveredId: hoveredRef.current,
      hud,
    });
  }, [allocated, hud, layout, overrideMap]);

  const fit = useCallback(
    (ids: ReadonlySet<number>) => {
      const layoutNodes = layout;
      const wrap = wrapRef.current;
      if (layoutNodes === null || wrap === null) return;
      const transform = makeTransform(wrap.clientWidth, wrap.clientHeight, layoutNodes.bounds);
      transformRef.current = transform;
      if (ids.size === 0) {
        viewRef.current = { scale: 1, offsetX: 0, offsetY: 0 };
        redraw();
        return;
      }
      let minX = Number.POSITIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (const id of ids) {
        const node = layoutNodes.nodes.get(id);
        if (node === undefined) continue;
        minX = Math.min(minX, node.x);
        minY = Math.min(minY, node.y);
        maxX = Math.max(maxX, node.x);
        maxY = Math.max(maxY, node.y);
      }
      if (!Number.isFinite(minX)) return;
      const spanX = Math.max(600, maxX - minX);
      const spanY = Math.max(600, maxY - minY);
      const scale = Math.max(
        0.6,
        Math.min(
          7,
          Math.min(transform.width / (spanX * 1.35), transform.height / (spanY * 1.35)) /
            transform.base,
        ),
      );
      viewRef.current = {
        scale,
        offsetX: (transform.cx - (minX + maxX) / 2) * transform.base * scale,
        offsetY: (transform.cy - (minY + maxY) / 2) * transform.base * scale,
      };
      redraw();
    },
    [layout, redraw],
  );

  useEffect(() => {
    redraw();
    if (!fittedRef.current && layout !== null && hashes.length > 0) {
      fittedRef.current = true;
      fit(allocated);
    }
  }, [allocated, fit, hashes.length, layout, redraw]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (wrap === null) return;
    const observer = new ResizeObserver(() => redraw());
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [redraw]);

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
      const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
      const scale = Math.min(20, Math.max(0.4, view.scale * factor));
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
    const override = overrideMap.get(node.id);
    const title = override?.name ?? node.raw.name ?? `天赋节点 #${node.id}`;
    const subtitle =
      node.raw.name !== null && override?.name !== undefined && node.raw.name !== override.name
        ? `官方名：${node.raw.name}`
        : node.raw.ascendancyName;
    const lines =
      override !== undefined && override.stats.length > 0 ? override.stats : node.raw.stats;
    setTooltip({
      x: Math.min(clientX - rect.left + 16, rect.width - 250),
      y: Math.min(clientY - rect.top + 14, rect.height - 180),
      title,
      subtitle,
      lines: lines.slice(0, 6),
      flavour: node.raw.flavourText,
    });
  };

  const hoverAt = (clientX: number, clientY: number): void => {
    const transform = transformRef.current;
    const wrap = wrapRef.current;
    if (layout === null || transform === null || wrap === null) return;
    const rect = wrap.getBoundingClientRect();
    const node = findNodeAt(
      layout,
      transform,
      viewRef.current,
      clientX - rect.left,
      clientY - rect.top,
    );
    const nextId = node?.id ?? null;
    if (nextId !== hoveredRef.current) {
      hoveredRef.current = nextId;
      redraw();
    }
    if (node === null) setTooltip(null);
    else showTooltip(node, clientX, clientY);
  };

  return (
    <div ref={wrapRef} className="relative h-[620px] w-full overflow-hidden rounded bg-[#080a0f]">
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
        <span>官方 0.5 天赋树 · {layout?.nodes.size ?? 0} 节点</span>
        <span className="text-gold/70">已点亮 {hashes.length} · 滚轮缩放 · 拖拽平移</span>
      </div>

      <div className="absolute bottom-3 left-3 flex gap-2">
        <button
          type="button"
          className="poe-btn"
          onClick={() => fit(allocated)}
          disabled={hashes.length === 0}
        >
          定位已点亮
        </button>
        <button type="button" className="poe-btn" onClick={() => fit(new Set())}>
          重置视角
        </button>
      </div>

      {hud !== null && (
        <div className="pointer-events-none absolute bottom-3 right-3 rounded border border-gold/40 bg-abyss/85 px-3 py-2 text-right text-[10px] leading-relaxed text-slate-400">
          <div className="text-xs font-semibold text-gold">{hud.name} · 升华</div>
          <div>已点升华节点 {hud.allocated}</div>
          <div>
            hashes {hud.hashes} · 双武器专精 {hud.specialisation ?? "—"}
          </div>
        </div>
      )}

      {(loading || layout === null) && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="text-[11px] text-slate-500">
            {loading ? "正在加载官方天赋树（约 2MB）…" : "天赋树数据不可用"}
          </span>
        </div>
      )}

      {tooltip !== null && (
        <div
          className="pointer-events-none absolute z-10 w-[236px] rounded border border-gold-dim/60 bg-panel/95 px-3 py-2 text-[10px] shadow-[0_8px_28px_rgba(0,0,0,0.6)]"
          style={{ left: tooltip.x, top: tooltip.y }}
        >
          <div className="text-[11px] font-semibold leading-snug text-gold">{tooltip.title}</div>
          {tooltip.subtitle !== null && (
            <div className="mt-0.5 text-[9px] uppercase tracking-wide text-slate-500">
              {tooltip.subtitle}
            </div>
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
