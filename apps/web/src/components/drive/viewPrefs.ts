"use client";
import * as React from "react";

/** How Drive shows files, and whether the details panel is open; kept in this browser. */
export interface DriveViewPrefs {
  layout: "list" | "grid";
  details: boolean;
}

const KEY = "gleamsuite:drive-view";
const DEFAULTS: DriveViewPrefs = { layout: "list", details: false };
const listeners = new Set<() => void>();
let cached: { raw: string | null; prefs: DriveViewPrefs } | null = null;

function read(): DriveViewPrefs {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    /* storage blocked: the defaults apply */
  }
  if (cached && cached.raw === raw) return cached.prefs;
  let prefs = DEFAULTS;
  try {
    const saved = raw ? (JSON.parse(raw) as Partial<DriveViewPrefs>) : {};
    prefs = { layout: saved.layout === "grid" ? "grid" : "list", details: saved.details === true };
  } catch {
    /* unreadable: the defaults apply */
  }
  cached = { raw, prefs };
  return prefs;
}

export function setDriveViewPrefs(patch: Partial<DriveViewPrefs>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), ...patch }));
  } catch {
    /* storage blocked: the change lasts until the page is left */
    cached = { raw: null, prefs: { ...read(), ...patch } };
  }
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => e.key === KEY && fn();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
}

export function useDriveViewPrefs(): DriveViewPrefs {
  return React.useSyncExternalStore(subscribe, read, () => DEFAULTS);
}
