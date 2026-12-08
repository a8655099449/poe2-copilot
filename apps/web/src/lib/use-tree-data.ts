import { buildTreeLayout, parseTreeJson, type TreeLayout } from "./tree-layout.js";

let cache: Promise<TreeLayout | null> | null = null;

async function load(): Promise<TreeLayout | null> {
  const response = await fetch("/tree/poe2_tree.json");
  if (!response.ok) throw new Error(`天赋树数据加载失败：HTTP ${response.status}`);
  const parsed = parseTreeJson((await response.json()) as unknown);
  return parsed === null ? null : buildTreeLayout(parsed);
}

/** 全局单例加载官方 tree.json（约 2MB，只在首次进入星图时拉取一次）。 */
export function loadTreeLayout(): Promise<TreeLayout | null> {
  cache ??= load().catch((error: unknown) => {
    cache = null;
    throw error;
  });
  return cache;
}
