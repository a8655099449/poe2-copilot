import { deflateSync, inflateRawSync, inflateSync } from "node:zlib";
import { PobParseError } from "../../errors.js";

const POB_CODE_PATTERN = /^[A-Za-z0-9\-_+/=\s]+$/;

/** PoB2 分享码 → XML：URL-safe Base64 解码后做 zlib inflate。 */
export function decodePobCode(code: string): string {
  const cleaned = code.trim().replace(/\s+/g, "");
  if (cleaned.length === 0) throw new PobParseError("PoB2 分享码为空");
  if (!POB_CODE_PATTERN.test(cleaned)) {
    throw new PobParseError("PoB2 分享码包含非法字符（应为 URL-safe Base64）");
  }
  const normalized = cleaned.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const compressed = Buffer.from(padded, "base64");
  if (compressed.length === 0) throw new PobParseError("PoB2 分享码 Base64 解码结果为空");

  let xmlBuffer: Buffer;
  try {
    xmlBuffer = inflateSync(compressed, { maxOutputLength: 32 * 1024 * 1024 });
  } catch {
    try {
      xmlBuffer = inflateRawSync(compressed, { maxOutputLength: 32 * 1024 * 1024 });
    } catch {
      throw new PobParseError("PoB2 分享码 zlib 解压失败，可能不是 PoE 2 的 PoB 分享码");
    }
  }
  const xml = xmlBuffer.toString("utf8");
  if (!xml.includes("<")) {
    throw new PobParseError("PoB2 分享码解压后不是 XML，请确认复制的是 PoE 2 版本分享码");
  }
  return xml;
}

/** XML → PoB2 分享码（用于黄金样本的编码往返测试）。 */
export function encodePobCode(xml: string): string {
  const deflated = deflateSync(Buffer.from(xml, "utf8"));
  return deflated.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
