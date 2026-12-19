import { useEffect, useState } from "react";
import { parseTreeJson, type TreeLayout } from "./tree-layout.js";
import { ensureImages, parseSpriteAtlas, type SpriteAtlas } from "./tree-sprites.js";

export interface TreeAssets {
  layout: TreeLayout;
  sprites: SpriteAtlas;
}

export class TreeAssetsMissingError extends Error {
  constructor(status: number) {
    super(`尚未安装天赋星图资源包（HTTP ${status}）`);
    this.name = "TreeAssetsMissingError";
  }
}

let cache: Promise<TreeAssets | null> | null = null;

async function load(): Promise<TreeAssets | null> {
  const [treeResponse, spriteResponse] = await Promise.all([
    fetch("/tree/wegame_tree.json"),
    fetch("/tree/wegame_sprites.json"),
  ]);
  if (treeResponse.status === 404 || spriteResponse.status === 404) {
    throw new TreeAssetsMissingError(404);
  }
  if (!treeResponse.ok) throw new Error(`天赋树数据加载失败：HTTP ${treeResponse.status}`);
  if (!spriteResponse.ok)
    throw new Error(`天赋雪碧图解析数据加载失败：HTTP ${spriteResponse.status}`);
  const layout = parseTreeJson((await treeResponse.json()) as unknown);
  if (layout === null) return null;
  const sprites = parseSpriteAtlas((await spriteResponse.json()) as unknown);
  return { layout, sprites: sprites ?? {} };
}

/** 重置天赋树资源单例缓存，供按需安装完 pack-tree 后立即重载星图。 */
export function resetTreeAssetsCache(): void {
  cache = null;
}

/** 全局单例加载 wegame_tree.json + wegame_sprites.json（约 2.5MB，只拉取一次）。 */
export function loadTreeAssets(): Promise<TreeAssets | null> {
  cache ??= load().catch((error: unknown) => {
    cache = null;
    throw error;
  });
  return cache;
}

/** 预加载雪碧图并返回递增版本号，图片解码完成后触发重绘。 */
export function useTreeImages(filenames: readonly string[]): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    ensureImages(filenames, () => setVersion((value) => value + 1));
  }, [filenames]);
  return version;
}
