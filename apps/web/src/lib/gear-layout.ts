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
  const text = `${item.slot} ${item.baseType ?? ""} ${item.name}`;
  if (text.includes("咒符") || /charm/i.test(text)) return "charm";
  if (text.includes("魔力") || /mana/i.test(text)) return "mana";
  if (text.includes("生命") || /life/i.test(text)) return "life";
  return "other";
}

interface IndexedItem {
  item: GearSlot;
  occurrence: number;
}

export function getOppositeRing(
  doll: ReadonlyMap<DollCell, DollItem>,
  cell: DollCell,
): GearSlot | null {
  if (cell === "ring1") return doll.get("ring2")?.item ?? null;
  if (cell === "ring2") return doll.get("ring1")?.item ?? null;
  return null;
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
  const put = (cell: DollCell, entry: IndexedItem | undefined) => {
    if (entry === undefined) return;
    used.add(entry.item);
    doll.set(cell, { cell, ...entry });
  };
  const firstFree = (kind?: FlaskKind): IndexedItem | undefined =>
    flaskEntries.find(
      (candidate) =>
        !used.has(candidate.item) && (kind === undefined || flaskKind(candidate.item) === kind),
    );

  const slots = [
    ["lifeFlask", "life"],
    ["manaFlask", "mana"],
    ["charm1", "charm"],
    ["charm2", "charm"],
    ["charm3", "charm"],
  ] as const;
  const byIndex = new Map<number, IndexedItem>();
  for (const entry of flaskEntries) {
    const named = /^(Flask|Charm) (\d+)$/.exec(entry.item.slot);
    const index = named
      ? Number(named[2]) - 1 + (named[1] === "Charm" ? 2 : 0)
      : entry.item.slotIndex;
    if (index === null || index === undefined) continue;
    if (index < 0 || index >= slots.length || byIndex.has(index)) continue;
    byIndex.set(index, entry);
  }

  for (const [index, [cell]] of slots.entries()) {
    put(cell, byIndex.get(index));
  }
  for (const [cell, kind] of slots) {
    if (!doll.has(cell)) put(cell, firstFree(kind));
  }
  if (!doll.has("lifeFlask")) put("lifeFlask", firstFree());
  if (!doll.has("manaFlask")) put("manaFlask", firstFree());
}

/** 将 WeGame / PoB2 的槽位列表映射到 WeGame「BD 构成」纸娃娃 15 格。 */
export function buildDoll(gear: GearSlot[], weaponSet: 1 | 2): Map<DollCell, DollItem> {
  const doll = new Map<DollCell, DollItem>();
  const put = (cell: DollCell, found: IndexedItem | null): void => {
    if (found !== null) doll.set(cell, { cell, ...found });
  };
  const weaponSlots = weaponSet === 1 ? ["Weapon", "Weapon 1"] : ["Weapon2", "Weapon 1 Swap"];
  const offhandSlots =
    weaponSet === 1 ? ["Offhand", "Shield", "Weapon 2"] : ["Offhand2", "Weapon 2 Swap"];

  put(
    "weapon",
    firstWhere(gear, (item) => weaponSlots.includes(item.slot)),
  );
  put(
    "offhand",
    firstWhere(gear, (item) => offhandSlots.includes(item.slot)),
  );
  put(
    "helm",
    firstWhere(gear, (item) => item.slot === "Helm" || item.slot === "Helmet"),
  );
  put(
    "body",
    firstWhere(gear, (item) => item.slot === "BodyArmour" || item.slot === "Body Armour"),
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
    (item) =>
      item.slot === "Ring" ||
      item.slot === "Ring 1" ||
      item.slot === "Ring2" ||
      item.slot === "Ring 2",
  );
  const ring1 = ringEntries.find(
    (entry) => entry.item.slot === "Ring" || entry.item.slot === "Ring 1",
  );
  const ring2 =
    ringEntries.find((entry) => entry.item.slot === "Ring2" || entry.item.slot === "Ring 2") ??
    ringEntries.find((entry) => entry !== ring1);
  if (ring1 !== undefined) doll.set("ring1", { cell: "ring1", ...ring1 });
  if (ring2 !== undefined && ring2 !== ring1) {
    doll.set("ring2", { cell: "ring2", ...ring2 });
  }

  assignFlasks(
    doll,
    withOccurrences(gear, (item) => item.slot.startsWith("Flask") || item.slot.startsWith("Charm")),
  );
  return doll;
}
