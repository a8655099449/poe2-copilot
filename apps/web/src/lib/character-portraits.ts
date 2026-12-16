import { englishClass } from "./poe2-cn-dict.js";
import { rectOf, type SpriteRect, spriteUrl } from "./tree-sprites.js";
import type { TreeAssets } from "./use-tree-data.js";

const BASE_PORTRAITS = {
  druid: ["Druid", "Oracle", "Shaman"],
  duelist: ["Duelist", "Master at Arms", "Knight"],
  huntress: ["Huntress", "Amazon", "Spirit Walker", "Ritualist"],
  mercenary: ["Mercenary", "Tactician", "Witchhunter", "Gemling Legionnaire"],
  monk: ["Monk", "Martial Artist", "Invoker", "Acolyte of Chayula", "武僧"],
  ranger: ["Ranger", "Deadeye", "Pathfinder"],
  shadow: ["Shadow", "Assassin", "Infiltrator"],
  sorceress: ["Sorceress", "Stormweaver", "Chronomancer", "Disciple of Varashta"],
  warrior: ["Warrior", "Titan", "Warbringer", "Smith of Kitava"],
  witch: ["Witch", "Infernalist", "Blood Mage", "Lich", "Abyssal Lich"],
};

function portraitKey(name: string | null): string {
  const value = name?.trim() ?? "";
  return englishClass(value).toLowerCase();
}

const basePortraits = new Map(
  Object.entries(BASE_PORTRAITS).flatMap(([file, names]) =>
    names.map((name) => [portraitKey(name), `/character-portraits/${file}.webp`] as const),
  ),
);

interface CharacterPortrait {
  fallbackUrl: string | null;
  sprite: { url: string; width: number; height: number; rect: SpriteRect } | null;
}

export function characterPortrait(
  className: string | null,
  ascendancy: string | null,
  assets: TreeAssets | null,
): CharacterPortrait {
  const classKey = portraitKey(className);
  const ascendancyKey = portraitKey(ascendancy);
  const entries = assets?.layout.ascendancies ?? [];
  const findAscendancy = (key: string) =>
    key
      ? entries.find(
          (entry) =>
            !entry.name.startsWith("[DNT-UNUSED]") &&
            (entry.id.toLowerCase() === key || portraitKey(entry.name) === key),
        )
      : undefined;
  // 部分快照直接把升华写在 className，天赋树与角色卡共用本地立绘图集。
  const art = findAscendancy(ascendancyKey) ?? findAscendancy(classKey);
  const sheet = art ? assets?.sprites[art.spriteKey] : undefined;
  const rect = rectOf(sheet, art?.tile);
  return {
    fallbackUrl:
      basePortraits.get(classKey) ??
      basePortraits.get(ascendancyKey) ??
      (art ? basePortraits.get(portraitKey(art.className)) : null) ??
      null,
    sprite:
      sheet && rect
        ? { url: spriteUrl(sheet.filename), width: sheet.w, height: sheet.h, rect }
        : null,
  };
}
