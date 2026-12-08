import type { TreeSkillOverride } from "@poe2-copilot/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

interface TalentCanvasProps {
  hashes: readonly number[];
  overrides: readonly TreeSkillOverride[];
}

interface NodePoint {
  id: number;
  x: number;
  y: number;
}

interface Viewport {
  scale: number;
  offsetX: number;
  offsetY: number;
}

interface Tooltip {
  x: number;
  y: number;
  title: string;
  lines: string[];
}

const PER_RING = 28;

function buildLayout(hashes: readonly number[]): NodePoint[] {
  const total = hashes.length;
  const ringCount = Math.max(1, Math.ceil(total / PER_RING));
  return hashes.map((id, index) => {
    const ring = Math.floor(index / PER_RING);
    const inRing = index % PER_RING;
    const countInRing = Math.min(PER_RING, total - ring * PER_RING);
    const radius = (ring + 1) / (ringCount + 0.35);
    const angle = (inRing / countInRing) * Math.PI * 2 + ring * 0.45;
    return { id, x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
  });
}

/** 快照没有官方 tree.json 坐标：这里使用按 hashes 顺序的确定性星环布局，绝不伪造真实坐标。 */
export function TalentCanvas({ hashes, overrides }: TalentCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<Viewport>({ scale: 1, offsetX: 0, offsetY: 0 });
  const dragRef = useRef<{ startX: number; startY: number; ox: number; oy: number } | null>(null);
  const hoverKeyRef = useRef<string | null>(null);
  const [tooltip, setTooltip] = useState<Tooltip | null>(null);
  const layout = useMemo(() => buildLayout(hashes), [hashes]);
  const overrideMap = useMemo(
    () => new Map(overrides.map((entry) => [entry.nodeId, entry])),
    [overrides],
  );

  const geometry = useCallback(() => {
    const wrap = wrapRef.current;
    const width = wrap?.clientWidth ?? 0;
    const height = wrap?.clientHeight ?? 0;
    return { width, height, baseRadius: Math.max(40, Math.min(width, height) / 2 - 28) };
  }, []);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const { width, height, baseRadius } = geometry();
    if (width === 0 || height === 0) return;
    const dpr = window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (ctx === null) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const { scale, offsetX, offsetY } = viewRef.current;
    const cx = width / 2 + offsetX;
    const cy = height / 2 + offsetY;

    const ringCount = Math.max(1, Math.ceil(layout.length / PER_RING));
    ctx.strokeStyle = "rgba(140, 109, 63, 0.16)";
    ctx.lineWidth = 1;
    for (let ring = 1; ring <= ringCount; ring += 1) {
      const radius = (ring / (ringCount + 0.35)) * baseRadius * scale;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.stroke();
    }

    for (const point of layout) {
      const override = overrideMap.get(point.id);
      const x = cx + point.x * baseRadius * scale;
      const y = cy + point.y * baseRadius * scale;
      if (override !== undefined) {
        ctx.beginPath();
        ctx.fillStyle = "rgba(200, 168, 107, 0.25)";
        ctx.arc(x, y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.fillStyle = "#C8A86B";
        ctx.arc(x, y, 3.2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.fillStyle = "rgba(122, 140, 170, 0.85)";
        ctx.arc(x, y, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.fillStyle = "rgba(200, 168, 107, 0.55)";
    ctx.font = "10px 'Noto Sans SC', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`${layout.length} 个已点亮节点`, cx, cy + 4);
  }, [geometry, layout, overrideMap]);

  useEffect(() => {
    draw();
  }, [draw]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (wrap === null) return;
    const observer = new ResizeObserver(() => draw());
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [draw]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const { width, baseRadius } = geometry();
      const view = viewRef.current;
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      const nextScale = Math.min(3, Math.max(0.5, view.scale * factor));
      const mouseCenterX = event.clientX - rect.left - width / 2;
      const mouseCenterY = event.clientY - rect.top - (rect.height || 0) / 2;
      const worldX = (mouseCenterX - view.offsetX) / (baseRadius * view.scale);
      const worldY = (mouseCenterY - view.offsetY) / (baseRadius * view.scale);
      viewRef.current = {
        scale: nextScale,
        offsetX: view.offsetX + worldX * baseRadius * (view.scale - nextScale),
        offsetY: view.offsetY + worldY * baseRadius * (view.scale - nextScale),
      };
      draw();
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [draw, geometry]);

  const hoverAt = (clientX: number, clientY: number): void => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (canvas === null || wrap === null) return;
    const rect = canvas.getBoundingClientRect();
    const { width, height, baseRadius } = geometry();
    const { scale, offsetX, offsetY } = viewRef.current;
    const mx = clientX - rect.left - (width / 2 + offsetX);
    const my = clientY - rect.top - (height / 2 + offsetY);
    const normX = mx / (baseRadius * scale);
    const normY = my / (baseRadius * scale);
    const threshold = 9 / (baseRadius * scale);

    let nearest: NodePoint | null = null;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const point of layout) {
      const distance = Math.hypot(point.x - normX, point.y - normY);
      if (distance < nearestDistance) {
        nearest = point;
        nearestDistance = distance;
      }
    }

    if (nearest === null || nearestDistance > threshold) {
      if (hoverKeyRef.current !== null) {
        hoverKeyRef.current = null;
        setTooltip(null);
      }
      return;
    }

    const override = overrideMap.get(nearest.id);
    const key = `${nearest.id}:${override !== undefined ? override.stats.join("|") : ""}`;
    if (hoverKeyRef.current === key) return;
    hoverKeyRef.current = key;
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    setTooltip(
      override !== undefined
        ? {
            x,
            y,
            title: `${override.name ?? "属性改写节点"} · #${nearest.id}`,
            lines: override.stats.length > 0 ? override.stats.slice(0, 5) : ["（无词缀明细）"],
          }
        : {
            x,
            y,
            title: `天赋节点 #${nearest.id}`,
            lines: ["快照仅提供 hash，未包含节点名称/词缀。"],
          },
    );
  };

  return (
    <div
      ref={wrapRef}
      className="relative h-[440px] w-full overflow-hidden rounded border border-gold-dim/20 bg-[#080A0F]"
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
            draw();
            return;
          }
          hoverAt(event.clientX, event.clientY);
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onPointerLeave={() => {
          dragRef.current = null;
          hoverKeyRef.current = null;
          setTooltip(null);
        }}
      />
      {layout.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center text-[11px] text-slate-500">
          该构筑未提供天赋 hashes（PoB2 XML 需引擎解析）。
        </div>
      )}
      {tooltip !== null && (
        <div
          className="pointer-events-none absolute z-10 max-w-[220px] rounded border border-gold-dim/60 bg-panel px-2.5 py-1.5 text-[10px] shadow-lg"
          style={{ left: Math.min(tooltip.x + 12, 520), top: tooltip.y + 12 }}
        >
          <div className="mb-1 font-semibold text-gold">{tooltip.title}</div>
          {tooltip.lines.map((line) => (
            <div key={line} className="leading-relaxed text-slate-300">
              {line}
            </div>
          ))}
        </div>
      )}
      <div className="pointer-events-none absolute bottom-2 right-3 text-[9px] tracking-widest text-slate-600">
        拖拽平移 · 滚轮缩放 · 确定性星环布局（非官方坐标）
      </div>
    </div>
  );
}
