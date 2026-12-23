"use client";
import * as React from "react";
import { TEXT_EFFECTS, type TextEffect } from "@gleamsuite/core";

const KEY = "gleamsuite.text-effect";
const EVENT = "gs:text-effect";

const chosen = (): TextEffect => {
  try {
    const kept = localStorage.getItem(KEY) as TextEffect | null;
    return kept && TEXT_EFFECTS.includes(kept) ? kept : TEXT_EFFECTS[0];
  } catch {
    return TEXT_EFFECTS[0];
  }
};

function onChange(changed: () => void): () => void {
  window.addEventListener(EVENT, changed);
  window.addEventListener("storage", changed);
  return () => {
    window.removeEventListener(EVENT, changed);
    window.removeEventListener("storage", changed);
  };
}

function set(effect: TextEffect) {
  try {
    localStorage.setItem(KEY, effect);
  } catch {
    /* private mode: nothing to remember it in */
  }
  window.dispatchEvent(new Event(EVENT));
}

/** How the assistant's answers come in, as chosen in this browser, and a way to change it. */
export function useTextEffect(): [TextEffect, (effect: TextEffect) => void] {
  return [React.useSyncExternalStore<TextEffect>(onChange, chosen, () => TEXT_EFFECTS[0]), set];
}

const LESS_MOTION = "(prefers-reduced-motion: reduce)";
const onMotion = (changed: () => void) => {
  const query = window.matchMedia(LESS_MOTION);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
/** Whether this device is set to show less motion; answers then simply appear. */
export const useLessMotion = () => React.useSyncExternalStore(onMotion, () => window.matchMedia(LESS_MOTION).matches, () => false);
