import type { ParsedItem } from "@poe2-copilot/contracts";
import { useEffect, useState } from "react";
import { api, errorText } from "../api/client.js";
import { formatInt, rarityClass, rarityLabel, severityClass, severityLabel } from "../format.js";
import type { DaemonEvent } from "../types.js";

interface ClipboardPanelProps {
  lastEvent: DaemonEvent | null;
}

const KIND_LABELS: Readonly<Record<string, string>> = {
  equipment: "装备",
  waystone: "换界石",
  gem: "技能宝石",
  currency: "通货",
  unknown: "未知物品",
};

function ItemBody({ item }: { item: ParsedItem }) {
  const waystone = item.waystone;
  const mods = [...item.implicitMods, ...item.explicitMods];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-slate-100">{item.name}</span>
        <span className={`rounded border px-1.5 py-0.5 text-[10px] ${rarityClass(item.rarity)}`}>
          {rarityLabel(item.rarity)}
        </span>
        <span className="poe-chip">{KIND_LABELS[item.kind] ?? item.kind}</span>
        {item.corrupted && (
          <span className="rounded border border-red-500/50 px-1.5 py-0.5 text-[10px] text-red-300">
            已腐化
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-3 text-[11px] text-slate-500">
        {item.baseType !== null && <span>基底：{item.baseType}</span>}
        {item.itemLevel !== null && <span>物品等级 {item.itemLevel}</span>}
        {item.quality !== null && <span>品质 +{item.quality}%</span>}
      </div>

      {waystone !== null && (
        <div className="rounded border border-ember/40 bg-ember/5 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-ember/20 px-2 py-0.5 text-sm font-bold text-orange-300">
              {waystone.tierLabel ?? `T${waystone.tier ?? "?"}`}
            </span>
            <span className="text-[11px] text-slate-400">
              怪物等级 {formatInt(waystone.monsterLevel)} · 危险分{" "}
              <span className="font-semibold text-orange-300">{waystone.dangerScore}</span>
            </span>
          </div>
          {waystone.dangerTags.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {waystone.dangerTags.map((tag) => (
                <span
                  key={`${tag.code}-${tag.label}`}
                  className={`rounded border px-1.5 py-0.5 text-[10px] ${severityClass(tag.severity)}`}
                  title={tag.matchedText}
                >
                  {tag.label} · {severityLabel(tag.severity)}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {mods.length > 0 && (
        <ul className="space-y-0.5 text-[11px] text-slate-300">
          {mods.map((mod, index) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: 相同词缀文本可能重复（固定+随机）
              key={`${mod.text}-${index}`}
            >
              {mod.text}
              {mod.kind === "implicit" && (
                <span className="ml-1 text-[10px] text-gold-dim">（固定）</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {item.runes.length > 0 && (
        <div className="text-[11px] text-slate-400">符文：{item.runes.join(" / ")}</div>
      )}
      {item.soulCores.length > 0 && (
        <div className="text-[11px] text-slate-400">灵魂核心：{item.soulCores.join(" / ")}</div>
      )}
    </div>
  );
}

export function ClipboardPanel({ lastEvent }: ClipboardPanelProps) {
  const [rawText, setRawText] = useState("");
  const [item, setItem] = useState<ParsedItem | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [watching, setWatching] = useState(false);

  useEffect(() => {
    void api
      .get<{ watching: boolean; intervalMs: number | null }>("/api/v1/clipboard/watch")
      .then((result) => {
        if (result.ok && result.data !== undefined) setWatching(result.data.watching);
      });
  }, []);

  useEffect(() => {
    if (lastEvent?.type !== "clipboard_parsed") return;
    const payload = lastEvent.payload as { item?: ParsedItem } | undefined;
    if (payload?.item !== undefined) {
      setItem(payload.item);
      setError(null);
      setMessage("已通过实时监听自动解析剪贴板内容。");
    }
  }, [lastEvent]);

  const parseText = async (): Promise<void> => {
    if (rawText.trim().length === 0) {
      setError("请先粘贴 PoE 2 物品文本");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    const result = await api.post<{ item: ParsedItem }>("/api/v1/clipboard/parse", {
      rawText,
    });
    setBusy(false);
    if (result.ok && result.data !== undefined) {
      setItem(result.data.item);
    } else {
      setError(errorText(result));
    }
  };

  const readClipboard = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setMessage(null);
    const result = await api.post<{ parsed: boolean; item: ParsedItem | null }>(
      "/api/v1/clipboard/read",
      { autoParse: true, maxRawChars: 8000 },
    );
    setBusy(false);
    if (result.ok && result.data !== undefined) {
      if (result.data.item !== null) setItem(result.data.item);
      else setError("剪贴板为空或内容不是 PoE 2 物品文本");
    } else {
      setError(errorText(result));
    }
  };

  const toggleWatch = async (): Promise<void> => {
    const result = await api.post<{ watching: boolean; intervalMs: number | null }>(
      "/api/v1/clipboard/watch",
      { enabled: !watching, intervalMs: 1500 },
    );
    if (result.ok && result.data !== undefined) {
      setWatching(result.data.watching);
      setMessage(
        result.data.watching ? "剪贴板实时监听已开启（只读轮询）。" : "剪贴板实时监听已关闭。",
      );
    } else {
      setError(errorText(result));
    }
  };

  return (
    <div className="poe-card flex h-full flex-col">
      <div className="poe-card-title justify-between">
        <span>剪贴板鉴宝</span>
        <button
          type="button"
          className={watching ? "poe-btn-gold px-2 py-0.5" : "poe-btn px-2 py-0.5"}
          onClick={() => void toggleWatch()}
        >
          {watching ? "监听中 · 点击关闭" : "开启实时监听"}
        </button>
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <textarea
          className="poe-input h-28 resize-none font-mono"
          value={rawText}
          onChange={(event) => setRawText(event.target.value)}
          placeholder="在游戏内悬停装备 / 换界石按 Ctrl+C，然后点「读取剪贴板」；也可直接粘贴物品文本。"
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="poe-btn-gold"
            disabled={busy}
            onClick={() => void readClipboard()}
          >
            读取剪贴板
          </button>
          <button
            type="button"
            className="poe-btn"
            disabled={busy}
            onClick={() => void parseText()}
          >
            解析文本
          </button>
        </div>

        {error !== null && (
          <div className="rounded border border-red-500/40 bg-red-950/30 px-3 py-2 text-[11px] text-red-300">
            {error}
          </div>
        )}
        {message !== null && error === null && (
          <div className="text-[11px] text-slate-500">{message}</div>
        )}

        <div className="flex-1 overflow-y-auto rounded border border-gold-dim/20 bg-abyss/40 p-3">
          {item === null ? (
            <div className="flex h-full min-h-[120px] items-center justify-center text-center text-[11px] leading-relaxed text-slate-600">
              尚无解析结果。
              <br />
              换界石会醒目展示 T 阶、危险分与红橙高危词缀标签。
            </div>
          ) : (
            <ItemBody item={item} />
          )}
        </div>
      </div>
    </div>
  );
}
