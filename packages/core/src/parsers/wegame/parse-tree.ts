import type { TreeJewel, TreeSkillOverride, TreeSummary } from "@poe2-copilot/contracts";
import { asArray, asRecord, readInt, readString } from "./raw-fields.js";
import { cleanModText } from "./richtext.js";

/** jewels.jewel_data 是二次序列化的 JSON 字符串（数组或 "0".."N" 对象两种形态），所有插槽/词缀在这里安全解析。 */
export function parseJewelData(raw: unknown): TreeJewel[] {
  if (typeof raw !== "string" || raw.trim().length === 0) return [];
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return [];
  }
  const record = asRecord(decoded);
  const sockets = Array.isArray(decoded)
    ? decoded
    : record === null
      ? []
      : Object.keys(record)
          .sort((a, b) => Number(a) - Number(b))
          .map((key) => record[key]);
  const jewels: TreeJewel[] = [];
  for (const candidate of sockets) {
    const socket = asRecord(candidate);
    const jewel = asRecord(socket?.jewel);
    const socketName = readString(socket, "socket_name");
    const jewelName = readString(jewel, "display_name") ?? readString(jewel, "name");
    if (socket === null || jewel === null || socketName === null || jewelName === null) continue;
    const mods: string[] = [];
    for (const description of asArray(jewel.mod_descriptions)) {
      for (const value of asArray(asRecord(description)?.values)) {
        const text = cleanModText(value);
        if (text !== null && !mods.includes(text)) mods.push(text);
      }
    }
    const icon = readString(jewel, "icon");
    const rarity = readInt(jewel, "rarity");
    jewels.push({
      socketName,
      jewelName,
      mods,
      ...(icon !== null ? { icon } : {}),
      ...(rarity !== null ? { rarity } : {}),
    });
  }
  return jewels;
}

/** skill_overrides 以节点 hash 为 key，记录被技能点改写的属性节点。 */
function parseSkillOverrides(raw: unknown): TreeSkillOverride[] {
  const record = asRecord(raw);
  if (record === null) return [];
  const overrides: TreeSkillOverride[] = [];
  for (const key of Object.keys(record)) {
    const nodeId = Number(key);
    if (!Number.isInteger(nodeId)) continue;
    const entry = asRecord(record[key]);
    if (entry === null) continue;
    const stats: string[] = [];
    for (const value of asArray(entry.stats)) {
      const text = cleanModText(value);
      if (text !== null && !stats.includes(text)) stats.push(text);
    }
    const name = readString(entry, "name");
    if (name === null && stats.length === 0) continue;
    overrides.push({ nodeId, name, stats });
  }
  return overrides.sort((a, b) => a.nodeId - b.nodeId);
}

function parseQuestStats(raw: unknown): string[] {
  const list: string[] = [];
  for (const value of asArray(raw)) {
    const text = cleanModText(value);
    if (text !== null && !list.includes(text)) list.push(text);
  }
  return list;
}

export function parseTree(snapshot: Record<string, unknown>): {
  tree: TreeSummary;
  specialisationCount: number;
} {
  const treeNode = asRecord(asRecord(snapshot.talentTree)?.talent_tree);
  const hashes = asArray(treeNode?.hashes).filter(
    (value): value is number => typeof value === "number",
  );
  const jewelRaw = asRecord(snapshot.jewels)?.jewel_data ?? treeNode?.jewel_data;
  const jewels = parseJewelData(jewelRaw);
  const skillOverrides = parseSkillOverrides(treeNode?.skill_overrides);
  const questStats = parseQuestStats(treeNode?.quest_stats);
  const specialisations = asRecord(treeNode?.specialisations);
  const specialisationCount = specialisations === null ? 0 : Object.keys(specialisations).length;
  return {
    tree: {
      allocatedNodeCount: hashes.length,
      keystoneCount: null,
      masteryEffectCount: null,
      hashes,
      jewelCount: jewels.length,
      ...(jewels.length > 0 ? { jewels } : {}),
      ...(skillOverrides.length > 0 ? { skillOverrides } : {}),
      ...(questStats.length > 0 ? { questStats } : {}),
      specialisationCount,
    },
    specialisationCount,
  };
}
