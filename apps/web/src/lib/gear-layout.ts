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

interface IndexedItem {
  item: GearSlot;
  occurrence: number;
}

function withOccurrences(gear: GearSlot[], predicate: (item: GearSlot) => boolean): IndexedItem[] {
  return gear
    .map((item, index) => ({
      item,
      occurrence: gear.slice(0, index).filter((entry) => entry.slot === item.slot).length,
    }))
    .filter((entry) => predicate(entry.item));
}

function firstWhere(gear: GearSlot[], predicate: (item: GearSlot) => boolean): IndexedItem | null {
  return withOccurrences(gear, predicate)[0] ?? null;
}

/**
 * WeGame item.x 语义：Flask 0=左药剂、1=右药剂、2~4=咒符位。
 * 左右药剂严格按 x 匹配（同槽位两瓶血药也不会丢）；缺 x 的旧数据按名称类型兜底。
 */
function assignFlasks(doll: Map<DollCell, DollItem>, flaskEntries: IndexedItem[]): void {
  const used = new Set<GearSlot>();
  const take = (entry: IndexedItem | null): IndexedItem | null => {
    if (entry !== null) used.add(entry.item);
    return entry;
  };
  const firstFree = (kind: FlaskKind | null): IndexedItem | null => {
    const entry = flaskEntries.find(
      (candidate) =>
        !used.has(candidate.item) && (kind === null || flaskKind(candidate.item) === kind),
    );
    return take(entry ?? null);
  };

  const byIndex = new Map<number, IndexedItem>();
  for (const entry of flaskEntries) {
    const index = entry.item.slotIndex;
    if (index === null || index === undefined) continue;
    if (index < 0 || index > 4 || byIndex.has(index)) continue;
    byIndex.set(index, entry);
  }

  const left = take(byIndex.get(0) ?? null) ?? firstFree("life");
  const right = take(byIndex.get(1) ?? null) ?? firstFree("mana");
  if (left !== null) doll.set("lifeFlask", { cell: "lifeFlask", ...left });
  if (right !== null) doll.set("manaFlask", { cell: "manaFlask", ...right });

  const charmCells: DollCell[] = ["charm1", "charm2", "charm3"];
  for (let index = 2; index <= 4; index += 1) {
    const entry = byIndex.get(index);
    if (entry === undefined || used.has(entry.item)) continue;
    take(entry);
    const cell = charmCells[index - 2];
    if (cell !== undefined) doll.set(cell, { cell, ...entry });
  }

  const freeCharmCells = charmCells.filter((cell) => !doll.has(cell));
  for (const entry of flaskEntries) {
    if (freeCharmCells.length === 0) break;
    if (used.has(entry.item) || flaskKind(entry.item) !== "charm") continue;
    const cell = freeCharmCells.shift();
    if (cell === undefined) break;
    const taken = take(entry);
    if (taken !== null) doll.set(cell, { cell, ...taken });
  }

  if (!doll.has("lifeFlask")) {
    const entry = firstFree(null);
    if (entry !== null) doll.set("lifeFlask", { cell: "lifeFlask", ...entry });
  }
  if (!doll.has("manaFlask")) {
    const entry = firstFree(null);
    if (entry !== null) doll.set("manaFlask", { cell: "manaFlask", ...entry });
  }
}

/** 将 WeGame / PoB2 的槽位列表映射到 WeGame「BD 构成」纸娃娃 15 格。 */
export function buildDoll(gear: GearSlot[], weaponSet: 1 | 2): Map<DollCell, DollItem> {
  const doll = new Map<DollCell, DollItem>();
  const put = (cell: DollCell, found: IndexedItem | null): void => {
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

  const ringEntries = withOccurrences(
    gear,
    (item) => item.slot === "Ring" || item.slot === "Ring2",
  );
  const ring1 = ringEntries.find((entry) => entry.item.slot === "Ring") ?? ringEntries[0];
  const ring2 =
    ringEntries.find((entry) => entry.item.slot === "Ring2" && entry !== ring1) ??
    ringEntries.find((entry) => entry !== ring1);
  if (ring1 !== undefined) doll.set("ring1", { cell: "ring1", ...ring1 });
  if (ring2 !== undefined && ring2 !== ring1) {
    doll.set("ring2", { cell: "ring2", ...ring2 });
  }

  assignFlasks(
    doll,
    withOccurrences(gear, (item) => item.slot.startsWith("Flask")),
  );
  return doll;
}
