/** Where the rows of a spreadsheet are drawn, when some are hidden and some higher or lower than usual. */

/** How high a row is unless its text or the user asks for more, in pixels. */
export const ROW_H = 24;
/** How wide a column is unless it was given a width. */
export const DEFAULT_COL_W = 104;

/** How many numbers of a sorted list come before `n`. */
function countBelow(list: readonly number[], n: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]! < n) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export class RowLines {
  /** The rows that are not of the usual height, in order, hidden ones included. */
  private readonly odd: number[] = [];
  private readonly heights: number[] = [];
  /** How much further down than usual the rows after each of them are. */
  private readonly shift: number[] = [];

  constructor(
    readonly count: number,
    /** Hidden rows, in order. They take no room. */
    readonly hidden: readonly number[] = [],
    /** Rows that are not of the usual height, whether hidden or not. */
    readonly tall: ReadonlyMap<number, number> = new Map(),
  ) {
    const all = new Map<number, number>();
    for (const [row, height] of tall) if (height !== ROW_H) all.set(row, height);
    for (const row of hidden) all.set(row, 0);
    let moved = 0;
    for (const [row, height] of [...all].sort((a, b) => a[0] - b[0])) {
      moved += height - ROW_H;
      this.odd.push(row);
      this.heights.push(height);
      this.shift.push(moved);
    }
  }

  /** Distance of a row's top edge from the top of the first row. */
  top(row: number): number {
    const before = countBelow(this.odd, row);
    return row * ROW_H + (before ? this.shift[before - 1]! : 0);
  }

  height(row: number): number {
    const i = countBelow(this.odd, row);
    return this.odd[i] === row ? this.heights[i]! : ROW_H;
  }

  get total(): number {
    return this.top(this.count);
  }

  /** The visible row at a distance from the top; past the end, the last one. */
  at(y: number): number {
    let lo = 0;
    let hi = Math.max(0, this.count - 1);
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.top(mid) <= Math.max(0, y)) lo = mid;
      else hi = mid - 1;
    }
    while (lo > 0 && this.height(lo) === 0) lo--;
    return lo;
  }

  /*
   * Charts and pictures are stored as if every visible row were of the usual height. Rows grow with their text, and
   * not to the same pixel on every computer, so a distance in real pixels would leave them beside another row.
   */

  /** Where something stored at `y` is drawn. */
  place(y: number): number {
    const k = Math.max(0, Math.floor(y / ROW_H));
    // The kth visible row: k plus the hidden rows that come before it.
    let lo = 0;
    let hi = this.hidden.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.hidden[mid]! - mid <= k) lo = mid + 1;
      else hi = mid;
    }
    const row = k + lo;
    return this.top(row) + ((y - k * ROW_H) / ROW_H) * this.height(row);
  }

  /** What to store for something drawn at `y`. */
  store(y: number): number {
    const row = y >= this.total ? this.count + Math.floor((y - this.total) / ROW_H) : this.at(y);
    const part = (y - this.top(row)) / (this.height(row) || ROW_H);
    return Math.round((row - countBelow(this.hidden, row) + part) * ROW_H * 100) / 100;
  }
}
