"use client";
import * as React from "react";
import { createPortal } from "react-dom";
import { IconButton } from "@gleamsuite/ui";

/** A toolbar button that opens a small panel under itself. */
export function Popup({
  label, icon, disabled, active, width, onOpen, onKeyDown, children,
}: {
  label: string;
  icon: React.ReactNode;
  disabled?: boolean;
  active?: boolean;
  /** How wide the panel is, so that it stays inside the window. */
  width: number;
  onOpen?: () => void;
  /** Keys for the panel, which has the focus while it is open. */
  onKeyDown?: (e: React.KeyboardEvent<HTMLDivElement>, close: () => void) => void;
  children: (close: () => void) => React.ReactNode;
}) {
  const [pos, setPos] = React.useState<{ x: number; y: number } | null>(null);
  const trigger = React.useRef<HTMLSpanElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const close = () => setPos(null);

  React.useEffect(() => {
    if (!pos) return;
    panel.current?.focus();
    const onDown = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) setPos(null);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [pos]);

  return (
    <span ref={trigger} className="contents">
      <IconButton
        label={label}
        disabled={disabled}
        active={active}
        aria-haspopup="dialog"
        aria-expanded={!!pos}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          if (pos) return close();
          const box = e.currentTarget.getBoundingClientRect();
          onOpen?.();
          setPos({ x: Math.max(8, Math.min(box.left, window.innerWidth - width - 8)), y: box.bottom + 4 });
        }}
      >
        {icon}
      </IconButton>
      {pos &&
        createPortal(
          <div
            ref={panel}
            role="dialog"
            aria-label={label}
            tabIndex={-1}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                close();
                trigger.current?.querySelector("button")?.focus();
                e.preventDefault();
              } else onKeyDown?.(e, close);
              // The slide has keys of its own, which must not act on what is behind the panel.
              if (e.key !== "Tab") e.stopPropagation();
            }}
            style={{ left: pos.x, top: pos.y, width }}
            className="no-print fixed z-[90] rounded-lg border border-border bg-surface p-2 text-sm text-text shadow-xl outline-none"
          >
            {children(close)}
          </div>,
          document.body,
        )}
    </span>
  );
}
