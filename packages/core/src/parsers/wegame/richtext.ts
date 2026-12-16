/** 国服富文本 [Keyword|中文] → 中文；无中文段的 [Keyword] 保留原文。 */
const RICH_TEXT = /\[[^[\]|]*\|([^[\]|]+)\]/g;

export function stripRichText(text: string): string {
  return text.replace(RICH_TEXT, "$1").replace(/\\n/g, " ").replace(/\s+/g, " ").trim();
}

/** 词缀条目既可能是纯字符串，也可能是 { description } 对象。 */
export function cleanModText(value: unknown): string | null {
  if (typeof value === "string") {
    const cleaned = stripRichText(value);
    return cleaned.length > 0 ? cleaned : null;
  }
  if (typeof value === "object" && value !== null && "description" in value) {
    const description = (value as { description?: unknown }).description;
    return typeof description === "string" ? cleanModText(description) : null;
  }
  return null;
}

export function cleanFlavourText(value: unknown): string | null {
  const lines = (Array.isArray(value) ? value : [value]).flatMap((entry) => {
    if (typeof entry === "string") return entry.split(/\r\n?|\n|\\n/);
    const text = cleanModText(entry);
    return text === null ? [] : [text];
  });
  return lines.map(stripRichText).filter(Boolean).join("\n") || null;
}
