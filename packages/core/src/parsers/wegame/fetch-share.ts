import { CoreError } from "../../errors.js";
import { WEGAME_SNAPSHOT_SCHEMA } from "./parse-wegame.js";
import { asRecord, readInt, readString } from "./raw-fields.js";

/** 国服 WeGame 角色详情只读接口（匿名可访问，无需 Cookie / Token）。 */
export const WEGAME_PROFILE_API = "https://www.wegame.com.cn/api/v1/wegame.pallas.poe2.Profile";
const FROM_SRC = "poe2_helper";
const DEFAULT_TIMEOUT_MS = 15_000;

const DETAIL_ENDPOINTS = [
  ["panelAttr", "GetPanelAttr"],
  ["equipments", "GetEquipments"],
  ["talentTree", "GetTalentTree"],
  ["jewels", "GetJewels"],
  ["skills", "GetSkills"],
  ["skillsDps", "GetSkillsDps"],
] as const;

export interface WeGameShareResult {
  /** 组装完成的 wegame_poe2_profile_snapshot_v1 JSON 文本（已剥离 openid / role_id 等标识）。 */
  text: string;
  shareCode: string;
  /** 部分接口失败时的降级说明；快照仍可导入。 */
  failures: string[];
}

export interface FetchShareDeps {
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

const SHARE_CODE_RE = /^[A-Za-z0-9_-]{4,64}$/;
const URL_PATTERNS = [
  /\/share\/([A-Za-z0-9_-]+)/,
  /[?&#](?:share_code|shareCode)=([A-Za-z0-9_-]+)/,
] as const;

/** 从分享 URL（…/#/share/<code>）或纯 share_code 中提取编码。 */
export function extractShareCode(input: string): string {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    throw new CoreError("INVALID_INPUT", "WeGame 分享链接不能为空");
  }
  for (const pattern of URL_PATTERNS) {
    const matched = pattern.exec(trimmed);
    const code = matched?.[1];
    if (code !== undefined) return code;
  }
  if (!trimmed.includes("://") && SHARE_CODE_RE.test(trimmed)) return trimmed;
  throw new CoreError(
    "INVALID_INPUT",
    `无法识别 WeGame share_code：${trimmed.slice(0, 120)}；请粘贴形如 https://www.wegame.com.cn/helper/poe2/#/share/<code> 的分享链接`,
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function postJson(
  fetchImpl: typeof fetch,
  timeoutMs: number,
  path: string,
  body: Record<string, unknown>,
  label: string,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetchImpl(`${WEGAME_PROFILE_API}/${path}`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json;charset=UTF-8",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new CoreError(
      "INTERNAL_ERROR",
      `无法访问 WeGame 分享接口（${label}）：${errorMessage(error)}；请检查网络后重试`,
    );
  }
  if (!response.ok) {
    throw new CoreError("POB_PARSE_FAILED", `WeGame ${label} 接口 HTTP ${response.status}`);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    throw new CoreError("POB_PARSE_FAILED", `WeGame ${label} 返回非 JSON：${errorMessage(error)}`);
  }
  const record = asRecord(payload);
  if (record === null) {
    throw new CoreError("POB_PARSE_FAILED", `WeGame ${label} 返回结构异常（非 JSON 对象）`);
  }
  const result = asRecord(record.result);
  const errorCode = result === null ? null : readInt(result, "error_code");
  if (errorCode !== null && errorCode !== 0) {
    const message = readString(result, "error_message") ?? "";
    throw new CoreError(
      "POB_PARSE_FAILED",
      `WeGame ${label} 返回 error_code=${errorCode} ${message}；分享链接可能已失效`,
    );
  }
  return record;
}

/** 复制并剥离账号标识：openid / role_id / account_name / share_code / last_login_time。 */
function sanitizeRoleInfo(section: Record<string, unknown>): Record<string, unknown> {
  const clone = JSON.parse(JSON.stringify(section)) as Record<string, unknown>;
  clone.nick_name = "";
  delete clone.share_code;
  const role = asRecord(clone.role);
  if (role !== null) {
    delete role.openid;
    delete role.account_name;
    delete role.role_id;
    delete role.last_login_time;
  }
  return clone;
}

/**
 * 通过 WeGame 分享链接匿名拉取完整角色快照（两段式：GetRoleInfo → 并行 Get*）。
 * 所有网络访问均通过注入的 fetch 完成，单测可用 Mock 实现 100% 离线验证。
 */
export async function fetchWeGameShareSnapshot(
  input: string,
  deps: FetchShareDeps = {},
): Promise<WeGameShareResult> {
  const fetchImpl = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const shareCode = extractShareCode(input);

  const roleInfoRaw = await postJson(
    fetchImpl,
    timeoutMs,
    "GetRoleInfo",
    { area: 0, from_src: FROM_SRC, share_code: shareCode },
    "roleInfo",
  );
  const role = asRecord(roleInfoRaw.role);
  const detailBody: Record<string, unknown> = {
    area: role === null ? 0 : (readInt(role, "area") ?? 0),
    from_src: FROM_SRC,
    openid: role === null ? "" : (readString(role, "openid") ?? ""),
    role_id: role === null ? "" : (readString(role, "role_id") ?? ""),
    share_code: shareCode,
  };

  const settled = await Promise.allSettled(
    DETAIL_ENDPOINTS.map(([, path]) => postJson(fetchImpl, timeoutMs, path, detailBody, path)),
  );
  const sections: Record<string, unknown> = { roleInfo: sanitizeRoleInfo(roleInfoRaw) };
  const failures: string[] = [];
  settled.forEach((entry, index) => {
    const endpoint = DETAIL_ENDPOINTS[index];
    if (endpoint === undefined) return;
    if (entry.status === "fulfilled") {
      sections[endpoint[0]] = entry.value;
    } else {
      failures.push(`${endpoint[1]}: ${entry.reason?.message ?? entry.reason}`);
    }
  });

  const snapshot: Record<string, unknown> = {
    schema: WEGAME_SNAPSHOT_SCHEMA,
    capturedAt: new Date(now()).toISOString(),
    realm: "cn",
    sanitized: true,
    source: "wegame_share",
  };
  for (const [name] of [["roleInfo"] as const, ...DETAIL_ENDPOINTS]) {
    snapshot[name] = sections[name] ?? null;
  }
  return { text: JSON.stringify(snapshot), shareCode, failures };
}
