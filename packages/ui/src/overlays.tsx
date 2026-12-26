"use client";
import * as React from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "./cn";
import { IconButton } from "./controls";

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** Tailwind max-width class. */
  width?: string;
}

/** Modal dialog built on the native <dialog> element (focus trap and Escape for free). */
export function Dialog({ open, onClose, title, children, footer, width = "max-w-lg" }: DialogProps) {
  const ref = React.useRef<HTMLDialogElement>(null);

  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      // showModal() focuses the first control, which is the Close button; prefer the first field.
      el.querySelector<HTMLElement>("[data-dialog-body] input:not([type=hidden]):not([hidden]), [data-dialog-body] textarea")?.focus();
    }
    if (!open && el.open) el.close();
  }, [open]);

  if (!open) return null;
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={cn(
        "m-auto w-[calc(100%-2rem)] rounded-xl border border-border bg-surface p-0 text-text shadow-2xl backdrop:bg-black/40",
        width,
      )}
    >
      <div className="flex max-h-[85vh] flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-border px-5 py-3">
          <h2 className="text-base font-semibold">{title}</h2>
          <IconButton label="Close" onClick={onClose}>
            <X size={16} />
          </IconButton>
        </header>
        <div data-dialog-body className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex justify-end gap-2 border-t border-border px-5 py-3">{footer}</footer>}
      </div>
    </dialog>
  );
}

export interface MenuItem {
  label: string;
  icon?: React.ReactNode;
  onSelect?: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** Renders a divider above this item. */
  separator?: boolean;
  /** A line under the label that explains the choice. */
  hint?: string;
  /** A key combination, or a small picture of the choice, at the end of the line. */
  shortcut?: React.ReactNode;
  /** Shows a check mark in the icon column. */
  checked?: boolean;
  /** Inline style for the label, for example a font preview. */
  labelStyle?: React.CSSProperties;
}

export interface MenuProps {
  /** Element that opens the menu; receives the click handler. */
  trigger: React.ReactElement<{ onClick?: React.MouseEventHandler; "aria-expanded"?: boolean; "aria-haspopup"?: string }>;
  items: MenuItem[];
  align?: "start" | "end";
  /** Says what the choices are about, above them. */
  heading?: string;
}

/** Dropdown menu positioned under its trigger. */
export function Menu({ trigger, items, align = "start", heading }: MenuProps) {
  const [pos, setPos] = React.useState<{ x: number; y: number } | null>(null);
  const anchor = React.useRef<HTMLSpanElement>(null);

  const open = () => {
    const rect = anchor.current!.getBoundingClientRect();
    setPos({ x: align === "end" ? rect.right : rect.left, y: rect.bottom + 4 });
  };

  return (
    <>
      <span ref={anchor} className="inline-flex">
        {React.cloneElement(trigger, {
          onClick: () => (pos ? setPos(null) : open()),
          "aria-expanded": !!pos,
          "aria-haspopup": "menu",
        })}
      </span>
      {pos && <MenuPopup x={pos.x} y={pos.y} align={align} items={items} heading={heading} onClose={() => setPos(null)} />}
    </>
  );
}

/** The floating list itself; use directly for context menus. */
export function MenuPopup({
  x, y, items, onClose, align = "start", heading,
}: { x: number; y: number; items: MenuItem[]; onClose: () => void; align?: "start" | "end"; heading?: string }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [style, setStyle] = React.useState<React.CSSProperties>({ left: x, top: y, visibility: "hidden" });

  React.useLayoutEffect(() => {
    const el = ref.current!;
    const { width, height } = el.getBoundingClientRect();
    let left = align === "end" ? x - width : x;
    let top = y;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    if (top + height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - height - 8);
    setStyle({ left, top });
    el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [x, y, align]);

  React.useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const buttons = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[(i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
      }
    };
    // Defer so the click that opened the menu does not close it.
    const t = setTimeout(() => document.addEventListener("mousedown", onDown), 0);
    document.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(t);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={heading}
      style={style}
      className="no-print fixed z-[100] max-h-[70vh] min-w-44 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border border-border bg-surface py-1 text-sm text-text shadow-xl"
    >
      {heading && <p className="px-3 pb-1 pt-1.5 text-xs font-medium text-muted">{heading}</p>}
      {items.map((item, i) => (
        <React.Fragment key={i}>
          {item.separator && <div className="my-1 border-t border-border" />}
          <button
            role="menuitem"
            type="button"
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onSelect?.();
            }}
            className={cn(
              "flex w-full items-center gap-2.5 px-3 py-1.5 text-left hover:bg-surface-2 focus:bg-surface-2 focus:outline-none",
              "disabled:pointer-events-none disabled:opacity-40",
              item.danger && "text-danger",
            )}
          >
            {(item.icon || item.checked !== undefined) && (
              <span className="flex w-4 shrink-0 justify-center text-muted">{item.checked ? "✓" : item.icon}</span>
            )}
            <span className={cn("flex-1", !item.hint && "whitespace-nowrap")} style={item.labelStyle}>
              {item.label}
              {item.hint && <span className="block max-w-64 text-xs text-muted">{item.hint}</span>}
            </span>
            {item.shortcut && <span className="shrink-0 whitespace-nowrap pl-3 text-xs tabular-nums text-muted">{item.shortcut}</span>}
          </button>
        </React.Fragment>
      ))}
    </div>,
    document.body,
  );
}

/* ------------------------------ Toasts ------------------------------ */

interface Toast {
  id: number;
  message: string;
  tone: "info" | "error";
  action?: ToastAction;
}

/** A button on a toast, such as Open or Answer. A toast with one stays a little longer. */
export interface ToastAction {
  label: string;
  onClick: () => void;
  /** A new one takes the place of an older one of the same group. */
  group?: string;
}

type PushToast = (message: string, tone?: Toast["tone"], action?: ToastAction) => void;

const ToastContext = React.createContext<PushToast>(() => {});

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<Toast[]>([]);
  const push = React.useCallback<PushToast>((message, tone = "info", action) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.filter((x) => !action?.group || x.action?.group !== action.group), { id, message, tone, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), action ? 9000 : Math.max(tone === "error" ? 6000 : 3500, Math.min(12_000, message.length * 60)));
  }, []);
  /* A dialog lies over everything else on the page, so with one open they have to go up there too. */
  const place = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const el = place.current!;
    if (!el.showPopover) return;
    const raised = el.hasAttribute("popover");
    if (toasts.length && document.querySelector("dialog:modal")) {
      if (raised) el.hidePopover();
      el.setAttribute("popover", "manual");
      el.showPopover();
    } else if (raised && !toasts.length) el.removeAttribute("popover");
  }, [toasts]);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div ref={place} aria-live="polite" className="gs-toasts no-print pointer-events-none fixed right-auto top-auto bottom-4 left-1/2 z-[200] flex overflow-visible bg-transparent -translate-x-1/2 flex-col items-center gap-2 max-md:bottom-20">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cn(
              "pointer-events-auto flex max-w-[calc(100vw-2rem)] items-center gap-3 rounded-lg px-4 py-2 text-sm shadow-lg md:max-w-md",
              t.tone === "error" ? "bg-danger text-white" : "bg-text text-bg",
            )}
          >
            <span className="min-w-0">{t.message}</span>
            {t.action && (
              <button
                type="button"
                onClick={() => {
                  t.action!.onClick();
                  setToasts((all) => all.filter((x) => x.id !== t.id));
                }}
                className="-my-1 -mr-2 shrink-0 rounded-md px-2 py-1 font-semibold underline-offset-2 hover:underline"
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** Returns `toast(message, tone?, action?)`. */
export function useToast() {
  return React.useContext(ToastContext);
}
