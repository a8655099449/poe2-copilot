import type { TradeRateLimitRuleState, TradeRateLimitState } from "@poe2-copilot/contracts";

interface Rule {
  maxHits: number;
  windowSeconds: number;
  penaltySeconds: number;
}

interface ServerState {
  hits: number;
  windowSeconds: number;
  penaltySeconds: number;
}

function parseRuleList(value: string | null): Rule[] {
  if (value === null) return [];
  const rules: Rule[] = [];
  for (const part of value.split(",")) {
    const [maxHits, windowSeconds, penaltySeconds] = part.split(":").map((item) => Number(item));
    if (
      maxHits !== undefined &&
      windowSeconds !== undefined &&
      penaltySeconds !== undefined &&
      Number.isFinite(maxHits) &&
      Number.isFinite(windowSeconds) &&
      Number.isFinite(penaltySeconds) &&
      maxHits > 0 &&
      windowSeconds > 0
    ) {
      rules.push({ maxHits, windowSeconds, penaltySeconds });
    }
  }
  return rules;
}

function parseStateList(value: string | null): ServerState[] {
  if (value === null) return [];
  const states: ServerState[] = [];
  for (const part of value.split(",")) {
    const [hits, windowSeconds, penaltySeconds] = part.split(":").map((item) => Number(item));
    if (
      hits !== undefined &&
      windowSeconds !== undefined &&
      penaltySeconds !== undefined &&
      Number.isFinite(hits) &&
      Number.isFinite(windowSeconds) &&
      Number.isFinite(penaltySeconds)
    ) {
      states.push({ hits, windowSeconds, penaltySeconds });
    }
  }
  return states;
}

export function retryAfterMs(value: string | null, now: number): number {
  if (value === null || value.trim() === "") return 5000;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(1000, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(1000, date - now) : 5000;
}

export interface AcquireResult {
  allowed: boolean;
  retryAfterMs: number;
}

/**
 * 集中式市集限流器：严格解析官方 `X-Rate-Limit-*` 响应头与 429 `Retry-After`。
 * 绝不允许调用方绕过——TradeClient 每次请求前必须经过 acquire()。
 */
export class TradeRateLimiter {
  private rules: Rule[] = [];
  private serverStates: ServerState[] = [];
  private policy: string | null = null;
  private hits: number[] = [];
  private blockedUntilMs = 0;
  private updatedAtMs: number | null = null;

  constructor(
    private readonly now: () => number = Date.now,
    private readonly clock: () => string = () => new Date().toISOString(),
  ) {}

  /** 请求发出前调用；返回 false 时必须等待 retryAfterMs，严禁强行请求。 */
  acquire(): AcquireResult {
    const waitMs = this.waitMs();
    if (waitMs > 0) return { allowed: false, retryAfterMs: waitMs };
    this.hits.push(this.now());
    this.prune();
    return { allowed: true, retryAfterMs: 0 };
  }

  /** 每次响应后调用，吸收限流规则、服务端计数与 429 退避。 */
  updateFromResponse(headers: Headers, status: number): void {
    const policy = headers.get("x-rate-limit-policy");
    if (policy !== null) this.policy = policy;
    const ruleHeaderNames = (headers.get("x-rate-limit-rules") ?? "ip")
      .split(",")
      .map((name) => name.trim().toLowerCase())
      .filter((name) => name.length > 0);
    const rules: Rule[] = [];
    const states: ServerState[] = [];
    for (const name of ruleHeaderNames) {
      rules.push(...parseRuleList(headers.get(`x-rate-limit-${name}`)));
      states.push(...parseStateList(headers.get(`x-rate-limit-${name}-state`)));
    }
    if (rules.length > 0) this.rules = rules;
    if (states.length > 0) this.serverStates = states;
    if (status === 429) {
      this.blockFor(retryAfterMs(headers.get("retry-after"), this.now()));
    }
    this.updatedAtMs = this.now();
    this.prune();
  }

  /** 429 且无 Retry-After 时由调用方显式退避。 */
  blockFor(milliseconds: number): void {
    this.blockedUntilMs = Math.max(this.blockedUntilMs, this.now() + Math.max(0, milliseconds));
  }

  snapshot(): TradeRateLimitState | null {
    if (this.updatedAtMs === null) return null;
    const now = this.now();
    const rules: TradeRateLimitRuleState[] =
      this.rules.length > 0
        ? this.rules.map((rule) => {
            const hitsInWindow = this.hits.filter(
              (hit) => now - hit < rule.windowSeconds * 1000,
            ).length;
            return {
              maxHits: rule.maxHits,
              windowSeconds: rule.windowSeconds,
              penaltySeconds: rule.penaltySeconds,
              hitsInWindow,
              waitMs: this.ruleWaitMs(rule, now),
            };
          })
        : [];
    return {
      policy: this.policy,
      rules,
      retryAfterMs: this.waitMs(),
      updatedAt: this.clock(),
    };
  }

  private waitMs(): number {
    const now = this.now();
    let wait = Math.max(0, this.blockedUntilMs - now);
    for (const state of this.serverStates) {
      if (state.penaltySeconds > 0)
        wait = Math.max(wait, (this.updatedAtMs ?? now) + state.penaltySeconds * 1000 - now);
    }
    for (const rule of this.rules) {
      wait = Math.max(wait, this.ruleWaitMs(rule, now));
    }
    return Math.ceil(wait);
  }

  private ruleWaitMs(rule: Rule, now: number): number {
    const windowMs = rule.windowSeconds * 1000;
    const inWindow = this.hits.filter((hit) => now - hit < windowMs).sort((a, b) => a - b);
    // 服务端计数可能包含同 IP 的其他请求，取两者较大值，避免低估用量。
    const serverHits = Math.max(
      0,
      ...this.serverStates
        .filter(
          (state) =>
            state.windowSeconds === rule.windowSeconds &&
            now - (this.updatedAtMs ?? now) < windowMs,
        )
        .map((state) => state.hits),
    );
    const projected = Math.max(inWindow.length, serverHits) + 1;
    const safeLimit = Math.max(1, Math.ceil(rule.maxHits * 0.8));
    if (projected <= safeLimit) return 0;
    const excess = projected - safeLimit;
    const pivot = inWindow[excess - 1] ?? inWindow[0] ?? this.updatedAtMs ?? now;
    return Math.max(0, Math.ceil(pivot + windowMs - now));
  }

  private prune(): void {
    const now = this.now();
    const maxWindowMs = Math.max(
      60_000,
      ...this.rules.map((rule) => rule.windowSeconds * 1000),
      ...this.serverStates.map((state) => state.windowSeconds * 1000),
    );
    this.hits = this.hits.filter((hit) => now - hit < maxWindowMs).slice(-500);
  }
}
