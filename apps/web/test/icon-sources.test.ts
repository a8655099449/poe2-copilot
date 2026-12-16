import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import iconIndex from "../src/data/dict/icons.json" with { type: "json" };
import localIcons from "../src/data/dict/local-icons.json" with { type: "json" };
import { iconSources } from "../src/lib/icon-sources.js";

const manifest: Readonly<Record<string, string>> = localIcons;

describe("本地装备与技能图标", () => {
  it("图标索引的每个地址都对应已打包的文件", () => {
    const urls = new Set(Object.values(iconIndex).flatMap((category) => Object.values(category)));
    const missing = [...urls].filter((url) => manifest[url] === undefined);
    expect({ total: missing.length, examples: missing.slice(0, 5) }).toEqual({
      total: 0,
      examples: [],
    });
    const root = new URL("../public/icons/", import.meta.url);
    const absent = [...new Set(Object.values(manifest))].filter(
      (file) => !existsSync(new URL(file, root)),
    );
    expect(absent).toEqual([]);
  });

  it("优先使用本地精确图和本地基底图，找不到时保留导入图标", () => {
    const indexed = iconIndex.gems["Spear Throw"];
    const imported = "https://example.com/new-item.webp";
    expect(iconSources([imported, indexed, indexed, null])).toEqual([
      `/icons/${manifest[indexed]}`,
      imported,
    ]);
  });

  it("已打包的腾讯和 GGG 源图可按同一个生成路径匹配", () => {
    const tencent = Object.keys(manifest).find((url) =>
      url.startsWith("https://poecdn.game.qq.com/gen/image/"),
    );
    if (!tencent) throw new Error("找不到已打包的国服样本图标");
    const global = tencent.replace("https://poecdn.game.qq.com/", "https://web.poecdn.com/");
    expect(iconSources([global, tencent])).toEqual([`/icons/${manifest[tencent]}`]);
  });

  it("国服样本中单独序列化的珠宝也能离线显示", () => {
    const path = new URL("../public/samples/sample_blood_mage_97.json", import.meta.url);
    const sample = readFileSync(path, "utf8");
    const jewels = [
      ...sample.matchAll(
        /https:\/\/poecdn\.game\.qq\.com\/[^"\\]+\/(?:SapphireJewel|RitualJewel)\.png/g,
      ),
    ].map(([url]) => url);
    expect(new Set(jewels).size).toBe(2);
    for (const jewel of jewels) expect(iconSources([jewel])[0]).toMatch(/^\/icons\//);
  });
});
