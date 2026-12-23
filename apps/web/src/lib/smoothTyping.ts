"use client";
import * as React from "react";

const KEY = "gleamsuite.smooth-typing";
const EVENT = "gs:smooth-typing";

const chosen = () => {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
};

/** Phones and tablets draw their own cursor with handles to drag, and some people ask their system for less motion. */
const UNSUITED = "(pointer: coarse), (prefers-reduced-motion: reduce)";

/** Whether the cursor glides here and now: wanted by the person, and suited to the device. */
export const smoothTyping = () => typeof window !== "undefined" && chosen() && !window.matchMedia(UNSUITED).matches;

/** Calls back when that may have changed. Returns how to stop. */
export function onSmoothTyping(changed: () => void): () => void {
  const device = window.matchMedia(UNSUITED);
  window.addEventListener(EVENT, changed);
  window.addEventListener("storage", changed);
  device.addEventListener("change", changed);
  return () => {
    window.removeEventListener(EVENT, changed);
    window.removeEventListener("storage", changed);
    device.removeEventListener("change", changed);
  };
}

/** The choice for this browser, and a way to change it. A screen's speed differs per device, so it is not kept in the account. */
export function useSmoothTyping(): { on: boolean; suited: boolean; set: (on: boolean) => void } {
  const on = React.useSyncExternalStore(onSmoothTyping, chosen, () => true);
  const suited = React.useSyncExternalStore(onSmoothTyping, () => !window.matchMedia(UNSUITED).matches, () => true);
  const set = React.useCallback((next: boolean) => {
    try {
      localStorage.setItem(KEY, next ? "on" : "off");
    } catch {
      /* private mode: nothing to remember it in */
    }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return { on, suited, set };
}
