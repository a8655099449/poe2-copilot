import { readFileSync } from "node:fs";

export interface ShareMockCall {
  url: string;
  body: Record<string, unknown>;
}

const SECTION_BY_ENDPOINT: Readonly<Record<string, string>> = {
  GetPanelAttr: "panelAttr",
  GetEquipments: "equipments",
  GetTalentTree: "talentTree",
  GetJewels: "jewels",
  GetSkills: "skills",
  GetSkillsDps: "skillsDps",
};

/** 用真实脱敏快照充当 WeGame 接口响应，供 CLI / MCP / core 单测 100% 离线运行。 */
export function createShareMockFetch(
  snapshotPath: string,
  overrides: Record<string, unknown> = {},
): { fetch: typeof fetch; calls: ShareMockCall[] } {
  const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8")) as Record<string, unknown>;
  const calls: ShareMockCall[] = [];
  const fetchImpl = (async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    calls.push({ url, body });
    const endpoint = url.split("/").at(-1) ?? "";
    if (endpoint in overrides) {
      return new Response(JSON.stringify(overrides[endpoint]), { status: 200 });
    }
    if (endpoint === "GetRoleInfo") {
      return new Response(JSON.stringify(snapshot.roleInfo), { status: 200 });
    }
    const sectionKey = SECTION_BY_ENDPOINT[endpoint];
    if (sectionKey === undefined) {
      return new Response("not found", { status: 404 });
    }
    return new Response(JSON.stringify(snapshot[sectionKey]), { status: 200 });
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
}
