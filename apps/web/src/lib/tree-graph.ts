import type { LayoutNode, TreeLayout } from "./tree-layout.js";

export interface TreeGraph {
  nodes: ReadonlyMap<number, LayoutNode>;
  neighbors: ReadonlyMap<number, ReadonlySet<number>>;
  /** 起点通常不在 WeGame hashes 中，仅供寻路，不能提交为额外加点。 */
  roots: ReadonlySet<number>;
}

const isStart = (node: LayoutNode): boolean => node.isClassStart || node.isAscendancyStart;

/** PoE2 第 5~6 章终局前战役区域等级通常到 63~64；65 级起默认已具备满额 24 点剧情天赋参考。 */
export const CAMPAIGN_COMPLETE_LEVEL = 65;

const ENDGAME_PHRASE_RE = /(?:异界|终局|地图|endgame|waystone|atlas|^t\d+)/i;

/** 从 WeGame 进度文本（如「异界T1」）判断角色是否已通关剧情进入终局。 */
export function isCampaignCompletedProgress(progressPhrase?: string | null): boolean {
  return typeof progressPhrase === "string" && ENDGAME_PHRASE_RE.test(progressPhrase.trim());
}

/** 已有导入/展示词库的简中旧译名与英文/1.0 职业升华名统一到星图内部 ID。 */
const ASCENDANCY_ALIASES: Readonly<Record<string, string>> = {
  Infernalist: "Witch1",
  "Blood Mage": "Witch2",
  Lich: "Witch3",
  "Abyssal Lich": "Witch3b",
  Deadeye: "Ranger1",
  Pathfinder: "Ranger3",
  "Master at Arms": "Duelist1",
  Weaponmaster: "Duelist1",
  Knight: "Duelist2",
  Assassin: "Shadow1",
  Infiltrator: "Shadow2",
  Titan: "Warrior1",
  Warbringer: "Warrior2",
  "Smith of Kitava": "Warrior3",
  Stormweaver: "Sorceress1",
  Chronomancer: "Sorceress2",
  "Disciple of Varashta": "Sorceress3",
  Amazon: "Huntress1",
  "Spirit Walker": "Huntress2",
  Ritualist: "Huntress3",
  Tactician: "Mercenary1",
  Witchhunter: "Mercenary2",
  "Gemling Legionnaire": "Mercenary3",
  "Martial Artist": "Monk1",
  Invoker: "Monk2",
  "Acolyte of Chayula": "Monk3",
  Oracle: "Druid1",
  Shaman: "Druid2",
  狱火师: "Witch1",
  血法师: "Witch2",
  奇塔弗工匠: "Warrior3",
  时空幻术师: "Sorceress2",
  瓦拉什塔门徒: "Sorceress3",
  魂灵行者: "Huntress2",
  仪式行者: "Huntress3",
  智勇军师: "Mercenary1",
  女巫猎人: "Mercenary2",
  古灵军团: "Mercenary3",
  祈灵者: "Monk2",
  夏乌拉侍僧: "Monk3",
  天启先知: "Druid1",
  狂徒萨满: "Druid2",
  幻影: "Shadow2",
  死印: "Duelist1",
  卫士: "Duelist2",
};

export interface TreePointBudget {
  normalUsed: number;
  normalTotal: number;
  normalRemaining: number;
  commonUsed: number;
  weaponSet1Used: number;
  weaponSet2Used: number;
  weaponSetSharedUsed: number;
  ascUsed: number;
  ascendancyTotal: number;
  ascRemaining: number;
  activeAscendancyId: string | null;
}

function countPoints(
  layout: TreeLayout,
  hashes: readonly number[],
  weaponSet1?: ReadonlySet<number>,
  weaponSet2?: ReadonlySet<number>,
): { normal: number; common: number; ws1: number; ws2: number; asc: number } {
  let common = 0;
  let ws1 = 0;
  let ws2 = 0;
  let asc = 0;
  for (const id of new Set(hashes)) {
    const node = layout.nodes.get(id);
    if (!node || isStart(node)) continue;
    if (node.ascendancyId !== null) {
      if (node.isFree !== true && node.isMultipleChoiceOption !== true) asc++;
      continue;
    }
    if (weaponSet1?.has(id)) ws1++;
    else if (weaponSet2?.has(id)) ws2++;
    else common++;
  }
  return { normal: common + Math.max(ws1, ws2), common, ws1, ws2, asc };
}

/** 锁定原构筑升华；没有已分配节点时才使用角色已选升华。 */
export function resolveActiveAscendancy(
  layout: TreeLayout,
  originalHashes: readonly number[],
  selectedAscendancy?: string | null,
): string | null {
  const counts = new Map<string, number>();
  for (const id of new Set(originalHashes)) {
    const node = layout.nodes.get(id);
    if (!node || node.ascendancyId === null || node.isClassStart) continue;
    if (node.isAscendancyStart) return node.ascendancyId;
    counts.set(node.ascendancyId, (counts.get(node.ascendancyId) ?? 0) + 1);
  }
  const mostUsed = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const aliasId = selectedAscendancy ? ASCENDANCY_ALIASES[selectedAscendancy] : undefined;
  return (
    mostUsed ??
    layout.ascendancies.find(
      (art) =>
        art.id === selectedAscendancy || art.name === selectedAscendancy || art.id === aliasId,
    )?.id ??
    null
  );
}

export function computeTreePointBudget(
  layout: TreeLayout,
  buildLevel: number | null,
  originalHashes: readonly number[],
  currentHashes: readonly number[],
  // 双武器专精共用武器组点数上限（common + max(ws1, ws2)），不重复计入普通预算。
  _specialisations?: number | null,
  selectedAscendancy?: string | null,
  weaponSet1Hashes?: readonly number[],
  weaponSet2Hashes?: readonly number[],
  campaignCompleted?: boolean,
): TreePointBudget {
  const ws1Set = weaponSet1Hashes ? new Set(weaponSet1Hashes) : undefined;
  const ws2Set = weaponSet2Hashes ? new Set(weaponSet2Hashes) : undefined;
  const original = countPoints(layout, originalHashes, ws1Set, ws2Set);
  const current = countPoints(layout, currentHashes, ws1Set, ws2Set);
  const levelPoints = buildLevel !== null && buildLevel > 0 ? Math.max(0, buildLevel - 1) : 0;
  // 升级期（< 65 级）未进终局且未手动确认时，按已点出超出等级的点数推算剧情点；若已进异界或手动确认则计满 24 点。
  const campaignDone =
    campaignCompleted === true || (buildLevel !== null && buildLevel >= CAMPAIGN_COMPLETE_LEVEL);
  const inferredQuestPoints =
    buildLevel !== null && buildLevel > 0
      ? campaignDone
        ? 24
        : Math.min(24, Math.max(0, original.normal - levelPoints))
      : 0;
  const levelCap = buildLevel !== null && buildLevel > 0 ? levelPoints + inferredQuestPoints : 0;
  const normalTotal = Math.max(levelCap, original.normal);
  const ascendancyTotal = Math.max(8, original.asc);
  return {
    normalUsed: current.normal,
    normalTotal,
    normalRemaining: normalTotal - current.normal,
    commonUsed: current.common,
    weaponSet1Used: current.ws1,
    weaponSet2Used: current.ws2,
    weaponSetSharedUsed: Math.max(current.ws1, current.ws2),
    ascUsed: current.asc,
    ascendancyTotal,
    ascRemaining: ascendancyTotal - current.asc,
    activeAscendancyId: resolveActiveAscendancy(layout, originalHashes, selectedAscendancy),
  };
}

/** path 只包含本次新增节点。返回 null 表示允许分配，否则返回可展示的原因。 */
export function canAllocatePath(
  budget: TreePointBudget,
  layout: TreeLayout,
  path: readonly number[],
  activeAscendancyId = budget.activeAscendancyId,
): string | null {
  for (const id of new Set(path)) {
    const node = layout.nodes.get(id);
    if (!node) return `未知天赋节点 ${id}，无法校验点数。`;
    if (node.ascendancyId !== null && node.ascendancyId !== activeAscendancyId) {
      return activeAscendancyId === null
        ? "尚未选择升华，不能分配升华节点。"
        : "不能分配其他升华节点。";
    }
  }
  const add = countPoints(layout, path);
  if (budget.normalUsed + add.normal > budget.normalTotal) {
    return `普通天赋点不足：需要 ${add.normal} 点，当前仅剩 ${budget.normalRemaining} 点（已用 ${budget.normalUsed} / ${budget.normalTotal}），请先退点再分配。`;
  }
  if (budget.ascUsed + add.asc > budget.ascendancyTotal) {
    return `升华点不足：需要 ${add.asc} 点，当前仅剩 ${budget.ascRemaining} 点（已用 ${budget.ascUsed} / ${budget.ascendancyTotal}），请先退点再分配。`;
  }
  return null;
}

/** AI 整条路线替换时先释放移除的点，再检查新增点，不把原有未知节点视为新增。 */
export function validateTreeRoute(
  layout: TreeLayout,
  level: number | null,
  original: readonly number[],
  current: readonly number[],
  proposed: readonly number[],
  selectedAscendancy?: string | null,
  weaponSet1Hashes?: readonly number[],
  weaponSet2Hashes?: readonly number[],
  campaignCompleted?: boolean,
): string | null {
  const currentSet = new Set(current);
  const retained = proposed.filter((id) => currentSet.has(id));
  const budget = computeTreePointBudget(
    layout,
    level,
    original,
    retained,
    null,
    selectedAscendancy,
    weaponSet1Hashes,
    weaponSet2Hashes,
    campaignCompleted,
  );
  return canAllocatePath(
    budget,
    layout,
    proposed.filter((id) => !currentSet.has(id)),
  );
}

export function allocatedJewelSockets(layout: TreeLayout, hashes: readonly number[]): number[] {
  const allocated = new Set(hashes);
  return [...new Set(layout.jewelSlots)].filter(
    (id) => allocated.has(id) && layout.nodes.get(id)?.isJewelSocket === true,
  );
}

export const NO_ALLOCATED_SOCKET = "需先在天赋树消耗天赋点点亮珠宝孔后才能镶嵌。";

export function createTreeGraph(
  layout: TreeLayout,
  original: readonly number[],
  activeAscendancyId?: string | null,
): TreeGraph {
  const neighbors = new Map<number, Set<number>>();
  for (const id of layout.nodes.keys()) neighbors.set(id, new Set());
  for (const { a, b } of layout.edges) {
    const left = layout.nodes.get(a);
    const right = layout.nodes.get(b);
    if (!left || !right || left.ascendancyId !== right.ascendancyId) continue;
    neighbors.get(a)?.add(b);
    neighbors.get(b)?.add(a);
  }
  const allocated = new Set(original);
  const roots = new Set<number>();
  for (const [id, node] of layout.nodes) {
    if (!isStart(node)) continue;
    if (node.isAscendancyStart && activeAscendancyId !== undefined) {
      if (activeAscendancyId !== null && node.ascendancyId === activeAscendancyId) roots.add(id);
      continue;
    }
    if (allocated.has(id) || [...(neighbors.get(id) ?? [])].some((n) => allocated.has(n))) {
      roots.add(id);
    }
  }
  return { nodes: layout.nodes, neighbors, roots };
}

/** 从已分配节点反向 BFS，返回需要新增的最短路径（包含目标，不包含起点）。 */
export function shortestAllocationPath(
  graph: TreeGraph,
  allocated: ReadonlySet<number>,
  target: number,
): number[] | null {
  const targetNode = graph.nodes.get(target);
  if (!targetNode || isStart(targetNode) || allocated.has(target)) return null;
  const queue = [target];
  const parent = new Map<number, number | null>([[target, null]]);
  for (const id of queue) {
    const node = graph.nodes.get(id);
    if (!node) continue;
    if (allocated.has(id) || graph.roots.has(id)) {
      const path: number[] = [];
      let next = parent.get(id);
      while (next !== null && next !== undefined) {
        path.push(next);
        next = parent.get(next);
      }
      return path;
    }
    if (isStart(node)) continue;
    // 专精不能充当连接其他普通天赋的中继。
    if (node.isMastery && id !== target) continue;
    for (const neighbor of graph.neighbors.get(id) ?? []) {
      if (parent.has(neighbor)) continue;
      parent.set(neighbor, id);
      queue.push(neighbor);
    }
  }
  return null;
}

function reachable(
  graph: TreeGraph,
  seeds: readonly number[],
  allowed: ReadonlySet<number>,
): Set<number> {
  const seen = new Set(seeds);
  const queue = [...seen];
  for (const id of queue) {
    for (const neighbor of graph.neighbors.get(id) ?? []) {
      if (!allowed.has(neighbor) || seen.has(neighbor)) continue;
      seen.add(neighbor);
      queue.push(neighbor);
    }
  }
  return seen;
}

/** 计算取消指定已分配节点时需同步断开的整条分支（首项为目标节点）；不可取消则返回 null。 */
export function removableBranch(
  graph: TreeGraph,
  allocated: ReadonlySet<number>,
  id: number,
): number[] | null {
  const node = graph.nodes.get(id);
  if (!node || isStart(node) || !allocated.has(id)) return null;
  const before = new Set([...allocated, ...graph.roots]);
  const after = new Set(before);
  after.delete(id);
  const connected = [...reachable(graph, [id], before)].filter((n) => n !== id);
  const roots = connected.filter((n) => graph.roots.has(n));
  if (roots.length > 0) {
    const remaining = reachable(graph, roots, after);
    const cascaded = connected.filter(
      (n) => !remaining.has(n) && allocated.has(n) && !graph.roots.has(n),
    );
    return [id, ...cascaded];
  }
  // 导入记录可能没有起点或包含特殊断开的节点，不能再将其继续拆成孤岛。
  const first = connected[0];
  if (first === undefined) return [id];
  return reachable(graph, [first], after).size === connected.length ? [id] : null;
}

/** 只允许取消不会断开现有连接、也不会使原本连到职业/升华起点的节点失联的节点。 */
export function canRemoveNode(
  graph: TreeGraph,
  allocated: ReadonlySet<number>,
  id: number,
): boolean {
  return removableBranch(graph, allocated, id)?.length === 1;
}

export function jewelSocketId(socketName: string, layout: TreeLayout): number | null {
  // WeGame 珠宝插槽编号是 jewelSlots 的零基下标；PoB2 则直接记录 nodeId。
  const index = /^珠宝插槽\s*(\d+)$/.exec(socketName.trim());
  const direct = /^(?:插槽|Jewel)\s+(\d+)$/i.exec(socketName.trim());
  const id = index ? layout.jewelSlots[Number(index[1])] : direct ? Number(direct[1]) : undefined;
  return id !== undefined && layout.nodes.get(id)?.isJewelSocket ? id : null;
}

/** 仅根据快照中明确记录的半径类型画几何范围，未知半径保持定位示意。
 * 0.5 对应 PoB2 Data.lua:jewelRadii、Data/Misc.lua:PassiveTreeJewelDistanceMultiplier；
 * WeGame 使用相同的世界坐标尺度。这里不计算或推断任何天赋收益。
 */
export function jewelRadiusHint(mods: readonly string[]): { inner: number; outer: number } | null {
  const circles: Readonly<Record<string, number>> = {
    small: 1000,
    medium: 1150,
    large: 1300,
    "very large": 1500,
    小: 1000,
    小型: 1000,
    中: 1150,
    中型: 1150,
    大: 1300,
    大型: 1300,
    超大: 1500,
    超大型: 1500,
  };
  const rings: Readonly<Record<string, readonly [number, number]>> = {
    "very small": [650, 950],
    small: [800, 1100],
    "medium-small": [950, 1250],
    medium: [1100, 1400],
    "medium-large": [1250, 1550],
    large: [1400, 1700],
    "very large": [1650, 1950],
    massive: [1800, 2100],
  };
  for (const mod of mods) {
    const ring = /^(?:only )?affects passives in (.+) ring$/i.exec(mod.trim())?.[1]?.toLowerCase();
    if (ring !== undefined) {
      const range = rings[ring];
      if (range) return { inner: range[0] * 1.2, outer: range[1] * 1.2 };
    }
    const size = /^(?:radius|半径|范围)\s*[:：]\s*(.+)$/i.exec(mod.trim())?.[1]?.toLowerCase();
    if (size !== undefined) {
      const radius = circles[size];
      if (radius !== undefined) return { inner: 0, outer: radius * 1.2 };
    }
  }
  return null;
}
