"use client";
import * as React from "react";
import { useSwipe } from "./gestures";

/** Kept in step with `.app-sheet[data-closing]` in app.css. */
const LEAVE_MS = 300;

/**
 * A sheet from the bottom. It is a real dialog, so the rest is out of reach meanwhile, and Escape or Android's back
 * button closes it. It can also be pulled down.
 */
export function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode | ((close: () => void) => React.ReactNode) }) {
  const box = React.useRef<HTMLDialogElement>(null);
  const done = React.useRef(onClose);
  done.current = onClose;
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const close = React.useCallback(() => {
    const el = box.current;
    if (!el || timer.current) return;
    el.dataset.closing = "";
    timer.current = setTimeout(() => done.current(), LEAVE_MS);
  }, []);
  React.useEffect(() => {
    const el = box.current!;
    if (!el.open) el.showModal();
    return () => {
      clearTimeout(timer.current);
      timer.current = undefined;
      el.close();
    };
  }, []);
  useSwipe(box, "y", (direction) => {
    const el = box.current!;
    if (direction < 0 || el.scrollTop > 0) return null;
    return {
      move: (by) => {
        el.style.transition = "none";
        el.style.transform = `translateY(${Math.max(0, by)}px)`;
      },
      end: (by, speed) => {
        el.style.transition = "";
        if (speed > 0.5 || by > el.offsetHeight * 0.4) return close();
        el.style.transform = "";
      },
    };
  });
  return (
    <dialog
      ref={box}
      aria-label={label}
      className="app-sheet"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      // Beside the sheet is outside of it.
      onClick={(e) => e.target === box.current && e.clientY < box.current.getBoundingClientRect().top && close()}
    >
      {/* The focus starts here and not in a field, which would bring up the keyboard. */}
      <div className="app-grab" tabIndex={-1} autoFocus />
      {typeof children === "function" ? children(close) : children}
    </dialog>
  );
}
