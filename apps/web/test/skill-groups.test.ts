import type { SkillGroup } from "@poe2-copilot/contracts";
import { expect, it } from "vitest";
import { skillGroupRows } from "../src/lib/skill-groups.js";

function group(name: string, extra: Partial<SkillGroup> = {}): SkillGroup {
  return {
    label: null,
    enabled: true,
    mainSkill: name,
    gems: [{ name, level: 20, quality: 20, enabled: true, support: false }],
    ...extra,
  };
}

it("pins the exact primary group and folds same-name alternatives without losing edit indices", () => {
  const rows = skillGroupRows(
    [
      group("Spear Throw", { slot: "Weapon 1" }),
      group("Twister"),
      group("旋风", { isMain: true }),
      group("Spear Throw", { slot: "Weapon 1 Swap" }),
    ],
    "Spear Throw",
  );
  expect(rows.primary?.index).toBe(2);
  expect(rows.sections.map(({ visible }) => visible.index)).toEqual([2, 0]);
  expect(rows.sections.map(({ alternatives }) => alternatives.map(({ index }) => index))).toEqual([
    [1],
    [3],
  ]);
});

it("matches embedded support-granted or meta-socketed main skills instead of falling back to group 1", () => {
  const rows = skillGroupRows(
    [
      group("生命残片"),
      group("暴击时施放", {
        gems: [
          { name: "暴击时施放", level: 19, quality: 0, enabled: true, support: false },
          { name: "彗星落", level: 19, quality: 20, enabled: true, support: true },
        ],
      }),
      group("元素要害", {
        gems: [
          { name: "元素要害", level: 20, quality: 20, enabled: true, support: false },
          { name: "德瑞的毁灭", level: null, quality: null, enabled: true, support: true },
        ],
      }),
    ],
    "德瑞的毁灭",
  );
  expect(rows.primary?.index).toBe(2);
  expect(rows.embeddedMainGemIndex).toBe(1);
  expect(rows.sections[0]?.visible.index).toBe(2);
});

it("skips AscendancySkills when mainSkill is null", () => {
  const rows = skillGroupRows(
    [group("卡古兰残片", { source: "AscendancySkills" }), group("回旋之刃")],
    null,
  );
  expect(rows.primary?.index).toBe(1);
});
