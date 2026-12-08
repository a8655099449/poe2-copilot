import type { TreeSkillOverride } from "@poe2-copilot/contracts";
import type { LayoutNode, TreeLayout } from "./tree-layout.js";

export interface TreeView {
  scale: number;
  offsetX: number;
  offsetY: number;
}

export interface TreeTransform {
  width: number;
  height: number;
  base: number;
  cx: number;
  cy: number;
}

export interface AscendancyHud {
  name: string;
  allocated: number;
  hashes: number;
  specialisation: number | null;
}

export function makeTransform(
  width: number,
  height: number,
  bounds: TreeLayout["bounds"],
): TreeTransform {
  const treeWidth = Math.max(1, bounds.maxX - bounds.minX);
  const treeHeight = Math.max(1, bounds.maxY - bounds.minY);
  const base = Math.min(width / (treeWidth + 900), height / (treeHeight + 900));
  return {
    width,
    height,
    base,
    cx: (bounds.minX + bounds.maxX) / 2,
    cy: (bounds.minY + bounds.maxY) / 2,
  };
}

export function nodeToScreen(
  transform: TreeTransform,
  view: TreeView,
  x: number,
  y: number,
): { x: number; y: number } {
  return {
    x: transform.width / 2 + view.offsetX + (x - transform.cx) * transform.base * view.scale,
    y: transform.height / 2 + view.offsetY + (y - transform.cy) * transform.base * view.scale,
  };
}

export function screenToWorld(
  transform: TreeTransform,
  view: TreeView,
  x: number,
  y: number,
): { x: number; y: number } {
  return {
    x: transform.cx + (x - transform.width / 2 - view.offsetX) / (transform.base * view.scale),
    y: transform.cy + (y - transform.height / 2 - view.offsetY) / (transform.base * view.scale),
  };
}

export function findNodeAt(
  layout: TreeLayout,
  transform: TreeTransform,
  view: TreeView,
  x: number,
  y: number,
): LayoutNode | null {
  let nearest: LayoutNode | null = null;
  let best = 10;
  for (const node of layout.nodes.values()) {
    const point = nodeToScreen(transform, view, node.x, node.y);
    const distance = Math.hypot(point.x - x, point.y - y);
    if (distance < best) {
      best = distance;
      nearest = node;
    }
  }
  return nearest;
}

export function ascendancyHudOf(
  layout: TreeLayout,
  allocated: ReadonlySet<number>,
  specialisation: number | null,
): AscendancyHud | null {
  const counts = new Map<string, number>();
  for (const node of layout.nodes.values()) {
    const name = node.raw.ascendancyName;
    if (name !== null && allocated.has(node.id)) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  let bestName: string | null = null;
  let bestCount = 0;
  for (const [name, count] of counts) {
    if (count > bestCount) {
      bestName = name;
      bestCount = count;
    }
  }
  if (bestName === null) return null;
  return {
    name: bestName,
    allocated: bestCount,
    hashes: allocated.size,
    specialisation,
  };
}

const LIT = "#d4af37";
const UNLIT_EDGE = "rgba(108, 118, 136, 0.22)";
const UNLIT_NODE = "#48506277";

interface DrawParams {
  ctx: CanvasRenderingContext2D;
  layout: TreeLayout;
  transform: TreeTransform;
  view: TreeView;
  allocated: ReadonlySet<number>;
  overrides: ReadonlyMap<number, TreeSkillOverride>;
  hoveredId: number | null;
  hud: AscendancyHud | null;
}

function traceEdge(
  ctx: CanvasRenderingContext2D,
  edge: TreeLayout["edges"][number],
  p: DrawParams,
) {
  const a = p.layout.nodes.get(edge.a);
  const b = p.layout.nodes.get(edge.b);
  if (a === undefined || b === undefined) return;
  const sa = nodeToScreen(p.transform, p.view, a.x, a.y);
  if (edge.arc === null) {
    const sb = nodeToScreen(p.transform, p.view, b.x, b.y);
    ctx.moveTo(sa.x, sa.y);
    ctx.lineTo(sb.x, sb.y);
    return;
  }
  // 画布 y 轴向下的极坐标与 tree.json 一致（x=sinθ, y=cosθ），无需翻转角方向。
  const center = nodeToScreen(p.transform, p.view, edge.arc.cx, edge.arc.cy);
  const radius = edge.arc.r * p.transform.base * p.view.scale;
  ctx.moveTo(sa.x, sa.y);
  ctx.arc(
    center.x,
    center.y,
    radius,
    edge.arc.start,
    edge.arc.start + edge.arc.delta,
    edge.arc.delta < 0,
  );
}

function discRadius(zoom: number): number {
  return Math.max(16, 430 * zoom);
}

function drawAscendancyDiscs(p: DrawParams): void {
  const { ctx, layout, transform, view, hud } = p;
  const zoom = transform.base * view.scale;
  for (const center of layout.ascendancyCenters) {
    const screen = nodeToScreen(transform, view, center.x, center.y);
    const active = hud !== null && hud.name === center.name;
    const radius = discRadius(zoom);
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = active ? "rgba(212, 175, 55, 0.08)" : "rgba(120, 130, 150, 0.035)";
    ctx.fill();
    ctx.lineWidth = active ? 2 : 1;
    ctx.strokeStyle = active ? "rgba(212, 175, 55, 0.6)" : "rgba(130, 140, 160, 0.14)";
    ctx.stroke();
    if (active) {
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, radius + 5, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(212, 175, 55, 0.22)";
      ctx.stroke();
    }
  }
}

/** 徽章文字单独成层：若与节点同层会被后绘制的节点覆盖。 */
function drawAscendancyLabels(p: DrawParams): void {
  const { ctx, layout, transform, view, hud } = p;
  const zoom = transform.base * view.scale;
  for (const center of layout.ascendancyCenters) {
    const screen = nodeToScreen(transform, view, center.x, center.y);
    const active = hud !== null && hud.name === center.name;
    ctx.textAlign = "center";
    ctx.font = `${active ? 600 : 400} ${Math.min(15, Math.max(10, 26 * zoom))}px 'Noto Sans SC', sans-serif`;
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(6, 8, 13, 0.85)";
    ctx.fillStyle = active ? "rgba(232, 199, 106, 0.95)" : "rgba(160, 168, 182, 0.55)";
    ctx.strokeText(center.name, screen.x, screen.y + 4);
    ctx.fillText(center.name, screen.x, screen.y + 4);
    if (active && hud !== null) {
      const text = `已点 ${hud.allocated} 升华 · ${hud.hashes} hashes`;
      const y = screen.y + Math.max(14, 18 * zoom) + 6;
      ctx.font = `${Math.min(11, Math.max(9, 17 * zoom))}px 'Noto Sans SC', sans-serif`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(6, 8, 13, 0.85)";
      ctx.fillStyle = "rgba(212, 175, 55, 0.8)";
      ctx.strokeText(text, screen.x, y);
      ctx.fillText(text, screen.x, y);
    }
  }
}

function drawEdges(p: DrawParams): void {
  const { ctx, allocated } = p;
  ctx.lineWidth = 1;
  ctx.strokeStyle = UNLIT_EDGE;
  ctx.beginPath();
  for (const edge of p.layout.edges) {
    if (!allocated.has(edge.a) || !allocated.has(edge.b)) traceEdge(ctx, edge, p);
  }
  ctx.stroke();

  ctx.save();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = "rgba(212, 175, 55, 0.62)";
  ctx.shadowColor = "rgba(212, 175, 55, 0.5)";
  ctx.shadowBlur = 4;
  ctx.beginPath();
  for (const edge of p.layout.edges) {
    if (allocated.has(edge.a) && allocated.has(edge.b)) traceEdge(ctx, edge, p);
  }
  ctx.stroke();
  ctx.restore();
}

function drawNode(p: DrawParams, node: LayoutNode): void {
  const { ctx } = p;
  const screen = nodeToScreen(p.transform, p.view, node.x, node.y);
  const lit = p.allocated.has(node.id);
  const overridden = p.overrides.has(node.id);
  const raw = node.raw;
  const zoom = Math.min(1.6, Math.max(0.7, p.transform.base * p.view.scale));

  if (raw.isKeystone) {
    const size = 7.5 * zoom;
    ctx.beginPath();
    ctx.moveTo(screen.x, screen.y - size);
    ctx.lineTo(screen.x + size, screen.y);
    ctx.lineTo(screen.x, screen.y + size);
    ctx.lineTo(screen.x - size, screen.y);
    ctx.closePath();
    ctx.fillStyle = lit ? LIT : "rgba(96, 104, 120, 0.7)";
    ctx.fill();
    ctx.strokeStyle = lit ? "#f3df9a" : "rgba(150, 158, 172, 0.5)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    return;
  }

  if (raw.isJewelSocket) {
    const size = 6 * zoom;
    ctx.fillStyle = lit ? "rgba(212, 175, 55, 0.9)" : "rgba(122, 158, 217, 0.55)";
    ctx.fillRect(screen.x - size, screen.y - size, size * 2, size * 2);
    ctx.strokeStyle = lit ? "#f3df9a" : "rgba(122, 158, 217, 0.8)";
    ctx.lineWidth = 1;
    ctx.strokeRect(screen.x - size, screen.y - size, size * 2, size * 2);
    return;
  }

  const radius = (raw.isNotable || raw.isMastery ? 5 : 2.6) * zoom;
  ctx.beginPath();
  ctx.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
  ctx.fillStyle = lit ? LIT : UNLIT_NODE;
  ctx.fill();
  if (raw.isNotable || raw.isMastery) {
    ctx.strokeStyle = lit ? "rgba(243, 223, 154, 0.9)" : "rgba(140, 148, 162, 0.45)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  if (overridden && !lit) {
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, radius + 2, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(200, 168, 107, 0.6)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

export function drawTree(p: DrawParams): void {
  const { ctx, transform, view } = p;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const dpr = window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
  ctx.clearRect(0, 0, transform.width * dpr, transform.height * dpr);
  ctx.scale(dpr, dpr);
  drawAscendancyDiscs(p);
  drawEdges(p);
  for (const node of p.layout.nodes.values()) drawNode(p, node);
  drawAscendancyLabels(p);

  if (p.hoveredId !== null) {
    const hovered = p.layout.nodes.get(p.hoveredId);
    if (hovered !== undefined) {
      const screen = nodeToScreen(transform, view, hovered.x, hovered.y);
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, 8, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }
  ctx.restore();
}
