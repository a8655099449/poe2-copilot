import { POE2_GAME_VERSION } from "@poe2-copilot/contracts";

/** WeGame 天赋雪碧图图集解析与离线图片缓存（/tree/sprites/*.webp）。 */

export interface SpriteRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SpriteSheet {
  filename: string;
  w: number;
  h: number;
  coords: Readonly<Record<string, SpriteRect>>;
}

export type SpriteAtlas = Readonly<Record<string, SpriteSheet>>;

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

/** 宽容解析 wegame_sprites.json：每个 key 下挂 "0.5" 版本，忽略无法识别的条目。 */
export function parseSpriteAtlas(json: unknown): SpriteAtlas | null {
  const root = asRecord(json);
  if (root === null) return null;
  const atlas: Record<string, SpriteSheet> = {};
  for (const [key, value] of Object.entries(root)) {
    const versioned = asRecord(asRecord(value)?.[POE2_GAME_VERSION]) ?? asRecord(value);
    if (versioned === null) continue;
    const filename = readString(versioned.filename);
    if (filename === null) continue;
    const coords: Record<string, SpriteRect> = {};
    let maxW = 0;
    let maxH = 0;
    const coordsRaw = asRecord(versioned.coords);
    if (coordsRaw !== null) {
      for (const [name, entry] of Object.entries(coordsRaw)) {
        const rect = asRecord(entry);
        const x = readNumber(rect?.x);
        const y = readNumber(rect?.y);
        const w = readNumber(rect?.w);
        const h = readNumber(rect?.h);
        if (x === null || y === null || w === null || h === null) continue;
        coords[name] = { x, y, w, h };
        maxW = Math.max(maxW, x + w);
        maxH = Math.max(maxH, y + h);
      }
    }
    atlas[key] = {
      filename,
      w: readNumber(versioned.w) ?? maxW,
      h: readNumber(versioned.h) ?? maxH,
      coords,
    };
  }
  return Object.keys(atlas).length === 0 ? null : atlas;
}

/** 文件名去掉 ?hash 后缀后拼接本地路径，保证 100% 离线。 */
export function spriteUrl(filename: string): string {
  const bare = filename.split("?")[0] ?? filename;
  return `/tree/sprites/${bare}`;
}

const images = new Map<string, HTMLImageElement>();

/** 只返回已解码完成的图片；未就绪时由绘制层退化为纯色图形。 */
export function imageOf(filename: string): HTMLImageElement | null {
  const image = images.get(filename);
  if (image === undefined || !image.complete || image.naturalWidth === 0) return null;
  return image;
}

export function ensureImages(filenames: readonly string[], onLoad: () => void): void {
  for (const filename of filenames) {
    if (images.has(filename)) continue;
    const image = new Image();
    image.decoding = "async";
    image.onload = onLoad;
    image.src = spriteUrl(filename);
    images.set(filename, image);
  }
}

export function rectOf(
  sheet: SpriteSheet | undefined,
  key: string | null | undefined,
): SpriteRect | null {
  if (sheet === undefined || key === null || key === undefined) return null;
  return sheet.coords[key] ?? null;
}
