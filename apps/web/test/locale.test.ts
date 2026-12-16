import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { languageCookie, readLanguage, translateUi } from "../src/lib/locale.js";
import { type EnglishGameData, gameText } from "../src/lib/localized-game.js";

const data: EnglishGameData = JSON.parse(
  readFileSync(new URL("../public/locales/game-en.json", import.meta.url), "utf8"),
);

describe("中英文界面", () => {
  it("默认简体中文并读取已保存的偏好", () => {
    expect(readLanguage("")).toBe("zh-CN");
    expect(readLanguage("foo=1; poe2_copilot_language=en")).toBe("en");
    expect(readLanguage("poe2_copilot_language=unknown")).toBe("zh-CN");
    expect(languageCookie("en")).toContain("poe2_copilot_language=en; Path=/; Max-Age=");
  });

  it("翻译静态文案和动态提示，保留没有译文的内容", () => {
    expect(translateUi("en", "设置")).toBe("Settings");
    expect(translateUi("zh-CN", "设置")).toBe("设置");
    expect(translateUi("en", "进入工作台 · {0}", "Spark")).toBe("Open workbench · Spark");
    expect(translateUi("en", "当前版本")).toBe("Current Version");
    expect(translateUi("en", "流放之路 2 · {0}", "0.5")).toBe("Path of Exile 2 · 0.5");
    expect(translateUi("en", "客户端 v{0}", "0.1.9")).toBe("App v0.1.9");
    expect(translateUi("en", "伤害类型占比")).toBe("Damage Type Share");
    expect(translateUi("en", "全技能伤害构成（{0} 项）", 3)).toBe("All Active Skills DPS (3)");
    expect(translateUi("en", "伤害分析")).toBe("Damage Analysis");
    expect(translateUi("en", "主导独立乘区 (More)")).toBe("Primary More Multiplier");
    expect(translateUi("en", "未知天赋节点 42，无法校验点数。")).toContain(
      "unknown passive node 42",
    );
    expect(translateUi("en", "测试存档 1")).toBe("测试存档 1");
    expect(translateUi("en", "__proto__")).toBe("__proto__");
  });

  it("反查装备、技能、词缀，保留原词缀的数值", () => {
    const en = gameText("en", data);
    const zh = gameText("zh-CN", null);
    expect(en.item("猎首", "unique")).toBe("Headhunter");
    expect(en.className("血法师")).toBe("Blood Mage");
    expect(en.gem("长矛投掷")).toBe("Spear Throw");
    expect(en.mod("+27 力量")).toMatch(/^\+27 to Strength$/i);
    expect(en.mod("攻击速度提高 13.5%")).toMatch(/^13\.5% increased Attack Speed$/i);
    expect(en.mod("能量护盾上限提高 116%")).toBe("116% increased maximum Energy Shield");
    expect(en.mod("This modifier is already English")).toBe("This modifier is already English");
    expect(zh.item("Headhunter", "unique")).toBe("猎首");
    expect(zh.mod("+27 to Strength")).toMatch(/27.*力量/);
  });

  it("按节点 ID 读取英文名和英文属性，中文模式使用原星图数据", () => {
    expect(gameText("en", data).node(55)?.[0]).toBeTruthy();
    expect(gameText("en", data).node(55)?.[1][0]).toMatch(/12%/);
    expect(gameText("zh-CN", data).node(55)).toBeUndefined();
  });
});
