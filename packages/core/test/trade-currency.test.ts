import { describe, expect, it } from "vitest";
import { priceInDivines } from "../src/service/trade-currency.js";

describe("通货转换", () => {
  it("统一神圣/崇高/混沌，未知汇率不伪造价格", () => {
    const rates = { exaltedPerDivine: 100, chaosPerDivine: 20 };
    expect(priceInDivines({ amount: 1.25, currency: "divine" }, rates)).toBe(1.25);
    expect(priceInDivines({ amount: 50, currency: "exalted" }, rates)).toBe(0.5);
    expect(priceInDivines({ amount: 30, currency: "chaos" }, rates)).toBe(1.5);
    expect(priceInDivines({ amount: 50, currency: "exalted" }, {})).toBeNull();
    expect(priceInDivines({ amount: 2, currency: "unknown" }, rates)).toBeNull();
  });
});
