/** 去除 PoE 剪贴板中常见的全角/多余空白，便于正则匹配。 */
export function compact(line: string): string {
  return line.replace(/\s+/g, "");
}

/** 从 "等级 65, 敏捷 86" 这类片段中抽取标签后的第一个整数。 */
export function firstIntAfter(text: string, labels: readonly string[]): number | null {
  for (const label of labels) {
    const match = new RegExp(`${label}\\s*[:：]?\\s*(\\d+)`).exec(text);
    if (match?.[1] !== undefined) {
      const value = Number.parseInt(match[1], 10);
      if (Number.isFinite(value)) return value;
    }
  }
  return null;
}

/** 抽取行内第一个（可带正负号与百分号）的整数。 */
export function extractSignedInt(text: string): number | null {
  const match = /(-?\d+)/.exec(text);
  if (match?.[1] === undefined) return null;
  const value = Number.parseInt(match[1], 10);
  return Number.isFinite(value) ? value : null;
}

export function extractUnsignedInt(text: string): number | null {
  const match = /(\d+)/.exec(text);
  if (match?.[1] === undefined) return null;
  const value = Number.parseInt(match[1], 10);
  return Number.isFinite(value) ? value : null;
}

export function splitLines(text: string): string[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim());
}

/** 是否具备"词缀样貌"：含数字或典型词缀中文动词。 */
export function looksLikeModLine(line: string): boolean {
  if (line.length === 0) return false;
  if (/\d/.test(line)) return true;
  return /(增加|减少|提高|降低|获得|附加|免疫|无法|转为|转化为|每秒|更多|更少)/.test(line);
}
