"use client";
import * as React from "react";
import { PICTURE_FILE, READABLE_PICTURE, type HeldFile } from "@gleamsuite/core";
import { api, patience } from "./api";
import { readsHere, useAnonymizer } from "./anonymizer";

/*
 * Files that have to be looked through before the assistant may read them. Whoever needs that asks here, and the
 * screen for it opens over whatever is there. See components/editor/Review.tsx.
 */

export interface ToLook {
  id: string;
  name: string;
  mime?: string | null;
  /** It is open in an editor, where it changes all the time: once it was looked through, only what is new and private is asked about. */
  open?: boolean;
  /** Its pages that are pictures are to be read as well. */
  rest?: boolean;
}
export interface Ask {
  /** One for each time the screen opens. */
  n: number;
  files: ToLook[];
  done: (ready: string[]) => void;
}
let ask: Ask | null = null;
let opened = 0;
const waiting = new Set<() => void>();
const say = (next: Ask | null) => {
  ask = next;
  waiting.forEach((fn) => fn());
};
export const useAsked = (): Ask | null =>
  React.useSyncExternalStore(
    (fn) => {
      waiting.add(fn);
      return () => void waiting.delete(fn);
    },
    () => ask,
    () => null,
  );

/**
 * Shows these files one after another. Comes back with those the person finished; none when they closed it at once.
 * When the screen is open already, they come after the ones that are in it.
 */
export function lookThrough(files: ToLook[]): Promise<string[]> {
  if (!files.length) return Promise.resolve([]);
  const open = ask;
  return new Promise((go) =>
    say({
      n: open?.n ?? ++opened,
      files: open ? [...open.files, ...files.filter((f) => !open.files.some((o) => o.id === f.id))] : files,
      done: (ready) => {
        open?.done(ready);
        say(null);
        go(ready);
      },
    }),
  );
}

export type Looked = Record<string, "ready" | "changed">;
const lookedOf = async (ids: string[]): Promise<Looked> => (ids.length ? (await api<{ files: Looked }>("/anonymizer/files", { body: { ids: ids.slice(0, 500) } })).files : {});

/** Files that cannot be looked through, as the screen found out, or that the person leaves out. They are not asked about again. */
export const closed = new Set<string>();
/** A picture that never leaves this place: nothing on the person's own network can put it into words. */
export const staysHere = (f: Pick<ToLook, "name" | "mime">, reads = readsHere()) => (!!f.mime?.startsWith("image/") || PICTURE_FILE.test(f.name)) && !(reads && READABLE_PICTURE.test(f.name));
const canOpen = (f: ToLook) => !closed.has(f.id) && !staysHere(f);

/** Before a message goes: what was attached and not looked through yet is shown. False when the person closed that. */
export async function mayGo(files: ToLook[]): Promise<boolean> {
  const open = files.filter(canOpen);
  const looked = await lookedOf(open.map((f) => f.id)).catch((): Looked => ({}));
  const todo = open.filter((f) => (f.open ? !looked[f.id] : looked[f.id] !== "ready"));
  const now = await lookThrough(todo);
  return todo.every((f) => now.includes(f.id) || closed.has(f.id));
}

const asked = new Set<string>();
/** Shows what was just attached, once. `ready`: it is all there, and nothing else is on the screen. */
export function useLookAtNew(files: ToLook[], ready: boolean) {
  const on = !!useAnonymizer()?.on;
  const list = React.useRef(files);
  React.useLayoutEffect(() => {
    list.current = files;
  });
  const key = files.map((f) => f.id).join(" ");
  React.useEffect(() => {
    if (!on || !ready) return;
    const fresh = list.current.filter((f) => !asked.has(f.id));
    if (!fresh.length) return;
    for (const f of fresh) asked.add(f.id);
    void mayGo(fresh);
  }, [on, ready, key]);
}

patience.look = async (files: HeldFile[]) => {
  const todo = files.filter((f) => f.state !== "cannot");
  if (document.hidden || todo.length < files.length) return false;
  const now = await lookThrough(todo);
  return todo.every((f) => now.includes(f.id));
};

/** For the shields beside files. Null while the anonymizer is off, as there is nothing to show then. */
export function useLooked(ids: string[]): Looked | null {
  const on = !!useAnonymizer()?.on;
  const key = ids.join(" ");
  const [looked, setLooked] = React.useState<Looked>({});
  React.useEffect(() => {
    if (!on || !key) return;
    let gone = false;
    const get = () => void lookedOf(key.split(" ")).then((l) => gone || setLooked(l), () => {});
    get();
    window.addEventListener("gs:looked", get);
    return () => {
      gone = true;
      window.removeEventListener("gs:looked", get);
    };
  }, [on, key]);
  return on ? looked : null;
}
