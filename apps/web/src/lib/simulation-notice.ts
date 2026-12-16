import { translateModLine } from "./poe2-cn-dict.js";

const CHARGE_NAMES: Readonly<Record<string, string>> = {
  endurance: "耐力",
  frenzy: "狂怒",
  power: "暴击",
};

export function translateSimulationNotice(notice: string): string {
  const line = notice.trim().replace(/\s+/g, " ");
  const chargeAward =
    /^(\d+(?:\.\d+)?)% chance to grant an? (Endurance|Frenzy|Power) Charge to Allies in your Presence on Hit$/i.exec(
      line,
    );
  if (chargeAward?.[1] !== undefined && chargeAward[2] !== undefined) {
    const charge = CHARGE_NAMES[chargeAward[2].toLowerCase()];
    if (charge !== undefined)
      return `击中时有 ${chargeAward[1]}% 的几率使你存在范围内的盟友获得一个${charge}能量球`;
  }
  const missingStat = /^Missing optional stat description:\s*(.+)$/.exec(line);
  if (missingStat?.[1] !== undefined) return `PoB2 缺少可选属性描述（${missingStat[1]}）`;
  const translated = translateModLine(line);
  return translated === line ? notice : translated;
}
