"use client";
import * as React from "react";

/*
 * Swipes that go along with the finger. A movement belongs to the page until it is clearly sideways, and never starts
 * on something that itself moves sideways, such as a wide table or a map.
 */

export interface Drag {
  /** How far, in pixels, with the finger: right and down are positive. */
  move: (by: number) => void;
  /** Let go; `speed` in pixels a millisecond. */
  end: (by: number, speed: number) => void;
}

const SLOP = 10;

function movesSideways(target: EventTarget | null, root: HTMLElement): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== root; el = el.parentElement) {
    if (el.matches("input[type=range], input[type=color], canvas, video, [data-no-swipe]")) return true;
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}

/** `begin` is asked once a movement has a direction, and says what goes along with it, if anything does. */
export function useSwipe(root: React.RefObject<HTMLElement | null>, axis: "x" | "y", begin: (direction: 1 | -1, target: EventTarget | null) => Drag | null) {
  const ask = React.useRef(begin);
  React.useLayoutEffect(() => {
    ask.current = begin;
  });
  React.useEffect(() => {
    const el = root.current;
    if (!el) return;
    let from: { x: number; y: number; target: EventTarget | null } | null = null;
    let drag: Drag | null = null;
    let last: { at: number; t: number }[] = [];
    const along = (t: Touch) => (axis === "x" ? t.clientX - from!.x : t.clientY - from!.y);
    const start = (e: TouchEvent) => {
      if (e.touches.length > 1) return off();
      const t = e.touches[0]!;
      from = { x: t.clientX, y: t.clientY, target: e.target };
      drag = null;
      last = [];
    };
    const move = (e: TouchEvent) => {
      if (!from) return;
      const t = e.touches[0]!;
      const by = along(t);
      if (!drag) {
        const across = axis === "x" ? t.clientY - from.y : t.clientX - from.x;
        if (Math.abs(by) < SLOP && Math.abs(across) < SLOP) return;
        const selecting = !!window.getSelection()?.toString();
        if (Math.abs(by) < 1.3 * Math.abs(across) || selecting || (axis === "x" && movesSideways(from.target, el))) return void (from = null);
        drag = ask.current(by > 0 ? 1 : -1, from.target);
        if (!drag) return void (from = null);
      }
      if (e.cancelable) e.preventDefault();
      last = [...last.filter((p) => e.timeStamp - p.t < 90), { at: by, t: e.timeStamp }];
      drag.move(by);
    };
    const drop = () => {
      const [first, now] = [last[0], last.at(-1)];
      if (drag) drag.end(now?.at ?? 0, first && now && now.t > first.t ? (now.at - first.at) / (now.t - first.t) : 0);
      from = drag = null;
    };
    // Taken over by the phone, or by a second finger: as if it had not been.
    const off = () => {
      drag?.end(0, 0);
      from = drag = null;
    };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", drop);
    el.addEventListener("touchcancel", off);
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", drop);
      el.removeEventListener("touchcancel", off);
    };
  }, [root, axis]);
}

/** Whether a swipe that ended here carries on to the end. */
export const carriesOn = (by: number, speed: number, size: number) => speed > 0.35 || (by > size * 0.42 && speed > -0.15);

const apple = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/**
 * The left edge of an iPhone belongs to its own back swipe, which shows an old picture of the screen below, and goes
 * back even where a swipe should bring the menu. This keeps it from starting, so that the app's own swipe, with the
 * real screens, works from the edge too. A tap there goes to what lies below.
 */
export function EdgeStrip() {
  const box = React.useRef<HTMLDivElement>(null);
  const [on, setOn] = React.useState(false);
  React.useEffect(() => setOn(apple()), []);
  React.useEffect(() => {
    const el = box.current;
    if (!el) return;
    let from: Touch | null = null;
    const start = (e: TouchEvent) => {
      if (e.cancelable) e.preventDefault();
      from = e.touches.length === 1 ? e.touches[0]! : null;
    };
    const end = (e: TouchEvent) => {
      const at = e.changedTouches[0];
      if (!from || !at || Math.hypot(at.clientX - from.clientX, at.clientY - from.clientY) > SLOP) return;
      el.style.pointerEvents = "none";
      const below = document.elementFromPoint(at.clientX, at.clientY);
      el.style.pointerEvents = "";
      if (below instanceof HTMLElement) below.click();
    };
    el.addEventListener("touchstart", start, { passive: false });
    el.addEventListener("touchend", end);
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchend", end);
    };
  }, [on]);
  return on ? React.createElement("div", { ref: box, className: "app-edge", "aria-hidden": true }) : null;
}
