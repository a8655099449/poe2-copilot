import type {
  GearSlot,
  ItemRarity,
  OfficialPanel,
  OfficialSkillDps,
  SkillGem,
  SkillGroup,
  SpiritSummary,
  TreeJewel,
  TreeSummary,
} from "@poe2-copilot/contracts";
import { XMLParser } from "fast-xml-parser";
import { PobParseError } from "../../errors.js";
import { looksLikeModLine } from "../../util/text.js";

export interface ParsedPobBuild {
  characterName: string | null;
  className: string | null;
  ascendancy: string | null;
  level: number | null;
  mainSkill: string | null;
  gear: GearSlot[];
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
  /^(物品等级|Quality|Sockets|Level|LevelReq|Requires|需求|质量|插槽|等级|品质|Armour|Evasion|Energy Shield|Spirit|Physical Damage|Elemental Damage|Chaos Damage|Critical Hit Chance|Attacks per Second|Weapon Range|Reload Time|Block Chance|Charm Slots|Limited to)\s*[:：]/i;

const POB_META =
  /^(Unique ID|Implicits?|Explicit Mods|Enchant Mods|Rune Mods|Prefix|Suffix|Selected Variant|Variant|Crafted|League|Radius|Item Level|Stack Size|Class|Item Class|Catalyst)\s*[:：]/i;

function cleanPobModTags(line: string): string {
  return line.replace(/\{[^}]*\}/g, "").trim();
}

function parsePobItemText(text: string, slot: string): GearSlot {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^-{4,}$/.test(line));

  let rarity: ItemRarity = "unknown";
  let name = "";
  let baseType: string | null = null;
  let itemLevel: number | null = null;
  let corrupted = false;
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
    if (POB_PROPERTY.test(line) || POB_META.test(line)) continue;
    const cleaned = cleanPobModTags(line);
    if (cleaned.length > 0 && looksLikeModLine(cleaned)) mods.push(cleaned);
  }

  return {
    slot,
    name: name.length > 0 ? name : slot,
    baseType,
    rarity,
    itemLevel,
    corrupted,
    mods,
  };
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
      level: intAttr(node, "level"),
      quality: intAttr(node, "quality"),
      support: attr(node, "support") === "true" || gemId.includes("/Support"),
      enabled: attr(node, "enabled") !== "false",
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
  const candidates = [...asArray(set?.Skill), ...asArray(skillsNode.Skill)];

  const groups: SkillGroup[] = [];
  for (const candidate of candidates) {
    const node = asNode(candidate);
    if (node === null) continue;
    const gems = parseGems(node);
    if (gems.length === 0) continue;
    const enabled = attr(node, "enabled") !== "false";
    const mainGem = gems.find((gem) => gem.enabled && !gem.support);
    groups.push({
      label: attr(node, "label") ?? attr(node, "name"),
      enabled,
      mainSkill: mainGem?.name ?? null,
      gems,
    });
  }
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
      mods: parsed.mods ?? [],
      rarity: RARITY_INT_MAP[parsed.rarity] ?? 0,
    });
  }
  return jewels;
}

function parseTree(root: XmlNode, itemTextById: ReadonlyMap<string, string>): TreeSummary {
  const treeNode = asNode(root.Tree);
  const spec = pickActive(asArray(treeNode?.Spec), intAttr(treeNode, "activeSpec"));
  if (spec === null) {
    return { allocatedNodeCount: null, keystoneCount: null, masteryEffectCount: null };
  }
  const nodesRaw = attr(spec, "nodes") ?? "";
  const hashes = nodesRaw
    .split(",")
    .map((token) => Number.parseInt(token.trim(), 10))
    .filter((id) => Number.isFinite(id) && id > 0);
  const jewels = parseJewels(spec, itemTextById);
  return {
    allocatedNodeCount: hashes.length,
    keystoneCount: null,
    masteryEffectCount: null,
    ...(hashes.length > 0 ? { hashes } : {}),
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
} {
  const itemsNode = asNode(root.Items);
  if (itemsNode === null) return { gear: [], itemTextById: new Map() };
  const itemSet = pickActive(asArray(itemsNode.ItemSet), intAttr(itemsNode, "activeItemSet"));

  const itemTextById = collectItemTexts(itemsNode, itemSet);

  const gear: GearSlot[] = [];
  for (const candidate of asArray(itemSet?.Slot)) {
    const slot = asNode(candidate);
    if (slot === null) continue;
    const slotName = attr(slot, "name");
    const itemId = attr(slot, "itemId");
    if (slotName === null || itemId === null) continue;
    const text = itemTextById.get(itemId);
    if (text === undefined) continue;
    gear.push(parsePobItemText(text, slotName));
  }
  return { gear, itemTextById };
}

function parseConfig(root: XmlNode): Record<string, string> {
  const configNode = asNode(root.Config);
  const inputs = asArray(configNode?.Input);
  const config: Record<string, string> = {};
  for (const candidate of inputs) {
    const node = asNode(candidate);
    if (node === null) continue;
    const name = attr(node, "name");
    if (name === null) continue;
    const value = attr(node, "string") ?? attr(node, "number") ?? attr(node, "boolean");
    if (value !== null) config[name] = value;
  }
  return config;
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

function pickMainSkill(root: XmlNode, groups: readonly SkillGroup[]): string | null {
  const buildNode = asNode(root.Build);
  const preferred = intAttr(buildNode, "mainSocketGroup");
  if (preferred !== null) {
    const group = groups[preferred - 1];
    if (group !== undefined) return group.mainSkill ?? group.gems[0]?.name ?? null;
  }
  const firstEnabled = groups.find((group) => group.enabled);
  return firstEnabled?.mainSkill ?? firstEnabled?.gems[0]?.name ?? null;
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
  const { gear, itemTextById } = parseItemsWithTexts(root);
  const mainSkill = pickMainSkill(root, skills);
  const { officialPanel, spirit } = parsePlayerStats(buildNode, mainSkill);
  return {
    characterName: attr(buildNode, "characterName"),
    className: attr(buildNode, "className"),
    ascendancy: attr(buildNode, "ascendClassName"),
    level: intAttr(buildNode, "level"),
    mainSkill,
    gear,
    skills,
    tree: parseTree(root, itemTextById),
    spirit,
    config: parseConfig(root),
    ...(officialPanel !== undefined ? { officialPanel } : {}),
  };
}
