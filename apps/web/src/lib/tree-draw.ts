import type {
  AscendancyArt,
  AscendancyHud,
  LayoutEdge,
  LayoutNode,
  TreeLayout,
  TreeOverride,
} from "./tree-layout.js";
import { imageOf, rectOf, type SpriteAtlas, type SpriteRect } from "./tree-sprites.js";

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

const LIT = "#E2B962";
const LIT_WS1 = "#E05245";
const LIT_WS2 = "#38BDF8";
const UNLIT_EDGE = "rgba(130, 140, 160, 0.25)";
/** wegame_tree 节点间距约 150~320 单位，而图标/外框雪碧图是 34~109px 的原始像素，需放大到相近世界尺度才不会缩成点。 */
const NODE_ART_SCALE = 2.4;

export function makeTransform(
  width: number,
  height: number,
  bounds: TreeLayout["bounds"],
): TreeTransform {
  const treeWidth = Math.max(1, bounds.maxX - bounds.minX);
  const treeHeight = Math.max(1, bounds.maxY - bounds.minY);
  const base = Math.min(width / (treeWidth + 2400), height / (treeHeight + 2400));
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
  const scale = transform.base * view.scale;
  let best = Math.max(12, 20 * NODE_ART_SCALE * scale);
  for (const node of layout.nodes.values()) {
    const sx = transform.width / 2 + view.offsetX + (node.x - transform.cx) * scale;
    const sy = transform.height / 2 + view.offsetY + (node.y - transform.cy) * scale;
    const distance = Math.hypot(sx - x, sy - y);
    if (distance < best) {
      best = distance;
      nearest = node;
    }
  }
  return nearest;
}

interface DrawParams {
  ctx: CanvasRenderingContext2D;
  layout: TreeLayout;
  sprites: SpriteAtlas;
  transform: TreeTransform;
  view: TreeView;
  allocated: ReadonlySet<number>;
  weaponSet1?: ReadonlySet<number>;
  weaponSet2?: ReadonlySet<number>;
  overrides: ReadonlyMap<number, TreeOverride>;
  activeAscendancy: AscendancyArt | null;
  hud: AscendancyHud | null;
  hoveredId: number | null;
}

const FRAME_KEYS = {
  keystone: ["KeystoneFrameUnallocated", "KeystoneFrameAllocated"],
  notableAscendancy: ["AscendancyFrameNotableUnallocated", "AscendancyFrameNotableAllocated"],
  notable: ["NotableFrameUnallocated", "NotableFrameAllocated"],
  normalAscendancy: ["AscendancyFrameNormalUnallocated", "AscendancyFrameNormalAllocated"],
  normal: ["PSSkillFrame", "PSSkillFrameActive"],
  jewel: ["JewelFrameUnallocated", "JewelFrameAllocated"],
  ascendancyStart: ["AscendancyStartNode", "AscendancyStartNode"],
} as const;

function frameKeyOf(node: LayoutNode, lit: boolean): string {
  const pair = node.isKeystone
    ? FRAME_KEYS.keystone
    : node.isJewelSocket
      ? FRAME_KEYS.jewel
      : node.isAscendancyStart
        ? FRAME_KEYS.ascendancyStart
        : node.isNotable || node.isMastery
          ? node.ascendancyId !== null
            ? FRAME_KEYS.notableAscendancy
            : FRAME_KEYS.notable
          : node.ascendancyId !== null
            ? FRAME_KEYS.normalAscendancy
            : FRAME_KEYS.normal;
  return lit ? pair[1] : pair[0];
}

function iconSheetKeyOf(node: LayoutNode, lit: boolean): string | null {
  if (node.isKeystone) return lit ? "keystoneActive" : "keystoneInactive";
  if (node.isNotable || node.isMastery) return lit ? "notableActive" : "notableInactive";
  if (node.isJewelSocket) return null;
  return lit ? "normalActive" : "normalInactive";
}

function traceEdge(ctx: CanvasRenderingContext2D, edge: LayoutEdge, p: DrawParams): void {
  const a = p.layout.nodes.get(edge.a);
  const b = p.layout.nodes.get(edge.b);
  if (a === undefined || b === undefined) return;
  const sa = nodeToScreen(p.transform, p.view, a.x, a.y);
  const sb = nodeToScreen(p.transform, p.view, b.x, b.y);
  if (edge.arc === null) {
    ctx.moveTo(sa.x, sa.y);
    ctx.lineTo(sb.x, sb.y);
    return;
  }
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

function drawEdges(p: DrawParams): void {
  const { ctx, allocated, weaponSet1, weaponSet2 } = p;
  const scale = p.transform.base * p.view.scale;
  const lineWidth = Math.min(4, Math.max(0.7, 11 * scale));
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = UNLIT_EDGE;
  ctx.beginPath();
  for (const edge of p.layout.edges) {
    if (!allocated.has(edge.a) || !allocated.has(edge.b)) traceEdge(ctx, edge, p);
  }
  ctx.stroke();

  const commonEdges: LayoutEdge[] = [];
  const ws1Edges: LayoutEdge[] = [];
  const ws2Edges: LayoutEdge[] = [];
  for (const edge of p.layout.edges) {
    if (!allocated.has(edge.a) || !allocated.has(edge.b)) continue;
    const isWs1 = (weaponSet1?.has(edge.a) ?? false) || (weaponSet1?.has(edge.b) ?? false);
    const isWs2 = (weaponSet2?.has(edge.a) ?? false) || (weaponSet2?.has(edge.b) ?? false);
    if (isWs1 && !isWs2) ws1Edges.push(edge);
    else if (isWs2 && !isWs1) ws2Edges.push(edge);
    else commonEdges.push(edge);
  }

  const litLayers = [
    { edges: commonEdges, color: LIT, shadow: "rgba(226, 185, 98, 0.55)" },
    { edges: ws1Edges, color: LIT_WS1, shadow: "rgba(224, 82, 69, 0.6)" },
    { edges: ws2Edges, color: LIT_WS2, shadow: "rgba(56, 189, 248, 0.6)" },
  ] as const;
  for (const layer of litLayers) {
    if (layer.edges.length === 0) continue;
    ctx.save();
    ctx.lineWidth = Math.min(5, Math.max(1.2, 14 * scale));
    ctx.strokeStyle = layer.color;
    ctx.shadowColor = layer.shadow;
    ctx.shadowBlur = 6;
    ctx.beginPath();
    for (const edge of layer.edges) traceEdge(ctx, edge, p);
    ctx.stroke();
    ctx.restore();
  }
}

function drawAscendancyArt(p: DrawParams): void {
  const art = p.activeAscendancy;
  if (art === null) return;
  const { ctx } = p;
  const scale = p.transform.base * p.view.scale;
  const center = nodeToScreen(p.transform, p.view, art.cx, art.cy);
  const radius = Math.max(30, art.radius * scale);
  const sheet = p.sprites[art.spriteKey];
  const image = sheet === undefined ? null : imageOf(sheet.filename);
  const rect = rectOf(sheet, art.tile);

  ctx.save();
  ctx.beginPath();
  ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
  ctx.clip();
  if (image !== null && rect !== null) {
    ctx.globalAlpha = 0.92;
    ctx.drawImage(
      image,
      rect.x,
      rect.y,
      rect.w,
      rect.h,
      center.x - radius,
      center.y - radius,
      radius * 2,
      radius * 2,
    );
    ctx.globalAlpha = 1;
  } else {
    const gradient = ctx.createRadialGradient(
      center.x,
      center.y,
      radius * 0.12,
      center.x,
      center.y,
      radius,
    );
    gradient.addColorStop(0, "rgba(212, 175, 55, 0.2)");
    gradient.addColorStop(1, "rgba(8, 10, 15, 0.88)");
    ctx.fillStyle = gradient;
    ctx.fillRect(center.x - radius, center.y - radius, radius * 2, radius * 2);
  }
  const shade = ctx.createRadialGradient(
    center.x,
    center.y,
    radius * 0.55,
    center.x,
    center.y,
    radius,
  );
  shade.addColorStop(0, "rgba(8, 10, 15, 0)");
  shade.addColorStop(1, "rgba(8, 10, 15, 0.75)");
  ctx.fillStyle = shade;
  ctx.fillRect(center.x - radius, center.y - radius, radius * 2, radius * 2);
  ctx.restore();

  ctx.beginPath();
  ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(226, 185, 98, 0.55)";
  ctx.stroke();

  if (radius >= 46) {
    ctx.textAlign = "center";
    ctx.font = "600 13px 'Noto Sans SC', sans-serif";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(6, 8, 13, 0.85)";
    ctx.fillStyle = "rgba(240, 214, 140, 0.95)";
    ctx.strokeText(art.name, center.x, center.y + 4);
    ctx.fillText(art.name, center.x, center.y + 4);
    if (p.hud !== null) {
      const note =
        p.hud.specialisation === null
          ? `已点 ${p.hud.allocated} 升华 · ${p.hud.hashes} hashes`
          : `已点 ${p.hud.allocated} 升华 · ${p.hud.hashes} hashes · 专精 ${p.hud.specialisation}`;
      ctx.font = "10px 'Noto Sans SC', sans-serif";
      ctx.fillStyle = "rgba(212, 175, 55, 0.8)";
      ctx.strokeText(note, center.x, center.y + 20);
      ctx.fillText(note, center.x, center.y + 20);
    }
  }
}

function drawSheetRect(
  ctx: CanvasRenderingContext2D,
  sheetKey: string,
  rect: SpriteRect | null,
  sprites: SpriteAtlas,
  sx: number,
  sy: number,
  scale: number,
): boolean {
  if (rect === null) return false;
  const sheet = sprites[sheetKey];
  if (sheet === undefined) return false;
  const image = imageOf(sheet.filename);
  if (image === null) return false;
  const w = rect.w * scale;
  const h = rect.h * scale;
  ctx.drawImage(image, rect.x, rect.y, rect.w, rect.h, sx - w / 2, sy - h / 2, w, h);
  return true;
}

function drawCircularSheetIcon(
  ctx: CanvasRenderingContext2D,
  sheetKey: string,
  rect: SpriteRect,
  sprites: SpriteAtlas,
  sx: number,
  sy: number,
  scale: number,
): boolean {
  const radius = Math.min(rect.w, rect.h) * 0.45 * scale;
  if (radius <= 0) return false;
  ctx.save();
  ctx.beginPath();
  ctx.arc(sx, sy, radius, 0, Math.PI * 2);
  ctx.clip();
  const drawn = drawSheetRect(ctx, sheetKey, rect, sprites, sx, sy, scale);
  ctx.restore();
  return drawn;
}

function drawNode(p: DrawParams, node: LayoutNode): void {
  const { ctx } = p;
  const scale = p.transform.base * p.view.scale;
  const artScale = scale * NODE_ART_SCALE;
  const screen = nodeToScreen(p.transform, p.view, node.x, node.y);
  const margin = 60;
  if (
    screen.x < -margin ||
    screen.y < -margin ||
    screen.x > p.transform.width + margin ||
    screen.y > p.transform.height + margin
  ) {
    return;
  }
  const lit = p.allocated.has(node.skill);
  const overrideIcon = p.overrides.get(node.skill)?.icon ?? null;
  const iconPath = overrideIcon ?? node.icon;
  const frameSheet = p.sprites.frame;
  const frameRect = rectOf(frameSheet, frameKeyOf(node, lit));
  const framePx = frameRect === null ? 0 : frameRect.w * artScale;
  if (framePx < 1.6) {
    ctx.fillStyle = lit ? LIT : "rgba(96, 104, 120, 0.65)";
    ctx.fillRect(screen.x - 0.75, screen.y - 0.75, 1.5, 1.5);
    return;
  }
  drawSheetRect(ctx, "frame", frameRect, p.sprites, screen.x, screen.y, artScale);

  if (node.isJewelSocket) {
    const jewelSheet = p.sprites.jewel;
    const jewelRect = rectOf(jewelSheet, "JewelSocketActivePrismatic");
    drawSheetRect(ctx, "jewel", jewelRect, p.sprites, screen.x, screen.y, artScale);
    return;
  }

  const iconSheetKey = iconSheetKeyOf(node, lit);
  if (iconSheetKey === null) return;
  const iconSheet = p.sprites[iconSheetKey];
  const iconRect = rectOf(iconSheet, iconPath);
  if (iconRect !== null) {
    drawCircularSheetIcon(ctx, iconSheetKey, iconRect, p.sprites, screen.x, screen.y, artScale);
  } else {
    const radius = Math.max(1.5, (node.isNotable ? 16 : 10) * artScale);
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = lit ? LIT : "rgba(120, 130, 150, 0.55)";
    ctx.fill();
  }
  if (lit && !node.isClassStart && !node.isAscendancyStart) {
    const wsColor = p.weaponSet1?.has(node.skill)
      ? LIT_WS1
      : p.weaponSet2?.has(node.skill)
        ? LIT_WS2
        : null;
    if (wsColor !== null) {
      const ringRadius = Math.max(
        3,
        framePx > 0 ? framePx * 0.48 : (node.isNotable ? 19 : 13) * artScale,
      );
      ctx.save();
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, ringRadius, 0, Math.PI * 2);
      ctx.strokeStyle = wsColor;
      ctx.lineWidth = Math.max(1.4, 2.2 * artScale);
      ctx.shadowColor = wsColor;
      ctx.shadowBlur = 6;
      ctx.stroke();
      ctx.restore();
    }
  }
}

export function drawTree(p: DrawParams): void {
  const { ctx, transform, view } = p;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const dpr = window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
  ctx.clearRect(0, 0, transform.width * dpr, transform.height * dpr);
  ctx.scale(dpr, dpr);
  drawAscendancyArt(p);
  drawEdges(p);
  for (const node of p.layout.nodes.values()) drawNode(p, node);

  if (p.hoveredId !== null) {
    const hovered = p.layout.nodes.get(p.hoveredId);
    if (hovered !== undefined) {
      const screen = nodeToScreen(transform, view, hovered.x, hovered.y);
      const radius = Math.max(7, 22 * transform.base * view.scale * NODE_ART_SCALE);
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }
  ctx.restore();
}
