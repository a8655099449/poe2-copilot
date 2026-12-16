import type {
  GearProperty,
  GearRequirement,
  GearSlot,
  ItemRarity,
  OfficialPanel,
  OfficialSkillDps,
  SkillGem,
  SkillGroup,
  SpiritSummary,
  TreeJewel,
  TreeSummary,
  WeaponSet,
} from "@poe2-copilot/contracts";
import { XMLParser } from "fast-xml-parser";
import { PobParseError } from "../../errors.js";
import { loadPobBases } from "../../service/wegame-dict.js";
import { looksLikeModLine } from "../../util/text.js";

export interface ParsedPobBuild {
  characterName: string | null;
  className: string | null;
  ascendancy: string | null;
  level: number | null;
  mainSkill: string | null;
  gear: GearSlot[];
  activeWeaponSet: WeaponSet;
  skills: SkillGroup[];
  tree: TreeSummary;
  spirit: SpiritSummary;
  config: Record<string, string>;
  officialPanel?: OfficialPanel;
}

type XmlNode = Record<string, unknown>;

function asNode(value: unknown): XmlNode | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as XmlNode;
}

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function attr(node: XmlNode | null, name: string): string | null {
  if (node === null) return null;
  const value = node[`@_${name}`];
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

function intAttr(node: XmlNode | null, name: string): number | null {
  const raw = attr(node, name);
  if (raw === null) return null;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) ? value : null;
}

function nodeText(node: XmlNode | null): string {
  if (node === null) return "";
  const value = node["#text"];
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return "";
}

const RARITY_MAP: Readonly<Record<string, ItemRarity>> = {
  normal: "normal",
  magic: "magic",
  rare: "rare",
  unique: "unique",
  gem: "gem",
  currency: "currency",
  divination: "unknown",
};

const POB_PROPERTY =
  /^(物品等级|Quality|Sockets|Level|LevelReq|Requires|需求|质量|插槽|等级|品质|Armour|Evasion|Energy Shield|Ward|Spirit|Physical Damage|Elemental Damage|Chaos Damage|Critical Hit Chance|Attacks per Second|Weapon Range|Reload Time|Block Chance|Charm Slots|Limited to)\s*[:：]/i;

const POB_META =
  /^(Unique ID|Implicits?|Explicit Mods|Enchant Mods|Rune Mods|Prefix|Suffix|(?:Has|Selected) (?:Alt )?Variant(?: Two| Three| Four| Five)?|Allow Duplicate Variants|Variant|Crafted|League|Radius|Item Level|Stack Size|Class|Item Class|Catalyst)\s*[:：]/i;

const POB_DISPLAY_PROPERTY_MAP: Readonly<Record<string, string>> = {
  quality: "品质",
  品质: "品质",
  质量: "品质",
  spirit: "精魂",
  armour: "护甲",
  evasion: "闪避值",
  "energy shield": "能量护盾",
  ward: "符文结界",
  "block chance": "格挡率",
  "physical damage": "物理伤害",
  "elemental damage": "元素伤害",
  "chaos damage": "混沌伤害",
  "critical hit chance": "暴击率",
  "attacks per second": "每秒攻击次数",
  "charm slots": "咒符栏位",
};

const GRANTS_SKILL_RE = /^(?:Grants Skill|赋予技能|获得技能)\s*[:：]\s*(.+)$/i;

export const POB_RING_REFLECTION_MOD_RE =
  /^[ \t]*(?:Reflects opposite Ring|映射另一枚戒指)[ \t]*$/im;

const POB_TEXT_MOD_RE =
  /^(?:Legacy of |Used when |Grants? |(?:You (?:are )?)?Immune to |Cannot be )/i;
const CHARM_SLOT_RE = /^Charm(?: \d+)?$/i;

function addPobCharmProperties(baseType: string | null, name: string, properties: GearProperty[]) {
  const bases = loadPobBases();
  const base =
    baseType ?? Object.keys(bases).find((key) => bases[key]?.charm && name.includes(key));
  const charm = base ? bases[base]?.charm : undefined;
  if (!charm) return;
  properties.push(
    { name: "基础持续时间", values: [String(charm.duration)] },
    { name: "基础充能消耗", values: [String(charm.chargesUsed)] },
    { name: "基础充能上限", values: [String(charm.chargesMax)] },
  );
  if (charm.buff) properties.push({ name: "基础效果", values: [charm.buff] });
}

function pushRequirement(requirements: GearRequirement[], name: string, value: string): void {
  const existing = requirements.find((entry) => entry.name === name);
  if (existing !== undefined) {
    existing.value = value;
    return;
  }
  requirements.push({ name, value });
}

function parsePobPropertyLine(
  line: string,
  properties: GearProperty[],
  requirements: GearRequirement[],
): boolean {
  const colonMatch = /^([^:：]+)\s*[:：]\s*(.+)$/.exec(line);
  if (colonMatch?.[1] === undefined || colonMatch[2] === undefined) return false;
  const rawKey = colonMatch[1].trim();
  const keyLower = rawKey.toLowerCase();
  const rawVal = colonMatch[2].trim();

  if (keyLower === "levelreq") {
    const lvl = Number.parseInt(rawVal, 10);
    if (Number.isFinite(lvl) && lvl > 0) {
      pushRequirement(requirements, "等级", String(lvl));
    }
    return true;
  }

  if (keyLower === "requires" || rawKey === "需求") {
    const levelMatch = /(?:Level|等级)\s*[:：]?\s*(\d+)/i.exec(rawVal);
    if (levelMatch?.[1] !== undefined && Number.parseInt(levelMatch[1], 10) > 0) {
      pushRequirement(requirements, "等级", levelMatch[1]);
    }
    const statPairs: ReadonlyArray<readonly [RegExp, string]> = [
      [/(\d+)\s*(?:Str|Strength|力量)|力量\s*[:：]?\s*(\d+)/i, "力量"],
      [/(\d+)\s*(?:Dex|Dexterity|敏捷)|敏捷\s*[:：]?\s*(\d+)/i, "敏捷"],
      [/(\d+)\s*(?:Int|Intelligence|智慧)|智慧\s*[:：]?\s*(\d+)/i, "智慧"],
    ];
    for (const [pattern, label] of statPairs) {
      const m = pattern.exec(rawVal);
      const val = m?.[1] ?? m?.[2];
      if (val !== undefined && Number.parseInt(val, 10) > 0) {
        pushRequirement(requirements, label, val);
      }
    }
    return true;
  }

  const cnLabel = POB_DISPLAY_PROPERTY_MAP[keyLower];
  if (cnLabel !== undefined && rawVal.length > 0) {
    let displayVal = rawVal;
    if (cnLabel === "品质") {
      const normalized = rawVal.replace(/%/g, "").replace(/^\+/, "");
      displayVal = `+${normalized}%`;
    }
    const existing = properties.find((entry) => entry.name === cnLabel);
    if (existing !== undefined) {
      existing.values = [displayVal];
    } else {
      properties.push({ name: cnLabel, values: [displayVal] });
    }
    return true;
  }
  return false;
}

function cleanPobModTags(line: string): string {
  return line.replace(/\{[^}]*\}/g, "").trim();
}

export function parsePobItemText(text: string, slot: string): GearSlot {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^-{4,}$/.test(line));

  let rarity: ItemRarity = "unknown";
  let name = "";
  let baseType: string | null = null;
  let itemLevel: number | null = null;
  let corrupted = false;
  let implicitRemaining = 0;
  const properties: GearProperty[] = [];
  const requirements: GearRequirement[] = [];
  const implicitMods: string[] = [];
  const enchantMods: string[] = [];
  const runeMods: string[] = [];
  const explicitMods: string[] = [];
  const mods: string[] = [];
  let headerStage = 0;

  for (const line of lines) {
    const rarityMatch = /^Rarity:\s*([A-Za-z]+)/i.exec(line);
    if (rarityMatch?.[1] !== undefined) {
      rarity = RARITY_MAP[rarityMatch[1].toLowerCase()] ?? "unknown";
      headerStage = 1;
      continue;
    }
    if (headerStage === 1) {
      name = line;
      // PoB2 XML 中普通/魔法装备（含魔法药剂）只有一行名称，没有单独第二行基底名
      headerStage = rarity === "normal" || rarity === "magic" ? 3 : 2;
      continue;
    }
    if (headerStage === 2) {
      if (
        !POB_META.test(line) &&
        !POB_PROPERTY.test(line) &&
        !/^(?:已腐化|Corrupted)$/i.test(line)
      ) {
        baseType = line;
        headerStage = 3;
        continue;
      }
      headerStage = 3;
    }
    if (/^(已腐化|Corrupted)$/i.test(line)) {
      corrupted = true;
      continue;
    }
    const levelMatch = /^(?:物品等级|Item Level)\s*[:：]\s*(\d+)/i.exec(line);
    if (levelMatch?.[1] !== undefined) {
      itemLevel = Number.parseInt(levelMatch[1], 10);
      continue;
    }
    const implicitsMatch = /^Implicits\s*[:：]\s*(\d+)/i.exec(line);
    if (implicitsMatch?.[1] !== undefined) {
      implicitRemaining = Number.parseInt(implicitsMatch[1], 10);
      continue;
    }
    if (POB_PROPERTY.test(line)) {
      parsePobPropertyLine(line, properties, requirements);
      continue;
    }
    if (POB_META.test(line)) continue;

    const hasRuneTag = /\{rune\}/i.test(line);
    const hasEnchantTag = /\{enchant\}/i.test(line);
    const cleaned = cleanPobModTags(line);
    if (cleaned.length === 0) continue;
    const isGrantSkill = GRANTS_SKILL_RE.test(cleaned);
    if (
      implicitRemaining === 0 &&
      !isGrantSkill &&
      !hasRuneTag &&
      !hasEnchantTag &&
      !POB_RING_REFLECTION_MOD_RE.test(cleaned) &&
      !POB_TEXT_MOD_RE.test(cleaned) &&
      !looksLikeModLine(cleaned)
    ) {
      continue;
    }

    if (implicitRemaining > 0) {
      implicitRemaining -= 1;
      if (hasRuneTag) {
        runeMods.push(cleaned);
      } else if (hasEnchantTag) {
        enchantMods.push(cleaned);
      } else {
        implicitMods.push(cleaned);
      }
    } else if (hasRuneTag) {
      runeMods.push(cleaned);
    } else if (hasEnchantTag) {
      enchantMods.push(cleaned);
    } else {
      explicitMods.push(cleaned);
    }
    mods.push(cleaned);
  }

  if (CHARM_SLOT_RE.test(slot)) addPobCharmProperties(baseType, name, properties);

  return {
    slot,
    rawText: text,
    name: name.length > 0 ? name : slot,
    baseType,
    rarity,
    itemLevel,
    corrupted,
    mods,
    ...(properties.length > 0 ? { properties } : {}),
    ...(requirements.length > 0 ? { requirements } : {}),
    ...(implicitMods.length > 0 ? { implicitMods } : {}),
    ...(enchantMods.length > 0 ? { enchantMods } : {}),
    ...(explicitMods.length > 0 ? { explicitMods } : {}),
    ...(runeMods.length > 0 ? { runeMods } : {}),
  };
}

/** 补齐旧版存档漏掉的腰带和护符词缀，保留图标和导入来源的其他信息。 */
export function refreshPobGearDisplay(gear: GearSlot[]): GearSlot[] {
  return gear.map((item) => {
    if (
      (item.slot !== "Belt" && !CHARM_SLOT_RE.test(item.slot)) ||
      !item.rawText ||
      !/^\s*Rarity:/i.test(item.rawText)
    )
      return item;
    const { mods, implicitMods, explicitMods, enchantMods, runeMods, properties } =
      parsePobItemText(item.rawText, item.slot);
    const known = new Set((item.properties ?? []).map((property) => property.name));
    const missing = (properties ?? []).filter((property) => !known.has(property.name));
    const previous = item.mods ?? [...(item.implicitMods ?? []), ...(item.explicitMods ?? [])];
    const modsChanged = mods?.some((mod, index) => mod !== previous[index]);
    return {
      ...item,
      ...(modsChanged ? { mods, implicitMods, explicitMods, enchantMods, runeMods } : {}),
      ...(missing.length > 0 ? { properties: [...(item.properties ?? []), ...missing] } : {}),
    };
  });
}

function parseGems(skillNode: XmlNode): SkillGem[] {
  const direct = asArray(skillNode.Gem);
  const nested = asArray(asNode(skillNode.Gems)?.Gem);
  const gems: SkillGem[] = [];
  for (const candidate of [...direct, ...nested]) {
    const node = asNode(candidate);
    if (node === null) continue;
    const name = attr(node, "nameSpec") ?? attr(node, "name");
    if (name === null || name.length === 0) continue;
    const gemId = attr(node, "gemId") ?? "";
    gems.push({
      name,
      ...(gemId ? { gemId } : {}),
      level: intAttr(node, "level"),
      quality: intAttr(node, "quality"),
      support: attr(node, "support") === "true" || gemId.includes("/Support"),
      enabled: attr(node, "enabled") !== "false",
      ...(attr(node, "corrupted") === "true" ? { corrupted: true } : {}),
    });
  }
  return gems;
}

/** activeXxx 优先按子节点 @_id 精确匹配，匹配不到再回退到 1-based 数组下标。 */
function pickActive(nodes: readonly unknown[], activeId: number | null): XmlNode | null {
  const candidates = nodes.map(asNode).filter((node): node is XmlNode => node !== null);
  if (activeId !== null) {
    const byId = candidates.find((node) => attr(node, "id") === String(activeId));
    if (byId !== undefined) return byId;
    const byIndex = candidates[activeId - 1];
    if (byIndex !== undefined) return byIndex;
  }
  return candidates[0] ?? null;
}

function parseSkills(root: XmlNode): SkillGroup[] {
  const skillsNode = asNode(root.Skills);
  if (skillsNode === null) return [];
  const activeId = intAttr(skillsNode, "activeSkillSet");
  const set = pickActive(asArray(skillsNode.SkillSet), activeId);
  const candidates = set ? asArray(set.Skill) : asArray(skillsNode.Skill);

  const groups: SkillGroup[] = [];
  for (const [index, candidate] of candidates.entries()) {
    const node = asNode(candidate);
    if (node === null) continue;
    const gems = parseGems(node);
    if (gems.length === 0) continue;
    const enabled = (attr(node, "enabled") ?? attr(node, "active")) !== "false";
    const activeGems = gems.filter((gem) => gem.enabled && !gem.support);
    const activeIndex = (intAttr(node, "mainActiveSkill") ?? 1) - 1;
    const mainGem = activeGems[activeIndex] ?? activeGems[0];
    const source = attr(node, "source");
    const slot = attr(node, "slot");
    groups.push({
      label: attr(node, "label") ?? attr(node, "name"),
      enabled,
      mainSkill: mainGem?.name ?? null,
      gems,
      pobIndex: index + 1,
      ...(source ? { source } : {}),
      ...(slot ? { slot } : {}),
    });
  }
  const main = pickMainGroup(root, groups);
  if (main) main.isMain = true;
  return groups;
}

const RARITY_INT_MAP: Readonly<Record<ItemRarity, number>> = {
  normal: 0,
  magic: 1,
  rare: 2,
  unique: 3,
  gem: 0,
  currency: 0,
  waystone: 0,
  unknown: 0,
};

function parseJewels(spec: XmlNode, itemTextById: ReadonlyMap<string, string>): TreeJewel[] {
  const socketsNode = asNode(spec.Sockets);
  if (socketsNode === null) return [];
  const jewels: TreeJewel[] = [];
  for (const candidate of asArray(socketsNode.Socket)) {
    const sock = asNode(candidate);
    if (sock === null) continue;
    const nodeId = attr(sock, "nodeId");
    const itemId = attr(sock, "itemId");
    if (nodeId === null || itemId === null || itemId === "0") continue;
    const text = itemTextById.get(itemId);
    if (text === undefined) continue;
    const parsed = parsePobItemText(text, `插槽 ${nodeId}`);
    const jewelName = parsed.name.length > 0 ? parsed.name : (parsed.baseType ?? "未知珠宝");
    jewels.push({
      socketName: `插槽 ${nodeId}`,
      jewelName,
      item: parsed,
      mods: parsed.mods ?? [],
      rarity: RARITY_INT_MAP[parsed.rarity] ?? 0,
    });
  }
  return jewels;
}

function parseNodeIdList(raw: string | null): number[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((token) => Number.parseInt(token.trim(), 10))
    .filter((id) => Number.isFinite(id) && id > 0);
}

function parseTree(root: XmlNode, itemTextById: ReadonlyMap<string, string>): TreeSummary {
  const treeNode = asNode(root.Tree);
  const spec = pickActive(asArray(treeNode?.Spec), intAttr(treeNode, "activeSpec"));
  if (spec === null) {
    return { allocatedNodeCount: null, keystoneCount: null, masteryEffectCount: null };
  }
  const hashes = parseNodeIdList(attr(spec, "nodes"));
  const weaponSet1Hashes = parseNodeIdList(attr(asNode(spec.WeaponSet1), "nodes"));
  const weaponSet2Hashes = parseNodeIdList(attr(asNode(spec.WeaponSet2), "nodes"));
  const specialisationCount = Math.max(weaponSet1Hashes.length, weaponSet2Hashes.length);
  const jewels = parseJewels(spec, itemTextById);
  return {
    allocatedNodeCount: hashes.length,
    keystoneCount: null,
    masteryEffectCount: null,
    ...(hashes.length > 0 ? { hashes } : {}),
    ...(weaponSet1Hashes.length > 0 ? { weaponSet1Hashes } : {}),
    ...(weaponSet2Hashes.length > 0 ? { weaponSet2Hashes } : {}),
    ...(specialisationCount > 0 ? { specialisationCount } : {}),
    ...(jewels.length > 0 ? { jewelCount: jewels.length, jewels } : {}),
  };
}

/** 真实 PoB2 XML 中 <Item> 直接挂在 <Items> 下；旧版样本则内嵌在 <ItemSet> 中，两者合并。 */
function collectItemTexts(itemsNode: XmlNode, itemSet: XmlNode | null): Map<string, string> {
  const itemTextById = new Map<string, string>();
  for (const candidates of [asArray(itemSet?.Item), asArray(itemsNode.Item)]) {
    for (const candidate of candidates) {
      const node = asNode(candidate);
      const id = attr(node, "id");
      if (node === null || id === null) continue;
      const text = nodeText(node);
      if (text.length > 0) itemTextById.set(id, text);
    }
  }
  return itemTextById;
}

function parseItemsWithTexts(root: XmlNode): {
  gear: GearSlot[];
  itemTextById: Map<string, string>;
  activeWeaponSet: WeaponSet;
} {
  const itemsNode = asNode(root.Items);
  if (itemsNode === null) return { gear: [], itemTextById: new Map(), activeWeaponSet: 1 };
  const itemSets = asArray(itemsNode.ItemSet)
    .map(asNode)
    .filter((node) => node !== null);
  const activeId = intAttr(itemsNode, "activeItemSet") ?? 1;
  const itemSet = itemSets.find((node) => intAttr(node, "id") === activeId) ?? itemSets[0] ?? null;
  const activeWeaponSet = attr(itemSet ?? itemsNode, "useSecondWeaponSet") === "true" ? 2 : 1;

  const itemTextById = collectItemTexts(itemsNode, itemSet);

  const gear: GearSlot[] = [];
  for (const candidate of asArray((itemSet ?? itemsNode).Slot)) {
    const slot = asNode(candidate);
    if (slot === null) continue;
    const slotName = attr(slot, "name");
    const itemId = attr(slot, "itemId");
    if (slotName === null || itemId === null) continue;
    const text = itemTextById.get(itemId);
    if (text === undefined) continue;
    gear.push(parsePobItemText(text, slotName));
  }
  return { gear, itemTextById, activeWeaponSet };
}

function parseConfig(root: XmlNode): Record<string, string> {
  const configNode = asNode(root.Config);
  const activeId = intAttr(configNode, "activeConfigSet") ?? 1;
  const activeSet = pickActive(asArray(configNode?.ConfigSet), activeId);
  const inputs = asArray((activeSet ?? configNode)?.Input);
  const config: [string, string][] = [];
  for (const candidate of inputs) {
    const node = asNode(candidate);
    if (node === null) continue;
    const name = attr(node, "name");
    if (name === null) continue;
    const value = attr(node, "string") ?? attr(node, "number") ?? attr(node, "boolean");
    if (value !== null) config.push([name, value]);
  }
  return Object.fromEntries(config);
}

// PoB2 saves the selected text for multiple-choice rewards, but only a flag for fixed rewards.
// Fixed values follow vendor/pob2/src/Data/QuestRewards.lua.
const FIXED_QUEST_REWARDS: ReadonlyMap<string, string> = new Map([
  ["questAct 1ClearfellBeira", "+10% to Cold Resistance"],
  ["questAct 1FreythornKing In The Mists", "+30 to Spirit"],
  ["questAct 1Ogham ManorCandlemass", "+20 to maximum Life"],
  ["questAct 2Spires of DesharSisters of Garukhan Shrine", "+10% to Lightning Resistance"],
  ["questAct 3Azak BogIgnagduk", "+30 to Spirit"],
  ["questAct 3Jiquani's MachinariumBlackjaw", "+10% to Fire Resistance"],
  ["questAct 4Eye of HinekoraSilent Hall", "5% increased Maximum Mana"],
  ["questInterlude 2Khari CrossingMolten Shrine", "5% increased maximum Life"],
  ["questInterlude 3Kriar VillageLythara", "+40 to Spirit"],
]);

function parseQuestStats(config: Record<string, string>): string[] {
  const stats: string[] = [];
  for (const [name, value] of Object.entries(config)) {
    if (!/^quest(?:Act|Interlude) \d/.test(name) || /^(?:false|none)?$/i.test(value)) continue;
    if (value === "true") {
      const stat = FIXED_QUEST_REWARDS.get(name);
      if (stat !== undefined) stats.push(stat);
      continue;
    }
    for (const line of value.replace(/&#(?:10|13|x0?[ad]);/gi, "\n").split(/[\r\n]+/)) {
      const stat = line.replace(/&#(?:9|x0?9);/gi, "\t").trim();
      if (stat) stats.push(stat);
    }
  }
  return stats;
}

function parseXml(xml: string): XmlNode {
  if (!xml.includes("<PathOfBuilding")) {
    throw new PobParseError("XML 缺少 PathOfBuilding 根节点，请确认是 PoE 2 版本的 PoB 存档");
  }
  let parsed: unknown;
  try {
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: "@_",
      trimValues: true,
      parseTagValue: false,
      parseAttributeValue: false,
      allowBooleanAttributes: true,
    });
    parsed = parser.parse(xml);
  } catch (error) {
    throw new PobParseError(`XML 解析失败：${error instanceof Error ? error.message : "未知错误"}`);
  }
  const doc = asNode(parsed);
  const root = asNode(doc?.PathOfBuilding) ?? asNode(doc?.PathOfBuilding2);
  if (root === null) {
    throw new PobParseError("未找到 PathOfBuilding / PathOfBuilding2 根节点");
  }
  return root;
}

function pickMainGroup(root: XmlNode, groups: readonly SkillGroup[]): SkillGroup | undefined {
  const preferred = intAttr(asNode(root.Build), "mainSocketGroup");
  const eligible = groups.filter((group) => group.enabled && group.mainSkill !== null);
  return eligible.find((group) => group.pobIndex === preferred) ?? eligible[0];
}

function parsePlayerStats(
  buildNode: XmlNode,
  mainSkill: string | null,
): { officialPanel?: OfficialPanel; spirit: SpiritSummary } {
  const stats = new Map<string, number>();
  for (const candidate of asArray(buildNode.PlayerStat)) {
    const node = asNode(candidate);
    const key = attr(node, "stat");
    const rawVal = attr(node, "value");
    if (key === null || rawVal === null) continue;
    const num = Number.parseFloat(rawVal);
    if (Number.isFinite(num)) stats.set(key, num);
  }
  const intStat = (key: string): number | null => {
    const v = stats.get(key);
    return v !== undefined ? Math.round(v) : null;
  };
  const spiritMax = intStat("Spirit");
  const spiritUnreserved = intStat("SpiritUnreserved");
  const spiritUsed =
    spiritMax !== null && spiritUnreserved !== null
      ? Math.max(0, spiritMax - spiritUnreserved)
      : null;
  const spirit: SpiritSummary = { used: spiritUsed, max: spiritMax };
  if (stats.size === 0) return { spirit };

  const moveMod = stats.get("EffectiveMovementSpeedMod");
  const movementSpeed = moveMod !== undefined ? Math.round(moveMod * 1000) / 10 : null;
  const dpsRaw = stats.get("CombinedDPS") ?? stats.get("TotalDPS") ?? stats.get("FullDPS");
  const skillsDps: OfficialSkillDps[] =
    dpsRaw !== undefined && dpsRaw > 0
      ? [
          {
            skillId: mainSkill ?? "main_skill",
            skillName: mainSkill,
            dps: Math.round(dpsRaw),
          },
        ]
      : [];

  return {
    spirit,
    officialPanel: {
      life: intStat("Life"),
      energyShield: intStat("EnergyShield"),
      mana: intStat("Mana"),
      spirit: spiritMax,
      armour: intStat("Armour"),
      physicalDamageReduction: intStat("PhysicalDamageReduction"),
      evasionRating: intStat("Evasion"),
      evasionChance: intStat("EvadeChance"),
      blockChance: intStat("EffectiveBlockChance"),
      fireResist: intStat("FireResist"),
      coldResist: intStat("ColdResist"),
      lightningResist: intStat("LightningResist"),
      chaosResist: intStat("ChaosResist"),
      movementSpeed,
      strength: intStat("Str"),
      dexterity: intStat("Dex"),
      intelligence: intStat("Int"),
      maxPowerCharges: intStat("PowerChargesMax"),
      maxFrenzyCharges: intStat("FrenzyChargesMax"),
      maxEnduranceCharges: intStat("EnduranceChargesMax"),
      skillsDps,
    },
  };
}

/** 解析 PoB2 XML 字符串为结构化构筑数据（不含 buildId 等仓储元信息）。 */
export function parsePobXml(xml: string): ParsedPobBuild {
  const root = parseXml(xml);
  const buildNode = asNode(root.Build);
  if (buildNode === null) {
    throw new PobParseError("XML 缺少 Build 节点，无法读取角色基础信息");
  }
  const skills = parseSkills(root);
  const { gear, itemTextById, activeWeaponSet } = parseItemsWithTexts(root);
  const mainSkill = skills.find((group) => group.isMain)?.mainSkill ?? null;
  const { officialPanel, spirit } = parsePlayerStats(buildNode, mainSkill);
  const config = parseConfig(root);
  return {
    characterName: attr(buildNode, "characterName")?.trim() || null,
    className: attr(buildNode, "className"),
    ascendancy: attr(buildNode, "ascendClassName"),
    level: intAttr(buildNode, "level"),
    mainSkill,
    gear,
    activeWeaponSet,
    skills,
    tree: { ...parseTree(root, itemTextById), questStats: parseQuestStats(config) },
    spirit,
    config,
    ...(officialPanel !== undefined ? { officialPanel } : {}),
  };
}
