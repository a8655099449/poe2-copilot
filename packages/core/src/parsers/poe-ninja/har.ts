import { readFile, stat } from "node:fs/promises";
import { z } from "zod";
import { CoreError } from "../../errors.js";
import { parsePobXml } from "../pob2/parse-pob2.js";
import { decodePobCode } from "../pob2/pob-code.js";
import { type Board, identity, parseBoard, parseDictionary } from "./leaderboard.js";

const RecordSchema = z.object({
  pathOfBuildingExport: z
    .string()
    .trim()
    .min(1)
    .max(2 * 1024 * 1024),
  name: z.string().nullish(),
  account: z.string().nullish(),
  league: z.string().nullish(),
  skills: z
    .array(z.object({ dps: z.array(z.object({ name: z.string(), dps: z.number() })).nullish() }))
    .catch([]),
});
const ArchiveSchema = z.object({ log: z.object({ entries: z.array(z.unknown()).max(100000) }) });
const EntrySchema = z.object({
  request: z.object({ url: z.string(), method: z.string().optional() }),
  response: z.object({
    status: z.number().optional(),
    content: z.object({ text: z.string().optional(), encoding: z.string().optional() }),
  }),
});
export interface NinjaDetail {
  characterId: string;
  version: string;
  identity: string | null;
  record: z.infer<typeof RecordSchema>;
  mainSkill: string | null;
  className: string | null;
  level: number | null;
}
export interface NinjaSearch extends Board {
  searchId: string;
  version: string;
  overview: string | null;
  className: string | null;
}
export interface Archive {
  searches: NinjaSearch[];
  characters: NinjaDetail[];
  skipped: number;
  tables: Map<string, ReturnType<typeof parseDictionary>>;
}
const MAX_BYTES = 64 * 1024 * 1024;
export async function readNinjaFile(filePath: string): Promise<string> {
  try {
    const file = await stat(filePath);
    if (!file.isFile() || file.size > MAX_BYTES)
      throw new CoreError("INVALID_INPUT", "请选择不超过 64 MiB 的本地 HAR 或角色 JSON 文件");
    return await readFile(filePath, "utf8");
  } catch (error) {
    if (error instanceof CoreError) throw error;
    throw new CoreError("STORE_IO_ERROR", "无法读取本地忍者网文件，请检查路径和访问权限");
  }
}
function parseJson(raw: string): unknown {
  if (Buffer.byteLength(raw) > MAX_BYTES)
    throw new CoreError("INVALID_INPUT", "本机 HAR 或角色 JSON 上限为 64 MiB");
  try {
    return JSON.parse(raw.trim());
  } catch {
    throw new CoreError("NINJA_HAR_INVALID", "文件不是有效的 JSON");
  }
}
function field(url: URL, key: string): string | null {
  const value = url.searchParams.get(key);
  return value && /^[\p{L}\p{N} _'-]{1,96}$/u.test(value) ? value : null;
}
const search = /^\/api\/protected\/poe2\/builds\/([a-f0-9]{32,128})\/search\/?$/i;
const character = /^\/api\/protected\/characters\/poe2\/builds\/([a-f0-9]{32,128})\/character\/?$/i;
const dictionary = /^\/(?:api\/protected\/poe2|poe2\/api)\/builds\/dictionary\/([a-f0-9]{40})\/?$/i;

export function scanArchive(raw: string): Archive {
  return scanEntries(parseJson(raw), false);
}
function scanEntries(root: unknown, detailsOnly: boolean): Archive {
  const parsed = ArchiveSchema.safeParse(root);
  if (!parsed.success) throw new CoreError("NINJA_HAR_INVALID", "缺少 HAR log.entries");
  const result: Archive = { searches: [], characters: [], skipped: 0, tables: new Map() };
  const seen = new Set<string>();
  for (const value of parsed.data.log.entries) {
    const entry = EntrySchema.safeParse(value);
    if (!entry.success) continue;
    const { request, response } = entry.data;
    const url = URL.parse(request.url);
    if (
      !url ||
      !["https://poe.ninja", "https://www.poe.ninja"].includes(url.origin) ||
      (request.method && request.method !== "GET")
    )
      continue;
    const version = character.exec(url.pathname)?.[1];
    const board = search.exec(url.pathname)?.[1];
    const hash = dictionary.exec(url.pathname)?.[1];
    if (!version && (detailsOnly || (!board && !hash))) continue;
    const { text, encoding } = response.content;
    if (!text || (response.status !== undefined && response.status !== 200)) {
      result.skipped++;
      continue;
    }
    try {
      const bytes = Buffer.from(text, encoding === "base64" ? "base64" : "utf8");
      if (hash) {
        result.tables.set(hash, parseDictionary(bytes));
      } else if (board) {
        result.searches.push({
          ...parseBoard(bytes),
          version: board,
          overview: field(url, "overview"),
          className: field(url, "class"),
          searchId: `search_${result.searches.length + 1}`,
        });
      } else if (version) {
        const hit = RecordSchema.safeParse(parseJson(bytes.toString("utf8")));
        if (!hit.success) {
          result.skipped++;
          continue;
        }
        const record = hit.data;
        const key = record.account && record.name ? identity(record.account, record.name) : null;
        const signature = JSON.stringify([version, key, record.pathOfBuildingExport]);
        if (seen.has(signature)) continue;
        const build = parsePobXml(decodePobCode(record.pathOfBuildingExport));
        seen.add(signature);
        result.characters.push({
          characterId: `character_${result.characters.length + 1}`,
          identity: key,
          version,
          record,
          className: build.ascendancy ?? build.className,
          level: build.level,
          mainSkill: build.mainSkill,
        });
      }
    } catch {
      result.skipped++;
    }
  }
  return result;
}

export function selectCharacter(raw: string, characterId?: string): z.infer<typeof RecordSchema> {
  const root = parseJson(raw);
  const direct = RecordSchema.safeParse(root);
  if (direct.success && !characterId) return direct.data;
  // 旧版导出的单条无请求头快照，仅兼容显式导入，不参与榜单匹配。
  const legacy = z
    .object({
      log: z.object({
        entries: z.tuple([
          z.object({
            request: z.undefined(),
            response: z.object({ content: z.object({ text: z.string() }) }),
          }),
        ]),
      }),
    })
    .safeParse(root);
  if (legacy.success && !characterId) {
    const hit = RecordSchema.safeParse(parseJson(legacy.data.log.entries[0].response.content.text));
    if (hit.success) return hit.data;
  }
  const archive = scanEntries(root, true);
  if (!archive.characters.length)
    throw new CoreError("NINJA_HAR_INVALID", "未找到含有效 pathOfBuildingExport 的角色响应");
  if (!characterId && archive.characters.length > 1)
    throw new CoreError(
      "INVALID_INPUT",
      "HAR 包含多个角色，请先调用 ninja_import_har，再指定 characterId",
    );
  const selected = archive.characters.find((c) => c.characterId === (characterId ?? "character_1"));
  if (!selected)
    throw new CoreError("INVALID_INPUT", "找不到指定的 characterId，请重新检查同一份 HAR");
  return selected.record;
}
