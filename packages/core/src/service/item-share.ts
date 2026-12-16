import { gunzipSync, gzipSync } from "node:zlib";
import {
  ITEM_SHARE_MAX_CODE_LENGTH,
  ITEM_SHARE_PREFIX,
  type ItemShareInput,
  type ItemShareOutput,
  type ItemShareSnapshot,
  ItemShareSnapshotSchema,
  okResult,
  type ToolResult,
  TradeItemLinkInputSchema,
} from "@poe2-copilot/contracts";
import { CoreError } from "../errors.js";
import { failureResult } from "./result.js";
import { buildTradeItemLink } from "./trade-item-link.js";

const MAX_ITEM_BYTES = 32_000;

function portableItem({ kind, gear }: ItemShareSnapshot): ItemShareSnapshot {
  const { icon: _icon, rawText, socketedRunes, ...properties } = gear;
  return {
    kind,
    gear: {
      ...properties,
      ...(kind === "jewel" ? { slot: "插槽 0", slotIndex: null } : {}),
      ...(rawText === undefined
        ? {}
        : {
            rawText: rawText.replace(
              /^[\t ]*(?:unique id|item id|note):[^\r\n]*(?:\r?\n|$)/gim,
              "",
            ),
          }),
      ...(socketedRunes
        ? { socketedRunes: socketedRunes.map((rune) => ({ ...rune, icon: null })) }
        : {}),
    },
  };
}

function decodeItem(code: string): ItemShareSnapshot {
  const payload = code.slice(ITEM_SHARE_PREFIX.length);
  if (
    code.length > ITEM_SHARE_MAX_CODE_LENGTH ||
    !code.startsWith(ITEM_SHARE_PREFIX) ||
    !/^[A-Za-z0-9_-]+$/.test(payload)
  ) {
    throw new CoreError("INVALID_INPUT", "物品代码格式错误或版本不支持。");
  }
  try {
    const bytes = gunzipSync(Buffer.from(payload, "base64url"), {
      maxOutputLength: MAX_ITEM_BYTES,
    });
    const parsed: unknown = JSON.parse(bytes.toString("utf8"));
    return portableItem(ItemShareSnapshotSchema.parse(parsed));
  } catch {
    throw new CoreError("INVALID_INPUT", "物品代码已损坏或超出大小限制。");
  }
}

export function shareItem(input: ItemShareInput, now: () => number): ToolResult<ItemShareOutput> {
  const startedAt = now();
  const meta = () => ({ source: "static_parser" as const, durationMs: now() - startedAt });
  try {
    if ((input.item === undefined) === (input.code === undefined)) {
      throw new CoreError("INVALID_INPUT", "请提供一件物品或一个物品代码。");
    }
    if (input.item !== undefined) {
      const snapshot = JSON.stringify(portableItem(input.item));
      if (Buffer.byteLength(snapshot, "utf8") > MAX_ITEM_BYTES) {
        throw new CoreError("INVALID_INPUT", "物品数据超出分享大小限制。");
      }
      const code = ITEM_SHARE_PREFIX + gzipSync(snapshot).toString("base64url");
      return okResult({ action: "encoded", code }, meta());
    }
    const item = decodeItem(input.code?.trim() ?? "");
    const { name, baseType, rarity } = item.gear;
    const affixes = TradeItemLinkInputSchema.shape.affixes.safeParse(item.gear);
    const tradeInput = TradeItemLinkInputSchema.safeParse({
      league: input.league,
      affixMinPercent: input.affixMinPercent,
      kind: item.kind,
      name,
      baseType,
      rarity,
      affixes: affixes.success ? affixes.data : undefined,
    });
    const trade = tradeInput.success ? buildTradeItemLink(tradeInput.data, now) : undefined;
    const market = trade?.data;
    return okResult(
      { action: "decoded", item, ...(market ? { market } : {}) },
      meta(),
      market ? trade?.hints : ["已解析物品属性，当前物品缺少可用于国服集市的搜索条件。"],
    );
  } catch (error) {
    return failureResult(error, "static_parser", now() - startedAt);
  }
}
