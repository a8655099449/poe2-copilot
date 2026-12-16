import {
  type BuildImportInput,
  CHARACTER_BUNDLE_FORMAT,
  CHARACTER_SHARE_PREFIX,
} from "@poe2-copilot/contracts";

export const IMPORT_SOURCE_LABELS = {
  wegame_share: "WeGame 分享",
  poe_ninja_url: "poe.ninja 角色链接",
  pob_code: "PoB2 分享码",
  raw_xml: "PoB2 XML",
  wegame_json: "WeGame JSON",
  poe_ninja_json: "poe.ninja JSON / HAR",
  character_bundle: "PoE2 Copilot 角色文件",
  character_code: "PoE2 Copilot 角色分享码",
} as const satisfies Partial<Record<BuildImportInput["sourceType"], string>>;

type ImportSource = keyof typeof IMPORT_SOURCE_LABELS;
const CHARACTER_FORMAT_HEADER = new RegExp(`"format"\\s*:\\s*"${CHARACTER_BUNDLE_FORMAT}"`);

function hasZlibHeader(code: string): boolean {
  if (code.length < 3 || code[2] === "=") return false;
  const header = atob(code.slice(0, 3).replaceAll("-", "+").replaceAll("_", "/"));
  const method = header.charCodeAt(0);
  const flags = header.charCodeAt(1);
  return (method & 15) === 8 && method >> 4 <= 7 && (method * 256 + flags) % 31 === 0;
}

export function detectBuildImport(
  raw: string,
  fileName?: string,
): { sourceType: ImportSource; payload: string } | null {
  const payload = raw.trim();
  if (payload.startsWith(CHARACTER_SHARE_PREFIX)) return { sourceType: "character_code", payload };
  if (payload.startsWith("<")) return { sourceType: "raw_xml", payload };
  if (payload.startsWith("{") || payload.startsWith("[")) {
    if (
      fileName?.toLowerCase().endsWith(".poe2-character.json") ||
      CHARACTER_FORMAT_HEADER.test(payload)
    )
      return { sourceType: "character_bundle", payload };
    const ninja =
      fileName?.toLowerCase().endsWith(".har") ||
      /"pathOfBuildingExport"\s*:/.test(payload) ||
      (/"log"\s*:\s*\{/.test(payload) && /"entries"\s*:\s*\[/.test(payload));
    return { sourceType: ninja ? "poe_ninja_json" : "wegame_json", payload };
  }
  for (const link of payload.matchAll(/https?:\/\/[^\s<>"`「」《》，。)\]]+/gi)) {
    const url = URL.parse(link[0]);
    if (url?.hostname === "poe.ninja" || url?.hostname === "www.poe.ninja") {
      return { sourceType: "poe_ninja_url", payload: url.href };
    }
    if (url && (url.hostname === "wegame.com.cn" || url.hostname.endsWith(".wegame.com.cn"))) {
      return { sourceType: "wegame_share", payload: url.href };
    }
  }

  const compact = payload.replace(/\s/g, "");
  const isBase64 =
    /^[A-Za-z0-9_+/-]+={0,2}$/.test(compact) && compact.replace(/=+$/, "").length % 4 !== 1;
  if (isBase64 && hasZlibHeader(compact)) return { sourceType: "pob_code", payload: compact };
  if (/^[A-Za-z0-9_-]{4,64}$/.test(payload)) return { sourceType: "wegame_share", payload };
  if (isBase64 && compact.length > 64) return { sourceType: "pob_code", payload: compact };
  return null;
}
