/** 官方 PoE 2 tree.json（0_5）的极坐标解析与布局计算。 */

export interface TreeRawNode {
  group: number;
  orbit: number;
  orbitIndex: number;
  name: string | null;
  stats: string[];
  flavourText: string | null;
  isNotable: boolean;
  isKeystone: boolean;
  isMastery: boolean;
  isJewelSocket: boolean;
  ascendancyName: string | null;
  connections: Array<{ id: number; orbit: number }>;
}

export interface TreeRawData {
  groups: Array<{ x: number; y: number } | null>;
  nodes: Map<number, TreeRawNode>;
  orbitRadii: number[];
  orbitAnglesByOrbit: number[][];
  skillsPerOrbit: number[];
  ascendancyCenters: Array<{ name: string; className: string; x: number; y: number }>;
}

export interface LayoutNode {
  id: number;
  x: number;
  y: number;
  raw: TreeRawNode;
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

export interface TreeLayout {
  nodes: Map<number, LayoutNode>;
  edges: LayoutEdge[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  ascendancyCenters: TreeRawData["ascendancyCenters"];
}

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

function readNumberArray(value: unknown): number[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is number => typeof entry === "number" && Number.isFinite(entry))
    : [];
}

function parseNode(value: unknown): TreeRawNode | null {
  const record = asRecord(value);
  if (record === null) return null;
  const group = readNumber(record.group);
  const orbit = readNumber(record.orbit);
  const orbitIndex = readNumber(record.orbitIndex);
  if (group === null || orbit === null || orbitIndex === null) return null;
  const connections: Array<{ id: number; orbit: number }> = [];
  if (Array.isArray(record.connections)) {
    for (const entry of record.connections) {
      const link = asRecord(entry);
      const targetId = readNumber(link?.id);
      const targetOrbit = readNumber(link?.orbit);
      if (targetId !== null && targetOrbit !== null) {
        connections.push({ id: targetId, orbit: targetOrbit });
      }
    }
  }
  const stats = Array.isArray(record.stats)
    ? record.stats.filter((entry): entry is string => typeof entry === "string")
    : [];
  return {
    group,
    orbit,
    orbitIndex,
    name: readString(record.name),
    stats,
    flavourText: readString(record.flavourText),
    isNotable: record.isNotable === true,
    isKeystone: record.isKeystone === true,
    isMastery: record.isMastery === true,
    isJewelSocket: record.isJewelSocket === true,
    ascendancyName: readString(record.ascendancyName),
    connections,
  };
}

/** 宽容解析官方 tree.json：非法字段直接丢弃，绝不臆造坐标。 */
export function parseTreeJson(json: unknown): TreeRawData | null {
  const root = asRecord(json);
  if (root === null) return null;
  const constants = asRecord(root.constants);
  const groupsRaw = Array.isArray(root.groups) ? root.groups : [];
  const groups = groupsRaw.map((entry) => {
    const record = asRecord(entry);
    const x = readNumber(record?.x);
    const y = readNumber(record?.y);
    return x === null || y === null ? null : { x, y };
  });
  const nodes = new Map<number, TreeRawNode>();
  const nodesRaw = asRecord(root.nodes);
  if (nodesRaw !== null) {
    for (const [key, value] of Object.entries(nodesRaw)) {
      const id = Number(key);
      if (!Number.isInteger(id)) continue;
      const parsed = parseNode(value);
      if (parsed !== null) nodes.set(id, parsed);
    }
  }
  if (nodes.size === 0) return null;
  const orbitRadii = readNumberArray(constants?.orbitRadii);
  const orbitAnglesByOrbit = Array.isArray(constants?.orbitAnglesByOrbit)
    ? constants.orbitAnglesByOrbit.map((entry) => readNumberArray(entry))
    : [];
  const skillsPerOrbit = readNumberArray(constants?.skillsPerOrbit);
  const ascendancyCenters: TreeRawData["ascendancyCenters"] = [];
  // 官方 0_5 的 classes 是数组，早期版本曾按对象读取导致升华徽章整体丢失。
  const classesRecord = asRecord(root.classes);
  const classesRaw: unknown[] = Array.isArray(root.classes)
    ? root.classes
    : classesRecord !== null
      ? Object.values(classesRecord)
      : [];
  for (const value of classesRaw) {
    const record = asRecord(value);
    const className = readString(record?.name) ?? "Unknown";
    if (!Array.isArray(record?.ascendancies)) continue;
    for (const entry of record.ascendancies) {
      const asc = asRecord(entry);
      const background = asRecord(asc?.background);
      const name = readString(asc?.name);
      const x = readNumber(background?.x);
      const y = readNumber(background?.y);
      if (name === null || x === null || y === null) continue;
      // background 描述的是 1500×1500 升华艺术区左上角，徽章应落在区域中心。
      const width = readNumber(background?.width) ?? 0;
      const height = readNumber(background?.height) ?? 0;
      ascendancyCenters.push({ name, className, x: x + width / 2, y: y + height / 2 });
    }
  }
  return { groups, nodes, orbitRadii, orbitAnglesByOrbit, skillsPerOrbit, ascendancyCenters };
}

function orbitAngle(data: TreeRawData, node: TreeRawNode): number {
  const direct = data.orbitAnglesByOrbit[node.orbit]?.[node.orbitIndex];
  if (direct !== undefined) return direct;
  const perOrbit = data.skillsPerOrbit[node.orbit] ?? 0;
  return perOrbit > 0 ? (node.orbitIndex / perOrbit) * Math.PI * 2 : 0;
}

/** PoB2/GGG 标准公式：x = group.x + sin(θ)·r，y = group.y + cos(θ)·r。 */
export function buildTreeLayout(data: TreeRawData): TreeLayout {
  const nodes = new Map<number, LayoutNode>();
  const angleOf = new Map<number, number>();
  for (const [id, raw] of data.nodes) {
    const group = data.groups[raw.group];
    if (group === undefined || group === null) continue;
    const radius = data.orbitRadii[raw.orbit] ?? 0;
    const angle = orbitAngle(data, raw);
    angleOf.set(id, angle);
    nodes.set(id, {
      id,
      x: group.x + Math.sin(angle) * radius,
      y: group.y + Math.cos(angle) * radius,
      raw,
    });
  }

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

  const edges: LayoutEdge[] = [];
  const seen = new Set<string>();
  for (const [id, raw] of data.nodes) {
    const source = nodes.get(id);
    if (source === undefined) continue;
    for (const link of raw.connections) {
      const target = nodes.get(link.id);
      if (target === undefined || target.id <= source.id) continue;
      const key = `${source.id}-${target.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const group = data.groups[source.raw.group];
      const sameOrbit =
        source.raw.group === target.raw.group && source.raw.orbit === link.orbit && group != null;
      if (!sameOrbit) {
        // 官方数据中个别同名克隆节点（orbit 0 单节点 Group）会被错误连成跨图长线，按真实相邻距离过滤。
        const span = Math.hypot(target.x - source.x, target.y - source.y);
        if (span > 2600) continue;
      }
      const radius = data.orbitRadii[link.orbit] ?? 0;
      let arc: LayoutArc | null = null;
      if (sameOrbit && radius > 0) {
        const start = angleOf.get(source.id) ?? 0;
        const end = angleOf.get(target.id) ?? 0;
        let delta = end - start;
        while (delta > Math.PI) delta -= Math.PI * 2;
        while (delta < -Math.PI) delta += Math.PI * 2;
        if (Math.abs(delta) > 0.001) {
          arc = { cx: group.x, cy: group.y, r: radius, start, delta };
        }
      }
      edges.push({ a: source.id, b: target.id, arc });
    }
  }
  return { nodes, edges, bounds, ascendancyCenters: data.ascendancyCenters };
}
