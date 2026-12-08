import type { GearSlot } from "@poe2-copilot/contracts";

export type DollCell =
  | "weapon"
  | "gloves"
  | "lifeFlask"
  | "helm"
  | "body"
  | "belt"
  | "charm1"
  | "charm2"
  | "charm3"
  | "amulet"
  | "ring1"
  | "ring2"
  | "offhand"
  | "boots"
  | "manaFlask";

export interface DollItem {
  cell: DollCell;
  item: GearSlot;
  /** 同一 inventoryId 下的出现次序（WeGame 多瓶药剂共用 Flask），用于详情接口回填。 */
  occurrence: number;
}

export type FlaskKind = "life" | "mana" | "charm" | "other";

export function flaskKind(item: GearSlot): FlaskKind {
  const text = `${item.baseType ?? ""} ${item.name}`;
  if (text.includes("咒符")) return "charm";
  if (text.includes("魔力")) return "mana";
  if (text.includes("生命")) return "life";
  return "other";
}

function firstWhere(
  gear: GearSlot[],
  predicate: (item: GearSlot) => boolean,
): { item: GearSlot; occurrence: number } | null {
  const index = gear.findIndex(predicate);
  if (index < 0) return null;
  const item = gear[index];
  if (item === undefined) return null;
  const occurrence = gear.slice(0, index).filter((entry) => entry.slot === item.slot).length;
  return { item, occurrence };
}

/** 将 WeGame / PoB2 的槽位列表映射到 WeGame「BD 构成」纸娃娃 15 格。 */
export function buildDoll(gear: GearSlot[], weaponSet: 1 | 2): Map<DollCell, DollItem> {
  const doll = new Map<DollCell, DollItem>();
  const put = (cell: DollCell, found: { item: GearSlot; occurrence: number } | null): void => {
    if (found !== null) doll.set(cell, { cell, ...found });
  };
  const weaponSlot = weaponSet === 1 ? "Weapon" : "Weapon2";
  const offhandSlot = weaponSet === 1 ? ["Offhand", "Shield"] : ["Offhand2"];

  put(
    "weapon",
    firstWhere(gear, (item) => item.slot === weaponSlot),
  );
  put(
    "offhand",
    firstWhere(gear, (item) => offhandSlot.includes(item.slot)),
  );
  put(
    "helm",
    firstWhere(gear, (item) => item.slot === "Helm"),
  );
  put(
    "body",
    firstWhere(gear, (item) => item.slot === "BodyArmour"),
  );
  put(
    "gloves",
    firstWhere(gear, (item) => item.slot === "Gloves"),
  );
  put(
    "boots",
    firstWhere(gear, (item) => item.slot === "Boots"),
  );
  put(
    "belt",
    firstWhere(gear, (item) => item.slot === "Belt"),
  );
  put(
    "amulet",
    firstWhere(gear, (item) => item.slot === "Amulet"),
  );

  const ringEntries = gear
    .map((item, index) => ({
      item,
      occurrence: gear.slice(0, index).filter((entry) => entry.slot === item.slot).length,
    }))
    .filter((entry) => entry.item.slot === "Ring" || entry.item.slot === "Ring2");
  const ring1 = ringEntries[0];
  const ring2 =
    ringEntries.find((entry) => entry.item.slot === "Ring2") ??
    ringEntries.find((entry, index) => index > 0 && entry.item.slot === "Ring");
  if (ring1 !== undefined) doll.set("ring1", { cell: "ring1", ...ring1 });
  if (ring2 !== undefined && ring2 !== ring1) {
    doll.set("ring2", { cell: "ring2", ...ring2 });
  }

  // 药剂/咒符共用 inventoryId="Flask"：occurrence 必须按原始 gear 次序计算，详情才能对上。
  const flaskEntries = gear
    .map((item, index) => ({
      item,
      occurrence: gear.slice(0, index).filter((entry) => entry.slot === item.slot).length,
    }))
    .filter((entry) => entry.item.slot.startsWith("Flask"));
  const life = flaskEntries.find((entry) => flaskKind(entry.item) === "life") ?? null;
  const mana = flaskEntries.find((entry) => flaskKind(entry.item) === "mana") ?? null;
  const charms = flaskEntries.filter((entry) => flaskKind(entry.item) === "charm");
  put("lifeFlask", life);
  put("manaFlask", mana);
  const charmCells: DollCell[] = ["charm1", "charm2", "charm3"];
  charms.slice(0, 3).forEach((entry, index) => {
    const cell = charmCells[index];
    if (cell !== undefined) doll.set(cell, { cell, ...entry });
  });
  return doll;
}
