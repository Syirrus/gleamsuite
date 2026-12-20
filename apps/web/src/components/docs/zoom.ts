"use client";
import * as React from "react";

/** How large documents are shown, in percent. Kept per browser, as a viewing choice, not in the document. */
export const DOC_ZOOMS = [50, 75, 90, 100, 125, 150, 200] as const;
const KEY = "gleamsuite:docs-zoom";
const listeners = new Set<() => void>();

function read(): number {
  if (typeof window === "undefined") return 100;
  const n = Number(window.localStorage.getItem(KEY));
  return (DOC_ZOOMS as readonly number[]).includes(n) ? n : 100;
}

export function setDocZoom(zoom: number) {
  window.localStorage.setItem(KEY, String(zoom));
  for (const l of listeners) l();
}

export function useDocZoom(): number {
  return React.useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    read,
    () => 100,
  );
}
