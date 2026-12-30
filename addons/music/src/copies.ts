import path from "node:path";
import { fold, print } from "./words.ts";

/*
 * The same album lies there twice, as FLAC and as MP3 or in two folders. It is shown once, with the copy that sounds
 * best, and the other one can be chosen. No file is touched for that.
 */

export interface Heard {
  id: string;
  path: string;
  title: string;
  disc: number | null;
  track: number | null;
  seconds: number;
  format: string;
  kind: string;
}

/** How good a format can sound, as a number to compare by. What lost nothing comes before everything else. */
export function worth(format: string): number {
  const n = (what: RegExp) => Number(what.exec(format)?.[1] ?? 0);
  if (/^(?:FLAC|ALAC|WAV|AIFF)\b/.test(format)) return 100_000 + n(/(\d+)-bit/) * 1_000 + n(/([\d.]+) kHz/);
  // Newer ones need fewer bits for the same sound.
  return n(/(\d+) kbit/) * (/^Opus/.test(format) ? 1.6 : /^(?:AAC|Ogg)/.test(format) ? 1.25 : 1);
}

/** The songs of one kind in one folder are a copy. A folder per disc counts as one. */
export const copyOf = (folder: string, kind: string): string => print(`${folder}\n${kind}`);

const titleOf = (s: string) => fold(s).replace(/\s*[([]?\b(?:feat|ft|featuring)\b\.?\s.*$/, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim() || fold(s);
/** Two files of the same music differ by the silence at their ends. */
const APART_S = 5;
/** So many songs of one title are told apart. Thousands of them in a folder are no album, and would take minutes. */
const MOST_ALIKE = 500;
/** So many copies of an album are offered. */
export const MOST_COPIES = 50;

/** Which files hold the same song. Each group has the best first; `copy` says to which copy a file belongs. */
export function twins<T extends Heard>(songs: T[], copy: (s: T) => string): T[][] {
  const copies = new Map<string, T[]>();
  const copyId = new Map<T, string>();
  for (const s of songs) {
    const id = copy(s);
    copyId.set(s, id);
    const own = copies.get(id);
    if (own) own.push(s);
    else copies.set(id, [s]);
  }
  // The copy that sounds best, and of equal ones the one with more songs.
  const mean = (all: T[]) => all.reduce((n, s) => n + worth(s.format), 0) / all.length;
  const ranked = [...copies.values()].map((own) => ({ own, mean: mean(own) })).sort((a, b) => b.mean - a.mean || b.own.length - a.own.length || (a.own[0]!.path < b.own[0]!.path ? -1 : 1)).map((r) => r.own);
  const groups: T[][] = [];
  /** Each with the first song of every copy in it. */
  type Alike = { group: T[]; of: Map<string, T> };
  const byTitle = new Map<string, Alike[]>();
  for (const own of ranked) {
    // Those that have their number find their place first: an album may have several songs called "Untitled".
    for (const s of [...own].sort((a, b) => Number(a.track === null) - Number(b.track === null))) {
      const key = `${s.disc ?? 1} ${titleOf(s.title)}`;
      const like = byTitle.get(key) ?? [];
      const mine = copyId.get(s)!;
      let best: { to: Alike; far: number } | null = null;
      for (const to of like) {
        const g = to.group[0]!;
        const same = to.of.has(mine);
        const numbered = s.track !== null && s.track === g.track;
        if (s.track !== null && g.track !== null && !numbered) continue;
        const apart = s.seconds && g.seconds ? Math.abs(s.seconds - g.seconds) : null;
        // Twice within one copy: only when nothing tells them apart.
        if (same ? !numbered || apart === null || apart > 1 : apart === null ? !numbered : apart > APART_S) continue;
        const far = (numbered ? 0 : 100) + (apart ?? APART_S);
        if (!best || far < best.far) best = { to, far };
      }
      if (best) {
        best.to.group.push(s);
        if (!best.to.of.has(mine)) best.to.of.set(mine, s);
      } else {
        const group = [s];
        groups.push(group);
        if (like.length < MOST_ALIKE) like.push({ group, of: new Map([[mine, s]]) });
        byTitle.set(key, like);
      }
    }
  }
  return groups;
}

export interface Copy {
  id: string;
  /** "FLAC 16-bit, 44.1 kHz", as most of its songs are. */
  format: string;
  songs: number;
  /** What tells its folder apart, when another copy has the same format. */
  folder: string | null;
}
/** What tells folders apart: "Album [HQ]" next to "Album" is "[HQ]" and "Album", and "New/Album" next to "Old/Album" is "New" and "Old". */
export function apart(folders: string[]): string[] {
  const parts = folders.map((f) => f.split("/").filter(Boolean));
  // The last part of the way in which they differ.
  const depth = Math.max(...parts.map((p) => p.length));
  let at = -1;
  for (let i = 1; i <= depth && at < 0; i++) if (new Set(parts.map((p) => p.at(-i) ?? "")).size === folders.length) at = i;
  if (at < 0) return folders.map((f, n) => `${f.split("/").at(-1) || "Copy"} (${n + 1})`);
  const names = parts.map((p) => p.at(-at) ?? "");
  const words = names.map((n) => n.split(" "));
  let same = 0;
  while (words.every((w) => w[same] !== undefined && w[same] === words[0]![same])) same++;
  return names.map((n, i) => words[i]!.slice(same).join(" ") || n || "Copy");
}

/** The copies of an album that hold the same songs, the best first. One alone is none to choose from. */
export function copiesOf(songs: (Heard & { copy: string; twin: string })[]): Copy[] {
  const shared = new Map<string, Set<string>>();
  for (const s of songs) if (s.twin) shared.set(s.twin, (shared.get(s.twin) ?? new Set()).add(s.copy));
  const count = new Map<string, typeof songs>();
  for (const s of songs) {
    const own = count.get(s.copy);
    if (own) own.push(s);
    else count.set(s.copy, [s]);
  }
  const several = new Set([...shared.values()].flatMap((c) => (c.size > 1 ? [...c] : [])));
  const has = [...count].filter(([id]) => several.has(id));
  if (has.length < 2) return [];
  const out = has.map(([id, own]) => {
    const formats = new Map<string, number>();
    // A rate that changes is a little different in each song.
    for (const s of own) formats.set(s.format, (formats.get(s.format) ?? 0) + 1);
    const [common, n] = [...formats].sort((a, b) => b[1] - a[1])[0]!;
    const rates = own.flatMap((s) => Number(/(\d+) kbit/.exec(s.format)?.[1]) || []);
    const format = n * 2 > own.length || !rates.length ? common : `${common.split(",")[0]}, about ${Math.round(rates.reduce((a, b) => a + b, 0) / rates.length)} kbit/s`;
    return { id, format, songs: own.length, folder: path.posix.dirname(own[0]!.path), worth: own.reduce((sum, s) => sum + worth(s.format), 0) / own.length };
  }).sort((a, b) => b.worth - a.worth || b.songs - a.songs).slice(0, MOST_COPIES);
  return out.map(({ worth: _, folder: _f, ...c }) => {
    const alike = out.filter((o) => o.format === c.format);
    return { ...c, folder: alike.length > 1 ? apart(alike.map((o) => o.folder))[alike.findIndex((o) => o.id === c.id)]! : null };
  });
}
/** The songs of an album with one copy chosen: from another where it lacks one. */
export const chosen = <T extends { copy: string; twin: string; shown: number }>(songs: T[], copy?: string): T[] => {
  if (!copy) return songs.filter((s) => s.shown);
  const taken = new Set<string>();
  const own = new Set(songs.flatMap((s) => (s.twin && s.copy === copy ? [s.twin] : [])));
  return songs.filter((s) => {
    if (!s.twin) return s.shown;
    if (!own.has(s.twin)) return s.shown;
    if (s.copy !== copy || taken.has(s.twin)) return false;
    taken.add(s.twin);
    return true;
  });
};
