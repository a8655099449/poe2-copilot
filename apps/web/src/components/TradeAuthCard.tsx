import { CN_TRADE_LOGIN_URL, type TradeAuthStatusOutput } from "@poe2-copilot/contracts";
import { useEffect, useState } from "react";
import { api, errorText } from "../api/client.js";
import { openExternalUrl } from "../api/openExternal.js";
import { useLanguage } from "../lib/i18n.js";

/**
 * 国服市集 Cookie（POESESSID）本地授权配置卡片。
 * 凭证仅写入本地数据目录并在本地发起只读查询，界面不回显明文。
 */
export function TradeAuthCard() {
  const { t } = useLanguage();
  const [auth, setAuth] = useState<TradeAuthStatusOutput | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    void api.get<TradeAuthStatusOutput>("/api/v1/trade/auth").then((res) => {
      if (active && res.ok && res.data !== undefined) {
        setAuth(res.data);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const save = async (): Promise<void> => {
    const trimmed = input.trim();
    if (trimmed.length === 0) {
      setMessage({ ok: false, text: "请先粘贴 POESESSID 或完整 Cookie 字符串" });
      return;
    }
    setBusy(true);
    setMessage(null);
    const res = await api.post<TradeAuthStatusOutput>("/api/v1/trade/auth", {
      poeSessionId: trimmed,
    });
    setBusy(false);
    if (res.ok && res.data !== undefined) {
      setAuth(res.data);
      setInput("");
      setMessage({
        ok: true,
        text: "已保存在本机，AI 可立即直连国服市集检索并按 PoB2 收益排序。",
      });
    } else {
      setMessage({ ok: false, text: errorText(res) });
    }
  };

  const clear = async (): Promise<void> => {
    setBusy(true);
    setMessage(null);
    const res = await api.delete<TradeAuthStatusOutput>("/api/v1/trade/auth");
    setBusy(false);
    if (res.ok && res.data !== undefined) {
      setAuth(res.data);
      setMessage({ ok: true, text: "已清除本地保存的 Cookie。" });
    } else {
      setMessage({ ok: false, text: errorText(res) });
    }
  };

  const statusText =
    auth === null
      ? t("读取中…")
      : auth.source === "saved"
        ? `${t("已配置（本机保存）")} · ${auth.maskedHint ?? "****"}`
        : auth.source === "env"
          ? `${t("已配置（环境变量）")} · ${auth.maskedHint ?? "****"}`
          : t("未配置");

  return (
    <section className="poe-card-frame poe-card-frame-compact space-y-2.5 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-xs font-semibold text-gold">{t("国服市集授权（POESESSID）")}</h3>
          <span
            className={`poe-chip text-[11px] ${
              auth?.configured ? "border-good/45 bg-good/10 text-good" : ""
            }`}
          >
            {statusText}
          </span>
        </div>
        <a
          href={auth?.loginUrl ?? CN_TRADE_LOGIN_URL}
          target="_blank"
          rel="noreferrer"
          className="poe-btn-gold text-xs no-underline"
          onClick={(event) => {
            event.preventDefault();
            void openExternalUrl(auth?.loginUrl ?? CN_TRADE_LOGIN_URL);
          }}
        >
          {t("打开国服市集授权页面 ↗")}
        </a>
      </div>
      <p className="text-xs leading-relaxed text-slate-400">
        {t(
          "用于让 AI 只读查询国服市集并按 PoB2 收益挑选装备（绝不自动密语或交易）。点击右上角按钮在浏览器完成登录后，按 F12 → 应用（Application）→ Cookies → poe.game.qq.com，复制 POESESSID 粘贴到下方即可：",
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id="settings-cn-poesessid"
          type="password"
          autoComplete="off"
          spellCheck={false}
          className="poe-input min-w-0 flex-1 font-mono"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder={t("粘贴 POESESSID 值或包含 POESESSID= 的 Cookie")}
          aria-label={t("国服市集 POESESSID")}
        />
        <button
          type="button"
          className="poe-btn-gold"
          disabled={busy || input.trim().length === 0}
          onClick={() => void save()}
        >
          {busy ? t("保存中…") : t("保存 Cookie")}
        </button>
        {auth?.source === "saved" && (
          <button type="button" className="poe-btn" disabled={busy} onClick={() => void clear()}>
            {t("清除")}
          </button>
        )}
      </div>
      {message !== null && (
        <p className={`text-xs ${message.ok ? "text-good" : "text-ember"}`}>{t(message.text)}</p>
      )}
    </section>
  );
}
