import type { BuildSummary } from "@poe2-copilot/contracts";
import { describe, expect, it } from "vitest";
import { characterDisplayName } from "../src/lib/character-display.js";
import { gameText } from "../src/lib/localized-game.js";

function summary(overrides: Partial<BuildSummary> = {}): BuildSummary {
  return {
    buildId: "build_001",
    alias: null,
    characterName: null,
    className: "Mercenary",
    ascendancy: "Gemling Legionnaire",
    level: 100,
    mainSkill: "Twister",
    sourceType: "pob_code",
    importedAt: "2026-04-12T00:00:00.000Z",
    ...overrides,
  };
}

describe("characterDisplayName", () => {
  const zh = gameText("zh-CN", null);

  it("优先展示用户别名或原生角色名", () => {
    expect(
      characterDisplayName(summary({ alias: "我的旋龙", characterName: "飞龙骑脸" }), zh, "zh-CN"),
    ).toBe("我的旋龙");
    expect(characterDisplayName(summary({ characterName: "飞龙骑脸" }), zh, "zh-CN")).toBe(
      "飞龙骑脸",
    );
  });

  it("无别名与角色名时生成 升华简称_主技能_序号", () => {
    expect(characterDisplayName(summary({ buildId: "build_001" }), zh, "zh-CN")).toBe(
      "古灵_旋龙_001",
    );
    expect(characterDisplayName(summary({ buildId: "build_020" }), zh, "zh-CN")).toBe(
      "古灵_旋龙_020",
    );
    expect(
      characterDisplayName(
        summary({
          buildId: "build_022",
          className: "Druid",
          ascendancy: "Oracle",
          mainSkill: null,
        }),
        zh,
        "zh-CN",
      ),
    ).toBe("神谕_022");
    expect(
      characterDisplayName(
        summary({
          buildId: "build_019",
          className: "Warrior",
          ascendancy: null,
          mainSkill: "Earthshatter",
        }),
        zh,
        "zh-CN",
      ),
    ).toBe("战士_尖刺战吼_019");
  });
});
