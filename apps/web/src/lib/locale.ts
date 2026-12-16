import english from "../data/en.json" with { type: "json" };

export type UiLanguage = "zh-CN" | "en";
type MessageValue = string | number | null | undefined;
export type UiTranslate = (message: string, ...values: MessageValue[]) => string;

const ENGLISH: Readonly<Record<string, string>> = english;
const LANGUAGE_COOKIE = "poe2_copilot_language";

export function translateUi(
  language: UiLanguage,
  message: string,
  ...values: MessageValue[]
): string {
  if (language === "en" && values.length === 0 && /[\u3400-\u9fff]/.test(message)) {
    const numbers: string[] = [];
    const template = message.replace(/-?\d+(?:\.\d+)?/g, (number) => {
      const slot = `{${numbers.length}}`;
      numbers.push(number);
      return slot;
    });
    if (numbers.length > 0 && Object.hasOwn(ENGLISH, template)) {
      return translateUi(language, template, ...numbers);
    }
  }
  const normalized = message.trim().replace(/\s+/g, " ");
  const key = Object.hasOwn(ENGLISH, message) ? message : normalized;
  const pattern =
    language === "en" && Object.hasOwn(ENGLISH, key) ? (ENGLISH[key] ?? message) : message;
  return values.length === 0
    ? pattern
    : pattern.replace(/\{(\d+)\}/g, (token, index: string) => {
        const position = Number(index);
        return position < values.length ? String(values[position] ?? "") : token;
      });
}

export function readLanguage(cookie: string): UiLanguage {
  const preference = cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${LANGUAGE_COOKIE}=`));
  return preference === `${LANGUAGE_COOKIE}=en` ? "en" : "zh-CN";
}

// Loopback host cookies keep the preference when Electron falls back to a different port.
export function languageCookie(language: UiLanguage): string {
  return `${LANGUAGE_COOKIE}=${language}; Path=/; Max-Age=31536000; SameSite=Lax`;
}
