import type {
  ClipboardParseTextInput,
  ClipboardParseTextOutput,
  ClipboardReadLatestInput,
  ClipboardReadLatestOutput,
  ToolResult,
} from "@poe2-copilot/contracts";
import { okResult } from "@poe2-copilot/contracts";
import type { ClipboardProvider } from "../clipboard/provider.js";
import { ClipboardParseError, ClipboardReadError } from "../errors.js";
import { parseCnClipboardText } from "../parsers/cn-clipboard/parse-clipboard.js";
import { parsePobItemText } from "../parsers/pob2/parse-pob2.js";
import { describeError, failureResult } from "./result.js";

export interface ClipboardServiceDeps {
  clipboard: ClipboardProvider;
  now: () => number;
}

export interface ClipboardService {
  clipboardParseText(input: ClipboardParseTextInput): Promise<ToolResult<ClipboardParseTextOutput>>;
  clipboardReadLatest(
    input: ClipboardReadLatestInput,
  ): Promise<ToolResult<ClipboardReadLatestOutput>>;
}

export function createClipboardService({ clipboard, now }: ClipboardServiceDeps): ClipboardService {
  const elapsed = (startedAt: number): number => now() - startedAt;

  return {
    async clipboardParseText(
      input: ClipboardParseTextInput,
    ): Promise<ToolResult<ClipboardParseTextOutput>> {
      const startedAt = now();
      try {
        const gear = /^\s*Rarity:/i.test(input.rawText)
          ? parsePobItemText(input.rawText, "Item")
          : undefined;
        const item =
          gear !== undefined
            ? (() => {
                return {
                  realm: "cn" as const,
                  kind: "equipment" as const,
                  itemClass: null,
                  name: gear.name,
                  baseType: gear.baseType,
                  rarity: gear.rarity,
                  itemLevel: gear.itemLevel,
                  quality:
                    Number(gear.properties?.find((p) => p.name === "品质")?.values[0]) || null,
                  requirements: null,
                  sockets: [],
                  runes: [],
                  soulCores: [],
                  corrupted: gear.corrupted,
                  implicitMods: (gear.implicitMods ?? []).map((text) => ({
                    text,
                    kind: "implicit" as const,
                  })),
                  explicitMods: (gear.explicitMods ?? gear.mods ?? []).map((text) => ({
                    text,
                    kind: "explicit" as const,
                  })),
                  flavourText: null,
                  waystone: null,
                  gem: null,
                  rawText: input.rawText,
                };
              })()
            : parseCnClipboardText(input.rawText);
        return okResult(
          { item, rawLength: input.rawText.length, ...(gear ? { gear } : {}) },
          { source: "static_parser", durationMs: elapsed(startedAt) },
          item.waystone === null
            ? []
            : [
                `换界石恐怖指数 dangerScore=${item.waystone.dangerScore}，共 ${item.waystone.dangerTags.length} 条高危词缀标签。`,
              ],
        );
      } catch (error) {
        return failureResult(
          error instanceof ClipboardParseError
            ? error
            : new ClipboardParseError(`解析失败：${describeError(error)}`),
          "static_parser",
          elapsed(startedAt),
        );
      }
    },

    async clipboardReadLatest(
      input: ClipboardReadLatestInput,
    ): Promise<ToolResult<ClipboardReadLatestOutput>> {
      const startedAt = now();
      try {
        let raw: string | null;
        try {
          raw = await clipboard.readText();
        } catch (error) {
          throw new ClipboardReadError(`读取剪贴板失败：${describeError(error)}`);
        }
        if (raw === null || raw.trim().length === 0) {
          throw new ClipboardReadError("剪贴板为空或仅含空白字符");
        }
        const rawLength = raw.length;
        if (!input.autoParse) {
          const truncated = rawLength > input.maxRawChars;
          return okResult(
            {
              parsed: false,
              rawLength,
              item: null,
              rawText: raw.slice(0, input.maxRawChars),
            },
            { source: "local_store", durationMs: elapsed(startedAt), truncated },
            truncated ? [`剪贴板共 ${rawLength} 字符，已裁剪至 ${input.maxRawChars} 字符。`] : [],
          );
        }
        const item = parseCnClipboardText(raw);
        return okResult(
          { parsed: true, rawLength, item, rawText: null },
          { source: "static_parser", durationMs: elapsed(startedAt) },
        );
      } catch (error) {
        return failureResult(error, "static_parser", elapsed(startedAt));
      }
    },
  };
}
