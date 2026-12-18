import type { CellRange } from "../schema";

export const MAX_COLS = 16384;
export const MAX_ROWS = 1048576;

/** 0 -> "A", 25 -> "Z", 26 -> "AA". */
export function colToName(col: number): string {
  let n = col + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** "A" -> 0, "AA" -> 26. Returns -1 for anything that is not a column name. */
export function nameToCol(name: string): number {
  const s = name.toUpperCase();
  if (!/^[A-Z]+$/.test(s)) return -1;
  let n = 0;
  for (let i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
  return n - 1;
}

export const refToA1 = (row: number, col: number) => `${colToName(col)}${row + 1}`;

export function parseA1(ref: string): { row: number; col: number } | null {
  const m = /^\s*\$?([A-Za-z]{1,3})\$?(\d+)\s*$/.exec(ref);
  if (!m) return null;
  const col = nameToCol(m[1]!);
  const row = Number(m[2]) - 1;
  if (row < 0 || row >= MAX_ROWS || col < 0 || col >= MAX_COLS) return null;
  return { row, col };
}

/** Parses "A1:C5" (or a single cell "B2") into a normalized range. */
export function parseRangeA1(text: string): CellRange | null {
  const parts = text.split(":");
  if (parts.length > 2) return null;
  const a = parseA1(parts[0]!);
  const b = parts.length === 2 ? parseA1(parts[1]!) : a;
  if (!a || !b) return null;
  return {
    r1: Math.min(a.row, b.row),
    c1: Math.min(a.col, b.col),
    r2: Math.max(a.row, b.row),
    c2: Math.max(a.col, b.col),
  };
}

export function rangeToA1(range: CellRange): string {
  const a = refToA1(range.r1, range.c1);
  if (range.r1 === range.r2 && range.c1 === range.c2) return a;
  return `${a}:${refToA1(range.r2, range.c2)}`;
}
