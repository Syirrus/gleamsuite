"use client";
import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { way } from "@gleamsuite/core";

/*
 * Files open in the web version for now, also from the app on the phone. This remembers, for as long as the window is
 * open, that someone came from there, and from which screen, so that "back" leads there again.
 *
 * The app and a file are two pages, but should feel like two screens. On the way there the file's own screen slides
 * in, and a cover that looks just like it stays until the file is ready (FileCover.tsx). On the way back a picture of
 * the file slides away, while the app is put up behind it.
 */

const KEY = "gleamsuite.app";
/** The app is never waited for longer than this. */
const LONGEST_WAIT = 1_500;

/** Which screen of the app is open; null when the person has left it. */
export function setInApp(path: string | null) {
  try {
    if (path) sessionStorage.setItem(KEY, path);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* no storage: back leads to Drive */
  }
}

const APP = /^\/m(\/[\w/-]*)?$/;
const inApp = () => {
  try {
    const path = sessionStorage.getItem(KEY);
    return path && APP.test(path) ? path : null;
  } catch {
    return null;
  }
};
const never = () => () => {};

/* ---------------- the cover ---------------- */

export interface Covered {
  href: string;
  name: string;
}
let cover: Covered | null = null;
const watching = new Set<() => void>();
const setCover = (next: Covered | null) => {
  if (cover === next) return;
  cover = next;
  watching.forEach((fn) => fn());
};
export const useCover = () =>
  React.useSyncExternalStore(
    (fn) => {
      watching.add(fn);
      return () => void watching.delete(fn);
    },
    () => cover,
    () => null,
  );
export const uncover = () => setCover(null);

/** The file the app opened, and how long the history was when it was there: as long as that is so, the app is one step back. */
let opened: { href: string; steps: number | null } | null = null;
export function openedFile(file: Covered) {
  opened = { href: file.href, steps: null };
  setCover(file);
}

/** For the pages of files: `there` once the file can be seen, or it is clear that it cannot. */
export function useFileThere(there: boolean) {
  React.useEffect(() => {
    if (!there) return;
    // Drawn first, then shown.
    let raf = requestAnimationFrame(() => (raf = requestAnimationFrame(uncover)));
    return () => cancelAnimationFrame(raf);
  }, [there]);
}

/* ---------------- the way back ---------------- */

const here = () => window.location.pathname + window.location.search + window.location.hash;

let arrived: (() => void) | null = null;
/** The app is up again. */
export function appIsBack() {
  arrived?.();
  arrived = null;
}

type Transition = { ready: Promise<void>; finished: Promise<void> };
const canSlide = () => "startViewTransition" in document && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function slideBack(leave: () => void) {
  // The keyboard would be in the picture.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  const go = () => {
    uncover();
    leave();
  };
  if (!canSlide()) return go();
  const root = document.documentElement;
  root.dataset.way = "back";
  const change = () =>
    new Promise<void>((there) => {
      arrived = there;
      setTimeout(there, LONGEST_WAIT);
      go();
    });
  const slide = (document as unknown as { startViewTransition: (change: () => Promise<void>) => Transition }).startViewTransition(change);
  // The same movement as between the screens of the app.
  const move = (part: "old" | "new", pose: (at: number) => string) => {
    const { steps, duration } = way(0, 1, 0);
    root.animate(steps.map((at) => ({ transform: `translateX(${pose(at)}%)` })), { duration, fill: "both", pseudoElement: `::view-transition-${part}(root)` });
  };
  slide.ready.then(
    () => {
      move("old", (at) => String(at * 104));
      move("new", (at) => String((at - 1) * 28));
    },
    () => {},
  );
  const done = () => void delete root.dataset.way;
  slide.finished.then(done, done);
}

/**
 * The phone's own ways back, such as Android's back gesture, get the same movement. The browser has gone back in the
 * history by then, but the page has not changed yet: the change is held until there is a picture of the file. Where the
 * browser shows a movement of its own, as an iPhone does for its back swipe, nothing is added to that.
 */
export function useBackFromFile() {
  React.useEffect(() => {
    let mine = false;
    const onBack = (e: PopStateEvent) => {
      const from = opened;
      if (mine || !from || !document.querySelector("[data-file-page]") || !APP.test(window.location.pathname)) return;
      if ((e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition || !canSlide()) return uncover();
      e.stopImmediatePropagation();
      const { state } = e;
      slideBack(() => {
        mine = true;
        window.dispatchEvent(new PopStateEvent("popstate", { state }));
        mine = false;
      });
    };
    window.addEventListener("popstate", onBack, true);
    return () => window.removeEventListener("popstate", onBack, true);
  }, []);
}

export interface Home {
  href: string;
  label: string;
  /** It is the app on the phone. */
  app: boolean;
  go: () => void;
}

/** Whether the page this window loaded first was one of the app's: its policy (proxy.ts) stays for all that follow. */
function beganInApp(): boolean {
  const [first] = performance.getEntriesByType("navigation");
  return !first || /^\/m(\/|$)/.test(new URL(first.name).pathname);
}

/** Where a file's way back leads: the app, or Drive. */
export function useHome(): Home {
  const router = useRouter();
  const path = usePathname();
  const app = React.useSyncExternalStore(never, inApp, () => null);
  React.useEffect(() => {
    if (opened?.href === here()) opened.steps ??= window.history.length;
  }, [path]);
  return React.useMemo(() => {
    if (!app) return { href: "/drive", label: "Back to Drive", app: false, go: () => router.push("/drive") };
    const go = () => {
      const below = opened?.href === here() && opened.steps === window.history.length;
      if (below) window.history.back();
      // A window that began with a document has the wider policy of those pages, which the app must not go on with.
      else if (!beganInApp()) window.location.assign(app);
      else slideBack(() => router.push(app));
    };
    return { href: app, label: "Back to the app", app: true, go };
  }, [app, router]);
}

/** What a link home needs. In the app a plain tap goes back instead of further. */
export const linkTo = ({ href, app, go }: Home) => ({
  href,
  onClick: (e: React.MouseEvent) => {
    if (!app || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    go();
  },
});

/** In the web version's own pages: whoever is here has left the app. */
export function LeftApp() {
  React.useEffect(() => setInApp(null), []);
  return null;
}
