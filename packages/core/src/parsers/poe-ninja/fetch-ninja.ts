import { CoreError } from "../../errors.js";
import { decodePobCode } from "../pob2/pob-code.js";
import { selectCharacter } from "./har.js";

const DEFAULT_TIMEOUT_MS = 15_000;
const POE_NINJA_ORIGIN = "https://poe.ninja";

export interface PoeNinjaCharacterTarget {
  pageUrl: string;
  league: string;
  account: string;
  name: string;
}

export interface PoeNinjaExtractResult {
  pobCode: string;
  characterName: string | null;
  account: string | null;
  league: string | null;
}

export interface PoeNinjaFetchResult {
  xml: string;
  characterName: string | null;
  account: string | null;
  league: string | null;
}

export interface FetchNinjaDeps {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const CHARACTER_PATH_RE = /^\/(?:zh-tw\/)?poe2\/builds\/([^/]+)\/character\/([^/]+)\/([^/]+)\/?$/;
const VERSION_HASH_RE =
  /(?:&quot;|")version(?:&quot;|")\s*:\s*\[\s*0\s*,\s*(?:&quot;|")([a-f0-9]{32,128})(?:&quot;|")\s*\]/i;
const OVERVIEW_RE =
  /(?:&quot;|")(?:overview|snapshotName)(?:&quot;|")\s*:\s*\[\s*0\s*,\s*(?:&quot;|")([a-z0-9_-]+)(?:&quot;|")\s*\]/i;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 解析 poe.ninja PoE2 角色详情页 URL。 */
export function parsePoeNinjaCharacterUrl(input: string): PoeNinjaCharacterTarget {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    throw new CoreError("INVALID_INPUT", "poe.ninja 角色链接不能为空");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new CoreError(
      "INVALID_INPUT",
      `无法解析 poe.ninja 链接；请粘贴形如 https://poe.ninja/poe2/builds/<league>/character/<account>/<name> 的角色页地址`,
    );
  }
  if (parsed.hostname !== "poe.ninja" && parsed.hostname !== "www.poe.ninja") {
    throw new CoreError(
      "INVALID_INPUT",
      `非 poe.ninja 域名；请粘贴 https://poe.ninja/poe2/builds/... 角色页地址`,
    );
  }
  const match = CHARACTER_PATH_RE.exec(parsed.pathname);
  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) {
    throw new CoreError("INVALID_INPUT", `poe.ninja 链接路径不匹配 PoE2 角色页格式`);
  }
  const league = decodeURIComponent(match[1]);
  const account = decodeURIComponent(match[2]);
  const name = decodeURIComponent(match[3]);
  const pageUrl = `${POE_NINJA_ORIGIN}/poe2/builds/${encodeURIComponent(league)}/character/${encodeURIComponent(account)}/${encodeURIComponent(name)}`;
  return { pageUrl, league, account, name };
}

/** 从 poe.ninja 角色页 SSR HTML 中提取构建索引 hash（version）与可选 overview。 */
export function extractPoeNinjaPageState(html: string): {
  version: string;
  overview: string | null;
} {
  const versionMatch = VERSION_HASH_RE.exec(html);
  const version = versionMatch?.[1];
  if (version === undefined) {
    throw new CoreError(
      "POB_PARSE_FAILED",
      "未能从 poe.ninja 页面 HTML 中提取构建索引 version hash，页面结构可能已变更",
    );
  }
  const overviewMatch = OVERVIEW_RE.exec(html);
  return {
    version,
    overview: overviewMatch?.[1] ?? null,
  };
}

export function extractPoeNinjaCharacterJson(
  rawText: string,
  characterId?: string,
): PoeNinjaExtractResult {
  const record = selectCharacter(rawText, characterId);
  return {
    pobCode: record.pathOfBuildingExport,
    characterName: record.name ?? null,
    account: record.account ?? null,
    league: record.league ?? null,
  };
}

function cloudflareError(): CoreError {
  return new CoreError(
    "UNSUPPORTED_OPERATION",
    "poe.ninja 启用了 Cloudflare 防护（HTTP 403），本地直连无法自动绕过；请在浏览器打开该角色页点击「Copy PoB code」走 pob_code 导入，或保存浏览器请求记录（.har / 角色 JSON）后使用 poe_ninja_file 导入",
  );
}

function browserHeaders(referer?: string): Record<string, string> {
  return {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    Accept:
      referer !== undefined
        ? "application/json, text/plain, */*"
        : "text/html,application/xhtml+xml",
    ...(referer !== undefined ? { Referer: referer } : {}),
  };
}

/**
 * 尝试通过两段式只读请求拉取 poe.ninja PoE2 角色构筑并解码为 PoB2 XML；
 * 若遇 Cloudflare 403 拦截，直接返回可操作的降级提示而不做绕过。
 */
export async function fetchPoeNinjaCharacter(
  urlInput: string,
  deps: FetchNinjaDeps = {},
): Promise<PoeNinjaFetchResult> {
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const target = parsePoeNinjaCharacterUrl(urlInput);

  let pageRes: Response;
  try {
    pageRes = await fetchImpl(target.pageUrl, {
      method: "GET",
      headers: browserHeaders(),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new CoreError(
      "INTERNAL_ERROR",
      `无法访问 poe.ninja 角色页：${errorMessage(error)}；请检查网络或改用 pob_code / poe_ninja_file 导入`,
    );
  }

  if (pageRes.status === 403) {
    throw cloudflareError();
  }
  if (!pageRes.ok) {
    throw new CoreError("POB_PARSE_FAILED", `poe.ninja 角色页返回 HTTP ${pageRes.status}`);
  }

  const html = await pageRes.text();
  if (html.includes("cf-browser-verification") || html.includes("Just a moment...")) {
    throw cloudflareError();
  }
  const { version, overview } = extractPoeNinjaPageState(html);

  const params = new URLSearchParams({
    account: target.account,
    name: target.name,
  });
  if (overview !== null) {
    params.set("overview", overview);
  }
  const apiUrl = `${POE_NINJA_ORIGIN}/api/protected/characters/poe2/builds/${version}/character?${params.toString()}`;

  let apiRes: Response;
  try {
    apiRes = await fetchImpl(apiUrl, {
      method: "GET",
      headers: browserHeaders(target.pageUrl),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new CoreError(
      "INTERNAL_ERROR",
      `无法访问 poe.ninja 角色数据接口：${errorMessage(error)}；请检查网络或改用 pob_code / poe_ninja_file 导入`,
    );
  }

  if (apiRes.status === 403) {
    throw cloudflareError();
  }
  if (!apiRes.ok) {
    throw new CoreError("POB_PARSE_FAILED", `poe.ninja 角色数据接口返回 HTTP ${apiRes.status}`);
  }

  const apiText = await apiRes.text();
  const extracted = extractPoeNinjaCharacterJson(apiText);
  return {
    xml: decodePobCode(extracted.pobCode),
    characterName: extracted.characterName ?? target.name,
    account: extracted.account,
    league: extracted.league,
  };
}
