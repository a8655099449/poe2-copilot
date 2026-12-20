import type {
  GearSlot,
  OfficialPanel,
  OfficialSkillDps,
  SkillGroup,
  SpiritSummary,
  TreeSummary,
} from "@poe2-copilot/contracts";
import { CoreError } from "../../errors.js";
import { isNonOffensiveMainSkill } from "../../service/wegame-pob-xml.js";
import { parseGear } from "./parse-gear.js";
import { parsePanel } from "./parse-panel.js";
import { parseSkills, parseSkillsDps } from "./parse-skills.js";
import { parseTree } from "./parse-tree.js";
import { asArray, asRecord, readInt, readString } from "./raw-fields.js";

export const WEGAME_SNAPSHOT_SCHEMA = "wegame_poe2_profile_snapshot_v1";

export interface ParsedWeGameBuild {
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
  officialPanel: OfficialPanel;
}

function parseSnapshotJson(json: string): Record<string, unknown> {
  let decoded: unknown;
  try {
    decoded = JSON.parse(json);
  } catch (error) {
    throw new CoreError(
      "POB_PARSE_FAILED",
      `WeGame 快照不是合法 JSON：${error instanceof Error ? error.message : "未知错误"}`,
    );
  }
  const snapshot = asRecord(decoded);
  if (snapshot === null)
    throw new CoreError("POB_PARSE_FAILED", "WeGame 快照根节点必须是 JSON 对象");
  const schema = readString(snapshot, "schema");
  if (schema !== WEGAME_SNAPSHOT_SCHEMA) {
    throw new CoreError(
      "POB_PARSE_FAILED",
      `WeGame 快照 schema 不符（期望 ${WEGAME_SNAPSHOT_SCHEMA}，收到 ${schema ?? "缺失"}）；请用 scripts/wegame-bookmarklet.js 重新导出`,
    );
  }
  return snapshot;
}

function pickMainSkill(
  skillsDps: readonly OfficialSkillDps[],
  groups: readonly SkillGroup[],
): string | null {
  const isBasicOrNonOffensiveId = (id: string) =>
    id.startsWith("player_melee_") ||
    id === "maligaros_perfection" ||
    id === "remnants_of_kalguur" ||
    id === "wind_dancer" ||
    id === "blasphemy" ||
    id === "ravenous_swarm" ||
    id === "eclipse" ||
    id === "verisium_manifestations";
  const ranked = [...skillsDps].sort((a, b) => b.dps - a.dps);
  const preferred = ranked.find(
    (entry) =>
      entry.skillName !== null &&
      entry.dps > 0 &&
      !isBasicOrNonOffensiveId(entry.skillId) &&
      !isNonOffensiveMainSkill(entry.skillName),
  );
  if (preferred?.skillName) return preferred.skillName;
  const enabled = groups.filter((group) => group.enabled && group.mainSkill !== null);
  const bestOffensive = enabled
    .filter(
      (group) => group.source !== "AscendancySkills" && !isNonOffensiveMainSkill(group.mainSkill),
    )
    .reduce<SkillGroup | null>((acc, group) => {
      if (!acc) return group;
      const gScore = group.gems.length;
      const aScore = acc.gems.length;
      return gScore > aScore ? group : acc;
    }, null);
  if (bestOffensive?.mainSkill) return bestOffensive.mainSkill;
  const matched = ranked.find(
    (entry) =>
      entry.skillName !== null && entry.dps > 0 && !entry.skillId.startsWith("player_melee_"),
  );
  if (matched?.skillName) return matched.skillName;
  const best = enabled.reduce<SkillGroup | null>((acc, group) => {
    if (!acc) return group;
    const gScore = (group.source === "AscendancySkills" ? 0 : 1) * 100 + group.gems.length;
    const aScore = (acc.source === "AscendancySkills" ? 0 : 1) * 100 + acc.gems.length;
    return gScore > aScore ? group : acc;
  }, null);
  return best?.mainSkill ?? groups[0]?.mainSkill ?? null;
}

export function parseWeGameSnapshot(json: string): ParsedWeGameBuild {
  const snapshot = parseSnapshotJson(json);
  const role = asRecord(asRecord(snapshot.roleInfo)?.role);
  const characterName = readString(role, "name");
  if (characterName === null && asRecord(snapshot.equipments) === null) {
    throw new CoreError(
      "POB_PARSE_FAILED",
      "WeGame 快照缺少 roleInfo.role 与 equipments，无法识别角色",
    );
  }
  const { groups, knownNames } = parseSkills(snapshot.skills);
  const skillsDps = parseSkillsDps(snapshot.skillsDps, knownNames);
  const { tree, specialisationCount } = parseTree(snapshot);
  const gear = asArray(asRecord(snapshot.equipments)?.equipments)
    .map(parseGear)
    .filter((slot): slot is GearSlot => slot !== null);
  const officialPanel = parsePanel(snapshot.panelAttr, skillsDps);

  const config: Record<string, string> = {
    snapshotSchema: WEGAME_SNAPSHOT_SCHEMA,
    specialisationCount: String(specialisationCount),
  };
  const capturedAt = readString(snapshot, "capturedAt");
  if (capturedAt !== null) config.capturedAt = capturedAt;
  const phrase = readString(role, "phrase");
  if (phrase !== null) config.progressPhrase = phrase;
  const leagueNames = new Set(
    asArray(asRecord(snapshot.skills)?.skills)
      .map((skill) => readString(asRecord(skill), "league"))
      .filter((league) => league !== null),
  );
  const [league] = leagueNames;
  if (leagueNames.size === 1 && league !== undefined) config.league = league;

  return {
    characterName,
    className: readString(role, "class_name"),
    ascendancy: null,
    level: readInt(role, "level"),
    mainSkill: pickMainSkill(skillsDps, groups),
    gear,
    skills: groups,
    tree,
    spirit: {
      used: null,
      max: officialPanel.spirit === null ? null : Math.trunc(officialPanel.spirit),
    },
    config,
    officialPanel,
  };
}
