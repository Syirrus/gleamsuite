"use client";
import * as React from "react";
import { usePathname } from "next/navigation";

/*
 * Where someone is in the app: the chat, and what lies on top of it, bottom to top. Every step is an entry in the
 * browser's history, so Android's back button and iPhone's back swipe do what they do in other apps. Nothing is
 * loaded from the server on the way: the chat below stays as it is.
 */

export const HOME = "/m";
export const chatPath = (id: string | null) => (id ? `${HOME}/c/${id}` : HOME);
export const serverPath = (id?: string) => `${HOME}/sys-admin${id ? `/${id}` : ""}`;
export const musicPath = (path = "") => `${HOME}/music${path ? `/${path}` : ""}`;
export const folderPath = (id: string | null) => (id ? `${HOME}/drive/${id}` : `${HOME}/drive`);

export type Screen = { at: "chat"; id: string | null } | { at: "research" } | { at: "music"; path: string } | { at: "servers" } | { at: "server"; id: string } | { at: "addons" } | { at: "drive"; folder: string | null } | { at: "file"; id: string } | { at: "settings" } | { at: "look" } | { at: "install" } | { at: "notify" } | { at: "lock" } | { at: "devices" };

/** The screens behind the settings, by their address. */
const SETTINGS: Record<string, Screen> = { appearance: { at: "look" }, notifications: { at: "notify" }, lock: { at: "lock" }, devices: { at: "devices" }, install: { at: "install" }, addons: { at: "addons" } };

export function screenOf(path: string): Screen {
  const [, , first, id, more] = path.split("/");
  switch (first) {
    case "c":
      return { at: "chat", id: id ?? null };
    case "research":
      return { at: "research" };
    case "music":
      return { at: "music", path: [id, more].filter(Boolean).join("/") };
    case "sys-admin":
      return id ? { at: "server", id } : { at: "servers" };
    case "drive":
      return { at: "drive", folder: id ?? null };
    case "file":
      return id ? { at: "file", id } : { at: "drive", folder: null };
    case "settings":
      return SETTINGS[id ?? ""] ?? { at: "settings" };
    default:
      return { at: "chat", id: null };
  }
}

/** What lies below a screen that was opened by its address. */
export function stackFor(path: string): string[] {
  const { at, ...rest } = screenOf(path);
  if (at === "chat") return [path];
  if (Object.values(SETTINGS).some((s) => s.at === at)) return [HOME, `${HOME}/settings`, path];
  if (at === "file" || ("folder" in rest && rest.folder)) return [HOME, folderPath(null), path];
  if (at === "music" && "path" in rest && rest.path) return [HOME, musicPath(), path];
  if (at === "server") return [HOME, serverPath(), path];
  return [HOME, path];
}

interface Entry {
  gsStack?: string[];
  /** The entry before this one is the screen below it. */
  gsBelow?: boolean;
}
const entry = () => (window.history.state ?? {}) as Entry;

let stack: string[] | null = null;
/** The new chat below another screen got its address meanwhile: put right when it comes back to the front. */
let settled: string | null = null;
/** How it was when the person went to a file in the web version: the way back leads to the same. */
let left: string[] | null = null;
/** The browser moved the last step by itself already, as the back swipe of an iPhone does. */
let shown = false;
let asked = false;
const listeners = new Set<() => void>();
const inside = () => /^\/m(\/|$)/.test(window.location.pathname);

const read = (): string[] => {
  const here = window.location.pathname;
  const kept = [entry().gsStack, left].find((s) => Array.isArray(s) && s.at(-1) === here);
  return kept ?? stackFor(here);
};
const tell = (next: string[]) => {
  stack = next;
  listeners.forEach((fn) => fn());
};
const write = (how: "pushState" | "replaceState", next: string[], below = false) => {
  shown = false;
  window.history[how]({ gsStack: next, gsBelow: below } satisfies Entry, "", next.at(-1));
  tell(next);
};
const now = () => (stack ??= read());

function onBack(e: PopStateEvent) {
  // Only newer browsers say so. On an older iPhone, a step nobody asked the app for was the back swipe.
  shown = (e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition ?? (!asked && /iP(hone|ad|od)/.test(navigator.userAgent));
  asked = false;
  // Out of the app, to a page that is none of its screens.
  if (!inside()) return;
  const next = read();
  if (settled && next[0] === HOME) {
    const put = [settled, ...next.slice(1)];
    if (next.length === 1) settled = null;
    return write("replaceState", put, entry().gsBelow);
  }
  tell(next);
}

const subscribe = (fn: () => void) => {
  if (!listeners.size) window.addEventListener("popstate", onBack);
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
    if (listeners.size) return;
    window.removeEventListener("popstate", onBack);
    left = stack;
    stack = settled = null;
  };
};

export const nav = {
  /** Puts a screen on top of what is there. */
  open: (path: string) => void (now().at(-1) !== path && write("pushState", [...now(), path], true)),
  /** Goes to a chat, with nothing on top of it. */
  chat: (id: string | null) => {
    settled = null;
    const path = chatPath(id);
    if (now().length > 1 || now()[0] !== path) write("pushState", [path]);
  },
  /** A new chat has got its address. */
  named: (id: string) => {
    const path = chatPath(id);
    if (now()[0] === path) return;
    if (now().length > 1) settled = path;
    write("replaceState", [path, ...now().slice(1)], entry().gsBelow);
  },
  back: () => {
    if (now().length < 2) return;
    if (entry().gsBelow) {
      asked = true;
      window.history.back();
    } else write("replaceState", now().slice(0, -1));
  },
};

export const alreadyShown = () => shown;

/** The screens, bottom to top. */
export function useStack(): string[] {
  const path = usePathname();
  const [first] = React.useState(() => (left?.at(-1) === path ? left : stackFor(path)));
  // Coming from a page of the web version, the first drawing happens before the browser has the new address.
  return React.useSyncExternalStore(subscribe, () => (stack || inside() ? now() : first), () => first);
}
