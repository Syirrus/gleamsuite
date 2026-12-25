"use client";
import * as React from "react";

interface Pinch {
  /** What scrolls inside. It is drawn larger or smaller as a picture while the fingers move. */
  scroller: () => HTMLElement | null;
  /** The least and the most it may be enlarged by now. */
  limits: () => [number, number];
  /** Let go: from here on it really has the other size. */
  done: (by: number) => void;
}

/**
 * Two fingers make something larger or smaller. Laying a large table out anew for every movement of a finger would
 * stutter, so its picture is scaled, and it is laid out once when the fingers let go, with the same place between them.
 */
export function usePinch(root: React.RefObject<HTMLElement | null>, pinch: Pinch) {
  const now = React.useRef(pinch);
  React.useLayoutEffect(() => {
    now.current = pinch;
  });
  React.useEffect(() => {
    const el = root.current!;
    let from: { apart: number; x: number; y: number; el: HTMLElement } | null = null;
    let by = 1;
    const two = ([a, b]: TouchList) => ({ apart: Math.hypot(a!.clientX - b!.clientX, a!.clientY - b!.clientY), x: (a!.clientX + b!.clientX) / 2, y: (a!.clientY + b!.clientY) / 2 });
    const start = (e: TouchEvent) => {
      const inner = now.current.scroller();
      if (e.touches.length !== 2 || !inner) return;
      e.preventDefault();
      const at = two(e.touches);
      const box = inner.getBoundingClientRect();
      from = { ...at, x: at.x - box.left, y: at.y - box.top, el: inner };
      by = 1;
    };
    const move = (e: TouchEvent) => {
      if (!from || e.touches.length !== 2) return;
      e.preventDefault();
      const [least, most] = now.current.limits();
      by = Math.min(most, Math.max(least, two(e.touches).apart / from.apart));
      Object.assign(from.el.style, { transform: `scale(${by})`, transformOrigin: `${from.x}px ${from.y}px` });
    };
    const end = () => {
      if (!from) return;
      const { el: inner, x, y } = from;
      from = null;
      inner.style.transform = inner.style.transformOrigin = "";
      if (Math.abs(by - 1) < 0.02) return;
      const old = parseFloat(getComputedStyle(inner).zoom) || 1;
      const [left, top] = [inner.scrollLeft, inner.scrollTop];
      now.current.done(by);
      // In the units of the table, which has the new size once it is drawn.
      requestAnimationFrame(() => {
        inner.scrollLeft = left + x / old - x / (old * by);
        inner.scrollTop = top + y / old - y / (old * by);
      });
    };
    el.addEventListener("touchstart", start, { passive: false });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
    };
  }, [root]);
}
