import {
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useLanguage } from "../lib/i18n.js";

interface Preview<T> {
  item: T;
  anchor: HTMLElement;
}

export function useItemPreview<T>() {
  const [hover, setHover] = useState<Preview<T> | null>(null);
  const [pinned, setPinned] = useState<Preview<T> | null>(null);
  const hide = useCallback(() => setHover(null), []);
  const dismiss = useCallback(() => {
    setPinned(null);
    setHover(null);
  }, []);
  return {
    active: pinned ?? hover,
    pinned: pinned !== null,
    show(item: T, anchor: HTMLElement) {
      if (pinned === null) setHover({ item, anchor });
    },
    hide,
    toggle(item: T, anchor: HTMLElement) {
      hide();
      setPinned((current) => (current?.anchor === anchor ? null : { item, anchor }));
    },
    dismiss,
  };
}

export function ItemPopover({
  anchor,
  pinned,
  label,
  dismiss,
  onContextMenu,
  children,
}: {
  anchor: HTMLElement;
  pinned: boolean;
  label: string;
  dismiss(): void;
  onContextMenu?: ((event: MouseEvent<HTMLElement>) => void) | undefined;
  children: ReactNode;
}) {
  const { t } = useLanguage();
  const element = useRef<HTMLElement>(null);
  const dialog = anchor.closest("dialog[open]");
  useLayoutEffect(() => {
    const card = element.current;
    if (!card) return;
    const place = () => {
      const slot = anchor.getBoundingClientRect();
      const maxLeft = window.innerWidth - card.offsetWidth - 8;
      const left = slot.right + 10 <= maxLeft ? slot.right + 10 : slot.left - card.offsetWidth - 10;
      const maxTop = window.innerHeight - card.offsetHeight - 8;
      card.style.left = `${Math.max(8, Math.min(maxLeft, left))}px`;
      card.style.top = `${Math.max(8, Math.min(maxTop, slot.top))}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(card);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor]);

  useEffect(() => {
    if (!pinned) return;
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        !anchor.contains(target) &&
        !element.current?.contains(target) &&
        !target.closest("[data-item-menu]")
      )
        dismiss();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      dismiss();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [anchor, dismiss, pinned]);

  return createPortal(
    <article
      ref={element}
      aria-label={label}
      className={`fixed z-[90] max-h-[calc(100dvh-1rem)] w-[min(328px,calc(100vw-1rem))] overflow-y-auto shadow-xl ${pinned ? "" : "pointer-events-none"}`}
      onContextMenu={onContextMenu}
    >
      {pinned && (
        <div className="pointer-events-none sticky top-0 z-10 flex h-0 justify-end">
          <button
            type="button"
            aria-label={t("关闭物品详情")}
            className="pointer-events-auto m-1.5 flex size-6 items-center justify-center self-start rounded border border-gold-dim/60 bg-abyss text-sm text-slate-200 hover:text-gold"
            onClick={dismiss}
          >
            ×
          </button>
        </div>
      )}
      {children}
    </article>,
    dialog ?? document.body,
  );
}
