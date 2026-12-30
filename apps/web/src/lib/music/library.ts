"use client";
import * as React from "react";
import type { music } from "@gleamsuite/core";
import { shared } from "@/lib/addons";
import { api, errorMessage } from "@/lib/api";
import { still } from "@/lib/motion";
import { letGoAll } from "@/components/app/kept";
import { MUSIC_API } from "./player";

/*
 * The library, as far as it was looked at. The lists can be very long, so they come in parts, for what is on the
 * screen; what came once stays for as long as the page does, or until there is other music.
 */

export const get = <T,>(path: string) => api<T>(`${MUSIC_API}${path}`, { prompt: true });

export interface Home {
  state: music.MusicState;
  recent: music.Recent[];
  fresh: music.Album[];
}

/* ---- long lists ---- */

const PART = 100;
interface Kept {
  total: number | null;
  letters: [string, number][];
  parts: Map<number, unknown[]>;
  asked: Set<number>;
  error: string | null;
  hears: Set<() => void>;
  turn: number;
}
const lists = new Map<string, Kept>();
const keptAt = (path: string): Kept => {
  let one = lists.get(path);
  if (!one) lists.set(path, (one = { total: null, letters: [], parts: new Map(), asked: new Set(), error: null, hears: new Set(), turn: 0 }));
  return one;
};
async function ask(path: string, one: Kept, part: number) {
  if (one.asked.has(part)) return;
  one.asked.add(part);
  const { turn } = one;
  try {
    const got = await get<music.MusicList<unknown>>(`${path}${path.includes("?") ? "&" : "?"}offset=${part * PART}&limit=${PART}`);
    await still();
    if (turn !== one.turn) return;
    Object.assign(one, { total: got.total, letters: got.letters, error: null });
    one.parts.set(part, got.items);
  } catch (err) {
    one.asked.delete(part);
    if (turn !== one.turn) return;
    one.error = errorMessage(err);
  }
  one.hears.forEach((fn) => fn());
}
export interface Long<T> {
  /** Null until it is known. */
  total: number | null;
  letters: [string, number][];
  error: string | null;
  /** Null while it is on its way. */
  at: (i: number) => T | null;
  /** These are on the screen. */
  want: (from: number, to: number) => void;
  again: () => void;
}
export function useLong<T>(path: string): Long<T> {
  const [, drawn] = React.useReducer((n: number) => n + 1, 0);
  const one = keptAt(path);
  React.useEffect(() => {
    one.hears.add(drawn);
    void ask(path, one, 0);
    return () => void one.hears.delete(drawn);
  }, [path, one]);
  const want = React.useCallback(
    (from: number, to: number) => {
      for (let p = Math.floor(from / PART); p <= Math.floor(Math.max(from, to - 1) / PART); p++) if (one.total === null ? !p : p * PART < one.total) void ask(path, one, p);
    },
    [path, one],
  );
  return { total: one.total, letters: one.letters, error: one.error, at: (i) => (one.parts.get(Math.floor(i / PART))?.[i % PART] as T | undefined) ?? null, want, again: () => void ask(path, one, 0) };
}

/* ---- what there is, and whether it is being read ---- */

const state = shared(() => get<music.MusicState>("/state"));
let version: number | null = null;
const EMPTY = { data: null, error: null };
const changes = new Set<() => void>();
/** There is other music than before, or other playlists: whoever shows some asks for it again. */
export const useChanges = (fn: () => void) => {
  const latest = React.useRef(fn);
  React.useLayoutEffect(() => {
    latest.current = fn;
  });
  React.useEffect(() => {
    const go = () => latest.current();
    changes.add(go);
    return () => void changes.delete(go);
  }, []);
};
const changed = () => changes.forEach((fn) => fn());
/** Every answer with the state in it goes by here. */
export function takeState(next: music.MusicState) {
  const other = version !== null && version !== next.version;
  version = next.version;
  state.set(next);
  if (!other) return;
  letGoAll("music:");
  for (const [path, one] of lists) {
    one.turn++;
    one.asked.clear();
    // Those on the screen stay as they are until the new ones are there.
    if (one.hears.size) void ask(path, one, 0).then(() => [...one.parts.keys()].forEach((p) => p && one.parts.delete(p)));
    else lists.delete(path);
  }
  changed();
}
/** Asked again and again while the folder is read, so that what is found shows up. */
export function useMusicState(): { state: music.MusicState | null; error: string | null; look: () => Promise<void> } {
  const { data, error } = React.useSyncExternalStore(state.subscribe, state.now, () => EMPTY);
  const busy = !!data?.looking;
  React.useEffect(() => {
    const load = () => !document.hidden && void get<music.MusicState>("/state").then(takeState, () => {});
    if (!state.now().data) void state.load();
    if (!busy) return;
    const t = setInterval(load, 2_500);
    return () => clearInterval(t);
  }, [busy]);
  return { state: data, error, look: async () => takeState(await api<music.MusicState>(`${MUSIC_API}/look`, { method: "POST" })) };
}

export const switchNotes = async (on: boolean) => takeState(await api<music.MusicState>(`${MUSIC_API}/notes`, { method: "PUT", body: { on } }));

let waiting: Promise<void> | null = null;
/** Something was looked up or taken back: the server puts it in its place within a second or a few. */
export function stateSoon(): Promise<void> {
  return (waiting ??= (async () => {
    const from = version;
    for (let n = 0; n < 12; n++) {
      const next = await get<music.MusicState>("/state").catch(() => null);
      if (next) takeState(next);
      if (next && !next.ordering && next.version !== from) return;
      await new Promise((r) => setTimeout(r, 400 + n * 150));
    }
  })().finally(() => (waiting = null)));
}

/* ---- playlists ---- */

const playlists = shared(() => get<{ playlists: music.Playlist[] }>("/playlists").then((r) => r.playlists));
export function usePlaylists() {
  const { data, error } = React.useSyncExternalStore(playlists.subscribe, playlists.now, () => EMPTY);
  React.useEffect(() => void playlists.load(), []);
  return { lists: data, error, load: playlists.load };
}
const done = async <T,>(what: Promise<T>): Promise<T> => {
  const got = await what;
  void playlists.load();
  changed();
  return got;
};
const LISTS = `${MUSIC_API}/playlists`;
export const newPlaylist = (name: string, songs: string[] = []) => done(api<{ playlist: music.Playlist }>(LISTS, { body: { name, songs } })).then((r) => r.playlist);
export const renamePlaylist = (id: string, name: string) => done(api(`${LISTS}/${id}`, { method: "PATCH", body: { name } }));
export const dropPlaylist = (id: string) => done(api(`${LISTS}/${id}`, { method: "DELETE" }));
export const addTo = (id: string, songs: string[]) => done(api<{ added: number }>(`${LISTS}/${id}/songs`, { body: { songs } })).then((r) => r.added);
export const takeOut = (id: string, at: number, song: string) => done(api(`${LISTS}/${id}/take`, { body: { at, song } }));
export const moveIn = (id: string, at: number, song: string, to: number) => done(api(`${LISTS}/${id}/move`, { body: { at, song, to } }));
