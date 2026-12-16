import { describe, expect, it } from "vitest";
import { TradeRateLimiter } from "../src/limiter.js";

function headers(entries: Record<string, string>): Headers {
  return new Headers(entries);
}

describe("TradeRateLimiter", () => {
  it("解析官方限流头并在额度用尽后阻止请求", () => {
    let clock = 1_000_000;
    const limiter = new TradeRateLimiter(
      () => clock,
      () => new Date(clock).toISOString(),
    );
    limiter.updateFromResponse(
      headers({
        "x-rate-limit-policy": "trade-search-request-limit",
        "x-rate-limit-rules": "Ip",
        "x-rate-limit-ip": "2:10:60",
        "x-rate-limit-ip-state": "0:10:0",
      }),
      200,
    );
    expect(limiter.acquire().allowed).toBe(true);
    expect(limiter.acquire().allowed).toBe(true);
    const third = limiter.acquire();
    expect(third.allowed).toBe(false);
    expect(third.retryAfterMs).toBeGreaterThan(0);

    clock += 10_001;
    expect(limiter.acquire().allowed).toBe(true);
  });

  it("服务端计数高于本地计数时以服务端为准", () => {
    const clock = 2_000_000;
    const limiter = new TradeRateLimiter(() => clock);
    limiter.updateFromResponse(
      headers({
        "x-rate-limit-rules": "Ip",
        "x-rate-limit-ip": "3:60:300",
        "x-rate-limit-ip-state": "3:60:0",
      }),
      200,
    );
    const result = limiter.acquire();
    expect(result.allowed).toBe(false);
    expect(result.retryAfterMs).toBeGreaterThan(0);
  });

  it("429 Retry-After 强制全局退避", () => {
    const clock = 3_000_000;
    const limiter = new TradeRateLimiter(() => clock);
    limiter.updateFromResponse(headers({ "retry-after": "5" }), 429);
    const blocked = limiter.acquire();
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBe(5000);
  });

  it("服务端配额和惩罚窗口到期后自动恢复", () => {
    let clock = 10_000;
    const limiter = new TradeRateLimiter(() => clock);
    limiter.updateFromResponse(
      headers({
        "x-rate-limit-rules": "Account",
        "x-rate-limit-account": "5:10:60",
        "x-rate-limit-account-state": "5:10:60",
      }),
      200,
    );
    expect(limiter.acquire().allowed).toBe(false);
    clock += 60_001;
    expect(limiter.acquire().allowed).toBe(true);
  });

  it("快照返回策略、规则与真实退避毫秒", () => {
    const clock = 4_000_000;
    const limiter = new TradeRateLimiter(
      () => clock,
      () => new Date(clock).toISOString(),
    );
    expect(limiter.snapshot()).toBeNull();
    limiter.updateFromResponse(
      headers({
        "x-rate-limit-policy": "trade-fetch-request-limit",
        "x-rate-limit-rules": "Ip",
        "x-rate-limit-ip": "5:10:60",
        "x-rate-limit-ip-state": "1:10:0",
      }),
      200,
    );
    const snapshot = limiter.snapshot();
    expect(snapshot?.policy).toBe("trade-fetch-request-limit");
    expect(snapshot?.rules[0]?.maxHits).toBe(5);
    expect(snapshot?.updatedAt).toBe(new Date(clock).toISOString());
  });
});
