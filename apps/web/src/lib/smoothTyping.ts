"use client";
import * as React from "react";

const KEY = "gleamsuite.smooth-typing";
const FADE_KEY = "gleamsuite.letter-fade";
const EVENT = "gs:smooth-typing";

const chosen = () => {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
};

/** How new letters come in. An extra, so they simply appear until someone asks for more. */
export type Letters = "off" | "on" | "ink";
const lettersChosen = (): Letters => {
  try {
    const kept = localStorage.getItem(FADE_KEY);
    return kept === "on" || kept === "ink" ? kept : "off";
  } catch {
    return "off";
  }
};

/** What can be chosen about the gliding cursor. The first of each is what people get who never chose. */
export const CURSOR_OPTIONS = {
  speed: ["normal", "quick", "relaxed"],
  blink: ["normal", "soft", "solid"],
  width: ["normal", "thin", "thick"],
  color: ["text", "accent"],
} as const;
export type CursorOption = keyof typeof CURSOR_OPTIONS;
export type CursorLook = { [K in CursorOption]: (typeof CURSOR_OPTIONS)[K][number] };

const lookKey = (option: CursorOption) => `gleamsuite.cursor-${option}`;

/** One of the allowed choices, whatever is stored. */
function picked<K extends CursorOption>(option: K): CursorLook[K] {
  const allowed: readonly string[] = CURSOR_OPTIONS[option];
  let kept: string | null = null;
  try {
    kept = localStorage.getItem(lookKey(option));
  } catch {
    /* private mode */
  }
  return (kept && allowed.includes(kept) ? kept : allowed[0]) as CursorLook[K];
}
export const cursorLook = (): CursorLook => ({ speed: picked("speed"), blink: picked("blink"), width: picked("width"), color: picked("color") });

/** Phones and tablets draw their own cursor with handles to drag, and some people ask their system for less motion. */
const UNSUITED = "(pointer: coarse), (prefers-reduced-motion: reduce)";

/** Whether the cursor glides here and now: wanted by the person, and suited to the device. */
export const smoothTyping = () => typeof window !== "undefined" && chosen() && !window.matchMedia(UNSUITED).matches;

/** How new letters come in here and now. Browsers from before 2025 may lack what the effects are made with; letters then simply appear. */
export const letterEffect = (): Letters => (typeof window === "undefined" || !canFade() || window.matchMedia(UNSUITED).matches ? "off" : lettersChosen());
/** How spoken words come in: like letters where someone chose that, and otherwise with a soft fade, as they land whole. */
export const wordEffect = (): Letters => (typeof window === "undefined" || !canFade() || !smoothTyping() ? "off" : lettersChosen() === "off" ? "on" : lettersChosen());
const canFade = () => typeof CSS !== "undefined" && "highlights" in CSS;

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

/** Remembers a choice in this browser and applies it at once. */
function choose(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode: nothing to remember it in */
  }
  window.dispatchEvent(new Event(EVENT));
}
const setSmooth = (on: boolean) => choose(KEY, on ? "on" : "off");
const setLetters = (letters: Letters) => choose(FADE_KEY, letters);

/** One choice about the cursor, and a way to change it. */
export function useCursorOption(option: CursorOption): [string, (value: string) => void] {
  const value = React.useSyncExternalStore<string>(onSmoothTyping, () => picked(option), () => CURSOR_OPTIONS[option][0]);
  const set = React.useCallback((next: string) => choose(lookKey(option), next), [option]);
  return [value, set];
}

/** The choices for this browser, and ways to change them. A screen's speed differs per device, so they are not kept in the account. */
export function useTypingChoices() {
  const smooth = React.useSyncExternalStore(onSmoothTyping, chosen, () => true);
  const letters = React.useSyncExternalStore<Letters>(onSmoothTyping, lettersChosen, () => "off");
  const lettersWork = React.useSyncExternalStore(onSmoothTyping, canFade, () => true);
  const suited = React.useSyncExternalStore(onSmoothTyping, () => !window.matchMedia(UNSUITED).matches, () => true);
  return { smooth, setSmooth, letters, setLetters, lettersWork, suited };
}
