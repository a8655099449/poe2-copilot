import { describe, expect, it } from "vitest";
import {
  BuildImportInputSchema,
  NinjaAnalyzeHttpSchema,
  NinjaAnalyzeMetaInputSchema,
  NinjaImportHarInputSchema,
} from "../src/index.js";

describe("忍者网 HAR 入参", () => {
  it("限制工具上下文和分页", () => {
    const input = { filePath: "local.har", searchId: "search_1" };
    expect(
      NinjaAnalyzeMetaInputSchema.safeParse({ ...input, section: "damageTypes", topN: 50 }).success,
    ).toBe(true);
    for (const invalid of [
      { section: "all" },
      { offset: -1 },
      { topN: 0 },
      { topN: 51 },
      { searchId: "search_0" },
      { searchId: "a" },
    ]) {
      expect(NinjaAnalyzeMetaInputSchema.safeParse({ ...input, ...invalid }).success).toBe(false);
    }
    expect(NinjaImportHarInputSchema.safeParse({ filePath: " " }).success).toBe(false);
    expect(NinjaImportHarInputSchema.safeParse({ harText: "{}" }).success).toBe(false);
    expect(NinjaAnalyzeHttpSchema.safeParse({ harText: "{}", searchId: "search_1" }).success).toBe(
      true,
    );
    expect(NinjaAnalyzeHttpSchema.safeParse({ ...input, harText: "{}" }).success).toBe(false);
    expect(
      BuildImportInputSchema.safeParse({
        sourceType: "poe_ninja_file",
        payload: "local.har",
        characterId: "character_0",
      }).success,
    ).toBe(false);
  });
});
