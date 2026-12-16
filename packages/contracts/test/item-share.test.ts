import { describe, expect, it } from "vitest";
import {
  ITEM_SHARE_MAX_CODE_LENGTH,
  ItemShareInputSchema,
  ItemShareOutputSchema,
} from "../src/index.js";

describe("物品分享契约", () => {
  it("接受带有两端空白的代码，拒绝空代码和超限输入", () => {
    expect(ItemShareInputSchema.parse({ code: "  POE2I1-demo\n" }).code).toBe("POE2I1-demo");
    expect(ItemShareInputSchema.safeParse({ code: " " }).success).toBe(false);
    expect(
      ItemShareInputSchema.safeParse({ code: "a".repeat(ITEM_SHARE_MAX_CODE_LENGTH + 1) }).success,
    ).toBe(false);
    expect(
      ItemShareOutputSchema.safeParse({ action: "decoded", code: "POE2I1-demo" }).success,
    ).toBe(false);
  });
});
