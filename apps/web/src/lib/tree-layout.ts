/** WeGame 国服 wegame_tree.json 的精确坐标、连线与升华立绘解析。 */

export interface LayoutNode {
  skill: number;
  id: string;
  name: string;
  stats: string[];
  flavour: string | null;
  icon: string | null;
  ascendancyId: string | null;
  isNotable: boolean;
  isKeystone: boolean;
  isMastery: boolean;
  isJewelSocket: boolean;
  isAscendancyStart: boolean;
  isClassStart: boolean;
  hideConnection: boolean;
  isFree?: boolean;
  isMultipleChoiceOption?: boolean;
  x: number;
  y: number;
}

export interface LayoutArc {
  cx: number;
  cy: number;
  r: number;
  start: number;
  delta: number;
}

export interface LayoutEdge {
  a: number;
  b: number;
  arc: LayoutArc | null;
}

export interface AscendancyArt {
  id: string;
  name: string;
  className: string;
  spriteKey: string;
  tile: string;
  cx: number;
  cy: number;
  radius: number;
}

export interface TreeOverride {
  name: string | null;
  stats: string[];
  icon: string | null;
}

export interface TreeLayout {
  nodes: Map<number, LayoutNode>;
  edges: LayoutEdge[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  ascendancies: AscendancyArt[];
  overrides: Map<number, TreeOverride>;
  jewelSlots: number[];
}

export interface AscendancyHud {
  name: string;
  allocated: number;
  hashes: number;
  specialisation: number | null;
}

/** 职业 → 本地 class* 立绘雪碧图；未发布职业回落到同起始点职业。 */
const CLASS_SPRITE_KEY: Readonly<Record<string, string>> = {
  野蛮人: "classWarrior",
  Marauder: "classWarrior",
  战士: "classWarrior",
  Warrior: "classWarrior",
  女巫: "classWitch",
  Witch: "classWitch",
  魔巫: "classSorceress",
  Sorceress: "classSorceress",
  游侠: "classRanger",
  Ranger: "classRanger",
  女猎手: "classHuntress",
  Huntress: "classHuntress",
  决斗者: "classDuelist",
  Duelist: "classDuelist",
  佣兵: "classMercenary",
  Mercenary: "classMercenary",
  暗影: "classShadow",
  Shadow: "classShadow",
  行者: "classMonk",
  Monk: "classMonk",
  圣堂武僧: "classDruid",
  Templar: "classDruid",
  德鲁伊: "classDruid",
  Druid: "classDruid",
};

const ART_RADIUS = 760;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** [Keyword|中文] → 中文，同时清除 <underline>/{} 等 WeGame 展示标记，用于悬停浮窗与属性统计。 */
export function stripKeywordMarkup(text: string): string {
  return text
    .replace(/\[[^\]|]*\|([^\]]*)\]/g, "$1")
    .replace(/<[^>]*>/g, "")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function readStats(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is string => typeof entry === "string")
    .map(stripKeywordMarkup)
    .filter((entry) => entry.length > 0);
}

interface AscMeta {
  id: string;
  name: string;
  className: string;
  spriteKey: string;
  tile: string;
  ox: number;
  oy: number;
}

function parseAscendancyMeta(json: Record<string, unknown>): Map<string, AscMeta> {
  const meta = new Map<string, AscMeta>();
  const classes = Array.isArray(json.classes) ? json.classes : [];
  for (const value of classes) {
    const record = asRecord(value);
    const className = readString(record?.name);
    if (record === null || className === null) continue;
    const spriteKey = CLASS_SPRITE_KEY[className];
    if (spriteKey === undefined || !Array.isArray(record.ascendancies)) continue;
    record.ascendancies.forEach((entry, index) => {
      const asc = asRecord(entry);
      const id = readString(asc?.id);
      if (asc === null || id === null) return;
      meta.set(id, {
        id,
        name: readString(asc.name) ?? id,
        className,
        spriteKey,
        // Class0 是基础职业，升华按数据中的顺序从 Class1 开始。
        tile: `Class${index + 1}`,
        ox: readNumber(asc.offsetX) ?? 0,
        oy: readNumber(asc.offsetY) ?? 0,
      });
    });
  }
  return meta;
}

function parseNodes(json: Record<string, unknown>): Map<number, LayoutNode> {
  const nodes = new Map<number, LayoutNode>();
  const raw = asRecord(json.nodes);
  if (raw === null) return nodes;
  for (const [key, value] of Object.entries(raw)) {
    const record = asRecord(value);
    if (record === null) continue;
    const skill = readNumber(record.skill) ?? Number(key);
    const x = readNumber(record.x);
    const y = readNumber(record.y);
    if (!Number.isInteger(skill) || x === null || y === null) continue;
    const flavour = Array.isArray(record.flavourText)
      ? record.flavourText.find((entry): entry is string => typeof entry === "string")
      : null;
    const rawName = readString(record.name);
    nodes.set(skill, {
      skill,
      id: readString(record.id) ?? String(skill),
      name: rawName === null ? "" : stripKeywordMarkup(rawName),
      stats: readStats(record.stats),
      flavour: flavour === undefined || flavour === null ? null : stripKeywordMarkup(flavour),
      icon: readString(record.icon),
      ascendancyId: readString(record.ascendancyId),
      isNotable: record.isNotable === true,
      isKeystone: record.isKeystone === true,
      isMastery: record.isMastery === true,
      isJewelSocket: record.isJewelSocket === true,
      isAscendancyStart: record.isAscendancyStart === true,
      isClassStart: Array.isArray(record.classStartIndex),
      hideConnection: record.hideConnection === true,
      ...(record.isFree === true || record.isFreeAllocate === true ? { isFree: true } : {}),
      ...(record.isMultipleChoiceOption === true ? { isMultipleChoiceOption: true } : {}),
      x,
      y,
    });
  }
  return nodes;
}

function buildEdges(json: Record<string, unknown>, nodes: Map<number, LayoutNode>): LayoutEdge[] {
  const edges: LayoutEdge[] = [];
  const seen = new Set<string>();
  const raw = Array.isArray(json.edges) ? json.edges : [];
  for (const value of raw) {
    const record = asRecord(value);
    if (record === null || record.from === "root" || record.to === "root") continue;
    const a = readNumber(record.from);
    const b = readNumber(record.to);
    if (a === null || b === null || a === b) continue;
    const source = nodes.get(a);
    const target = nodes.get(b);
    if (source === undefined || target === undefined) continue;
    if (source.hideConnection || target.hideConnection) continue;
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let arc: LayoutArc | null = null;
    const orbitX = readNumber(record.orbitX);
    const orbitY = readNumber(record.orbitY);
    if (orbitX !== null && orbitY !== null) {
      const start = Math.atan2(source.y - orbitY, source.x - orbitX);
      const end = Math.atan2(target.y - orbitY, target.x - orbitX);
      let delta = end - start;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      const r = Math.hypot(source.x - orbitX, source.y - orbitY);
      if (Math.abs(delta) > 0.002 && r > 0) {
        arc = { cx: orbitX, cy: orbitY, r, start, delta };
      }
    }
    edges.push({ a, b, arc });
  }
  return edges;
}

function buildAscendancyArts(
  meta: Map<string, AscMeta>,
  nodes: Map<number, LayoutNode>,
): AscendancyArt[] {
  const starts = new Map<string, LayoutNode>();
  const sums = new Map<string, { x: number; y: number; n: number }>();
  for (const node of nodes.values()) {
    const id = node.ascendancyId;
    if (id === null) continue;
    if (node.isAscendancyStart && !starts.has(id)) starts.set(id, node);
    const sum = sums.get(id) ?? { x: 0, y: 0, n: 0 };
    sum.x += node.x;
    sum.y += node.y;
    sum.n += 1;
    sums.set(id, sum);
  }
  const arts: AscendancyArt[] = [];
  for (const asc of meta.values()) {
    const start = starts.get(asc.id);
    const sum = sums.get(asc.id);
    const cx = start !== undefined ? start.x + asc.ox : sum !== undefined ? sum.x / sum.n : null;
    const cy = start !== undefined ? start.y + asc.oy : sum !== undefined ? sum.y / sum.n : null;
    if (cx === null || cy === null) continue;
    arts.push({
      id: asc.id,
      name: stripKeywordMarkup(asc.name),
      className: asc.className,
      spriteKey: asc.spriteKey,
      tile: asc.tile,
      cx,
      cy,
      radius: ART_RADIUS,
    });
  }
  return arts;
}

function parseOverrides(json: Record<string, unknown>): Map<number, TreeOverride> {
  const overrides = new Map<number, TreeOverride>();
  const raw = asRecord(json.skillOverrides);
  if (raw === null) return overrides;
  for (const [key, value] of Object.entries(raw)) {
    const record = asRecord(value);
    if (record === null) continue;
    const id = readNumber(record.skill) ?? Number(key);
    if (!Number.isInteger(id)) continue;
    const name = readString(record.name);
    overrides.set(id, {
      name: name === null ? null : stripKeywordMarkup(name),
      stats: readStats(record.stats),
      icon: readString(record.icon),
    });
  }
  return overrides;
}

/** 解析 wegame_tree.json；strict 模式：nodes/edges 任一缺失即视为失败。 */
export function parseTreeJson(json: unknown): TreeLayout | null {
  const root = asRecord(json);
  if (root === null) return null;
  const nodes = parseNodes(root);
  if (nodes.size === 0) return null;
  const edges = buildEdges(root, nodes);
  const bounds = {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
  };
  for (const node of nodes.values()) {
    bounds.minX = Math.min(bounds.minX, node.x);
    bounds.minY = Math.min(bounds.minY, node.y);
    bounds.maxX = Math.max(bounds.maxX, node.x);
    bounds.maxY = Math.max(bounds.maxY, node.y);
  }
  const ascendancies = buildAscendancyArts(parseAscendancyMeta(root), nodes);
  const jewelSlots = Array.isArray(root.jewelSlots)
    ? root.jewelSlots.filter((entry): entry is number => typeof entry === "number")
    : [];
  return { nodes, edges, bounds, ascendancies, overrides: parseOverrides(root), jewelSlots };
}

export function activeAscendancyOf(
  layout: TreeLayout,
  allocated: ReadonlySet<number>,
): AscendancyArt | null {
  const byId = new Map(layout.ascendancies.map((art) => [art.id, art]));
  for (const id of allocated) {
    const node = layout.nodes.get(id);
    if (node?.isAscendancyStart === true && node.ascendancyId !== null) {
      const art = byId.get(node.ascendancyId);
      if (art !== undefined) return art;
    }
  }
  const counts = new Map<string, number>();
  for (const id of allocated) {
    const ascendancyId = layout.nodes.get(id)?.ascendancyId;
    if (ascendancyId === null || ascendancyId === undefined) continue;
    counts.set(ascendancyId, (counts.get(ascendancyId) ?? 0) + 1);
  }
  let bestId: string | null = null;
  let bestCount = 0;
  for (const [id, count] of counts) {
    if (count > bestCount) {
      bestId = id;
      bestCount = count;
    }
  }
  return bestId === null ? null : (byId.get(bestId) ?? null);
}

export function ascendancyHudOf(
  layout: TreeLayout,
  allocated: ReadonlySet<number>,
  specialisation: number | null,
  activeAscendancyId?: string | null,
): AscendancyHud | null {
  const art =
    (activeAscendancyId
      ? layout.ascendancies.find((entry) => entry.id === activeAscendancyId)
      : undefined) ?? activeAscendancyOf(layout, allocated);
  if (art === null) return null;
  let count = 0;
  for (const id of allocated) {
    const node = layout.nodes.get(id);
    if (
      node?.ascendancyId === art.id &&
      !node.isAscendancyStart &&
      !node.isClassStart &&
      node.isFree !== true &&
      node.isMultipleChoiceOption !== true
    ) {
      count += 1;
    }
  }
  return { name: art.name, allocated: count, hashes: allocated.size, specialisation };
}

export function centerAscendancyLayout(
  layout: TreeLayout,
  activeAsc: AscendancyArt | null,
): { layout: TreeLayout; activeAscendancy: AscendancyArt | null } {
  const activeId = activeAsc?.id ?? null;
  const dx = activeAsc === null ? 0 : -activeAsc.cx;
  const dy = activeAsc === null ? 0 : -activeAsc.cy;

  const nodes = new Map<number, LayoutNode>();
  const bounds = {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
  };

  for (const [id, node] of layout.nodes) {
    if (node.ascendancyId === null) {
      nodes.set(id, node);
      bounds.minX = Math.min(bounds.minX, node.x);
      bounds.minY = Math.min(bounds.minY, node.y);
      bounds.maxX = Math.max(bounds.maxX, node.x);
      bounds.maxY = Math.max(bounds.maxY, node.y);
    } else if (activeId !== null && node.ascendancyId === activeId) {
      nodes.set(id, { ...node, x: node.x + dx, y: node.y + dy });
    }
  }

  const edges: LayoutEdge[] = [];
  for (const edge of layout.edges) {
    const a = nodes.get(edge.a);
    const b = nodes.get(edge.b);
    if (a === undefined || b === undefined) continue;
    const isAscEdge =
      activeId !== null && a.ascendancyId === activeId && b.ascendancyId === activeId;
    if (isAscEdge && edge.arc !== null) {
      edges.push({
        ...edge,
        arc: { ...edge.arc, cx: edge.arc.cx + dx, cy: edge.arc.cy + dy },
      });
    } else {
      edges.push(edge);
    }
  }

  const centeredAsc = activeAsc === null ? null : { ...activeAsc, cx: 0, cy: 0, radius: 1380 };
  return {
    layout: { ...layout, nodes, edges, bounds },
    activeAscendancy: centeredAsc,
  };
}

export function ascendancyNamesOf(layout: TreeLayout): Map<string, string> {
  return new Map(layout.ascendancies.map((art) => [art.id, art.name]));
}

export function nodeTierLabel(node: LayoutNode): string {
  if (node.isKeystone) return "核心天赋";
  if (node.isMastery) return "专精";
  if (node.isJewelSocket) return "珠宝插槽";
  if (node.isAscendancyStart) return "升华起点";
  if (node.isClassStart) return "职业起点";
  if (node.isNotable) return "关键天赋";
  return "天赋";
}
