import type { TreeSkillOverride } from "@poe2-copilot/contracts";
import { type LayoutNode, stripKeywordMarkup } from "./tree-layout.js";

export type StatCategoryKey = "attributes" | "offense" | "defense" | "other";

export interface MergedStat {
  /** 数值模板中的 # 已替换为累加结果，如 "+15 力量"、"法术伤害提高 84%"。 */
  text: string;
  /** 贡献该条目的节点/来源数量。 */
  count: number;
}

export interface StatBucket {
  key: StatCategoryKey;
  label: string;
  entries: MergedStat[];
}

export interface TreeStatsSummary {
  buckets: StatBucket[];
  /** 无法按单数值模板合并的条目（含多个数值或无数值），单列展示且不参与求和。 */
  uncounted: MergedStat[];
  allocatedCount: number;
  countedLineCount: number;
}

const CATEGORY_LABELS: Readonly<Record<StatCategoryKey, string>> = {
  attributes: "基础属性",
  offense: "攻击与法术",
  defense: "防御与抗性",
  other: "其他",
};

/** 分类按 属性 → 防御 → 进攻 优先级匹配关键词，未命中归入其他。 */
const CATEGORY_RULES: readonly { key: StatCategoryKey; pattern: RegExp }[] = [
  { key: "attributes", pattern: /力量|敏捷|智慧|全属性|属性/ },
  {
    key: "defense",
    pattern: /抗性|护甲|闪避|偏转|格挡|能量护盾|护盾|生命|回复|再生|充能|晕眩|防御|减免|承受/,
  },
  {
    key: "offense",
    pattern:
      /伤害|攻击|法术|暴击|命中|穿透|投射物|召唤生物|伙伴|速度|冷却|范围|几率|异常|中毒|流血|点燃|冻结|感电|积蓄/,
  },
];

const NUMBER_PATTERN = /-?\d+(?:\.\d+)?/g;

function categoryOf(text: string): StatCategoryKey {
  for (const rule of CATEGORY_RULES) {
    if (rule.pattern.test(text)) return rule.key;
  }
  return "other";
}

function formatSum(sum: number, decimals: number): string {
  const rounded = Math.round(sum * 10 ** decimals) / 10 ** decimals;
  return decimals === 0 ? String(rounded) : rounded.toFixed(decimals).replace(/\.?0+$/, "");
}

/** 按「去数值模板」合并统计行：如 3 个「+5 力量」→「+15 力量」。 */
export function mergeStatLines(lines: readonly string[]): {
  merged: MergedStat[];
  uncounted: MergedStat[];
} {
  const acc = new Map<string, { template: string; sum: number; decimals: number; count: number }>();
  const uncounted = new Map<string, number>();

  for (const raw of lines) {
    const text = stripKeywordMarkup(raw);
    if (text.length === 0) continue;
    const numbers = text.match(NUMBER_PATTERN);
    if (numbers === null || numbers.length !== 1) {
      uncounted.set(text, (uncounted.get(text) ?? 0) + 1);
      continue;
    }
    const token = numbers[0] ?? "";
    const value = Number(token);
    if (!Number.isFinite(value)) {
      uncounted.set(text, (uncounted.get(text) ?? 0) + 1);
      continue;
    }
    const decimals = token.includes(".") ? (token.split(".")[1]?.length ?? 0) : 0;
    const template = text.replace(NUMBER_PATTERN, "#");
    const current = acc.get(template) ?? { template, sum: 0, decimals, count: 0 };
    current.sum += value;
    current.decimals = Math.max(current.decimals, decimals);
    current.count += 1;
    acc.set(template, current);
  }

  const merged = [...acc.values()]
    .map((entry) => ({
      text: entry.template.replace("#", formatSum(entry.sum, entry.decimals)),
      count: entry.count,
    }))
    .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text, "zh-CN"));
  const uncountedList = [...uncounted.entries()]
    .map(([text, count]) => ({ text, count }))
    .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text, "zh-CN"));
  return { merged, uncounted: uncountedList };
}

export interface TreeStatsInput {
  hashes: readonly number[];
  nodes: ReadonlyMap<number, LayoutNode>;
  overrides: readonly TreeSkillOverride[];
  questStats?: readonly string[];
}

/**
 * 天赋树累加统计：遍历已点亮 hashes，节点属性优先取构筑 skill_overrides，
 * 否则取 wegame_tree.json 的中文 stats，最后并入 quest_stats 剧情奖励。
 */
export function computeTreeStats({
  hashes,
  nodes,
  overrides,
  questStats = [],
}: TreeStatsInput): TreeStatsSummary {
  const overrideMap = new Map(overrides.map((entry) => [entry.nodeId, entry]));
  const lines: string[] = [];
  let allocatedCount = 0;
  for (const hash of hashes) {
    const node = nodes.get(hash);
    if (node === undefined) continue;
    allocatedCount += 1;
    const override = overrideMap.get(hash);
    const stats = override !== undefined && override.stats.length > 0 ? override.stats : node.stats;
    lines.push(...stats);
  }
  lines.push(...questStats);

  const { merged, uncounted } = mergeStatLines(lines);
  const buckets: StatBucket[] = (Object.keys(CATEGORY_LABELS) as StatCategoryKey[]).map((key) => ({
    key,
    label: CATEGORY_LABELS[key],
    entries: merged.filter((entry) => categoryOf(entry.text) === key),
  }));
  return {
    buckets,
    uncounted,
    allocatedCount,
    countedLineCount: merged.reduce((total, entry) => total + entry.count, 0),
  };
}
