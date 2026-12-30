/*
 * The words of a song. Files and LRCLIB have them as "LRC": a line of text behind the moment when it is sung, now and
 * then with a moment for each word too. Words without moments are shown as they are: nobody pretends to know when they
 * are sung.
 */

export interface Word {
  at: number;
  text: string;
}
export interface Line {
  at: number;
  /** When it is over: the next one begins, or the song pauses. */
  to: number;
  /** Empty: nobody sings. */
  text: string;
  /** Only when the source says when each word is sung. */
  words?: Word[];
}
export type Lyrics = { kind: "timed"; lines: Line[] } | { kind: "plain"; lines: string[] } | { kind: "none" };
/** Where they are from; "off": the files have none, and nobody switched on looking them up. */
export type LyricsFrom = "file" | "lrclib" | "off" | null;
export interface SongLyrics {
  lyrics: Lyrics | null;
  from: LyricsFrom;
}

const MOST = 600;
const LONG = 400;
const STAMP = /\[(\d{1,3}):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g;
const INNER = /<(\d{1,3}):([0-5]?\d)(?:[.:](\d{1,3}))?>/g;
const ABOUT = /^\s*\[(?:al|ar|au|by|id|la|length|lr|offset|re|ti|tool|ve|#):[^\]]*\]\s*$/i;
const seconds = (m: RegExpMatchArray) => Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(m[3]) / 10 ** m[3].length : 0);
const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, LONG);

/** Null: there is nothing in it that can be shown. */
export function readLyrics(text: string, song = 0): Lyrics | null {
  const all: { at: number; text: string; words?: Word[] }[] = [];
  const bare: string[] = [];
  // Positive: everything comes sooner.
  text = text.slice(0, 400_000);
  // Within a line only: across lines, a file of nothing but empty ones would keep it busy for a minute.
  const early = Number(/^[ \t]{0,20}\[offset:[ \t]{0,20}([+-]?\d{1,6})[ \t]{0,20}\]/im.exec(text)?.[1] ?? 0) / 1_000;
  for (const raw of text.split(/\r\n|\r|\n/).slice(0, 4_000)) {
    const stamps = [...raw.matchAll(STAMP)];
    let rest = raw.replace(STAMP, "");
    // [ar:Somebody] and its like are about the song and no part of it. [Verse 1: Somebody] is one.
    if (!stamps.length && ABOUT.test(raw)) continue;
    const marks = [...rest.matchAll(INNER)];
    let words: Word[] | undefined;
    if (stamps.length === 1 && marks.length > 1) {
      words = marks.flatMap((m, i) => {
        const said = clean(rest.slice(m.index + m[0].length, marks[i + 1]?.index));
        return said ? [{ at: Math.max(0, seconds(m) - early), text: said }] : [];
      });
      if (!words.length || words.some((w, i) => i && w.at < words![i - 1]!.at)) words = undefined;
    }
    rest = words ? words.map((w) => w.text).join(" ") : clean(rest.replace(INNER, ""));
    if (stamps.length) for (const s of stamps) all.push({ at: Math.max(0, seconds(s) - early), text: rest, ...(words ? { words } : {}) });
    else bare.push(rest);
  }
  const sung = all.filter((l) => l.text);
  // Some programs write [00:00.00] in front of every line: those are no times.
  if (sung.length > 1 && new Set(sung.map((l) => l.at)).size > sung.length / 3) {
    all.sort((a, b) => a.at - b.at);
    const lines = all.filter((l, i) => l.text || all[i - 1]?.text).slice(0, MOST);
    return { kind: "timed", lines: lines.map((l, i) => ({ ...l, to: Math.max(l.at, lines[i + 1]?.at ?? Math.max(song, l.at + 6)) })) };
  }
  const lines = (sung.length > bare.filter(Boolean).length ? sung.map((l) => l.text) : bare).slice(0, MOST);
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines.at(-1)) lines.pop();
  const tidy = lines.filter((l, i) => l || lines[i - 1]);
  if (tidy.length === 1 && /^\W*instrumental\W*$/i.test(tidy[0]!)) return { kind: "none" };
  return tidy.length ? { kind: "plain", lines: tidy } : null;
}

/** Which line is sung at a moment, or was last. -1 before the first. */
export function lineAt(lines: readonly Line[], t: number): number {
  let [a, b] = [0, lines.length];
  while (a < b) {
    const m = (a + b) >> 1;
    if (lines[m]!.at <= t) a = m + 1;
    else b = m;
  }
  return a - 1;
}

/** About as long as it takes to sing it. */
const weight = (w: string) => 1 + Math.min(5, (w.toLowerCase().match(/[aeiouyäöüáéíóúàèìòùâêîôûåæø]+/g)?.length ?? Math.ceil(w.length / 3)));
/**
 * Where each word stands under the notes. If nobody says when it is sung, the words share the time of their line by
 * their syllables: near enough to read along, and no more than that.
 */
export function wordsOf(line: Line): (Word & { to: number })[] {
  if (line.words) return line.words.map((w, i) => ({ ...w, to: line.words![i + 1]?.at ?? Math.max(w.at + 0.3, Math.min(line.to, w.at + 1.5)) }));
  const words = line.text.split(" ").filter(Boolean);
  const all = words.reduce((n, w) => n + weight(w), 0);
  // A line is rarely sung slower than this: what is left of its time is a pause.
  const time = Math.min(line.to - line.at, all * 0.42);
  let at = line.at;
  return words.map((text) => {
    const from = at;
    at += (time * weight(text)) / all;
    return { at: from, to: at, text };
  });
}
