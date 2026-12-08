import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { decodePobCode, encodePobCode, PobParseError, parsePobXml } from "@poe2-copilot/core";
import { describe, expect, it } from "vitest";

function fixtureXml(): string {
  return readFileSync(
    fileURLToPath(new URL("../../../fixtures/pob2/sample_build.xml", import.meta.url)),
    "utf8",
  );
}

function realStructureXml(): string {
  return readFileSync(
    fileURLToPath(new URL("../../../fixtures/pob2/real_structure_build.xml", import.meta.url)),
    "utf8",
  );
}

function expectPobError(fn: () => unknown): void {
  try {
    fn();
    throw new Error("应当抛出 PobParseError");
  } catch (error) {
    expect(error).toBeInstanceOf(PobParseError);
    expect((error as PobParseError).code).toBe("POB_PARSE_FAILED");
  }
}

describe("PoB2 解析器", () => {
  it("解析 XML：角色/技能/装备/天赋/配置", () => {
    const parsed = parsePobXml(fixtureXml());
    expect(parsed.characterName).toBe("脱敏测试游侠");
    expect(parsed.className).toBe("游侠");
    expect(parsed.ascendancy).toBe("寻路者");
    expect(parsed.level).toBe(92);
    expect(parsed.mainSkill).toBe("闪电箭");

    expect(parsed.skills).toHaveLength(2);
    const first = parsed.skills[0];
    expect(first?.label).toBe("清图主技能");
    expect(first?.gems).toHaveLength(2);
    expect(first?.gems[1]?.support).toBe(true);
    expect(first?.mainSkill).toBe("闪电箭");

    expect(parsed.gear).toHaveLength(3);
    const weapon = parsed.gear.find((slot) => slot.slot === "Weapon 1");
    expect(weapon?.rarity).toBe("rare");
    expect(weapon?.itemLevel).toBe(82);
    expect(weapon?.mods?.length).toBeGreaterThan(0);
    const body = parsed.gear.find((slot) => slot.slot === "Body Armour");
    expect(body?.corrupted).toBe(true);

    expect(parsed.tree.allocatedNodeCount).toBe(5);
    expect(parsed.spirit).toEqual({ used: null, max: null });
    expect(parsed.config.enemyIsBoss).toBe("false");
  });

  it("PoB 分享码编码 → 解码 → XML 往返闭环", () => {
    const xml = fixtureXml();
    const code = encodePobCode(xml);
    expect(code).not.toContain("+");
    expect(code).not.toContain("/");
    expect(code).not.toContain("=");
    expect(decodePobCode(code)).toBe(xml);
    const parsed = parsePobXml(decodePobCode(code));
    expect(parsed.className).toBe("游侠");
  });

  it("非法分享码返回 POB_PARSE_FAILED", () => {
    expectPobError(() => decodePobCode("这不是base64!!"));
    expectPobError(() => decodePobCode("YWJjYWJj"));
  });

  it("非 PoB XML 返回 POB_PARSE_FAILED", () => {
    expectPobError(() => parsePobXml("<Root><Child /></Root>"));
    expectPobError(() => parsePobXml("plain text"));
    expectPobError(() => parsePobXml("<PathOfBuilding></PathOfBuilding>"));
  });
});

describe("PoB2 真实结构兼容", () => {
  it("Item 直接挂载 <Items> 下且 ItemSet 按 @_id 选取", () => {
    const parsed = parsePobXml(realStructureXml());
    expect(parsed.gear).toHaveLength(3);
    expect(parsed.gear.map((slot) => slot.slot)).toEqual(["Weapon 1", "Body Armour", "Helmet"]);
    const weapon = parsed.gear.find((slot) => slot.slot === "Weapon 1");
    expect(weapon?.name).toBe("末日 尖啸");
    expect(weapon?.baseType).toBe("疾风细剑");
    expect(weapon?.itemLevel).toBe(82);
    expect(weapon?.rarity).toBe("rare");
  });

  it("PoB2 元数据行不得泄漏进 mods", () => {
    const parsed = parsePobXml(realStructureXml());
    const weapon = parsed.gear.find((slot) => slot.slot === "Weapon 1");
    expect(weapon?.mods).toEqual(["+30 敏捷", "增加 145% 物理伤害", "增加 18% 攻击速度"]);
    const body = parsed.gear.find((slot) => slot.slot === "Body Armour");
    expect(body?.corrupted).toBe(true);
    for (const mod of weapon?.mods ?? []) {
      expect(mod).not.toMatch(/(Unique ID|Implicits|Prefix|Suffix|Variant|League|Crafted|Radius)/i);
    }
    const helmet = parsed.gear.find((slot) => slot.slot === "Helmet");
    expect(helmet?.mods).toEqual(["+90 最大生命"]);
  });

  it("activeSkillSet / activeSpec 按 @_id 命中，而非数组下标", () => {
    const parsed = parsePobXml(realStructureXml());
    expect(parsed.skills).toHaveLength(1);
    expect(parsed.skills[0]?.label).toBe("真实结构主技能");
    expect(parsed.mainSkill).toBe("雷霆之杖");
    expect(parsed.tree.allocatedNodeCount).toBe(7);
  });

  it("<Skills> 直接挂 <Skill> 子节点（无 SkillSet）也能解析", () => {
    const xml = `<PathOfBuilding>
  <Build className="游侠" level="10" />
  <Skills>
    <Skill label="直挂技能">
      <Gem nameSpec="火球" level="5" quality="0" enabled="true" />
    </Skill>
  </Skills>
</PathOfBuilding>`;
    const parsed = parsePobXml(xml);
    expect(parsed.skills).toHaveLength(1);
    expect(parsed.skills[0]?.label).toBe("直挂技能");
    expect(parsed.skills[0]?.mainSkill).toBe("火球");
  });
});
