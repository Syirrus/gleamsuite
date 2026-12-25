"use client";
import * as React from "react";

/*
 * Files open in the web version for now, also from the app on the phone. This remembers, for as long as the window is
 * open, that someone came from there, and from which screen, so that "back" leads there again.
 */

const KEY = "gleamsuite.app";

/** Which screen of the app is open; null when the person has left it. */
export function setInApp(path: string | null) {
  try {
    if (path) sessionStorage.setItem(KEY, path);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* no storage: back leads to Drive */
  }
}

const inApp = () => {
  try {
    const path = sessionStorage.getItem(KEY);
    return path && /^\/m(\/[\w/-]*)?$/.test(path) ? path : null;
  } catch {
    return null;
  }
};
const never = () => () => {};

/** Where a file's way back leads: the app, or Drive. */
export function useHome(): { href: string; label: string } {
  const app = React.useSyncExternalStore(never, inApp, () => null);
  return app ? { href: app, label: "Back to the app" } : { href: "/drive", label: "Back to Drive" };
}

/** In the web version's own pages: whoever is here has left the app. */
export function LeftApp() {
  React.useEffect(() => setInApp(null), []);
  return null;
}
