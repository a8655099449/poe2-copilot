import { deflateRawSync, deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { detectBuildImport } from "../src/lib/build-import.js";

const wegameUrl = "https://www.wegame.com.cn/helper/poe2/#/share/7LGhvQT3AbCd";
const ninjaUrl = "https://poe.ninja/poe2/builds/standard/character/test/Test";
const xml = '<?xml version="1.0"?><PathOfBuilding><Build level="83" /></PathOfBuilding>';

describe("角色导入格式识别", () => {
  it.each([
    ["wegame_share", wegameUrl, wegameUrl],
    ["wegame_share", `分享构筑「${wegameUrl}」`, wegameUrl],
    ["wegame_share", "7LGhvQT3AbCd", "7LGhvQT3AbCd"],
    ["character_code", " POE2C1-H4sIAAAA\nAAAA ", "POE2C1-H4sIAAAA\nAAAA"],
    ["poe_ninja_url", `角色详情 (${ninjaUrl})`, ninjaUrl],
    ["raw_xml", `\uFEFF\n${xml}`, xml],
    ["wegame_json", '{"character":{"name":"武僧"}}', '{"character":{"name":"武僧"}}'],
    [
      "character_bundle",
      '{"format":"poe2-copilot-character","version":1}',
      '{"format":"poe2-copilot-character","version":1}',
    ],
    ["poe_ninja_json", '{"pathOfBuildingExport":"eN12345"}', '{"pathOfBuildingExport":"eN12345"}'],
    ["poe_ninja_json", '{"log":{"entries":[]}}', '{"log":{"entries":[]}}'],
  ])("将 %s 交给对应的导入流程", (sourceType, input, payload) => {
    expect(detectBuildImport(input)).toEqual({ sourceType, payload });
  });

  it("接受带换行的 PoB2 分享码和旧的裸 DEFLATE 分享码", () => {
    for (const code of [
      deflateSync(xml).toString("base64url"),
      deflateRawSync(xml).toString("base64url"),
    ]) {
      expect(detectBuildImport(`${code.slice(0, 20)}\n${code.slice(20)}`)).toEqual({
        sourceType: "pob_code",
        payload: code,
      });
    }
  });

  it("优先识别文件内容，保留 HAR 后缀作为 JSON 格式提示", () => {
    expect(detectBuildImport(xml, "file.har")?.sourceType).toBe("raw_xml");
    expect(detectBuildImport("{}", "file.HAR")?.sourceType).toBe("poe_ninja_json");
  });

  it.each(["", "随便输入一句话", "https://example.com/poe.ninja/character", "AA=="])(
    "忽略不支持的输入 %s",
    (input) => expect(detectBuildImport(input)).toBeNull(),
  );
});
