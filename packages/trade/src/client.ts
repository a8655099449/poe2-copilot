import { gzipSync } from "node:zlib";
import type {
  TradeItemLinkQuery,
  TradeQuery,
  TradeRateLimitState,
  TradeRealm,
} from "@poe2-copilot/contracts";
import { CN_TRADE_WEB_ROOT } from "@poe2-copilot/contracts";
import { retryAfterMs, TradeRateLimiter } from "./limiter.js";

export const TRADE_BASE_URLS: Readonly<Record<TradeRealm, string>> = {
  cn: "https://poe.game.qq.com/api/trade2",
  tw: "https://pathofexile.tw/api/trade2",
  intl: "https://www.pathofexile.com/api/trade2",
};

export const TRADE_WEB_URLS: Readonly<Record<TradeRealm, string>> = {
  cn: CN_TRADE_WEB_ROOT,
  tw: "https://pathofexile.tw/trade2",
  intl: "https://www.pathofexile.com/trade2",
};

export function cnItemSearchUrl(league: string, query: TradeItemLinkQuery): string {
  const searchCode = gzipSync(JSON.stringify(query)).toString("base64url");
  return `${TRADE_WEB_URLS.cn}/search/poe2/${encodeURIComponent(league)}/${searchCode}`;
}

export class TradeRateLimitedError extends Error {
  readonly retryAfterMs: number;

  constructor(retryAfterMs: number) {
    super(`市集限流生效，需等待 ${retryAfterMs}ms 后重试（严禁绕过官方限流）`);
    this.name = "TradeRateLimitedError";
    this.retryAfterMs = retryAfterMs;
  }
}

export class TradeUnauthorizedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TradeUnauthorizedError";
  }
}

export class TradeHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "TradeHttpError";
    this.status = status;
  }
}

export interface TradeSearchResult {
  searchId: string;
  ids: string[];
  complexity: number | null;
  total: number | null;
}

export interface TradeListing {
  id: string;
  price: { amount: number; currency: string } | null;
  sellerOnline: boolean;
  item: Record<string, unknown>;
}

export interface TradeClientOptions {
  realm?: TradeRealm;
  /** 国服可选 POESESSID；绝不写入日志、错误消息或 ToolResult。 */
  poeSessionId?: string | null;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  limiter?: TradeRateLimiter;
  now?: () => number;
}

const FETCH_CHUNK_SIZE = 10;
const sharedLimiters = new Map<TradeRealm, TradeRateLimiter>();
function sharedLimiter(realm: TradeRealm): TradeRateLimiter {
  const existing = sharedLimiters.get(realm);
  if (existing) return existing;
  const created = new TradeRateLimiter();
  sharedLimiters.set(realm, created);
  return created;
}

/**
 * 官方 trade2 合规客户端：
 * - 所有请求必须经 TradeRateLimiter，触发限流立即抛出 TradeRateLimitedError；
 * - 授权失败（401/403）抛出 TradeUnauthorizedError，由上层降级为 L0 网页直达；
 * - 永不实现自动密语/自动买货，唯一动作是读取公开挂单数据。
 */
export class TradeClient {
  readonly realm: TradeRealm;
  readonly limiter: TradeRateLimiter;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private poeSessionId: string | null;

  constructor(options: TradeClientOptions = {}) {
    this.realm = options.realm ?? "cn";
    this.baseUrl = options.baseUrl ?? TRADE_BASE_URLS[this.realm];
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.poeSessionId = options.poeSessionId ? normalizePoeSessionId(options.poeSessionId) : null;
    this.limiter =
      options.limiter ??
      (options.baseUrl === undefined &&
      options.fetchImpl === undefined &&
      (options.now === undefined || options.now === Date.now)
        ? sharedLimiter(this.realm)
        : new TradeRateLimiter(options.now));
  }

  hasSessionId(): boolean {
    return this.poeSessionId !== null && this.poeSessionId.length > 0;
  }

  setSessionId(poeSessionId: string | null): void {
    this.poeSessionId = poeSessionId === null ? null : normalizePoeSessionId(poeSessionId);
  }

  webUrl(league: string, searchId: string | null, query?: TradeQuery): string {
    const base = `${TRADE_WEB_URLS[this.realm]}/search/poe2/${encodeURIComponent(league)}`;
    return searchId === null
      ? query
        ? `${base}?q=${encodeURIComponent(JSON.stringify({ query }))}`
        : base
      : `${base}/${searchId}`;
  }

  async search(league: string, query: TradeQuery): Promise<TradeSearchResult> {
    const budget = this.poeSessionId ? 160 : 45;
    const cost =
      2 +
      (query.filters?.trade_filters ? 3 : 0) +
      (query.filters?.type_filters ? 3 : 0) +
      query.stats.reduce(
        (sum, group) =>
          sum +
          (group.filters.length
            ? 54 + group.filters.reduce((n, f) => n + (f.id.startsWith("pseudo.") ? 6 : 4), 0)
            : 0),
        0,
      );
    if (cost > budget)
      throw new TradeHttpError(
        400,
        `预估查询复杂度 ${cost} 超出 ${budget}，请在官网手动执行加权查询`,
      );
    const body = await this.request("POST", `/search/poe2/${encodeURIComponent(league)}`, {
      query: { ...query, status: { option: "securable" } },
      sort: { price: "asc" },
    });
    const record = asRecord(body);
    const searchId = typeof record.id === "string" ? record.id : null;
    const ids = Array.isArray(record.result)
      ? record.result.filter((id): id is string => typeof id === "string")
      : [];
    if (searchId === null) throw new TradeHttpError(200, "市集搜索响应缺少 query id");
    return {
      searchId,
      ids,
      complexity: typeof record.complexity === "number" ? record.complexity : null,
      total: typeof record.total === "number" ? record.total : null,
    };
  }

  async fetchListings(ids: readonly string[], searchId: string): Promise<TradeListing[]> {
    const listings: TradeListing[] = [];
    for (let offset = 0; offset < ids.length; offset += FETCH_CHUNK_SIZE) {
      const chunk = ids.slice(offset, offset + FETCH_CHUNK_SIZE);
      if (chunk.length === 0) continue;
      const body = await this.request(
        "GET",
        `/fetch/${chunk.map((id) => encodeURIComponent(id)).join(",")}?query=${encodeURIComponent(searchId)}&realm=poe2`,
      );
      const record = asRecord(body);
      const entries = Array.isArray(record.result) ? record.result : [];
      for (const entry of entries) {
        const parsed = parseListing(entry);
        if (parsed !== null) listings.push(parsed);
      }
    }
    return listings;
  }

  rateLimitState(): TradeRateLimitState | null {
    return this.limiter.snapshot();
  }

  private async request(method: "GET" | "POST", path: string, payload?: unknown): Promise<unknown> {
    const acquired = this.limiter.acquire();
    if (!acquired.allowed) throw new TradeRateLimitedError(acquired.retryAfterMs);
    const headers: Record<string, string> = {
      "user-agent": "poe2-copilot/0.1 (+local deterministic copilot)",
      accept: "application/json",
      "accept-language": this.realm === "cn" ? "zh-CN,zh;q=0.9" : "en-US,en;q=0.9",
    };
    if (payload !== undefined) headers["content-type"] = "application/json";
    if (this.poeSessionId !== null && this.poeSessionId.length > 0) {
      headers.cookie = `POESESSID=${this.poeSessionId}`;
    }
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
        headers,
        ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
      });
    } catch {
      throw new TradeHttpError(0, "市集请求网络失败（未发送任何交易动作）");
    }
    this.limiter.updateFromResponse(response.headers, response.status);
    if (response.status === 429) {
      const wait = Math.max(
        this.limiter.snapshot()?.retryAfterMs ?? 0,
        retryAfterMs(response.headers.get("retry-after"), Date.now()),
      );
      this.limiter.blockFor(wait);
      throw new TradeRateLimitedError(wait);
    }
    if (response.status === 401 || response.status === 403) {
      throw new TradeUnauthorizedError(
        this.realm === "cn"
          ? "国服市集 Cookie 未配置或已过期，请在「设置」中配置 POESESSID 或在本机设置 POE2_CN_POESESSID（仅本地使用，绝不外传）"
          : "国际服市集拒绝请求（Cookie 可能已过期或触发校验），请检查 POB2_POESESSID",
      );
    }
    if (!response.ok) {
      throw new TradeHttpError(response.status, `市集请求失败（HTTP ${response.status}）`);
    }
    try {
      return await response.json();
    } catch {
      throw new TradeHttpError(response.status, "市集响应不是合法 JSON");
    }
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function parseListing(value: unknown): TradeListing | null {
  const entry = asRecord(value);
  const id = typeof entry.id === "string" ? entry.id : null;
  if (id === null) return null;
  const listing = asRecord(entry.listing);
  const priceRecord = asRecord(listing.price);
  const amount = typeof priceRecord.amount === "number" ? priceRecord.amount : null;
  const currency = typeof priceRecord.currency === "string" ? priceRecord.currency : null;
  const account = asRecord(listing.account);
  const online =
    listing.account !== undefined && account.online !== undefined && account.online !== null;
  return {
    id,
    price: amount !== null && currency !== null ? { amount, currency } : null,
    sellerOnline: online,
    item: asRecord(entry.item),
  };
}

export function normalizePoeSessionId(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const cookieMatch = /(?:^|[;\s'"\\^:])POESESSID=([^;\s'"\\^\r\n]+)/i.exec(trimmed);
  const candidate = (cookieMatch?.[1] ?? trimmed).trim().replace(/^['"]|['"]$/g, "");
  const hasControl = [...candidate].some((ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return code < 0x20 || code === 0x7f;
  });
  if (candidate.length === 0 || hasControl || /[\s;'"\\<>]/.test(candidate)) {
    return null;
  }
  return candidate;
}

export function maskPoeSessionId(sessionId: string): string {
  if (sessionId.length <= 6) return "****";
  return `${sessionId.slice(0, 2)}****${sessionId.slice(-4)}`;
}

export function readTradeSession(realm: TradeRealm): string | null {
  const raw =
    process.env[
      realm === "cn" ? "POE2_CN_POESESSID" : realm === "tw" ? "POE2_TW_POESESSID" : "POB2_POESESSID"
    ];
  return raw === undefined ? null : normalizePoeSessionId(raw);
}
