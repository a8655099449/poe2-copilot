import type { TreeJewel, TreeSummary } from "@poe2-copilot/contracts";
import { asArray, asRecord, readString } from "./raw-fields.js";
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
    jewels.push({ socketName, jewelName, mods });
  }
  return jewels;
}

export function parseTree(snapshot: Record<string, unknown>): {
  tree: TreeSummary;
  specialisationCount: number;
} {
  const treeNode = asRecord(asRecord(snapshot.talentTree)?.talent_tree);
  const hashes = asArray(treeNode?.hashes).filter((value) => typeof value === "number");
  const jewelRaw = asRecord(snapshot.jewels)?.jewel_data ?? treeNode?.jewel_data;
  const jewels = parseJewelData(jewelRaw);
  const specialisations = asRecord(treeNode?.specialisations);
  return {
    tree: {
      allocatedNodeCount: hashes.length,
      keystoneCount: null,
      masteryEffectCount: null,
      jewelCount: jewels.length,
      ...(jewels.length > 0 ? { jewels } : {}),
    },
    specialisationCount: specialisations === null ? 0 : Object.keys(specialisations).length,
  };
}
