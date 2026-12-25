"use client";
import * as React from "react";

/*
 * Files open in the web version for now, also from the app on the phone. This remembers, for as long as the window is
 * open, that someone came from there, so that "back" leads there again.
 */

const KEY = "gleamsuite.app";

export function setInApp(on: boolean) {
  try {
    if (on) sessionStorage.setItem(KEY, "1");
    else sessionStorage.removeItem(KEY);
  } catch {
    /* no storage: back leads to Drive */
  }
}

const inApp = () => {
  try {
    return sessionStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
};
const never = () => () => {};

/** Where a file's way back leads: the app, or Drive. */
export function useHome(): { href: string; label: string } {
  const app = React.useSyncExternalStore(never, inApp, () => false);
  return app ? { href: "/m", label: "Back to the app" } : { href: "/drive", label: "Back to Drive" };
}

/** In the web version's own pages: whoever is here has left the app. */
export function LeftApp() {
  React.useEffect(() => setInApp(false), []);
  return null;
}
