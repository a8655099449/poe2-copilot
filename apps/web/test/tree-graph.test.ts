import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { blankItem, buildItemText, draftFromGear, isJewelSlot } from "../src/lib/item-builder.js";
import {
  allocatedJewelSockets,
  canAllocatePath,
  canRemoveNode,
  computeTreePointBudget,
  createTreeGraph,
  isCampaignCompletedProgress,
  jewelRadiusHint,
  jewelSocketId,
  removableBranch,
  shortestAllocationPath,
  validateTreeRoute,
} from "../src/lib/tree-graph.js";
import {
  ascendancyHudOf,
  centerAscendancyLayout,
  type LayoutNode,
  parseTreeJson,
  type TreeLayout,
} from "../src/lib/tree-layout.js";

function node(skill: number, flags: Partial<LayoutNode> = {}): LayoutNode {
  return {
    skill,
    id: String(skill),
    name: "",
    stats: [],
    flavour: null,
    icon: null,
    ascendancyId: null,
    isNotable: false,
    isKeystone: false,
    isMastery: false,
    isJewelSocket: false,
    isAscendancyStart: false,
    isClassStart: false,
    hideConnection: false,
    x: skill * 100,
    y: 0,
    ...flags,
  };
}

function layout(nodes: LayoutNode[], pairs: [number, number][]): TreeLayout {
  return {
    nodes: new Map(nodes.map((n) => [n.skill, n])),
    edges: pairs.map(([a, b]) => ({ a, b, arc: null })),
    bounds: { minX: 0, minY: 0, maxX: 1000, maxY: 1000 },
    ascendancies: [],
    overrides: new Map(),
    jewelSlots: nodes.filter((n) => n.isJewelSocket).map((n) => n.skill),
  };
}

describe("天赋沙盒图", () => {
  const tree = layout(
    [
      node(1, { isClassStart: true }),
      node(2),
      node(3),
      node(4),
      node(5),
      node(6, { isJewelSocket: true }),
      node(7),
      node(8, { isClassStart: true }),
      node(9, { ascendancyId: "other", isAscendancyStart: true }),
      node(10, { ascendancyId: "other" }),
    ],
    [
      [1, 2],
      [2, 3],
      [3, 4],
      [2, 5],
      [5, 6],
      [6, 4],
      [4, 7],
      [7, 8],
      [8, 1],
      [2, 9],
      [9, 10],
    ],
  );
  const graph = createTreeGraph(tree, [2, 3]);
  it("BFS 选择最少新增点，起点不计入新增", () => {
    expect(shortestAllocationPath(graph, new Set([2, 3]), 6)).toEqual([5, 6]);
    expect(shortestAllocationPath(graph, new Set([2, 3]), 4)).toEqual([4]);
    expect(shortestAllocationPath(graph, new Set(), 2)).toEqual([2]);
    expect(shortestAllocationPath(graph, new Set([2, 3]), 3)).toBeNull();
    expect(shortestAllocationPath(graph, new Set([2, 3]), 99)).toBeNull();
  });
  it("不经过其他职业起点或未启用升华", () => {
    expect(shortestAllocationPath(graph, new Set(), 7)).toEqual([2, 3, 4, 7]);
    expect(shortestAllocationPath(graph, new Set([2, 3]), 10)).toBeNull();
    expect(shortestAllocationPath(graph, new Set([2, 3]), 8)).toBeNull();
  });
  it("允许末端与环路冗余节点取消，禁止割点及起点", () => {
    expect(canRemoveNode(graph, new Set([2, 3, 4]), 3)).toBe(false);
    expect(canRemoveNode(graph, new Set([2, 3, 4]), 2)).toBe(false);
    expect(canRemoveNode(graph, new Set([2, 3, 4]), 4)).toBe(true);
    expect(canRemoveNode(graph, new Set([2, 3, 4, 5, 6]), 3)).toBe(true);
    expect(canRemoveNode(graph, new Set([1, 2, 3]), 1)).toBe(false);
    expect(canRemoveNode(graph, new Set([2, 3]), 4)).toBe(false);
  });
  it("支持导入时已有不连根的分量，不允许再切断", () => {
    const disconnected = createTreeGraph(tree, [4, 6, 5]);
    expect(canRemoveNode(disconnected, new Set([4, 6, 5]), 6)).toBe(false);
    expect(canRemoveNode(disconnected, new Set([4, 6, 5]), 5)).toBe(true);
  });
  it("WeGame 下标与 PoB2 nodeId 不混淆", () => {
    expect(jewelSocketId("珠宝插槽0", tree)).toBe(6);
    expect(jewelSocketId("插槽 6", tree)).toBe(6);
    expect(jewelSocketId("Jewel 6", tree)).toBe(6);
    expect(jewelSocketId(" jewel 6 ", tree)).toBe(6);
    expect(isJewelSlot(" jewel 6 ")).toBe(true);
    expect(isJewelSlot("珠宝插槽0")).toBe(true);
    expect(jewelSocketId("珠宝插槽6", tree)).toBeNull();
    expect(jewelSocketId("插槽 2", tree)).toBeNull();
  });
  it("明确记录的半径采用基础几何范围，未知半径不推断", () => {
    expect(jewelRadiusHint(["半径：中型"])).toEqual({ inner: 0, outer: 1380 });
    expect(jewelRadiusHint(["Only affects Passives in Medium Ring"])).toEqual({
      inner: 1320,
      outer: 1680,
    });
    expect(jewelRadiusHint(["暴击率提高 7%"])).toBeNull();
  });
  it("真实 WeGame 星图正确解析珠宝及邻接", () => {
    const data: unknown = JSON.parse(
      readFileSync(new URL("../public/tree/wegame_tree.json", import.meta.url), "utf8"),
    );
    const actual = parseTreeJson(data);
    if (!actual) throw new Error("tree fixture invalid");
    expect(computeTreePointBudget(actual, 98, [], [], null, "血法师").activeAscendancyId).toBe(
      "Witch2",
    );
    expect(computeTreePointBudget(actual, 98, [], [], null, "命源法师").activeAscendancyId).toBe(
      "Witch2",
    );
    expect(allocatedJewelSockets(actual, [60735, 4])).toEqual([60735]);
    expect(jewelSocketId("珠宝插槽4", actual)).toBe(60735);
    expect(jewelSocketId("插槽 32763", actual)).toBe(32763);
    const actualGraph = createTreeGraph(actual, [60735]);
    expect(actualGraph.neighbors.get(60735)?.size).toBeGreaterThan(0);
    for (const id of actualGraph.neighbors.get(60735) ?? []) {
      expect(shortestAllocationPath(actualGraph, new Set([60735]), id)).toEqual([id]);
    }
  });
});

describe("角色天赋预算", () => {
  const normalIds = Array.from({ length: 124 }, (_, i) => i + 1);
  const ascIds = Array.from({ length: 9 }, (_, i) => i + 201);
  const tree = layout(
    [
      node(0, { isClassStart: true }),
      ...normalIds.map((id) => node(id)),
      node(125, { isJewelSocket: true }),
      node(200, { isAscendancyStart: true, ascendancyId: "active" }),
      ...ascIds.map((id) => node(id, { ascendancyId: "active" })),
      node(300, { isAscendancyStart: true, ascendancyId: "other" }),
      node(301, { ascendancyId: "other" }),
    ],
    [
      ...normalIds.map((id): [number, number] => [id - 1, id]),
      [124, 125],
      ...ascIds.map((id): [number, number] => [id - 1, id]),
      [300, 301],
    ],
  );
  it("Lv100 满 123 点，拒绝相邻节点和远程珠宝孔", () => {
    const hashes = [0, ...normalIds.slice(0, 123)];
    const budget = computeTreePointBudget(tree, 100, hashes, hashes);
    expect(budget).toMatchObject({ normalUsed: 123, normalTotal: 123, normalRemaining: 0 });
    const graph = createTreeGraph(tree, hashes);
    const path = shortestAllocationPath(graph, new Set(hashes), 125);
    expect(path).toEqual([124, 125]);
    expect(canAllocatePath(budget, tree, path ?? [])).toContain("需要 2 点");
    expect(canAllocatePath(budget, tree, [124])).toContain("当前仅剩 0 点");
  });
  it("Lv98 剩余 17 点，允许恰好 17 点，拒绝 18 点，退点后恢复余额", () => {
    const hashes = normalIds.slice(0, 104);
    const budget = computeTreePointBudget(tree, 98, hashes, hashes);
    expect(budget).toMatchObject({ normalUsed: 104, normalTotal: 121, normalRemaining: 17 });
    expect(canAllocatePath(budget, tree, normalIds.slice(104, 121))).toBeNull();
    expect(canAllocatePath(budget, tree, normalIds.slice(104, 122))).toContain("普通天赋点不足");
    const refunded = computeTreePointBudget(tree, 98, hashes, hashes.slice(0, 103));
    expect(refunded.normalRemaining).toBe(18);
    expect(canAllocatePath(refunded, tree, normalIds.slice(103, 121))).toBeNull();
  });
  it("65 级以下升级期角色不硬编码加满 24 点剧情任务天赋", () => {
    const lv1Budget = computeTreePointBudget(tree, 1, [0], [0]);
    expect(lv1Budget).toMatchObject({ normalUsed: 0, normalTotal: 0, normalRemaining: 0 });

    const lv40Allocated = [0, ...normalIds.slice(0, 49)];
    const lv40Partial = computeTreePointBudget(tree, 40, lv40Allocated, lv40Allocated);
    expect(lv40Partial).toMatchObject({ normalUsed: 49, normalTotal: 49, normalRemaining: 0 });

    const lv40Unspent = [0, ...normalIds.slice(0, 35)];
    const lv40Remaining = computeTreePointBudget(tree, 40, lv40Unspent, lv40Unspent);
    expect(lv40Remaining).toMatchObject({ normalUsed: 35, normalTotal: 39, normalRemaining: 4 });
  });
  it("兼容缺失等级和原构筑超基础上限，不把重复 hashes、起点或双武器专精额外计点", () => {
    const hashes = [0, 200, ...normalIds, 124, 201];
    const budget = computeTreePointBudget(tree, null, hashes, hashes, 24);
    expect(budget).toMatchObject({
      normalTotal: 124,
      normalUsed: 124,
      normalRemaining: 0,
      ascUsed: 1,
    });
    expect(computeTreePointBudget(tree, 100, hashes, hashes).normalTotal).toBe(124);
    expect(canAllocatePath(budget, tree, [125])).toContain("普通天赋点不足");
  });
  it("升华独立预算、8 点限制与同升华锁定，退空升华仍不解锁其他升华", () => {
    const hashes = [0, 200, ...ascIds.slice(0, 8)];
    const budget = computeTreePointBudget(tree, 100, hashes, hashes);
    expect(budget).toMatchObject({
      normalUsed: 0,
      ascUsed: 8,
      ascendancyTotal: 8,
      ascRemaining: 0,
      activeAscendancyId: "active",
    });
    expect(canAllocatePath(budget, tree, [209])).toContain("升华点不足");
    const refunded = computeTreePointBudget(tree, 100, hashes, [0]);
    expect(canAllocatePath(refunded, tree, [201, 202, 202])).toBeNull();
    expect(canAllocatePath(refunded, tree, [301])).toContain("不能分配其他升华");
    expect(canAllocatePath(refunded, tree, [300])).toContain("不能分配其他升华");
    const unselected = computeTreePointBudget(tree, 100, [1], [1]);
    expect(canAllocatePath(unselected, tree, [201])).toContain("尚未选择升华");
    const legacy = computeTreePointBudget(tree, 100, ascIds, ascIds);
    expect(legacy).toMatchObject({ ascUsed: 9, ascendancyTotal: 9, normalRemaining: 123 });
    expect(canAllocatePath(legacy, tree, [1])).toBeNull();

    // 武器大师的免费武器专精（isFree）与多选子项（isMultipleChoiceOption）共 12 个节点，但只算 8 点升华
    const withFreeAsc = layout(
      [
        node(0, { isClassStart: true }),
        node(200, { isAscendancyStart: true, ascendancyId: "active" }),
        ...ascIds.slice(0, 8).map((id) => node(id, { ascendancyId: "active" })),
        node(220, { ascendancyId: "active", isFree: true }),
        node(221, { ascendancyId: "active", isFree: true }),
        node(222, { ascendancyId: "active", isFree: true }),
        node(223, { ascendancyId: "active", isMultipleChoiceOption: true }),
      ],
      [...ascIds.slice(0, 8).map((id): [number, number] => [id - 1, id]), [208, 223]],
    );
    const freeHashes = [0, 200, ...ascIds.slice(0, 8), 220, 221, 222, 223];
    const freeBudget = computeTreePointBudget(withFreeAsc, 93, freeHashes, freeHashes);
    expect(freeBudget).toMatchObject({ ascUsed: 8, ascendancyTotal: 8, ascRemaining: 0 });
    expect(canAllocatePath(freeBudget, withFreeAsc, [220])).toBeNull();
  });
  it("只有已选升华名称、尚未分配升华节点时可走该升华起点", () => {
    const withArt = {
      ...tree,
      ascendancies: [
        {
          id: "active",
          name: "试验升华",
          className: "测试",
          spriteKey: "",
          tile: "",
          cx: 0,
          cy: 0,
          radius: 1,
        },
      ],
    };
    const budget = computeTreePointBudget(withArt, 98, [1], [1], null, "试验升华");
    expect(budget.activeAscendancyId).toBe("active");
    const graph = createTreeGraph(withArt, [1], budget.activeAscendancyId);
    expect(shortestAllocationPath(graph, new Set([1]), 201)).toEqual([201]);
    expect(shortestAllocationPath(graph, new Set([1]), 301)).toBeNull();
  });
  it("AI 推荐按最终路线预算计算，允许等量换点，拒绝超限、跨升华及未知新增节点", () => {
    const hashes = [...normalIds.slice(0, 123), 200, 201];
    expect(validateTreeRoute(tree, 100, hashes, hashes, [...hashes, 124])).toContain(
      "普通天赋点不足",
    );
    expect(
      validateTreeRoute(tree, 100, hashes, hashes, [...hashes.filter((id) => id !== 123), 124]),
    ).toBeNull();
    expect(validateTreeRoute(tree, 100, hashes, hashes, [...hashes, 301])).toContain(
      "不能分配其他升华",
    );
    expect(validateTreeRoute(tree, 100, hashes, hashes, [...hashes, 999])).toContain(
      "未知天赋节点",
    );
    expect(validateTreeRoute(tree, 100, hashes, hashes, [...hashes, ...ascIds])).toContain(
      "升华点不足",
    );
  });
  it("珠宝目标仅包含 draft 中已分配的真实孔，退点即时移除", () => {
    expect(allocatedJewelSockets(tree, [124])).toEqual([]);
    expect(allocatedJewelSockets(tree, [124, 125, 125])).toEqual([125]);
    expect(allocatedJewelSockets(tree, [])).toEqual([]);
  });
  it("removableBranch 支持整条分支节点级联计算，同时禁止取消起点", () => {
    const graph = createTreeGraph(tree, [0, 1, 2, 3, 4]);
    expect(removableBranch(graph, new Set([0, 1, 2, 3, 4]), 0)).toBeNull();
    expect(removableBranch(graph, new Set([0, 1, 2, 3, 4]), 4)).toEqual([4]);
    expect(removableBranch(graph, new Set([0, 1, 2, 3, 4]), 2)).toEqual([2, 3, 4]);
    expect(canRemoveNode(graph, new Set([0, 1, 2, 3, 4]), 4)).toBe(true);
    expect(canRemoveNode(graph, new Set([0, 1, 2, 3, 4]), 2)).toBe(false);
  });
  it("双武器专精节点不重复占用普通天赋上限（common + max(ws1, ws2)）", () => {
    const hashes = normalIds.slice(0, 120);
    const ws1 = normalIds.slice(100, 110);
    const ws2 = normalIds.slice(110, 120);
    const budget = computeTreePointBudget(tree, 100, hashes, hashes, 10, undefined, ws1, ws2);
    expect(budget).toMatchObject({
      commonUsed: 100,
      weaponSet1Used: 10,
      weaponSet2Used: 10,
      weaponSetSharedUsed: 10,
      normalUsed: 110,
      normalTotal: 123,
      normalRemaining: 13,
    });
  });
  it("65 级前若快照进度已进异界或手动确认剧情完成，则计入满额 24 点剧情天赋", () => {
    expect(isCampaignCompletedProgress("异界T1")).toBe(true);
    expect(isCampaignCompletedProgress("第 3 章")).toBe(false);
    const allocated = normalIds.slice(0, 9);
    const inferredOnly = computeTreePointBudget(tree, 60, allocated, allocated);
    expect(inferredOnly).toMatchObject({ normalUsed: 9, normalTotal: 59 });
    const endgameBudget = computeTreePointBudget(
      tree,
      60,
      allocated,
      allocated,
      null,
      null,
      undefined,
      undefined,
      isCampaignCompletedProgress("异界T1"),
    );
    expect(endgameBudget).toMatchObject({ normalUsed: 9, normalTotal: 83, normalRemaining: 74 });
  });
  it("WeGame 1.0 仅在 className 返回 Infiltrator 且未点升华节点时仍居中展示 Shadow2 升华盘与 HUD", () => {
    const raw = JSON.parse(
      readFileSync(new URL("../public/tree/wegame_tree.json", import.meta.url), "utf8"),
    ) as unknown;
    const realLayout = parseTreeJson(raw);
    if (!realLayout) throw new Error("wegame_tree.json 解析失败");
    const hashes = [1826, 4203, 7855, 9654];
    const budget = computeTreePointBudget(realLayout, 60, hashes, hashes, null, "潜行者");
    expect(budget.activeAscendancyId).toBe("Shadow2");
    const activeArt =
      realLayout.ascendancies.find((art) => art.id === budget.activeAscendancyId) ?? null;
    expect(activeArt).not.toBeNull();
    const centered = centerAscendancyLayout(realLayout, activeArt);
    expect(centered.layout.nodes.has(45406)).toBe(true);
    expect(centered.layout.nodes.has(1226)).toBe(true);
    expect(ascendancyHudOf(realLayout, new Set(hashes), null, budget.activeAscendancyId)).toEqual({
      name: "潜行者",
      allocated: 0,
      hashes: 4,
      specialisation: null,
    });
    const budgetEn = computeTreePointBudget(realLayout, 60, hashes, hashes, null, "Infiltrator");
    expect(budgetEn.activeAscendancyId).toBe("Shadow2");
  });
});

describe("自定义装备模拟文本", () => {
  it("生成含指定槽位类别、基底、固定及自定义词缀的国服文本", () => {
    const draft = {
      ...blankItem("Ring 1"),
      base: "裂痕戒指",
      implicit: "+20% 品质上限",
      explicit: "+12 最大生命",
    };
    const text = buildItemText(
      "Ring 1",
      draft,
      new Map([
        ["火抗", "25"],
        ["施法速度", "4.5"],
      ]),
    );
    expect(text).toContain("物品类别: 戒指");
    expect(text).toContain("裂隙戒指");
    expect(text).toContain("+20% 品质上限 (固定)");
    expect(text).toContain("+12 最大生命");
    expect(text).toContain("+25% 火焰抗性");
    expect(text).toContain("施法速度提高 4.5%");
  });
  it("生成珠宝文本并拒绝非法数值", () => {
    const draft = blankItem("插槽 32763");
    expect(buildItemText("插槽 32763", draft, new Map())).toContain("物品类别: 珠宝");
    expect(() => buildItemText("插槽 32763", draft, new Map([["火抗", ""]]))).toThrow();
    expect(() => buildItemText("插槽 32763", { ...draft, base: "" }, new Map())).toThrow();
  });
  it("导入当前装备保留记录的固定/随机词缀及品质", () => {
    const draft = draftFromGear({
      slot: "Ring",
      name: "试验戒指",
      baseType: "裂痕戒指",
      rarity: "rare",
      itemLevel: 81,
      corrupted: true,
      properties: [{ name: "品质", values: ["+20%"] }],
      implicitMods: ["+20% 品质上限"],
      explicitMods: ["+95 最大生命"],
    });
    expect(draft).toMatchObject({
      base: "裂隙戒指",
      quality: "20",
      implicit: "+20% 品质上限",
      explicit: "+95 最大生命",
      corrupted: true,
    });
  });
});
