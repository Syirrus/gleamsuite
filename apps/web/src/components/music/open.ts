"use client";
import * as React from "react";

/* Whether the whole screen shows what plays and how, and whether the queue stands beside the page on a computer. */

/** One of a few, the first until something else was chosen. `kept`: stays on this device under that name. */
function choice<const T extends string>(of: readonly [T, ...T[]], kept?: string) {
  let now: T = of[0];
  let read = !kept;
  const all = new Set<() => void>();
  const get = () => {
    if (!read) {
      read = true;
      try {
        now = of.find((o) => o === localStorage.getItem(kept!)) ?? now;
      } catch {
        /* private mode */
      }
    }
    return now;
  };
  const set = (to: T) => {
    if (get() === to) return;
    now = to;
    try {
      if (kept) localStorage.setItem(kept, to);
    } catch {
      /* private mode: this time only */
    }
    all.forEach((fn) => fn());
  };
  const subscribe = (fn: () => void) => (all.add(fn), () => void all.delete(fn));
  const use = () => React.useSyncExternalStore(subscribe, get, () => of[0]);
  return { set, use, get };
}
function flag(kept?: string, first = false) {
  const one = choice(first ? ["on", "off"] : ["off", "on"], kept);
  return { set: (to: boolean) => one.set(to ? "on" : "off"), use: () => one.use() === "on", get: () => one.get() === "on" };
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

/* ---- what the whole screen shows ---- */

export const LOOKS = ["tunnel", "aurora", "ridges", "halo", "bars"] as const;
/** The notes of the song: running past, in a book, falling on a keyboard. */
export const SCORES = ["run", "paper", "keys"] as const;
export type Look = (typeof LOOKS)[number] | (typeof SCORES)[number];
export const isScore = (l: string): boolean => (SCORES as readonly string[]).includes(l);
/** Off at first, and for each device by itself: a picture that moves takes from the battery. */
const look = choice(["off", ...LOOKS, ...SCORES], "gleamsuite.music.look");
export const useLook = look.use;
export const setLook = look.set;
const behind = flag("gleamsuite.music.behind", true);
export const useBehind = behind.use;
export const setBehind = behind.set;
const words = flag("gleamsuite.music.words");
export const useWordsOn = words.use;
export const setWordsOn = words.set;
