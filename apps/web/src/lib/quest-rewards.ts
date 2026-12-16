import { translateModLine } from "./poe2-cn-dict.js";
import { stripKeywordMarkup } from "./tree-layout.js";

export interface QuestPointLocation {
  areaCn: string;
  areaEn: string;
  targetCn: string;
  targetEn: string;
  points: number;
}

export interface QuestPointChapter {
  id: string;
  title: string;
  locations: readonly QuestPointLocation[];
}

export interface QuestRewardOption {
  id: string;
  lines: readonly string[];
}

export interface QuestRewardEntry {
  id: string;
  areaCn: string;
  areaEn: string;
  targetCn: string;
  targetEn: string;
  kind: "fixed" | "choice";
  options: readonly QuestRewardOption[];
}

export interface QuestRewardChapter {
  id: string;
  title: string;
  entries: readonly QuestRewardEntry[];
}

export interface QuestMatchResult {
  hasData: boolean;
  matchedOptionIds: ReadonlySet<string>;
  extraStats: readonly { label: string; count: number }[];
}

export const QUEST_POINT_CHAPTERS: readonly QuestPointChapter[] = [
  {
    id: "act1",
    title: "第 1 章",
    locations: [
      {
        areaCn: "猎场",
        areaEn: "Hunting Grounds",
        targetCn: "乌鸦铃",
        targetEn: "Crowbell",
        points: 2,
      },
      {
        areaCn: "奥格姆农田",
        areaEn: "Ogham Farmlands",
        targetCn: "乌娜的鲁特琴",
        targetEn: "Una's Lute",
        points: 2,
      },
    ],
  },
  {
    id: "act2",
    title: "第 2 章",
    locations: [
      {
        areaCn: "凯斯",
        areaEn: "Keth",
        targetCn: "蛇女卡巴拉",
        targetEn: "Kabala",
        points: 2,
      },
      {
        areaCn: "戴斯哈",
        areaEn: "Deshar",
        targetCn: "最后的信件",
        targetEn: "The Final Letter",
        points: 2,
      },
    ],
  },
  {
    id: "act3",
    title: "第 3 章",
    locations: [
      {
        areaCn: "丛林遗迹",
        areaEn: "Jungle Ruins",
        targetCn: "巨力银拳",
        targetEn: "Mighty Silverfist",
        points: 2,
      },
      {
        areaCn: "阿戈拉特",
        areaEn: "Aggorat",
        targetCn: "血祭",
        targetEn: "Blood Sacrifice",
        points: 2,
      },
    ],
  },
  {
    id: "act4",
    title: "第 4 章",
    locations: [
      {
        areaCn: "金之岛",
        areaEn: "Isle Of Kin",
        targetCn: "盲目巨兽",
        targetEn: "Blind Beast",
        points: 2,
      },
      {
        areaCn: "先祖试炼",
        areaEn: "Trial Of The Ancestors",
        targetCn: "希内克拉",
        targetEn: "Hinekora",
        points: 2,
      },
    ],
  },
  {
    id: "act5",
    title: "第 5 章",
    locations: [
      {
        areaCn: "大竞技场",
        areaEn: "The Grand Arena",
        targetCn: "亲爱的维洛妮卡（斯拉克斯）",
        targetEn: "Dear Veronica (Thrax)",
        points: 2,
      },
      {
        areaCn: "极乐巢穴",
        areaEn: "Den of Pleasure",
        targetCn: "欢愉与痛楚（阿曼多）",
        targetEn: "Pleasure and Pain (Armando)",
        points: 2,
      },
    ],
  },
  {
    id: "act6",
    title: "第 6 章",
    locations: [
      {
        areaCn: "奥瑞亚之梦",
        areaEn: "Oriana's Dream",
        targetCn: "破碎者奥瑞亚",
        targetEn: "Oriana, the Fractured",
        points: 2,
      },
      {
        areaCn: "齐格拉特避难所",
        areaEn: "Ziggurat Refuge",
        targetCn: "击败古兽后与多里亚尼对话",
        targetEn: "Doryani (After the Beast)",
        points: 2,
      },
    ],
  },
];

export const QUEST_REWARD_CHAPTERS: readonly QuestRewardChapter[] = [
  {
    id: "act1",
    title: "第 1 章",
    entries: [
      {
        id: "act1_beira",
        areaCn: "皆伐",
        areaEn: "Clearfell",
        targetCn: "腐败兽群 · 贝伊拉",
        targetEn: "Beira",
        kind: "fixed",
        options: [{ id: "act1_beira_cold", lines: ["+10% 冰霜抗性"] }],
      },
      {
        id: "act1_king",
        areaCn: "弗雷索恩",
        areaEn: "Freythorn",
        targetCn: "迷雾之王",
        targetEn: "King In The Mists",
        kind: "fixed",
        options: [{ id: "act1_king_spirit", lines: ["+30 精魂"] }],
      },
      {
        id: "act1_candlemass",
        areaCn: "奥格姆宅第",
        areaEn: "Ogham Manor",
        targetCn: "烛光",
        targetEn: "Candlemass",
        kind: "fixed",
        options: [{ id: "act1_candlemass_life", lines: ["+20 最大生命"] }],
      },
    ],
  },
  {
    id: "act2",
    title: "第 2 章",
    entries: [
      {
        id: "act2_medallion",
        areaCn: "泰坦之谷",
        areaEn: "Valley of the Titans",
        targetCn: "徽章",
        targetEn: "Medallion",
        kind: "choice",
        options: [
          {
            id: "act2_medallion_charges",
            lines: ["护符充能获取提高 30%", "+1 护符栏位"],
          },
          {
            id: "act2_medallion_duration",
            lines: ["护符效果持续时间提高 30%", "+1 护符栏位"],
          },
        ],
      },
      {
        id: "act2_garukhan",
        areaCn: "戴斯哈尖塔",
        areaEn: "Spires of Deshar",
        targetCn: "加鲁坎姐妹祭坛",
        targetEn: "Sisters of Garukhan",
        kind: "fixed",
        options: [{ id: "act2_garukhan_light", lines: ["+10% 闪电抗性"] }],
      },
    ],
  },
  {
    id: "act3",
    title: "第 3 章",
    entries: [
      {
        id: "act3_venom",
        areaCn: "剧毒墓穴",
        areaEn: "Venom Crypts",
        targetCn: "毒药合剂",
        targetEn: "Venom Draught",
        kind: "choice",
        options: [
          { id: "act3_venom_stun", lines: ["眩晕阈值提高 25%"] },
          { id: "act3_venom_ailment", lines: ["元素异常状态阈值提高 30%"] },
          { id: "act3_venom_mana", lines: ["魔力回复速度提高 25%"] },
        ],
      },
      {
        id: "act3_blackjaw",
        areaCn: "吉卡尼的机械迷城",
        areaEn: "Jiquani's Machinarium",
        targetCn: "黑颚",
        targetEn: "Blackjaw",
        kind: "fixed",
        options: [{ id: "act3_blackjaw_fire", lines: ["+10% 火焰抗性"] }],
      },
      {
        id: "act3_ignagduk",
        areaCn: "阿扎克泥沼",
        areaEn: "Azak Bog",
        targetCn: "伊格纳杜克",
        targetEn: "Ignagduk",
        kind: "fixed",
        options: [{ id: "act3_ignagduk_spirit", lines: ["+30 精魂"] }],
      },
    ],
  },
  {
    id: "act4",
    title: "第 4 章",
    entries: [
      {
        id: "act4_justice",
        areaCn: "废弃监狱",
        areaEn: "Abandoned Prison",
        targetCn: "正义女神",
        targetEn: "Goddess of Justice",
        kind: "choice",
        options: [
          { id: "act4_justice_life", lines: ["药剂生命回复提高 30%"] },
          { id: "act4_justice_mana", lines: ["药剂魔力回复提高 30%"] },
        ],
      },
      {
        id: "act4_silent",
        areaCn: "希内克拉之眼",
        areaEn: "Eye of Hinekora",
        targetCn: "寂静大厅",
        targetEn: "Silent Hall",
        kind: "fixed",
        options: [{ id: "act4_silent_mana", lines: ["最大魔力提高 5%"] }],
      },
      {
        id: "act4_tribal",
        areaCn: "希内克拉之眼",
        areaEn: "Eye of Hinekora",
        targetCn: "部族秘药",
        targetEn: "Tribal Medicine",
        kind: "choice",
        options: [
          { id: "act4_tribal_def", lines: ["全域护甲、闪避值和能量护盾提高 30%"] },
          {
            id: "act4_tribal_mit",
            lines: [
              "+15% 护甲同样作用于元素伤害",
              "获得相当于闪避值 12% 的偏斜等级",
              "能量护盾充能开始速度加快 12%",
            ],
          },
        ],
      },
      {
        id: "act4_tawhoa",
        areaCn: "亡者大厅",
        areaEn: "Halls Of The Dead",
        targetCn: "塔赫亚的试炼",
        targetEn: "Tawhoa's Test",
        kind: "choice",
        options: [
          { id: "act4_tawhoa_dex", lines: ["+5 敏捷"] },
          { id: "act4_tawhoa_res", lines: ["+5% 闪电抗性"] },
        ],
      },
      {
        id: "act4_tasalio",
        areaCn: "亡者大厅",
        areaEn: "Halls Of The Dead",
        targetCn: "塔萨里奥的试炼",
        targetEn: "Tasalio's Test",
        kind: "choice",
        options: [
          { id: "act4_tasalio_int", lines: ["+5 智慧"] },
          { id: "act4_tasalio_res", lines: ["+5% 冰霜抗性"] },
        ],
      },
      {
        id: "act4_ngamahu",
        areaCn: "亡者大厅",
        areaEn: "Halls Of The Dead",
        targetCn: "拿玛乎的试炼",
        targetEn: "Ngamahu's Test",
        kind: "choice",
        options: [
          { id: "act4_ngamahu_str", lines: ["+5 力量"] },
          { id: "act4_ngamahu_res", lines: ["+5% 火焰抗性"] },
        ],
      },
    ],
  },
  {
    id: "act5",
    title: "第 5 章",
    entries: [
      {
        id: "act5_cisterns",
        areaCn: "蓄水池",
        areaEn: "The Cisterns",
        targetCn: "恢复供水",
        targetEn: "Restoring the Supply",
        kind: "fixed",
        options: [{ id: "act5_cisterns_life", lines: ["最大生命提高 5%"] }],
      },
      {
        id: "act5_crypt",
        areaCn: "枯萎地穴",
        areaEn: "The Blighted Crypt",
        targetCn: "晶壳头骨",
        targetEn: "Gemcrust Skull",
        kind: "fixed",
        options: [{ id: "act5_crypt_spirit", lines: ["+40 精魂"] }],
      },
    ],
  },
];

function extractNumeric(line: string, pattern: RegExp): number {
  const match = pattern.exec(line);
  return match?.[1] ? Number(match[1]) : 0;
}

export interface PassivePointBreakdown {
  levelPoints: number;
  questPoints: number;
  weaponSetExtra: number;
  questCap: number;
}

export function summarizePassivePoints(
  total: number,
  buildLevel: number | null,
): PassivePointBreakdown {
  const questCap = QUEST_POINT_CHAPTERS.reduce(
    (sum, chapter) => sum + chapter.locations.reduce((acc, loc) => acc + loc.points, 0),
    0,
  );
  const hasLevel = buildLevel !== null && buildLevel > 0;
  const levelPoints = hasLevel ? Math.max(0, buildLevel - 1) : 0;
  const questPoints = hasLevel
    ? Math.min(questCap, Math.max(0, total - levelPoints))
    : total > 0
      ? Math.min(questCap, total)
      : 0;
  const weaponSetExtra =
    hasLevel && total > levelPoints + questCap ? total - levelPoints - questCap : 0;
  return { levelPoints, questPoints, weaponSetExtra, questCap };
}

const BOSS_FACE_COUNTER_RE = /^\d+\s*(?:个\s*)?(?:Broken Boss Faces?|毁面首领)$/i;

/**
 * 将导入的 questStats（支持 PoB2 逐条英文与国服快照合并汇总词条）映射回剧情各章节选项。
 */
export function matchQuestRewards(rawQuestStats: readonly string[]): QuestMatchResult {
  const matched = new Set<string>();
  const extraCounts = new Map<string, number>();
  let hasNonCounterExtra = false;

  let spiritTotal = 0;
  let fireResTotal = 0;
  let coldResTotal = 0;
  let lightningResTotal = 0;
  let allEleResTotal = 0;

  for (const raw of rawQuestStats) {
    const clean = stripKeywordMarkup(raw).trim();
    if (!clean) continue;
    let consumed = false;

    const spirit =
      extractNumeric(clean, /^\+(\d+)\s*精魂$/) ||
      extractNumeric(clean, /^\+(\d+)\s*to\s*Spirit$/i);
    if (spirit > 0) {
      spiritTotal += spirit;
      consumed = true;
    }

    const allRes =
      extractNumeric(clean, /^\+(\d+)%\s*所有元素抗性$/) ||
      extractNumeric(clean, /^\+(\d+)%\s*to\s*all\s*Elemental\s*Resistances$/i);
    if (allRes > 0) {
      allEleResTotal += allRes;
      consumed = true;
    }

    const fireRes =
      extractNumeric(clean, /^火焰抗性\s*\+(\d+)%$/) ||
      extractNumeric(clean, /^\+(\d+)%\s*火焰抗性$/) ||
      extractNumeric(clean, /^\+(\d+)%\s*to\s*Fire\s*Resistance$/i);
    if (fireRes > 0) {
      fireResTotal += fireRes;
      consumed = true;
    }

    const coldRes =
      extractNumeric(clean, /^冰霜抗性\s*\+(\d+)%$/) ||
      extractNumeric(clean, /^\+(\d+)%\s*冰霜抗性$/) ||
      extractNumeric(clean, /^\+(\d+)%\s*to\s*Cold\s*Resistance$/i);
    if (coldRes > 0) {
      coldResTotal += coldRes;
      consumed = true;
    }

    const lightRes =
      extractNumeric(clean, /^闪电抗性\s*\+(\d+)%$/) ||
      extractNumeric(clean, /^\+(\d+)%\s*闪电抗性$/) ||
      extractNumeric(clean, /^\+(\d+)%\s*to\s*Lightning\s*Resistance$/i);
    if (lightRes > 0) {
      lightningResTotal += lightRes;
      consumed = true;
    }

    if (/^\+20\s*(?:最大生命|生命上限|to maximum Life)$/i.test(clean)) {
      matched.add("act1_candlemass_life");
      consumed = true;
    }
    if (/^(?:(?:最大生命|生命上限)提高\s*5%|5%\s*increased maximum Life)$/i.test(clean)) {
      matched.add("act5_cisterns_life");
      consumed = true;
    }
    if (/^(?:(?:最大魔力|魔力上限)提高\s*5%|5%\s*increased Maximum Mana)$/i.test(clean)) {
      matched.add("act4_silent_mana");
      consumed = true;
    }
    if (/^(?:获得的?咒符充能提高\s*30%|30%\s*increased Charm Charges Gained)$/i.test(clean)) {
      matched.add("act2_medallion_charges");
      consumed = true;
    }
    if (/^(?:咒符效果持续时间提高\s*30%|30%\s*increased Charm Effect Duration)$/i.test(clean)) {
      matched.add("act2_medallion_duration");
      consumed = true;
    }
    if (/^(?:\+1\s*护符栏位|咒符栏\s*\+1|\+1\s*Charm Slot)$/i.test(clean)) {
      consumed = true;
    }
    if (/^(?:晕眩阈值提高\s*25%|眩晕阈值提高\s*25%|25%\s*increased Stun Threshold)$/i.test(clean)) {
      matched.add("act3_venom_stun");
      consumed = true;
    }
    if (
      /^(?:元素异常状态阈值提高\s*30%|30%\s*increased Elemental Ailment Threshold)$/i.test(clean)
    ) {
      matched.add("act3_venom_ailment");
      consumed = true;
    }
    if (
      /^(?:魔力回复速度提高\s*25%|魔力再生速度提高\s*25%|25%\s*increased Mana Regeneration Rate)$/i.test(
        clean,
      )
    ) {
      matched.add("act3_venom_mana");
      consumed = true;
    }
    if (/^(?:药剂的?生命回复提高\s*30%|30%\s*increased Life Recovery from Flasks)$/i.test(clean)) {
      matched.add("act4_justice_life");
      consumed = true;
    }
    if (/^(?:药剂的?魔力回复提高\s*30%|30%\s*increased Mana Recovery from Flasks)$/i.test(clean)) {
      matched.add("act4_justice_mana");
      consumed = true;
    }
    if (/全局护甲.*30%|30% increased Global Armour/i.test(clean)) {
      matched.add("act4_tribal_def");
      consumed = true;
    }
    if (
      /护甲同样作用于元素伤害|Deflection Rating equal to 12%|12% faster start of Energy Shield Recharge/i.test(
        clean,
      )
    ) {
      matched.add("act4_tribal_mit");
      consumed = true;
    }
    if (/^(?:\+5\s*力量|\+5 to Strength)$/i.test(clean)) {
      matched.add("act4_ngamahu_str");
      consumed = true;
    }

    if (!consumed) {
      if (!BOSS_FACE_COUNTER_RE.test(clean)) hasNonCounterExtra = true;
      const label = translateModLine(clean);
      extraCounts.set(label, (extraCounts.get(label) ?? 0) + 1);
    }
  }

  // 解析聚合后的精魂奖励（30 + 30 + 40 = 100）
  if (spiritTotal >= 100) {
    matched.add("act1_king_spirit");
    matched.add("act3_ignagduk_spirit");
    matched.add("act5_crypt_spirit");
  } else if (spiritTotal === 70) {
    matched.add("act1_king_spirit");
    matched.add("act5_crypt_spirit");
  } else if (spiritTotal === 60) {
    matched.add("act1_king_spirit");
    matched.add("act3_ignagduk_spirit");
  } else if (spiritTotal === 40) {
    matched.add("act5_crypt_spirit");
  } else if (spiritTotal === 30) {
    matched.add("act1_king_spirit");
  }

  // 解析三元素抗性（含旧版 0.5 遗产存档可能携带的 +5% 全抗，不误扣第 1~4 章基础抗性）
  if (allEleResTotal === 0 && fireResTotal >= 20 && coldResTotal >= 20 && lightningResTotal >= 20) {
    fireResTotal -= 5;
    coldResTotal -= 5;
    lightningResTotal -= 5;
  }

  if (coldResTotal >= 10) matched.add("act1_beira_cold");
  if (coldResTotal >= 15) matched.add("act4_tasalio_res");
  if (lightningResTotal >= 10) matched.add("act2_garukhan_light");
  if (lightningResTotal >= 15) matched.add("act4_tawhoa_res");
  if (fireResTotal >= 10) matched.add("act3_blackjaw_fire");
  if (fireResTotal >= 15) matched.add("act4_ngamahu_res");

  return {
    hasData: matched.size > 0 || hasNonCounterExtra,
    matchedOptionIds: matched,
    extraStats: Array.from(extraCounts, ([label, count]) => ({ label, count })),
  };
}
