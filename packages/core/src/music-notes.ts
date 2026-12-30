/*
 * From notes as they were heard to notes as they are written: bars, note values, a key, two staves. What was heard
 * comes from the Music container (addons/music/src/notes.ts). No screen in here; the player draws it.
 *
 * Moments are counted in sixteenths from the beginning of the first bar, so a song that gets faster still has bars of
 * the same width.
 */

export interface Sung {
  q: number;
  /** For how many sixteenths it was heard. */
  long: number;
  /** As on a piano: 60 is the C in the middle. */
  key: number;
  /** How sure it is, 0 to 1. */
  sure: number;
  /** The line or space, counted from the lowest C up in white keys. */
  step: number;
  /** What stands in front of it, if anything: -1 flat, 0 natural, 1 sharp. */
  sign: -1 | 0 | 1 | null;
  /** Written to the side, because its neighbour has the place. */
  aside?: true;
}
/** What begins at once on one staff. */
export interface Chord {
  q: number;
  /** 0 the upper staff, 1 the lower. */
  staff: 0 | 1;
  notes: Sung[];
  /** How long it is written, in sixteenths. */
  len: number;
  /** Something in it is sure. If not, it is only hinted at. */
  loud: boolean;
  /** Those that hang on one beam. */
  beam?: Chord[];
}
export interface Sheet {
  /** When each beat is, in seconds. */
  beats: number[];
  /** Of the first beat, in sixteenths. */
  zero: number;
  /** Beats in a bar. */
  per: 3 | 4;
  /** Sixteenths in a bar. */
  bar: number;
  /** Sharps if above zero, flats if below. */
  fifths: number;
  staves: [Chord[], Chord[]];
  notes: Sung[];
  end: number;
}

/** From here on a note is written in full ink. */
export const SURE = 0.5;
const FAINT = 0.4;
const [LOWEST, HIGHEST] = [33, 93];
const MOST = 40_000;

/** Where a moment stands, in sixteenths. */
export function quarter(s: Pick<Sheet, "beats" | "zero">, t: number): number {
  const { beats, zero } = s;
  let [a, b] = [0, beats.length - 1];
  while (b - a > 1) {
    const m = (a + b) >> 1;
    if (beats[m]! <= t) a = m;
    else b = m;
  }
  return zero + 4 * (a + (t - beats[a]!) / (beats[b]! - beats[a]!));
}

// How much each note of the scale is heard in music of a key (Krumhansl and Kessler).
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const FIFTHS = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];
/** How many sharps or flats its key has. */
export function keyOf(notes: readonly { key: number; long: number; sure: number }[]): number {
  const has = Array<number>(12).fill(0);
  for (const n of notes) has[n.key % 12]! += n.sure * Math.min(4, Math.max(0.5, n.long));
  const near = (scale: number[], home: number) => {
    const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / 12;
    const [a, b] = [mean(has), mean(scale)];
    let [ab, aa, bb] = [0, 1e-9, 0];
    for (let i = 0; i < 12; i++) {
      const [p, q] = [has[(i + home) % 12]! - a, scale[i]! - b];
      ab += p * q;
      aa += p * p;
      bb += q * q;
    }
    return ab / Math.sqrt(aa * bb);
  };
  let [best, fifths] = [-2, 0];
  for (let home = 0; home < 12; home++) {
    for (const [scale, up] of [[MAJOR, 0], [MINOR, 3]] as const) {
      const v = near(scale, home);
      if (v > best) [best, fifths] = [v, FIFTHS[(home + up) % 12]!];
    }
  }
  return fifths;
}

/** F C G D A E B, as steps above C: the order in which sharps come, and flats the other way round. */
export const ORDER = [3, 0, 4, 1, 5, 2, 6];
const signIn = (fifths: number, letter: number): -1 | 0 | 1 => {
  const i = ORDER.indexOf(letter);
  return fifths > i ? 1 : -fifths > 6 - i ? -1 : 0;
};
/** Which line or space a key gets in a piece with so many sharps or flats: C sharp or D flat. */
export function spell(key: number, fifths: number): { step: number; alter: -1 | 0 | 1 } {
  // On the row of fifths ... B♭ F C G D ... the twelve around the scale, and no double signs.
  const low = Math.min(0, Math.max(-7, fifths - 3));
  const at = low + ((((key * 7 - low) % 12) + 12) % 12);
  const alter = Math.floor((at + 1) / 7) as -1 | 0 | 1;
  return { step: (Math.floor((key - alter) / 12) - 1) * 7 + ORDER[(((at + 1) % 7) + 7) % 7]!, alter };
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const VALUES = [16, 12, 8, 6, 4, 3, 2, 1];

function engrave(notes: Sung[], bar: number, fifths: number): [Chord[], Chord[]] {
  // Between the hands: in the middle of what a bar uses, and never far from the middle C.
  const reach = new Map<number, [number, number]>();
  for (const n of notes) {
    if (n.sure < SURE) continue;
    const b = Math.floor(n.q / bar);
    const r = reach.get(b) ?? [n.key, n.key];
    reach.set(b, [Math.min(r[0], n.key), Math.max(r[1], n.key)]);
  }
  const by = new Map<number, Chord>();
  for (const n of notes) {
    const r = reach.get(Math.floor(n.q / bar)) ?? [60, 60];
    const staff = n.key > clamp((r[0] + r[1]) / 2, 57, 64) ? 0 : 1;
    const at = n.q * 2 + staff;
    if (!by.has(at)) by.set(at, { q: n.q, staff, notes: [], len: 4, loud: false });
    by.get(at)!.notes.push(n);
  }
  const out: [Chord[], Chord[]] = [[], []];
  for (const c of [...by.values()].sort((a, b) => a.q - b.q)) {
    c.loud = c.notes.some((n) => n.sure >= SURE);
    c.notes.sort((a, b) => a.step - b.step || a.key - b.key);
    c.notes.forEach((n, i) => {
      const under = c.notes[i - 1];
      if (under && n.step - under.step <= 1 && !under.aside) n.aside = true;
    });
    out[c.staff].push(c);
  }
  for (const staff of out) {
    // A sign holds until the bar is over.
    let [now, signs] = [-1, new Map<number, number>()];
    for (const c of staff) {
      const b = Math.floor(c.q / bar);
      if (b !== now) [now, signs] = [b, new Map()];
      for (const n of c.notes) {
        const { alter } = spell(n.key, fifths);
        const has = signs.get(n.step) ?? signIn(fifths, ((n.step % 7) + 7) % 7);
        n.sign = has === alter ? null : alter;
        signs.set(n.step, alter);
      }
    }
    // Each lasts until the next one comes, or the bar is over.
    const loud = staff.filter((c) => c.loud);
    loud.forEach((c, i) => {
      const room = Math.min(loud[i + 1]?.q ?? Infinity, (Math.floor(c.q / bar) + 1) * bar) - c.q;
      c.len = VALUES.find((v) => v <= room) ?? 1;
    });
    let some: Chord[] = [];
    const close = () => {
      if (some.length > 1) for (const c of some) c.beam = some;
      some = [];
    };
    for (const c of loud) {
      if (c.len >= 4 || (some.length && c.q >> 2 !== some[0]!.q >> 2)) close();
      if (c.len < 4) some.push(c);
    }
    close();
  }
  return out;
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** What the container heard. Null: it cannot be used, or there is nothing in it. */
export function readSheet(v: unknown): Sheet | null {
  const o = (v ?? {}) as { beats?: unknown; per?: unknown; first?: unknown; notes?: unknown };
  if (!Array.isArray(o.notes) || !Array.isArray(o.beats)) return null;
  let beats = o.beats.filter(num).map((b) => b / 1000).filter((b, i, l) => !i || b > l[i - 1]!);
  // Without a beat it is written as if it had one of 120 a minute.
  if (beats.length < 2) beats = [0, 0.5];
  const per = o.per === 3 ? 3 : 4;
  const bar = per * 4;
  const first = num(o.first) ? clamp(Math.floor(o.first), 0, per - 1) : 0;
  const heard = o.notes.slice(0, MOST).flatMap((n): { at: number; long: number; key: number; sure: number }[] =>
    Array.isArray(n) && n.length >= 4 && n.every(num) && n[3] / 100 >= FAINT && n[2] >= LOWEST && n[2] <= HIGHEST ? [{ at: n[0] / 1000, long: n[1] / 1000, key: Math.round(n[2]), sure: Math.min(1, n[3] / 100) }] : [],
  );
  if (!heard.length) return null;
  heard.sort((a, b) => a.at - b.at || a.key - b.key);
  const place = { beats, zero: first ? (per - first) * 4 : 0 };
  // What is played before the first beat gets bars of its own.
  const before = Math.round(quarter(place, heard[0]!.at));
  if (before < 0) place.zero += Math.ceil(-before / bar) * bar;

  const all = new Map<string, Omit<Sung, "step" | "sign">>();
  const last = new Map<number, { key: string; exact: number }>();
  for (const n of heard) {
    const exact = quarter(place, n.at);
    const q = Math.max(0, Math.round(exact));
    const was = last.get(n.key);
    // One that only broke in two.
    if (was && exact - was.exact < 0.8) {
      const one = all.get(was.key)!;
      one.sure = Math.max(one.sure, n.sure);
      one.long = Math.max(one.long, quarter(place, n.at + n.long) - was.exact);
      continue;
    }
    const key = `${q} ${n.key}`;
    const has = all.get(key);
    if (!has || has.sure < n.sure) all.set(key, { q, long: quarter(place, n.at + n.long) - exact, key: n.key, sure: n.sure });
    last.set(n.key, { key, exact });
  }
  const fifths = keyOf([...all.values()].filter((n) => n.sure >= SURE));
  const notes = [...all.values()].map((n): Sung => ({ ...n, step: spell(n.key, fifths).step, sign: null })).sort((a, b) => a.q - b.q || a.key - b.key);
  return { ...place, per, bar, fifths, notes, staves: engrave(notes, bar, fifths), end: notes.at(-1)!.q };
}
