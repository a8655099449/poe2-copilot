import {
  ERROR_CATALOG,
  ERROR_CODES,
  ErrorCodeSchema,
  errResult,
  okResult,
  toolResultSchema,
} from "@poe2-copilot/contracts";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { BackpackItemSchema, BuildSaveInputSchema } from "../src/index.js";

describe("ToolResult 信封", () => {
  it("okResult 生成 schemaVersion=1.0 的标准信封", () => {
    const result = okResult({ hello: "世界" }, { source: "static_parser", durationMs: 12.6 });
    expect(result.ok).toBe(true);
    expect(result.data).toEqual({ hello: "世界" });
    expect(result.meta.schemaVersion).toBe("1.0");
    expect(result.meta.source).toBe("static_parser");
    expect(result.meta.durationMs).toBe(13);
    expect(result.error).toBeUndefined();
    expect(result.hints).toBeUndefined();
    expect("truncated" in result.meta).toBe(false);
    expect("totalCount" in result.meta).toBe(false);
  });

  it("okResult 支持裁剪元数据与 hints", () => {
    const result = okResult(
      [1, 2],
      { source: "local_store", durationMs: 0, truncated: true, totalCount: 9 },
      ["hint"],
    );
    expect(result.meta.truncated).toBe(true);
    expect(result.meta.totalCount).toBe(9);
    expect(result.hints).toEqual(["hint"]);
  });

  it("errResult 保留完整错误契约", () => {
    const result = errResult(
      {
        code: "POB_PARSE_FAILED",
        message: "分享码解压失败",
        retryable: false,
        suggestedNextAction: "确认是 PoE 2 版本",
      },
      { source: "static_parser", durationMs: 3 },
    );
    expect(result.ok).toBe(false);
    expect(result.data).toBeUndefined();
    expect(result.error?.code).toBe("POB_PARSE_FAILED");
    expect(result.error?.retryable).toBe(false);
  });

  it("toolResultSchema 能校验真实信封", () => {
    const schema = toolResultSchema(z.object({ value: z.number() }));
    const result = okResult(
      { value: 1 },
      { source: "pob_engine", durationMs: 1, engineVersion: "2.0" },
    );
    expect(schema.safeParse(result).success).toBe(true);
    expect(schema.safeParse({ ok: true }).success).toBe(false);
  });
});

describe("错误码目录", () => {
  it("ERROR_CATALOG 覆盖全部错误码", () => {
    for (const code of ERROR_CODES) {
      expect(ERROR_CATALOG[code]).toBeDefined();
      expect(ERROR_CATALOG[code].suggestedNextAction.length).toBeGreaterThan(0);
    }
    expect(ErrorCodeSchema.options.length).toBe(ERROR_CODES.length);
  });

  it("文档约定的 retryable 语义保持一致", () => {
    expect(ERROR_CATALOG.BUILD_NOT_FOUND.retryable).toBe(false);
    expect(ERROR_CATALOG.POB_PARSE_FAILED.retryable).toBe(false);
    expect(ERROR_CATALOG.CLIPBOARD_NOT_POE2_ITEM.retryable).toBe(false);
    expect(ERROR_CATALOG.ENGINE_UNAVAILABLE.retryable).toBe(true);
    expect(ERROR_CATALOG.TRADE_RATE_LIMITED.retryable).toBe(true);
    expect(ERROR_CATALOG.COMPLIANCE_BLOCKED.retryable).toBe(false);
  });
});

it("validates build save and backpack defaults", () => {
  expect(
    BuildSaveInputSchema.safeParse({
      buildId: "build_001",
      mode: "save_as",
      alias: "New Plan",
      treeHashes: [1, 2],
      backpack: [],
    }).success,
  ).toBe(true);
  expect(BuildSaveInputSchema.safeParse({ buildId: "build_001", mode: "delete" }).success).toBe(
    false,
  );
  expect(BackpackItemSchema.safeParse({ id: "", kind: "gear" }).success).toBe(false);
});
