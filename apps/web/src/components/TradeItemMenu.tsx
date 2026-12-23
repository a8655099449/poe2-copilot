import type {
  GearSlot,
  ItemShareOutput,
  ItemShareSnapshot,
  ToolResult,
  TradeItemLinkOutput,
} from "@poe2-copilot/contracts";
import {
  createContext,
  type MouseEvent,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { api, errorText } from "../api/client.js";
import { openExternalUrl } from "../api/openExternal.js";
import { useLanguage } from "../lib/i18n.js";

type TradeItem = GearSlot & { kind?: ItemShareSnapshot["kind"] };

interface MenuLocation {
  item: ItemShareSnapshot | null;
  slotHint?: string | undefined;
  onUnequip?: (() => void) | undefined;
  anchor: HTMLElement;
  restoreFocus: HTMLElement | null;
  x: number;
  y: number;
}

const TradeMenuContext = createContext<
  (
    event: MouseEvent<HTMLElement>,
    item: TradeItem | null,
    onUnequip?: () => void,
    slotHint?: string,
  ) => void
>(() => {});

export function useTradeItemMenu() {
  return useContext(TradeMenuContext);
}

const ITEM_CLASS =
  "block w-full rounded px-2.5 py-1.5 text-left text-xs text-gold hover:bg-gold/15 focus-visible:bg-gold/15 disabled:opacity-40";

function TradeMenuActions({
  item,
  league,
  affixMinPercent,
  onClose,
}: {
  item: ItemShareSnapshot;
  league: string;
  affixMinPercent: number;
  onClose(): void;
}) {
  const { t } = useLanguage();
  const [trade, setTrade] = useState<ToolResult<TradeItemLinkOutput> | null>(null);
  const [share, setShare] = useState<ToolResult<ItemShareOutput> | null>(null);
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    let active = true;
    const { name, baseType, rarity, implicitMods, explicitMods, enchantMods, runeMods, mods } =
      item.gear;
    void api
      .post<TradeItemLinkOutput>("/api/v1/trade/item-link", {
        league,
        kind: item.kind,
        name,
        baseType,
        rarity,
        affixMinPercent,
        affixes: { implicitMods, explicitMods, enchantMods, runeMods, mods },
      })
      .then((result) => {
        if (active) setTrade(result);
      });
    void api.post<ItemShareOutput>("/api/v1/items/share", { item }).then((result) => {
      if (active) setShare(result);
    });
    return () => {
      active = false;
    };
  }, [item, league, affixMinPercent]);

  const tradeUrl = trade?.data?.webUrl;
  const code = share?.data?.action === "encoded" ? share.data.code : undefined;
  const status =
    feedback ||
    (trade && !trade.ok ? errorText(trade) : "") ||
    (share && !share.ok ? errorText(share) : "");

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      onClose();
    } catch {
      setFeedback("剪贴板写入失败，请重试。");
    }
  }

  return (
    <>
      <button
        type="button"
        role="menuitem"
        className={ITEM_CLASS}
        disabled={!code}
        onClick={() => code && void copy(code)}
      >
        {t("复制代码")}
      </button>
      <button
        type="button"
        role="menuitem"
        className={ITEM_CLASS}
        disabled={!tradeUrl}
        onClick={() => tradeUrl && void copy(tradeUrl)}
      >
        {t("复制交易链接")}
      </button>
      {tradeUrl ? (
        <a
          role="menuitem"
          className={ITEM_CLASS}
          href={tradeUrl}
          target="_blank"
          rel="noopener noreferrer"
          title={[
            t("国服集市 · {0}", t(league)),
            ...(trade?.hints ?? []).map((hint) => t(hint)),
          ].join("\n")}
          onClick={(event) => {
            event.preventDefault();
            void openExternalUrl(tradeUrl);
            window.setTimeout(onClose, 80);
          }}
        >
          {t("打开市场搜索")}
        </a>
      ) : (
        <button type="button" role="menuitem" className={ITEM_CLASS} disabled>
          {t("打开市场搜索")}
        </button>
      )}
      {status && (
        <p role="status" className="px-2.5 py-1 text-xs text-slate-300">
          {t(status)}
        </p>
      )}
    </>
  );
}

function TradeContextMenu({
  location,
  league,
  affixMinPercent,
  onOpenBargainSearch,
  onClose,
}: {
  location: MenuLocation;
  league: string;
  affixMinPercent: number;
  onOpenBargainSearch?: ((slot: string) => void) | undefined;
  onClose(): void;
}) {
  const { t } = useLanguage();
  const menu = useRef<HTMLDivElement>(null);
  const dialog = location.anchor.closest("dialog[open]");
  const bargainSlot =
    location.slotHint ??
    (location.item && location.item.kind === "equipment" ? location.item.gear.slot : undefined);

  useLayoutEffect(() => {
    const element = menu.current;
    if (!element) return;
    const place = () => {
      const bounds = dialog?.getBoundingClientRect();
      const left = (bounds?.left ?? 0) + 8;
      const top = (bounds?.top ?? 0) + 8;
      const right = (bounds?.right ?? window.innerWidth) - element.offsetWidth - 8;
      const bottom = (bounds?.bottom ?? window.innerHeight) - element.offsetHeight - 8;
      element.style.left = `${Math.max(left, Math.min(location.x, right))}px`;
      element.style.top = `${Math.max(top, Math.min(location.y, bottom))}px`;
    };
    place();
    element.focus({ preventScroll: true });
    const observer = new ResizeObserver(place);
    observer.observe(element);
    return () => observer.disconnect();
  }, [dialog, location]);

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) onClose();
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        location.restoreFocus?.focus({ preventScroll: true });
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const items = Array.from(
        menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [],
      );
      if (items.length === 0) return;
      event.preventDefault();
      const active = document.activeElement;
      const current = active instanceof HTMLElement ? items.indexOf(active) : -1;
      const next =
        event.key === "ArrowDown" ? current + 1 : current < 0 ? items.length - 1 : current - 1;
      items[(next + items.length) % items.length]?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", keydown, true);
    dialog?.addEventListener("close", onClose);
    window.addEventListener("resize", onClose);
    window.addEventListener("scroll", onClose, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", keydown, true);
      dialog?.removeEventListener("close", onClose);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [dialog, location, onClose]);

  return createPortal(
    <div
      ref={menu}
      role="menu"
      aria-label={t("物品操作")}
      data-item-menu
      tabIndex={-1}
      className="poe-card-frame poe-card-frame-compact fixed z-[180] w-56 max-w-[calc(100vw-2rem)] p-0.5 shadow-xl outline-none"
    >
      {onOpenBargainSearch && bargainSlot && !bargainSlot.startsWith("插槽") && (
        <button
          type="button"
          role="menuitem"
          className="block w-full rounded px-2.5 py-1.5 text-left text-xs font-semibold text-emerald-300 hover:bg-emerald-500/15 focus-visible:bg-emerald-500/15"
          onClick={() => {
            onClose();
            onOpenBargainSearch(bargainSlot);
          }}
        >
          {t("按当前缺口淘漏（低价升序）")}
        </button>
      )}
      {location.item && (
        <TradeMenuActions
          item={location.item}
          league={league}
          affixMinPercent={affixMinPercent}
          onClose={onClose}
        />
      )}
      {location.onUnequip && (
        <button
          type="button"
          role="menuitem"
          className={ITEM_CLASS}
          onClick={() => {
            onClose();
            location.onUnequip?.();
          }}
        >
          {t("卸下进背包")}
        </button>
      )}
    </div>,
    dialog ?? document.body,
  );
}

export function TradeItemMenuProvider({
  league,
  affixMinPercent,
  onOpenBargainSearch,
  children,
}: {
  league: string;
  affixMinPercent: number;
  onOpenBargainSearch?: (slot: string) => void;
  children: ReactNode;
}) {
  const [location, setLocation] = useState<MenuLocation | null>(null);
  return (
    <TradeMenuContext.Provider
      value={(event, item, onUnequip, slotHint) => {
        event.preventDefault();
        event.stopPropagation();
        const anchor = event.currentTarget;
        const bounds = anchor.getBoundingClientRect();
        setLocation({
          item: item ? { kind: item.kind ?? "equipment", gear: item } : null,
          slotHint,
          onUnequip,
          anchor,
          restoreFocus:
            document.activeElement instanceof HTMLElement ? document.activeElement : null,
          x: event.clientX || bounds.left,
          y: event.clientY || bounds.bottom,
        });
      }}
    >
      {children}
      {location !== null && (
        <TradeContextMenu
          key={JSON.stringify([
            location.item,
            location.slotHint,
            league,
            affixMinPercent,
            location.x,
            location.y,
          ])}
          location={location}
          league={league}
          affixMinPercent={affixMinPercent}
          onOpenBargainSearch={onOpenBargainSearch}
          onClose={() => setLocation((current) => (current === location ? null : current))}
        />
      )}
    </TradeMenuContext.Provider>
  );
}
