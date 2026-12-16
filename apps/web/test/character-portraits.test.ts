import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { characterPortrait } from "../src/lib/character-portraits.js";
import { parseTreeJson } from "../src/lib/tree-layout.js";
import { parseSpriteAtlas } from "../src/lib/tree-sprites.js";

function readTreeFile(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../public/tree/${name}`, import.meta.url), "utf8"));
}

it("uses the correct ascendancy tiles for PoB2 and WeGame character cards", () => {
  const layout = parseTreeJson(readTreeFile("wegame_tree.json"));
  const sprites = parseSpriteAtlas(readTreeFile("wegame_sprites.json"));
  if (!layout || !sprites) throw new Error("Missing local tree artwork metadata");
  const assets = { layout, sprites };

  const legionnaire = characterPortrait("Mercenary", "Gemling Legionnaire", assets);
  expect(legionnaire).toMatchObject({
    fallbackUrl: "/character-portraits/mercenary.webp",
    sprite: {
      url: "/tree/sprites/background-mercenary.webp",
      rect: { x: 1500, y: 1500, w: 1500, h: 1500 },
    },
  });
  const bloodMage = characterPortrait("血法师", null, assets);
  expect(bloodMage).toMatchObject({
    fallbackUrl: "/character-portraits/witch.webp",
    sprite: {
      url: "/tree/sprites/background-witch.webp",
      rect: { x: 3000, y: 0, w: 1500, h: 1500 },
    },
  });
  expect(characterPortrait("女巫", "命源法师", assets)).toEqual(bloodMage);
  expect(characterPortrait("佣兵", "古灵使徒斗士", assets)).toEqual(legionnaire);
  expect(characterPortrait("女巫", null, assets)).toEqual({
    fallbackUrl: "/character-portraits/witch.webp",
    sprite: null,
  });
  expect(characterPortrait("决斗者", "武器大师", assets)).toMatchObject({
    fallbackUrl: "/character-portraits/duelist.webp",
    sprite: { url: "/tree/sprites/background-duelist.webp" },
  });
  expect(characterPortrait("暗影", "刺客", assets)).toMatchObject({
    fallbackUrl: "/character-portraits/shadow.webp",
    sprite: { url: "/tree/sprites/background-shadow.webp" },
  });
  expect(characterPortrait("未知职业", null, assets)).toEqual({ fallbackUrl: null, sprite: null });
});
