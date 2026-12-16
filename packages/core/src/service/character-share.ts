import { gunzipSync, gzipSync } from "node:zlib";
import {
  CHARACTER_SHARE_MAX_LENGTH,
  CHARACTER_SHARE_PREFIX,
  type CharacterBundle,
} from "@poe2-copilot/contracts";
import { CoreError } from "../errors.js";

const MAX_CHARACTER_BYTES = 8 * 1024 * 1024;

export function encodeCharacterShare(bundle: CharacterBundle): string {
  const data = Buffer.from(JSON.stringify(bundle), "utf8");
  if (data.length <= MAX_CHARACTER_BYTES) {
    const shareCode = CHARACTER_SHARE_PREFIX + gzipSync(data).toString("base64url");
    if (shareCode.length <= CHARACTER_SHARE_MAX_LENGTH) return shareCode;
  }
  throw new CoreError("INVALID_INPUT", "角色数据超出分享码大小限制，可导出为角色文件。");
}

export function unpackCharacterShare(rawCode: string): string {
  const code = rawCode.replace(/\s/g, "");
  const encoded = code.slice(CHARACTER_SHARE_PREFIX.length);
  if (
    code.length > CHARACTER_SHARE_MAX_LENGTH ||
    !code.startsWith(CHARACTER_SHARE_PREFIX) ||
    !/^[A-Za-z0-9_-]+$/.test(encoded)
  ) {
    throw new CoreError("INVALID_INPUT", "角色分享码格式错误或版本不支持。");
  }
  try {
    const compressed = Buffer.from(encoded, "base64url");
    if (compressed.toString("base64url") !== encoded) throw new Error("Invalid base64url");
    return gunzipSync(compressed, { maxOutputLength: MAX_CHARACTER_BYTES }).toString("utf8");
  } catch {
    throw new CoreError("INVALID_INPUT", "角色分享码已损坏或超出大小限制。");
  }
}
