import { POE2_GAME_VERSION, type TreeSkillOverride } from "@poe2-copilot/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "../lib/i18n.js";
import {
  drawTree,
  findNodeAt,
  makeTransform,
  nodeToScreen,
  screenToWorld,
  type TreeTransform,
  type TreeView,
} from "../lib/tree-draw.js";
import {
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

export interface CanvasJewelInfo {
  title: string;
  subtitle: string | null;
  rarity: string;
  socketName: string;
  mods: readonly string[];
}

interface TalentCanvasProps {
  layout: TreeLayout | null;
  sprites: SpriteAtlas | null;
  loading: boolean;
  hashes: readonly number[];
  weaponSet1Hashes?: readonly number[];
  weaponSet2Hashes?: readonly number[];
  overrides: readonly TreeSkillOverride[];
  specialisationCount: number | null;
  originalHashes: readonly number[];
  activeAscendancyId: string | null;
  roots: ReadonlySet<number> | undefined;
  initialFocusHashes: readonly number[] | null;
  jewelIds: ReadonlySet<number>;
  jewelRadii: ReadonlyMap<number, { inner: number; outer: number } | null>;
  jewelsBySocketId?: ReadonlyMap<number, CanvasJewelInfo>;
  highlightedJewel: number | null;
  focusJewel: { id: number; revision: number } | null;
  previewPath: (id: number) => readonly number[] | null;
  previewRemoval?: (id: number) => readonly number[] | null;
  allocationError: (id: number, path: readonly number[] | null) => string | null;
  onToggleNode: (id: number, removeSocket: boolean) => void;
}

interface Tooltip {
  id: number;
  x: number;
  y: number;
  title: string;
  subtitle: string | null;
  lines: string[];
  flavour: string | null;
  titleClass?: string;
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
  weaponSet1Hashes,
  weaponSet2Hashes,
  overrides,
  specialisationCount,
  originalHashes,
  activeAscendancyId,
  roots,
  initialFocusHashes,
  jewelIds,
  jewelRadii,
  jewelsBySocketId,
  highlightedJewel,
  focusJewel,
  previewPath,
  previewRemoval,
  allocationError,
  onToggleNode,
}: TalentCanvasProps) {
  const { t, game } = useLanguage();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<TreeView>({ scale: 1, offsetX: 0, offsetY: 0 });
  const transformRef = useRef<TreeTransform | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; ox: number; oy: number } | null>(null);
  const hoveredRef = useRef<number | null>(null);
  const pulseRef = useRef(false);
  const lastFocus = useRef<typeof focusJewel>(null);
  const [tooltip, setTooltip] = useState<Tooltip | null>(null);
  const [expanded, setExpanded] = useState(false);

  const allocated = useMemo(() => new Set(hashes), [hashes]);
  const weaponSet1 = useMemo(() => new Set(weaponSet1Hashes ?? []), [weaponSet1Hashes]);
  const weaponSet2 = useMemo(() => new Set(weaponSet2Hashes ?? []), [weaponSet2Hashes]);
  const originalAllocated = useMemo(() => new Set(originalHashes), [originalHashes]);
  const buildOverrides = useMemo(
    () => new Map(overrides.map((entry) => [entry.nodeId, entry])),
    [overrides],
  );
  const ascNames = useMemo(
    () => (layout === null ? new Map() : ascendancyNamesOf(layout)),
    [layout],
  );
  const activeAsc = useMemo(
    () => layout?.ascendancies.find((art) => art.id === activeAscendancyId) ?? null,
    [layout, activeAscendancyId],
  );
  const centered = useMemo(
    () => (layout === null ? null : centerAscendancyLayout(layout, activeAsc)),
    [layout, activeAsc],
  );
  const viewLayout = centered?.layout ?? null;
  const centeredAsc = centered?.activeAscendancy ?? null;
  const hud = useMemo(
    () =>
      layout === null
        ? null
        : ascendancyHudOf(layout, allocated, specialisationCount, activeAscendancyId),
    [layout, allocated, specialisationCount, activeAscendancyId],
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
      weaponSet1,
      weaponSet2,
      overrides: viewLayout.overrides,
      activeAscendancy: centeredAsc,
      hud,
      hoveredId: hoveredRef.current,
    });
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const view = viewRef.current;
    const path = hoveredRef.current === null ? null : previewPath(hoveredRef.current);
    const blocked =
      hoveredRef.current !== null && allocationError(hoveredRef.current, path) !== null;
    const pathColor = blocked ? "#d1603d" : "#ffe2a0";
    const preview = new Set(path ?? []);
    for (const edge of viewLayout.edges) {
      if (
        !(
          (preview.has(edge.a) &&
            (preview.has(edge.b) || allocated.has(edge.b) || roots?.has(edge.b))) ||
          (preview.has(edge.b) && (allocated.has(edge.a) || roots?.has(edge.a)))
        )
      )
        continue;
      const a = viewLayout.nodes.get(edge.a);
      const b = viewLayout.nodes.get(edge.b);
      if (!a || !b) continue;
      const start = nodeToScreen(transform, view, a.x, a.y);
      const end = nodeToScreen(transform, view, b.x, b.y);
      ctx.beginPath();
      if (edge.arc !== null) {
        const center = nodeToScreen(transform, view, edge.arc.cx, edge.arc.cy);
        ctx.arc(
          center.x,
          center.y,
          edge.arc.r * transform.base * view.scale,
          edge.arc.start,
          edge.arc.start + edge.arc.delta,
          edge.arc.delta < 0,
        );
      } else {
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
      }
      ctx.strokeStyle = pathColor;
      ctx.setLineDash(blocked ? [5, 4] : []);
      ctx.lineWidth = 2.4;
      ctx.stroke();
    }
    for (const id of preview) {
      const node = viewLayout.nodes.get(id);
      if (!node) continue;
      const pos = nodeToScreen(transform, view, node.x, node.y);
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, Math.max(5, 44 * transform.base * view.scale), 0, Math.PI * 2);
      ctx.strokeStyle = pathColor;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const id of jewelIds) {
      if (!allocated.has(id)) continue;
      const node = viewLayout.nodes.get(id);
      if (!node) continue;
      const pos = nodeToScreen(transform, view, node.x, node.y);
      const focused = id === highlightedJewel;
      // 有明确半径类型时绘制其基础几何范围，未知时仅绘制虚线定位圈。
      const radius = jewelRadii.get(id);
      ctx.beginPath();
      ctx.arc(
        pos.x,
        pos.y,
        Math.max(12, (radius?.outer ?? 800) * transform.base * view.scale),
        0,
        Math.PI * 2,
      );
      if (radius && radius.inner > 0) {
        const inner = radius.inner * transform.base * view.scale;
        ctx.moveTo(pos.x + inner, pos.y);
        ctx.arc(pos.x, pos.y, inner, 0, Math.PI * 2);
      }
      ctx.setLineDash(radius ? [] : [5, 4]);
      ctx.strokeStyle = focused ? "#ffe2a0" : "rgba(85, 220, 210, 0.42)";
      ctx.lineWidth = focused ? 2 : 1;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(
        pos.x,
        pos.y,
        Math.max(8, 55 * transform.base * view.scale) + (focused && pulseRef.current ? 5 : 0),
        0,
        Math.PI * 2,
      );
      ctx.lineWidth = focused ? 3 : 2;
      ctx.strokeStyle = focused ? "#fff0b0" : "#55dcd2";
      ctx.stroke();

      const jewelInfo = jewelsBySocketId?.get(id);
      if (jewelInfo) {
        const label = Array.from(jewelInfo.title).slice(0, 10).join("");
        const socketRadius =
          Math.max(8, 55 * transform.base * view.scale) + (focused && pulseRef.current ? 5 : 0);
        ctx.font = focused ? "600 11px sans-serif" : "600 10px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const tw = ctx.measureText(label).width;
        const pw = tw + 10;
        const ph = 16;
        const lx = pos.x - pw / 2;
        const ly = pos.y + socketRadius + 4;
        ctx.fillStyle = "rgba(8, 10, 15, 0.88)";
        ctx.beginPath();
        ctx.roundRect(lx, ly, pw, ph, 4);
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = focused ? "#ffe2a0" : "rgba(85, 220, 210, 0.65)";
        ctx.stroke();
        ctx.fillStyle =
          jewelInfo.rarity === "unique"
            ? "#ff9b52"
            : jewelInfo.rarity === "rare"
              ? "#ffe678"
              : jewelInfo.rarity === "magic"
                ? "#93b4ff"
                : "#e6edf3";
        ctx.fillText(label, pos.x, ly + ph / 2 + 0.5);
      }
    }
    ctx.restore();
  }, [
    centeredAsc,
    allocated,
    weaponSet1,
    weaponSet2,
    hud,
    viewLayout,
    sprites,
    jewelIds,
    jewelRadii,
    jewelsBySocketId,
    highlightedJewel,
    previewPath,
    allocationError,
    roots,
  ]);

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

  // 编辑时保留视角，只在原构筑或树资源变化时重新聚焦。
  useEffect(() => {
    fit(initialFocusHashes === null ? originalAllocated : new Set(initialFocusHashes));
  }, [fit, originalAllocated, initialFocusHashes]);

  useEffect(() => {
    redraw();
  }, [redraw]);

  useEffect(() => {
    if (!focusJewel || lastFocus.current === focusJewel || !viewLayout || !wrapRef.current) return;
    const node = viewLayout.nodes.get(focusJewel.id);
    if (!node) return;
    lastFocus.current = focusJewel;
    const wrap = wrapRef.current;
    const transform = makeTransform(wrap.clientWidth, wrap.clientHeight, viewLayout.bounds);
    const scale = Math.max(viewRef.current.scale, Math.min(30, 0.2 / transform.base));
    viewRef.current = {
      scale,
      offsetX: (transform.cx - node.x) * transform.base * scale,
      offsetY: (transform.cy - node.y) * transform.base * scale,
    };
    redraw();
  }, [focusJewel, viewLayout, redraw]);

  useEffect(() => {
    if (highlightedJewel === null) return;
    const timer = window.setInterval(() => {
      pulseRef.current = !pulseRef.current;
      redraw();
    }, 350);
    return () => {
      window.clearInterval(timer);
      pulseRef.current = false;
    };
  }, [highlightedJewel, redraw]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (wrap === null) return;
    const observer = new ResizeObserver(() => redraw());
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [redraw]);

  // 区域全屏期间锁定文档滚动，保证左侧栏与顶栏外的星图区无缝铺满。
  useEffect(() => {
    if (!expanded) return;
    const root = document.documentElement;
    const prevOverflow = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = prevOverflow;
    };
  }, [expanded]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  const toggleFullscreen = (): void => {
    setExpanded((value) => !value);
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
    const english = game.node(node.skill);
    const stats =
      (buildOverride?.stats.length ?? 0) > 0
        ? buildOverride?.stats
        : (treeOverride?.stats.length ?? 0) > 0
          ? treeOverride?.stats
          : (english?.[1] ?? node.stats);
    const ascendancy =
      node.ascendancyId === null ? null : (ascNames.get(node.ascendancyId) ?? null);
    const subtitle = [t(nodeTierLabel(node)), game.className(ascendancy)].filter(Boolean);
    const title =
      buildOverride?.name || treeOverride?.name
        ? game.mod(stripKeywordMarkup(name ?? ""))
        : (english?.[0] ?? (name ? stripKeywordMarkup(name) : ""));
    const inlaidJewel = jewelsBySocketId?.get(node.skill);
    if (inlaidJewel) {
      const rarityClass =
        inlaidJewel.rarity === "unique"
          ? "text-unique"
          : inlaidJewel.rarity === "rare"
            ? "text-rare"
            : inlaidJewel.rarity === "magic"
              ? "text-magic"
              : "text-slate-200";
      setTooltip({
        id: node.skill,
        x: Math.max(4, Math.min(clientX - rect.left + 16, rect.width - 270)),
        y: Math.max(4, Math.min(clientY - rect.top + 14, rect.height - 230)),
        title: inlaidJewel.title,
        subtitle: [t("已镶嵌珠宝"), game.socket(inlaidJewel.socketName), inlaidJewel.subtitle]
          .filter(Boolean)
          .join(" · "),
        lines: inlaidJewel.mods
          .map((line) => game.mod(stripKeywordMarkup(line)))
          .filter((line) => line.length > 0)
          .slice(0, 8),
        flavour: null,
        titleClass: rarityClass,
      });
      return;
    }
    setTooltip({
      id: node.skill,
      x: Math.max(4, Math.min(clientX - rect.left + 16, rect.width - 270)),
      y: Math.max(4, Math.min(clientY - rect.top + 14, rect.height - 230)),
      title: title || t("天赋节点"),
      subtitle: subtitle.length === 0 ? null : subtitle.join(" · "),
      lines: (stats ?? [])
        .map((line) => game.mod(stripKeywordMarkup(line)))
        .filter((line) => line.length > 0)
        .slice(0, 7),
      flavour: english?.[2] ?? node.flavour,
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
          ? "fixed bottom-0 left-(--sidebar-width) right-0 top-[var(--topbar-height,61px)] z-[25] overflow-hidden bg-[#080a0f]"
          : "relative h-[620px] w-full overflow-hidden rounded bg-[#080a0f]"
      }
    >
      <canvas
        ref={canvasRef}
        className="h-full w-full cursor-grab active:cursor-grabbing"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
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
            if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return;
            setTooltip(null);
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
        onPointerUp={(event) => {
          const drag = dragRef.current;
          dragRef.current = null;
          if (!drag || Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) >= 4)
            return;
          const rect = event.currentTarget.getBoundingClientRect();
          const transform = transformRef.current;
          if (!viewLayout || !transform) return;
          const node = findNodeAt(
            viewLayout,
            transform,
            viewRef.current,
            event.clientX - rect.left,
            event.clientY - rect.top,
          );
          if (node) onToggleNode(node.skill, event.shiftKey);
        }}
        onPointerCancel={() => {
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
        <span>
          {t("国服 {0} 天赋树 ·", POE2_GAME_VERSION)} {layout?.nodes.size ?? 0} {t("节点")}
        </span>
        <span className="text-gold/70">
          {t("已点亮")} {hashes.length} {t("· 悬停预览 · 点击加点/取消 · 滚轮缩放 · 拖拽平移")}
        </span>
        {(weaponSet1.size > 0 || weaponSet2.size > 0) && (
          <div className="flex flex-wrap items-center gap-2 text-[10px]">
            <span className="inline-flex items-center gap-1 rounded border border-[#E2B962]/35 bg-black/65 px-1.5 py-px text-[#E2B962]">
              <span className="size-1.5 rounded-full bg-[#E2B962]" />
              {t("通用")}
            </span>
            <span className="inline-flex items-center gap-1 rounded border border-[#E05245]/50 bg-black/65 px-1.5 py-px text-[#fca5a5]">
              <span className="size-1.5 rounded-full bg-[#E05245]" />
              {t("武器组 I")} · {weaponSet1.size}
            </span>
            <span className="inline-flex items-center gap-1 rounded border border-[#38BDF8]/50 bg-black/65 px-1.5 py-px text-[#7dd3fc]">
              <span className="size-1.5 rounded-full bg-[#38BDF8]" />
              {t("武器组 II")} · {weaponSet2.size}
            </span>
          </div>
        )}
      </div>

      <div className="absolute right-3 top-3 z-30 flex flex-col items-end gap-1.5">
        <button type="button" className="poe-btn-gold" onClick={toggleFullscreen}>
          {expanded ? t("退出全屏") : t("全屏")}
        </button>
      </div>

      <div className="pointer-events-none absolute right-3 top-14 text-right text-[10px] leading-relaxed text-slate-400">
        {hud !== null && (
          <div className="poe-card-frame poe-card-frame-compact px-2 py-1.5">
            <div className="text-xs font-semibold text-gold">
              {game.className(hud.name)} {t("· 升华")}
            </div>
            <div>{t("已点升华 {0} · 全树 {1}", hud.allocated, hud.hashes)}</div>
            {(weaponSet1.size > 0 || weaponSet2.size > 0 || (hud.specialisation ?? 0) > 0) && (
              <div>
                {t("双武器专精")} {hud.specialisation ?? "—"}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="absolute right-3 bottom-3 left-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="poe-btn"
          onClick={() => {
            fit(allocated);
            redraw();
          }}
          disabled={hashes.length === 0}
        >
          {t("定位已点亮")}
        </button>
        <button
          type="button"
          className="poe-btn"
          onClick={() => {
            viewRef.current = { scale: 1, offsetX: 0, offsetY: 0 };
            redraw();
          }}
        >
          {t("重置视角")}
        </button>
      </div>

      {(loading || layout === null) && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="text-[11px] text-slate-500">
            {loading ? t("正在加载天赋树与图标资源（约 2.5MB）…") : t("天赋树数据不可用")}
          </span>
        </div>
      )}

      {tooltip !== null && (
        <div
          className="poe-card-frame poe-card-frame-compact pointer-events-none absolute z-10 w-[252px] max-w-[calc(100%-1rem)] px-2 py-1.5 text-[10px] shadow-xl"
          style={{ left: tooltip.x, top: tooltip.y }}
        >
          <div className="flex items-center justify-between gap-2">
            <div
              className={`text-[11px] font-semibold leading-snug ${tooltip.titleClass ?? "text-gold"}`}
            >
              {tooltip.title}
            </div>
            {weaponSet1.has(tooltip.id) && (
              <span className="shrink-0 rounded border border-[#E05245]/55 bg-[#E05245]/15 px-1 py-px text-[9px] text-[#fca5a5]">
                {t("武器组 I")}
              </span>
            )}
            {weaponSet2.has(tooltip.id) && (
              <span className="shrink-0 rounded border border-[#38BDF8]/55 bg-[#38BDF8]/15 px-1 py-px text-[9px] text-[#7dd3fc]">
                {t("武器组 II")}
              </span>
            )}
          </div>
          {tooltip.subtitle !== null && (
            <div className="mt-0.5 text-[9px] tracking-wide text-slate-500">{tooltip.subtitle}</div>
          )}
          {allocated.has(tooltip.id) &&
            (layout?.nodes.get(tooltip.id)?.isJewelSocket ? (
              <div className="mt-0.5 text-[9px] text-slate-400">
                {t("点击选择珠宝 · Shift+点击取消加点")}
              </div>
            ) : (
              (() => {
                const branch = previewRemoval?.(tooltip.id) ?? null;
                if (!branch || branch.length === 0) return null;
                return (
                  <div className="mt-0.5 text-[9px] text-slate-400">
                    {branch.length > 1
                      ? t("点击可取消整条分支（共 {0} 点，需二次确认）", branch.length)
                      : t("点击取消加点")}
                  </div>
                );
              })()
            ))}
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
          {allocationError(tooltip.id, previewPath(tooltip.id)) !== null && (
            <p className="mt-1 border-t border-ember/40 pt-1 text-ember">
              {t(allocationError(tooltip.id, previewPath(tooltip.id)) ?? "")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
