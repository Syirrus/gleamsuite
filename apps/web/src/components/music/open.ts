"use client";
import * as React from "react";

/* Whether the whole screen shows what plays, and whether the queue stands beside the page on a computer. */

function flag(kept?: string) {
  let on = false;
  let read = !kept;
  const all = new Set<() => void>();
  const get = () => {
    if (!read) {
      read = true;
      try {
        on = localStorage.getItem(kept!) === "on";
      } catch {
        /* private mode */
      }
    }
    return on;
  };
  const set = (to: boolean) => {
    if (get() === to) return;
    on = to;
    try {
      if (kept) localStorage.setItem(kept, to ? "on" : "off");
    } catch {
      /* private mode: this time only */
    }
    all.forEach((fn) => fn());
  };
  const use = () => React.useSyncExternalStore((fn) => (all.add(fn), () => void all.delete(fn)), get, () => false);
  return { set, use, get };
}

const whole = flag();
export const useNowOpen = whole.use;
export const setNowOpen = whole.set;
let leave: (() => void) | null = null;
/** The screen says how it goes away, with its cover back to where it came from. */
export const onLeave = (fn: (() => void) | null) => void (leave = fn);
export const closeNow = () => leave?.();

const beside = flag("gleamsuite.music.queue");
export const useQueueBeside = beside.use;
export const setQueueBeside = beside.set;
