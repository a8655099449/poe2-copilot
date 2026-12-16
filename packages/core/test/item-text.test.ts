import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseCnClipboardText } from "../src/parsers/cn-clipboard/parse-clipboard.js";
import { parsedItemToPobText } from "../src/service/item-text.js";

const FIXTURES = new URL("../../../fixtures/", import.meta.url);

function clipboardFixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`clipboard/${name}`, FIXTURES)), "utf8");
}

describe("parsedItemToPobText", () => {
  const ring = {
    realm: "cn" as const,
    kind: "equipment" as const,
    itemClass: "戒指",
    name: "石之誓约",
    baseType: "金光戒指",
    rarity: "rare" as const,
    itemLevel: 81,
    quality: null,
    requirements: { level: 59, strength: null, dexterity: null, intelligence: null },
    sockets: [],
    runes: [],
    soulCores: [],
    corrupted: false,
    implicitMods: [{ text: "物品稀有度提高 12%", kind: "implicit" as const }],
    explicitMods: [
      { text: "+95 最大生命", kind: "explicit" as const },
      { text: "增加 20% 火焰抗性", kind: "explicit" as const },
    ],
    flavourText: null,
    waystone: null,
    gem: null,
  };

  it("把国服稀有戒指翻译为 PoB2 物品文本", () => {
    const built = parsedItemToPobText(ring, "Ring 1");

    expect(built.text).toContain("Rarity: RARE");
    expect(built.text).toContain("Gold Ring");
    expect(built.text).toContain("Item Level: 81");
    expect(built.text).toContain("+95 to maximum Life");
    expect(built.text).toContain("+20% to Fire Resistance");
    expect(built.text).toContain("12% increased Rarity of Items found");
    const implicitsLine = built.text.split("\n").find((line) => line.startsWith("Implicits:"));
    expect(implicitsLine).toBe("Implicits: 1");
  });

  it("裂隙戒指黄金样本解析基底与复合抗性", () => {
    const item = parseCnClipboardText(clipboardFixture("08_breach_ring.txt"));
    const built = parsedItemToPobText(item, "Ring 1");
    expect(built.text).toContain("Breach Ring");
    expect(built.text).toContain("+16% to Cold and Chaos Resistances");
    expect(built.text).toContain("+25% to Fire Resistance");
  });

  it("不支持的槽位会明确失败而不是静默生成错误物品", () => {
    const built = parsedItemToPobText(ring, "Jewel 11184");
    expect(built.text).toBe("");
    expect(built.warnings.join("\n")).toContain("不支持换装模拟");
  });

  it("非装备种类直接拒绝模拟", () => {
    const item = parseCnClipboardText(clipboardFixture("04_waystone_t15.txt"));
    const built = parsedItemToPobText(item, "Ring 1");
    expect(built.text).toBe("");
    expect(built.warnings.join("\n")).toContain("不是可换装装备");
  });
});
