import type { CellBorder, CellRange } from "./schema";

/** Whether two ranges share a cell. */
export const rangesTouch = (a: CellRange, b: CellRange) => a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2;
export const isInside = (inner: CellRange, outer: CellRange) => inner.r1 >= outer.r1 && inner.r2 <= outer.r2 && inner.c1 >= outer.c1 && inner.c2 <= outer.c2;
export const isOneCell = (r: CellRange) => r.r1 === r.r2 && r.c1 === r.c2;
export const sameRange = (a: CellRange, b: CellRange) => a.r1 === b.r1 && a.r2 === b.r2 && a.c1 === b.c1 && a.c2 === b.c2;

/**
 * The merged cells of one tab. Two people merging at the same time can leave ranges that overlap; the first of them
 * counts, and as the order is the same for everyone, everyone sees the same cells.
 */
export class Merges {
  readonly list: readonly CellRange[];
  /** The merged cells that reach into a row. */
  private readonly rows = new Map<number, CellRange[]>();

  constructor(ranges: Iterable<CellRange> = []) {
    const list: CellRange[] = [];
    for (const range of ranges) {
      if (isOneCell(range) || range.r2 < range.r1 || range.c2 < range.c1) continue;
      let free = true;
      for (let row = range.r1; free && row <= range.r2; row++) free = !this.rows.get(row)?.some((m) => m.c1 <= range.c2 && range.c1 <= m.c2);
      if (!free) continue;
      list.push(range);
      for (let row = range.r1; row <= range.r2; row++) {
        const known = this.rows.get(row);
        if (known) known.push(range);
        else this.rows.set(row, [range]);
      }
    }
    this.list = list;
  }

  /** The merged cell a cell is part of. */
  at(row: number, col: number): CellRange | undefined {
    return this.rows.get(row)?.find((m) => col >= m.c1 && col <= m.c2);
  }

  /** Whether a cell lies under a merged one: part of it, but not the first cell, which holds the value. */
  covered(row: number, col: number): boolean {
    const m = this.at(row, col);
    return !!m && (m.r1 !== row || m.c1 !== col);
  }

  /** The merged cells that share a cell with a range. */
  touching(range: CellRange): CellRange[] {
    return this.list.filter((m) => rangesTouch(m, range));
  }

  /** The smallest range around the given one that cuts no merged cell in two. */
  expand(range: CellRange): CellRange {
    if (!this.list.length) return range;
    let out = range;
    for (;;) {
      const next = this.touching(out).reduce(
        (r, m) => ({ r1: Math.min(r.r1, m.r1), c1: Math.min(r.c1, m.c1), r2: Math.max(r.r2, m.r2), c2: Math.max(r.c2, m.c2) }),
        out,
      );
      if (sameRange(next, out)) return out;
      out = next;
    }
  }

  /** The borders of a cell without the sides that lie inside a merged one. */
  borderAt(row: number, col: number, border: CellBorder | undefined): CellBorder | undefined {
    const m = border && this.at(row, col);
    if (!m) return border;
    const out: CellBorder = {};
    if (border.top && row === m.r1) out.top = border.top;
    if (border.right && col === m.c2) out.right = border.right;
    if (border.bottom && row === m.r2) out.bottom = border.bottom;
    if (border.left && col === m.c1) out.left = border.left;
    return Object.keys(out).length ? out : undefined;
  }
}

export const MERGE_WAYS = ["all", "rows", "columns"] as const;
/** Everything into one cell, each row into one, or each column into one. */
export type MergeWay = (typeof MERGE_WAYS)[number];

/** The merged cells that merging a range makes. */
export function mergeParts(range: CellRange, how: MergeWay): CellRange[] {
  const out: CellRange[] = [];
  if (how === "all") out.push({ ...range });
  else if (how === "rows") for (let row = range.r1; row <= range.r2; row++) out.push({ ...range, r1: row, r2: row });
  else for (let col = range.c1; col <= range.c2; col++) out.push({ ...range, c1: col, c2: col });
  return out.filter((r) => !isOneCell(r));
}
