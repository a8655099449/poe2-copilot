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
      setMessage({ ok: false, text: "请先粘贴 Copy as cURL、完整 Cookie 或 POESESSID" });
      return;
    }
    setBusy(true);
    setMessage(null);
    const res = await api.post<TradeAuthStatusOutput>("/api/v1/trade/auth", {
      cookieInput: trimmed,
    });
    setBusy(false);
    if (res.ok && res.data !== undefined) {
      setAuth(res.data);
      setInput("");
      setMessage({
        ok: true,
        text: res.data.hasToken
          ? "已提取并保存 POESESSID + POETOKEN（仅存本机，已剥离无关追踪 Cookie）。"
          : "已保存 POESESSID。若市集检索遇 401/403，建议粘贴完整 Cookie 或 Copy as cURL 以包含 POETOKEN。",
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
      setMessage({ ok: true, text: "已清除本地保存的市集凭证。" });
    } else {
      setMessage({ ok: false, text: errorText(res) });
    }
  };

  const statusText =
    auth === null
      ? t("读取中…")
      : !auth.configured
        ? t("未配置")
        : auth.hasToken
          ? `${t("已配置 POESESSID + POETOKEN")} · ${auth.maskedHint ?? "****"}`
          : `${t("仅配置 POESESSID")} · ${auth.maskedHint ?? "****"}`;

  return (
    <section className="poe-card-frame poe-card-frame-compact space-y-2.5 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-xs font-semibold text-gold">{t("国服市集授权（Cookie / cURL）")}</h3>
          <span
            className={`poe-chip text-[11px] ${
              auth?.configured
                ? auth.hasToken
                  ? "border-good/45 bg-good/10 text-good"
                  : "border-gold-dim/55 bg-gold/10 text-gold"
                : ""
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
          "用于只读查询国服市集并按 PoB2 实测收益淘漏（绝不自动密语或交易）。推荐在浏览器登录国服市集后，按 F12 → Network → 任意点击一次搜索 → 右键 search 请求选择「Copy as cURL」直接粘贴到下方（客户端仅在本地白名单提取 POESESSID 与 POETOKEN）：",
        )}
      </p>
      <div className="space-y-2">
        <textarea
          id="settings-cn-poesessid"
          rows={2}
          autoComplete="off"
          spellCheck={false}
          className="poe-input block w-full resize-y font-mono text-[11px]"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder={t(
            "粘贴 Chrome Copy as cURL (bash/cmd)、Cookie: POESESSID=...; POETOKEN=... 或裸 POESESSID",
          )}
          aria-label={t("国服市集 Cookie 或 Copy as cURL")}
        />
        <div className="flex flex-wrap items-center justify-end gap-2">
          {auth?.source === "saved" && (
            <button type="button" className="poe-btn" disabled={busy} onClick={() => void clear()}>
              {t("清除")}
            </button>
          )}
          <button
            type="button"
            className="poe-btn-gold"
            disabled={busy || input.trim().length === 0}
            onClick={() => void save()}
          >
            {busy ? t("保存中…") : t("保存市集凭证")}
          </button>
        </div>
      </div>
      {message !== null && (
        <p className={`text-xs ${message.ok ? "text-good" : "text-ember"}`}>{t(message.text)}</p>
      )}
    </section>
  );
}
