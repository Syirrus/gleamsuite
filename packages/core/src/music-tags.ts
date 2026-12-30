/*
 * Missing covers and tags for music. MusicBrainz says what an album is; here is decided whether that is this album, and
 * what of it goes where. Nothing in here guesses: an album is known by its songs and how long they last. What is only
 * likely waits for a person. See docs/design/music.md.
 */

export const FIELDS = ["title", "artist", "album", "album_artist", "disc", "track", "year", "genre"] as const;
export type Field = (typeof FIELDS)[number];
export interface Tags {
  title: string;
  artist: string;
  album: string;
  album_artist: string;
  disc: number | null;
  track: number | null;
  year: number | null;
  genre: string;
}
type Value = string | number | null;
/** For each field what the file says, and what is to be shown instead. When the file says something else one day, that counts. */
export type Fix = Partial<Record<Field, [was: Value, now: Value]>>;

export interface TagSong extends Tags {
  id: string;
  /** The file's name, without its ending. */
  name: string;
  seconds: number;
  /** Of songs that are there twice, the id of the one that is shown; its own for all others. */
  as: string;
  /** What the file itself says, where that is something else. */
  raw?: Tags;
}
export interface TagAlbum {
  id: string;
  /** Other files or other tags in them give another one. */
  mark: string;
  title: string;
  /** Null when nobody knows. */
  artist: string | null;
  cover: string | null;
  /** The last two folders it lies in. */
  folder: string;
  songs: TagSong[];
}
export const GAPS = ["cover", "year", "genre", "numbers", "names"] as const;
export type Gap = (typeof GAPS)[number];

export interface Track {
  disc: number;
  track: number;
  title: string;
  artist: string;
  seconds: number | null;
}
export interface Release {
  id: string;
  group: string | null;
  title: string;
  artist: string;
  /** When it first came out, not this edition of it. */
  year: number | null;
  genre: string;
  /** There is a picture of its front. */
  front: boolean;
  discs: number;
  tracks: Track[];
}

/* ---- are two names the same ---- */

/** What an edition adds to a name. */
const EDITION = /\s*[([{][^()[\]{}]*\b(?:remaster(?:ed)?|deluxe|edition|expanded|anniversary|bonus|explicit|clean|mono|stereo|reissue|version|feat|ft|featuring|dis[ck] ?\d+|cd ?\d+|flac|mp3|aac|alac|web|vinyl|cd|lp|ep|\d{3,4} ?kbps|v0|320|(?:16|24)[- ]?bit|(?:19|20)\d\d)\b[^()[\]{}]*[)\]}]/gi;
export const plainName = (s: string): string => s.replace(EDITION, "").replace(/\s+(?:feat|ft|featuring)\.?\s.*$/i, "").replace(/\s+/g, " ").trim() || s.trim();
const fold = (s: string): string =>
  plainName(s).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/ß/g, "ss").replace(/ø/g, "o").replace(/æ/g, "ae").replace(/&|\+/g, " and ").replace(/['’‘`´.]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/^(?:the|an?) (?=.)/, "") || s.trim().toLowerCase();
/** How many letters are different. More than `most` is not counted to its end: it is `most + 1` then. */
function far(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    // What lies further from the middle than `most` is too far already.
    const [from, to] = [Math.max(1, i - most), Math.min(b.length, i + most)];
    const next = new Array<number>(b.length + 1).fill(most + 1);
    if (from === 1) next[0] = i;
    let least = next[0]!;
    for (let j = from; j <= to; j++) {
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      least = Math.min(least, next[j]!);
    }
    if (least > most) return most + 1;
    row = next;
  }
  return row[b.length]!;
}
interface Name {
  text: string;
  /** Numbers in a name mean something: "Vol. 1" is not "Vol. 2". */
  digits: string;
}
const nameOf = (s: string): Name => {
  const text = fold(s.slice(0, 500)).slice(0, 120);
  return { text, digits: (text.match(/\d+/g) ?? []).join(" ") };
};
/** 0 when they are less alike than `least`. */
function near(x: Name, y: Name, least = 0): number {
  if (!x.text || !y.text) return 0;
  if (x.text === y.text) return 1;
  const other = x.digits !== y.digits;
  if (other && least > 0.5) return 0;
  const long = Math.max(x.text.length, y.text.length);
  const same = 1 - far(x.text, y.text, Math.ceil(long * (1 - least))) / long;
  return same < least ? 0 : other ? Math.min(same, 0.5) : same;
}
/** 1 for the same name, 0 for nothing in common. Case, accents, signs and what an edition adds do not count. */
export const alike = (a: string, b: string): number => near(nameOf(a), nameOf(b));
const VARIOUS = /^(?:various(?: artists?)?|va|verschiedene(?: interpreten)?)$/i;
const byAlike = (a: string, b: string) => (VARIOUS.test(a.trim()) && VARIOUS.test(b.trim()) ? 1 : alike(a, b));

/* ---- what to ask for ---- */

export interface Ask {
  title: string;
  artist: string;
}
/** "2008 - The Slip [FLAC]" is "The Slip". */
const folderName = (s: string) => s.replace(/_/g, " ").replace(/\s*[[{][^\]}]*[\]}]/g, "").replace(/\s*\((?:19|20)\d\d\)/g, "").replace(/^(?:\((?:19|20)\d\d\)|(?:19|20)\d\d)\s*[-.]?\s+/, "").replace(/\s+/g, " ").trim();
/** The names to look for, the best first. Those of folders only when the tags do not say it: they may name anything. */
export function asksFor(album: Pick<TagAlbum, "title" | "artist" | "folder" | "songs">): Ask[] {
  const out: Ask[] = [];
  const add = (title: string, artist: string) => {
    const one = { title: plainName(title), artist: VARIOUS.test(artist) ? "Various Artists" : artist.replace(/\s+(?:feat|ft|featuring)\.?\s.*$/i, "").trim() };
    if (one.title && one.artist && !out.some((o) => alike(o.title, one.title) > 0.97 && byAlike(o.artist, one.artist) > 0.97)) out.push(one);
  };
  const tagged = album.songs.some((s) => s.album);
  if (tagged && album.artist) {
    add(album.title, album.artist);
    return out;
  }
  const [last = "", parent = ""] = album.folder.split("/").filter(Boolean).reverse().map(folderName);
  const [, artist, title] = /^(.+?)\s+[-–]\s+(?:(?:19|20)\d\d\s+[-–]\s+)?(.+)$/.exec(last) ?? [];
  if (artist && title) add(tagged ? album.title : title, artist);
  if (parent && !/^(?:music|musik|songs?|audio|flac|mp3|albums?|downloads?|media|library|various|unsorted)$/i.test(parent)) add(tagged ? album.title : (title ?? last), parent);
  if (album.artist) add(last, album.artist);
  return out.slice(0, 2);
}

/* ---- is it this album ---- */

/** Nothing in the file says what it is. */
const bare = (s: TagSong) => !(s.raw ?? s).artist && !(s.raw ?? s).album;
export interface Fit {
  /** Which track each song is. */
  pairs: Map<string, Track>;
  /** How many of the songs are on it, 0 to 1. */
  part: number;
  score: number;
  /** Beyond doubt: its missing tags can be filled in without asking. */
  sure: boolean;
}
export function fitOf(album: TagAlbum, release: Release, asks: Ask[] = asksFor(album)): Fit {
  const songs = album.songs.filter((s) => s.as === s.id).slice(0, 400);
  const called = songs.map((s) => nameOf(s.title));
  const tracks = release.tracks.slice(0, 2_000);
  const names = tracks.map((t) => nameOf(t.title));
  let looked = 0;
  const tries: { s: TagSong; t: Track; apart: number | null; weight: number }[] = [];
  for (const [i, s] of songs.entries()) {
    for (const [j, t] of tracks.entries()) {
      const apart = s.seconds > 0 && t.seconds !== null ? Math.abs(s.seconds - t.seconds) : null;
      if (apart !== null && apart > 10) continue;
      const place = s.track === t.track && (s.disc ?? 1) === t.disc;
      const close = apart !== null && apart <= 3;
      // Hundreds of songs of unknown length against as many tracks: at some point only those in the same place.
      if (!place && ++looked > 60_000) continue;
      const name = near(called[i]!, names[j]!, !place || !close ? 0.85 : bare(s) ? 0 : 0.6);
      if (!(name >= 0.85 || (name >= 0.6 && close && place) || (bare(s) && place && apart !== null && apart <= 2))) continue;
      tries.push({ s, t, apart, weight: name + (place ? 0.3 : 0) + (apart === null ? 0 : (1 - apart / 10) * 0.5) });
    }
  }
  tries.sort((a, b) => b.weight - a.weight);
  const pairs = new Map<string, Track>();
  const taken = new Set<Track>();
  const aparts: (number | null)[] = [];
  for (const { s, t, apart } of tries) {
    if (pairs.has(s.id) || taken.has(t)) continue;
    pairs.set(s.id, t);
    taken.add(t);
    aparts.push(apart);
  }
  const part = songs.length ? pairs.size / songs.length : 0;
  const title = Math.max(0, ...asks.map((a) => alike(a.title, release.title)));
  const artist = Math.max(0, ...asks.map((a) => byAlike(a.artist, release.artist)));
  const within = (s: number) => aparts.length > 0 && aparts.every((a) => a !== null && a <= s);
  const sure =
    (title >= 0.85 && artist >= 0.8 && part >= 0.9 && (songs.length >= 3 || within(5))) ||
    // Six songs of the same lengths in the same order are no accident, whatever the names say.
    (part === 1 && songs.length >= 6 && within(2) && (title >= 0.85 || artist >= 0.8));
  return { pairs, part, sure, score: part + title * 0.2 + artist * 0.15 - Math.min(5, Math.abs(release.tracks.length - songs.length)) * 0.02 + (release.front ? 0.01 : 0) };
}

/* ---- what goes where ---- */

/** `fill`: there was nothing. `ask`: it says something else. `fine`: the same in other letters, or a matter of taste. */
export type Kind = "fill" | "ask" | "fine";
export type Changes = Record<Kind, { id: string; fix: Fix }[]>;
export function changesOf(album: TagAlbum, release: Release, pairs: Map<string, Track>): Changes {
  const out: Changes = { fill: [], ask: [], fine: [] };
  const renamed = album.artist !== null && byAlike(album.artist, release.artist) < 0.8;
  for (const s of album.songs) {
    const fixes: Record<Kind, Fix> = { fill: {}, ask: {}, fine: {} };
    const put = (field: Field, now: Value, kind: Kind) => {
      if (now === null || now === "" || now === s[field]) return;
      fixes[kind][field] = [(s.raw ?? s)[field], now];
    };
    const names = (field: "title" | "album", now: string) => put(field, now, !s[field] || (field === "title" && bare(s)) ? "fill" : alike(s[field], now) < 0.85 ? "ask" : "fine");
    names("album", release.title);
    // Whose album it is does not need to be said when it is known: another name would only take it out of its place.
    if (album.artist === null) put("album_artist", release.artist, "fill");
    else if (renamed) put("album_artist", release.artist, "ask");
    put("year", release.year, s.year === null ? "fill" : "fine");
    put("genre", release.genre, s.genre ? "fine" : "fill");
    const t = pairs.get(s.as);
    if (t) {
      names("title", t.title);
      if (!s.artist) put("artist", t.artist, "fill");
      else if (renamed && alike(s.artist, album.artist!) >= 0.8 && alike(s.artist, t.artist) < 0.8) put("artist", t.artist, "ask");
      if (s.track === null) {
        put("track", t.track, "fill");
        if (release.discs > 1) put("disc", t.disc, s.disc === null ? "fill" : "fine");
      } else if (s.track !== t.track || (s.disc ?? 1) !== t.disc) {
        put("track", t.track, "fine");
        if (release.discs > 1 || s.disc !== null) put("disc", t.disc, "fine");
      }
    }
    for (const kind of ["fill", "ask", "fine"] as const) if (Object.keys(fixes[kind]).length) out[kind].push({ id: s.id, fix: fixes[kind] });
  }
  return out;
}

/* ---- as a person sees and chooses it ---- */

export const PARTS = ["cover", "album", "artist", "year", "genre", "titles", "numbers"] as const;
export type Part = (typeof PARTS)[number];
const PART_OF: Record<Field, Part> = { title: "titles", artist: "artist", album: "album", album_artist: "artist", disc: "numbers", track: "numbers", year: "year", genre: "genre" };
export const PART_NAMES: Record<Part, string> = { cover: "Cover", album: "Album", artist: "Artist", year: "Year", genre: "Genre", titles: "Song titles", numbers: "Track numbers" };
export interface PartOf {
  part: Part;
  /** How many songs it is about. */
  songs: number;
  /** What is shown now, and what would be. Each once. */
  rows: [from: string, to: string][];
}
/** The changes put together, so that one line stands for a whole album. */
export function partsOf(album: TagAlbum, changes: { id: string; fix: Fix }[]): PartOf[] {
  const songs = new Map(album.songs.map((s) => [s.id, s]));
  const parts = new Map<Part, { songs: Set<string>; rows: Map<string, [string, string]> }>();
  for (const { id, fix } of changes) {
    const s = songs.get(id);
    if (!s) continue;
    for (const [field, both] of Object.entries(fix) as [Field, [Value, Value]][]) {
      const at = parts.get(PART_OF[field]) ?? { songs: new Set(), rows: new Map() };
      parts.set(PART_OF[field], at);
      at.songs.add(s.as);
      if (field === "disc" && fix.track) continue;
      const from = String((field === "album_artist" ? album.artist : s[field]) ?? "");
      const to = field === "track" || field === "disc" ? `${both[1]}  ${fix.title?.[1] ?? s.title}` : String(both[1]);
      at.rows.set(field === "track" || field === "disc" ? s.as : `${from}\n${to}`, [from, to]);
    }
  }
  return PARTS.flatMap((part) => {
    const p = parts.get(part);
    return p ? [{ part, songs: p.songs.size, rows: [...p.rows.values()].slice(0, 100) }] : [];
  });
}
/** Only the parts that were said yes to. */
export const onlyParts = (changes: { id: string; fix: Fix }[], parts: readonly Part[]): { id: string; fix: Fix }[] =>
  changes.flatMap(({ id, fix }) => {
    const left = Object.fromEntries(Object.entries(fix).filter(([f]) => parts.includes(PART_OF[f as Field]))) as Fix;
    return Object.keys(left).length ? [{ id, fix: left }] : [];
  });
/** Several one after another: the last one counts. */
export function together(all: { id: string; fix: Fix }[][]): { id: string; fix: Fix }[] {
  const by = new Map<string, Fix>();
  for (const some of all) for (const { id, fix } of some) by.set(id, { ...by.get(id), ...fix });
  return [...by].map(([id, fix]) => ({ id, fix }));
}

/* ---- between the server and the screens ---- */

export interface TagState {
  on: boolean;
  /** It is looking at albums at this moment. */
  busy: boolean;
  done: number;
  total: number;
  trouble: string | null;
  /** How many albums wait for a yes, had something filled in, and were not found. */
  waits: number;
  filled: number;
  missed: number;
}
/** `waits` for a yes, was filled `in`, or `none` was found. */
export type FindState = "waits" | "in" | "none";
export const PICTURE = /^(?:release|release-group)\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export interface TagFind {
  id: string;
  album: string;
  state: FindState;
  /** As it was shown when it was looked up. */
  title: string;
  artist: string | null;
  cover: string | null;
  /** What was found; null when nothing was. */
  found: { title: string; artist: string; year: number | null } | null;
  /** The name of the found picture, when it is still to be chosen. */
  picture: string | null;
  parts: PartOf[];
  at: string;
}
export interface TagChoice {
  release: string;
  title: string;
  artist: string;
  year: number | null;
  tracks: number;
  /** How many of the songs are on it, 0 to 1. */
  fits: number;
  /** The name of a picture of its front, when there may be one. */
  picture: string | null;
  parts: PartOf[];
  /** What would be chosen at first. */
  best: Part[];
}
export interface TagChoices {
  title: string;
  artist: string | null;
  asked: Ask | null;
  /** What was taken for it before. */
  find: string | null;
  choices: TagChoice[];
  /** It is still being looked for: ask again in a moment. */
  more: boolean;
  /** MusicBrainz takes no questions for so many seconds. Then it goes on by itself. */
  waits: number;
}
