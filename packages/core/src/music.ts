/*
 * Music: what the server and the screens share. The songs themselves are known to the addon's container alone; see
 * docs/design/music.md.
 */

export interface Song {
  id: string;
  title: string;
  artist: string;
  artistId: string;
  album: string;
  albumId: string;
  /** A name of the picture, for its address; null without one. */
  cover: string | null;
  /** The colour the cover is remembered by. */
  tint: string | null;
  seconds: number;
  track: number | null;
  disc: number | null;
  format: string;
  kind: string;
}
export interface Album {
  id: string;
  title: string;
  artist: string;
  artistId: string;
  year: number | null;
  genre: string | null;
  cover: string | null;
  tint: string | null;
  songs: number;
  seconds: number;
}
/** One of several copies of an album that are in the folder. The best comes first. */
export interface Copy {
  id: string;
  format: string;
  songs: number;
  /** What tells its folder apart, when another copy has the same format. */
  folder: string | null;
}
export interface OneAlbum {
  album: Album;
  songs: Song[];
  more: Album[];
  /** Empty when it is there once. */
  copies: Copy[];
  /** The one that is shown. */
  copy: string | null;
}
export interface Artist {
  id: string;
  name: string;
  albums: number;
  songs: number;
  cover: string | null;
}
export interface Genre {
  id: string;
  name: string;
  albums: number;
  cover: string | null;
  tint: string | null;
}
/** A part of a long list, with where each letter begins in the whole of it. */
export interface MusicList<T> {
  total: number;
  letters: [string, number][];
  items: T[];
}
export interface MusicState {
  songs: number;
  albums: number;
  artists: number;
  /** Goes up whenever something in the library is different. */
  version: number;
  looking: { step: "files" | "songs" | "covers"; done: number; total: number } | null;
  last: { at: number; songs: number; fresh: number; gone: number; others: number; closed: number } | null;
  trouble: "missing" | "closed" | "empty" | "broken" | null;
  /** Which looked-up tags it has, and whether they are being put in their places. */
  fixes: string | null;
  ordering: boolean;
  /** Sheet music may be made here. GleamSuite's server says so, not the addon. */
  notes?: boolean;
}
export interface Playlist {
  id: string;
  name: string;
  songs: number;
  /** Up to four, for a cover made of them. */
  covers: string[];
  tint: string | null;
}
/** A song in a playlist. `at` is its place in the whole of it, where songs may be missing that are gone from the folder. */
export type ListedSong = Song & { at: number };
export type Recent = { kind: "album"; album: Album } | { kind: "playlist"; playlist: Playlist };

export const REPEATS = ["off", "all", "one"] as const;
export type Repeat = (typeof REPEATS)[number];
/** What plays, or did last: kept with the account, so that another device goes on where this one stopped. */
export interface Now {
  songs: Song[];
  at: number;
  seconds: number;
  repeat: Repeat;
  /** The order it had before it was mixed, as ids; null while it is not mixed. */
  before: string[] | null;
}

export const MAX_QUEUE = 1_000;
export const MAX_PLAYLIST = 5_000;
export const MAX_PLAYLISTS = 500;

/* ---- the queue ---- */

/** What plays after this one. Null: nothing. `asked`: the person wants the next one, so repeating one song does not count. */
export function after(at: number, length: number, repeat: Repeat, asked: boolean): number | null {
  if (repeat === "one" && !asked) return at;
  if (at + 1 < length) return at + 1;
  return repeat !== "off" && length ? 0 : null;
}

const mix = <T>(all: readonly T[], random: () => number): T[] => {
  const out = [...all];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
};
/** Mixes what is still to come. What played, and what plays, stays. */
export const mixed = <T extends { id: string }>(songs: readonly T[], at: number, random = Math.random): T[] => [...songs.slice(0, at + 1), ...mix(songs.slice(at + 1), random)];

/** Puts a queue back into the order it had. What was added meanwhile comes after what plays; what was taken out stays out. */
export function unmixed<T extends { id: string }>(songs: readonly T[], at: number, before: readonly string[]): { songs: T[]; at: number } {
  const now = songs[at];
  const left = new Map<string, T[]>();
  for (const s of songs) left.set(s.id, [...(left.get(s.id) ?? []), s]);
  const back = before.flatMap((id) => left.get(id)?.shift() ?? []);
  const added = songs.filter((s) => left.get(s.id)?.includes(s) && left.get(s.id)!.splice(left.get(s.id)!.indexOf(s), 1).length);
  let place = now ? back.findIndex((s) => s.id === now.id) : -1;
  if (place < 0) {
    const plays = added.findIndex((s) => s.id === now?.id);
    if (plays >= 0) back.unshift(added.splice(plays, 1)[0]!);
    place = 0;
  }
  back.splice(place + 1, 0, ...added);
  return { songs: back, at: place };
}

/** Moves one of them, and says where the one that plays is then. */
export function movedTo<T>(songs: readonly T[], at: number, from: number, to: number): { songs: T[]; at: number } {
  if (!songs[from] || !songs[to] || from === to) return { songs: [...songs], at };
  const out = [...songs];
  out.splice(to, 0, out.splice(from, 1)[0]!);
  return { songs: out, at: at === from ? to : from < at && to >= at ? at - 1 : from > at && to <= at ? at + 1 : at };
}

/* ---- colours ---- */

const light = (hex: string, part: number, ground: number): number => {
  const by = [0.2126, 0.7152, 0.0722];
  return by.reduce((sum, w, i) => {
    const c = (parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) * part + ground * (1 - part)) / 255;
    return sum + w * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);
};
/** How much of a cover's colour the ground may take on, in percent, so that text on it stays easy to read. */
export function wash(tint: string | null, dark: boolean, most = 62): number {
  if (!tint || !/^#[0-9a-f]{6}$/i.test(tint)) return 0;
  for (let p = most; p > 0; p -= 2) {
    const l = light(tint, p / 100, dark ? 18 : 245);
    if (dark ? l <= 0.115 : l >= 0.27) return p;
  }
  return 0;
}

/* ---- words ---- */

export const clock = (seconds: number): string => {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const [h, m] = [Math.floor(s / 3600), Math.floor(s / 60) % 60];
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s % 60).padStart(2, "0")}`;
};
export const lasting = (seconds: number): string => {
  const m = Math.max(1, Math.round(seconds / 60));
  return m > 59 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`;
};
export const many = (n: number, word: string): string => `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;
