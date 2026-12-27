"use client";
import * as React from "react";
import { still } from "@/lib/motion";

/*
 * What a screen showed last, in memory for as long as the app is open. It is there at once when the screen is opened
 * again, and is brought up to date behind it. Signing out loads the page anew, which empties this.
 */
const kept = new Map<string, unknown>();

export function useKept<T>(key: string, fetch: () => Promise<T>): { data: T | null; error: unknown; reload: () => void } {
  const [now, set] = React.useState<{ key: string; data: T | null; error: unknown }>(() => ({ key, data: (kept.get(key) as T | undefined) ?? null, error: null }));
  if (now.key !== key) set({ key, data: (kept.get(key) as T | undefined) ?? null, error: null });
  const get = React.useRef(fetch);
  React.useLayoutEffect(() => {
    get.current = fetch;
  });
  const turn = React.useRef(0);
  const reload = React.useCallback(() => {
    const mine = ++turn.current;
    const done = async (data: T | null, error: unknown) => {
      if (mine !== turn.current) return;
      if (data) kept.set(key, data);
      await still();
      if (mine === turn.current) set((was) => (was.key === key ? { key, data: data ?? was.data, error } : was));
    };
    get.current().then((data) => done(data, null), (error: unknown) => done(null, error));
  }, [key]);
  React.useEffect(() => {
    reload();
    return () => void turn.current++;
  }, [reload]);
  return { data: now.data, error: now.error, reload };
}

/** Gets a list before anyone asks for it. */
export function warm<T>(key: string, fetch: () => Promise<T>) {
  if (!kept.has(key)) fetch().then((data) => void (kept.has(key) || kept.set(key, data)), () => {});
}

/** What belongs to someone no longer is not shown again. */
export const letGo = (key: string) => void kept.delete(key);
/** The same for everything that begins so. */
export const letGoAll = (start: string) => [...kept.keys()].forEach((key) => key.startsWith(start) && kept.delete(key));

/** How far a screen was scrolled when a file was opened from it. */
export const places = new Map<string, number>();
/** Files that were tapped: their screen has a name and the right shape from the first moment. */
export const tapped = new Map<string, { name: string; kind: string }>();
/** Names of folders that were tapped, so that a folder has its title from the first moment. */
export const names = new Map<string, string>();
