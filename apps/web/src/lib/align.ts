/** Lining up two versions of something: which parts stayed, which are only in one of them. */

export interface Hunk {
  /** Positions in the first list that are only there, and in the second list, between two parts both have. */
  a: number[];
  b: number[];
  /** Positions of the parts both have that follow. */
  same: [number, number][];
}

const MAX_TABLE = 4_000_000;

/** The longest run of parts both lists have in the same order, by key, and what lies between them. */
export function align(a: string[], b: string[]): Hunk[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const pairs: [number, number][] = [];
  for (let i = 0; i < start; i++) pairs.push([i, i]);
  const n = endA - start;
  const m = endB - start;
  if (n && m && n * m <= MAX_TABLE) {
    const w = m + 1;
    const table = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        table[i * w + j] = a[start + i] === b[start + j] ? table[(i + 1) * w + j + 1]! + 1 : Math.max(table[(i + 1) * w + j]!, table[i * w + j + 1]!);
      }
    }
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (a[start + i] === b[start + j]) pairs.push([start + i++, start + j++]);
      else if (table[(i + 1) * w + j]! >= table[i * w + j + 1]!) i++;
      else j++;
    }
  } else if (n && m) {
    // Too long to compare every part with every other: take each part's next appearance.
    const where = new Map<string, number[]>();
    for (let j = endB - 1; j >= start; j--) where.set(b[j]!, [...(where.get(b[j]!) ?? []).slice(-20), j]);
    let from = start;
    for (let i = start; i < endA; i++) {
      const at = where.get(a[i]!)?.findLast((j) => j >= from);
      if (at === undefined) continue;
      pairs.push([i, at]);
      from = at + 1;
    }
  }
  for (let i = 0; i < a.length - endA; i++) pairs.push([endA + i, endB + i]);

  const hunks: Hunk[] = [{ a: [], b: [], same: [] }];
  let i = 0;
  let j = 0;
  for (const [x, y] of pairs) {
    if (i < x || j < y) {
      let hunk = hunks[hunks.length - 1]!;
      if (hunk.same.length) hunks.push((hunk = { a: [], b: [], same: [] }));
      while (i < x) hunk.a.push(i++);
      while (j < y) hunk.b.push(j++);
    }
    hunks[hunks.length - 1]!.same.push([x, y]);
    i = x + 1;
    j = y + 1;
  }
  if (i < a.length || j < b.length) {
    const rest: Hunk = { a: [], b: [], same: [] };
    while (i < a.length) rest.a.push(i++);
    while (j < b.length) rest.b.push(j++);
    hunks.push(rest);
  }
  return hunks.filter((h) => h.a.length || h.b.length || h.same.length);
}

/** Words, whole numbers such as 25,000 or 12:30, spaces and signs; scripts written without spaces go character by character. */
export const words = (text: string): string[] =>
  text.match(/\p{N}+(?:[.,:]\p{N}+)+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]|[\p{L}\p{M}\p{N}]+|\s+|[^\s]/gu) ?? [];

/** How much two texts have in common, from 0 to 1. */
export function likeness(a: string, b: string): number {
  if (a === b) return 1;
  const count = new Map<string, number>();
  const only = (text: string) => words(text.toLowerCase()).filter((w) => /[\p{L}\p{N}]/u.test(w));
  const left = only(a);
  const right = only(b);
  if (!left.length || !right.length) return 0;
  for (const w of left) count.set(w, (count.get(w) ?? 0) + 1);
  let shared = 0;
  for (const w of right) {
    const n = count.get(w) ?? 0;
    if (n > 0) {
      shared++;
      count.set(w, n - 1);
    }
  }
  return (2 * shared) / (left.length + right.length);
}

/** Matches up the parts of a hunk that are versions of each other, keeping their order. `score` is 0 for no match. */
export function pairUp(a: number[], b: number[], score: (i: number, j: number) => number): Map<number, number> {
  const out = new Map<number, number>();
  if (!a.length || !b.length) return out;
  if (a.length * b.length > 10_000) {
    for (let k = 0; k < Math.min(a.length, b.length); k++) if (score(a[k]!, b[k]!) > 0) out.set(a[k]!, b[k]!);
    return out;
  }
  const w = b.length + 1;
  const best = new Float64Array((a.length + 1) * w);
  const scores = new Float64Array(a.length * b.length);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const s = (scores[i * b.length + j] = score(a[i]!, b[j]!));
      best[i * w + j] = Math.max(best[(i + 1) * w + j]!, best[i * w + j + 1]!, s > 0 ? s + best[(i + 1) * w + j + 1]! : 0);
    }
  }
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    const s = scores[i * b.length + j]!;
    if (s > 0 && best[i * w + j] === s + best[(i + 1) * w + j + 1]!) out.set(a[i++]!, b[j++]!);
    else if (best[(i + 1) * w + j]! >= best[i * w + j + 1]!) i++;
    else j++;
  }
  return out;
}
