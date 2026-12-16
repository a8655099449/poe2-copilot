import { describe, expect, it } from "vitest";
import { translateSimulationNotice } from "../src/lib/simulation-notice.js";

describe("模拟提示中文显示", () => {
  it.each([
    [
      "When you kill a Rare monster, you gain its Modifiers for 60 seconds",
      "当你击败稀有怪物时，获得它的词缀，持续 60 秒",
    ],
    [
      "6% chance to grant an Endurance Charge to Allies in your Presence on Hit",
      "击中时有 6% 的几率使你存在范围内的盟友获得一个耐力能量球",
    ],
    [
      "7% chance to grant a Frenzy Charge to Allies in your Presence on Hit",
      "击中时有 7% 的几率使你存在范围内的盟友获得一个狂怒能量球",
    ],
    [
      "10% chance to grant a Power Charge to Allies in your Presence on Hit",
      "击中时有 10% 的几率使你存在范围内的盟友获得一个暴击能量球",
    ],
    ["Effect is not removed when Unreserved Life is Filled", "未保留的生命全满时不移除效果"],
    [
      "Missing optional stat description: ward.modifiers",
      "PoB2 缺少可选属性描述（ward.modifiers）",
    ],
  ])("翻译提示 %s", (notice, expected) => {
    expect(translateSimulationNotice(notice)).toBe(expected);
  });

  it("保留已有中文和未识别的引擎文字", () => {
    for (const notice of ["已叠加 1 条假设地图词缀。", "Unknown mechanic\nwith more details"]) {
      expect(translateSimulationNotice(notice)).toBe(notice);
    }
  });
});
