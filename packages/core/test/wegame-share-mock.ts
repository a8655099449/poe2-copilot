import { readFileSync } from "node:fs";

const ENDPOINT_MAP: Readonly<Record<string, string>> = {
  GetRoleInfo: "roleInfo",
  GetPanelAttr: "panelAttr",
  GetEquipments: "equipments",
  GetTalentTree: "talentTree",
  GetJewels: "jewels",
  GetSkills: "skills",
  GetSkillsDps: "skillsDps",
};

export function createShareMockFetch(snapshotFilePath: string): {
  fetch: typeof fetch;
  calls: string[];
} {
  const snapshot = JSON.parse(readFileSync(snapshotFilePath, "utf8")) as Record<string, unknown>;
  const calls: string[] = [];
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    const endpoint = url.split("/").at(-1) ?? "";
    const key = ENDPOINT_MAP[endpoint];
    if (key === undefined) {
      return new Response("not found", { status: 404 });
    }
    const payload = snapshot[key] ?? { result: { error_code: 0 } };
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  return { fetch: mockFetch, calls };
}
