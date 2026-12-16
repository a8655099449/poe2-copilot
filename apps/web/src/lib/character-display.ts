import type { BuildSummary } from "@poe2-copilot/contracts";
import type { UiLanguage } from "./locale.js";
import type { gameText } from "./localized-game.js";

const ASCENDANCY_SHORT_ZH: Readonly<Record<string, string>> = {
  "Abyssal Lich": "深渊",
  "Acolyte of Chayula": "夏乌拉",
  Amazon: "亚马逊",
  Assassin: "刺客",
  "Blood Mage": "命源",
  Chronomancer: "塑时",
  Deadeye: "锐眼",
  "Disciple of Varashta": "门徒",
  "Gemling Legionnaire": "古灵",
  Infernalist: "驱炎",
  Infiltrator: "潜行",
  Invoker: "祈求",
  Knight: "骑士",
  Lich: "巫妖",
  "Martial Artist": "武圣",
  "Master at Arms": "武大",
  Oracle: "神谕",
  Pathfinder: "追猎",
  Ritualist: "仪祭",
  Shaman: "萨满",
  "Smith of Kitava": "匠师",
  "Spirit Walker": "魂行",
  Stormweaver: "风暴",
  Tactician: "战术",
  Titan: "泰坦",
  Warbringer: "战使",
  Weaponmaster: "武大",
  Witchhunter: "猎巫",
  深渊巫妖: "深渊",
  夏乌拉追随者: "夏乌拉",
  亚马逊: "亚马逊",
  命源法师: "命源",
  血法师: "血法",
  塑时术师: "塑时",
  时空幻术师: "塑时",
  锐眼: "锐眼",
  瓦拉煞的门徒: "门徒",
  古灵使徒斗士: "古灵",
  古灵军团: "古灵",
  驱炎使: "驱炎",
  狱火师: "驱炎",
  祈求者: "祈求",
  巫妖: "巫妖",
  武圣: "武圣",
  神谕者: "神谕",
  追猎者: "追猎",
  仪祭师: "仪祭",
  萨满: "萨满",
  奇塔弗匠师: "匠师",
  灵魂行者: "魂行",
  风暴编织者: "风暴",
  战术家: "战术",
  泰坦: "泰坦",
  战争使者: "战使",
  猎巫人: "猎巫",
  潜行者: "潜行",
  刺客: "刺客",
  武器大师: "武大",
  骑士: "骑士",
};

function buildSequence(buildId: string): string {
  const match = buildId.match(/(\d+)$/);
  if (!match?.[1]) return buildId;
  return match[1].padStart(3, "0");
}

/**
 * 为未填别名且无原生角色名的构筑生成清晰可读的默认名称，如「古灵_旋龙_001」。
 */
export function characterDisplayName(
  build: Pick<
    BuildSummary,
    "buildId" | "alias" | "characterName" | "className" | "ascendancy" | "mainSkill"
  >,
  game: ReturnType<typeof gameText>,
  language: UiLanguage,
): string {
  const alias = build.alias?.trim();
  if (alias) return alias;
  const nativeName = build.characterName?.trim();
  if (nativeName) return nativeName;

  const ascendancyName = build.ascendancy ? game.className(build.ascendancy) : "";
  const className = build.className ? game.className(build.className) : "";
  const roleLabel =
    language === "zh-CN"
      ? ((build.ascendancy ? ASCENDANCY_SHORT_ZH[build.ascendancy] : undefined) ??
        (ascendancyName ? ASCENDANCY_SHORT_ZH[ascendancyName] : undefined) ??
        (ascendancyName || className || "角色"))
      : ascendancyName || className || "Character";
  const skillLabel = build.mainSkill ? game.gem(build.mainSkill).trim() : "";
  const seq = buildSequence(build.buildId);
  return [roleLabel, skillLabel, seq].filter((part) => part.length > 0).join("_");
}
