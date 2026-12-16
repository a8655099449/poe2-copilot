import { expect, it } from "vitest";
import { formatCombatValue } from "../src/format.js";

it("formats combat values with one decimal and promotes rounded 万 and 亿 boundaries", () => {
  expect(formatCombatValue(731, "zh-CN")).toBe("731.0");
  expect(formatCombatValue(10_000, "zh-CN")).toBe("1.0万");
  expect(formatCombatValue(1_016_031.11, "zh-CN")).toBe("101.6万");
  expect(formatCombatValue(93_506.366, "zh-CN")).toBe("9.4万");
  expect(formatCombatValue(99_999_500, "zh-CN")).toBe("1.0亿");
  expect(formatCombatValue(256_220_000, "zh-CN")).toBe("2.6亿");
  expect(formatCombatValue(null, "zh-CN")).toBe("—");
});

it("keeps English compact labels at one decimal", () => {
  expect(formatCombatValue(120_000, "en")).toBe("120.0K");
});
