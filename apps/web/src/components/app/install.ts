"use client";
import * as React from "react";

/** The phone's own question whether to install the app: Android offers it, an iPhone does not. */
interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let offer: InstallPrompt | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((fn) => fn());
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    // Asked for in the app's own words, when the person wants it.
    e.preventDefault();
    offer = e as InstallPrompt;
    tell();
  });
  window.addEventListener("appinstalled", () => {
    offer = null;
    tell();
  });
}

const subscribe = (fn: () => void) => {
  const mode = window.matchMedia("(display-mode: standalone)");
  listeners.add(fn);
  mode.addEventListener("change", fn);
  return () => {
    listeners.delete(fn);
    mode.removeEventListener("change", fn);
  };
};

/** Opened from the home screen, and not in a browser. */
export const useInstalled = () =>
  React.useSyncExternalStore(subscribe, () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true, () => true);

/** Asks to install, where the phone lets an app ask. */
export function useInstallOffer(): (() => Promise<boolean>) | null {
  const now = React.useSyncExternalStore(subscribe, () => offer, () => null);
  return React.useMemo(
    () =>
      now &&
      (async () => {
        await now.prompt();
        const { outcome } = await now.userChoice;
        offer = null;
        tell();
        return outcome === "accepted";
      }),
    [now],
  );
}

export type Phone = "iphone" | "android" | "computer";
export function phoneOf(agent: string, touches: number): Phone {
  if (/iPhone|iPod|iPad/.test(agent) || (/Macintosh/.test(agent) && touches > 1)) return "iphone";
  return /Android/.test(agent) ? "android" : "computer";
}
