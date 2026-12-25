"use client";
import * as React from "react";
import { TEXT_EFFECTS, type TextEffect } from "@gleamsuite/core";
import { choosePrefs, keptPrefs, onPrefs } from "./accountPrefs";

const chosen = (): TextEffect => keptPrefs().effect ?? TEXT_EFFECTS[0];
const set = (effect: TextEffect) => choosePrefs({ effect });

/** How the assistant's answers come in, as the person chose, and a way to change it. */
export function useTextEffect(): [TextEffect, (effect: TextEffect) => void] {
  return [React.useSyncExternalStore<TextEffect>(onPrefs, chosen, () => TEXT_EFFECTS[0]), set];
}

const LESS_MOTION = "(prefers-reduced-motion: reduce)";
const onMotion = (changed: () => void) => {
  const query = window.matchMedia(LESS_MOTION);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
/** Whether this device is set to show less motion; answers then simply appear. */
export const useLessMotion = () => React.useSyncExternalStore(onMotion, () => window.matchMedia(LESS_MOTION).matches, () => false);
