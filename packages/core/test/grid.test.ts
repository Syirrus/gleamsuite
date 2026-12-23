import { describe, expect, it } from "vitest";
import { ROW_H, RowLines } from "../src/grid";

/** The same questions answered the slow way, row by row. */
function plain(count: number, hidden: number[], tall: Map<number, number>) {
  const heights = Array.from({ length: count }, (_, r) => (hidden.includes(r) ? 0 : (tall.get(r) ?? ROW_H)));
  const top = (row: number) => heights.slice(0, row).reduce((a, b) => a + b, 0);
  return { heights, top };
}

describe("rows of different heights", () => {
  it("puts usual rows one below the other", () => {
    const rows = new RowLines(100);
    expect(rows.top(0)).toBe(0);
    expect(rows.top(10)).toBe(240);
    expect(rows.total).toBe(2400);
    expect(rows.at(0)).toBe(0);
    expect(rows.at(239)).toBe(9);
    expect(rows.at(240)).toBe(10);
    expect(rows.at(99_999)).toBe(99);
    expect(rows.at(-5)).toBe(0);
  });

  it("agrees with adding the rows up, for any mix of hidden and higher rows", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let round = 0; round < 40; round++) {
      const count = 5 + Math.floor(random() * 60);
      const hidden: number[] = [];
      const tall = new Map<number, number>();
      for (let r = 0; r < count; r++) {
        // The last row stays, as it does in a real sheet.
        if (r < count - 1 && random() < 0.25) hidden.push(r);
        if (random() < 0.3) tall.set(r, 6 + Math.floor(random() * 200));
      }
      const rows = new RowLines(count, hidden, tall);
      const slow = plain(count, hidden, tall);
      for (let r = 0; r < count; r++) {
        expect(rows.top(r)).toBe(slow.top(r));
        expect(rows.height(r)).toBe(slow.heights[r]);
        if (slow.heights[r]) {
          expect(rows.at(slow.top(r))).toBe(r);
          expect(rows.at(slow.top(r) + slow.heights[r]! - 0.01)).toBe(r);
        }
      }
      expect(rows.total).toBe(slow.top(count));
      // What is stored for a chart puts it back where it was.
      for (let y = 0; y < rows.total; y += 7) expect(rows.place(rows.store(y))).toBeCloseTo(y, 0);
    }
  });

  it("keeps a chart beside its row when a row above it grows or is hidden", () => {
    const before = new RowLines(100);
    const stored = before.store(10 * ROW_H + 12);
    expect(stored).toBe(252);
    const after = new RowLines(100, [2], new Map([[3, 100]]));
    // Stored places count visible rows, so with row 3 hidden the chart is beside the 11th visible row.
    expect(after.place(stored)).toBe(after.top(11) + 12);
    expect(after.store(after.place(stored))).toBe(stored);
  });

  it("stores a place in a high row as a part of that row, and one below the last row too", () => {
    const rows = new RowLines(10, [], new Map([[4, 96]]));
    expect(rows.store(4 * ROW_H + 48)).toBe(4 * ROW_H + 12);
    expect(rows.place(rows.store(rows.total + 60))).toBe(rows.total + 60);
  });
});
