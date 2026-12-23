import { describe, expect, it } from "vitest";
import { Merges, mergeParts } from "../src/merges";

const R = (r1: number, c1: number, r2: number, c2: number) => ({ r1, c1, r2, c2 });
const thin = { style: "thin" as const };

describe("merged cells", () => {
  const merges = new Merges([R(0, 0, 0, 2), R(1, 0, 3, 0), R(5, 1, 6, 2)]);

  it("finds the merged cell a cell belongs to", () => {
    expect(merges.at(0, 2)).toEqual(R(0, 0, 0, 2));
    expect(merges.at(2, 0)).toEqual(R(1, 0, 3, 0));
    expect(merges.at(2, 1)).toBeUndefined();
    expect(merges.covered(0, 0)).toBe(false);
    expect(merges.covered(0, 1)).toBe(true);
    expect(merges.covered(4, 0)).toBe(false);
  });

  it("widens a range until it cuts no merged cell", () => {
    expect(merges.expand(R(0, 2, 0, 2))).toEqual(R(0, 0, 0, 2));
    // Reaching one merged cell brings the next one in.
    expect(merges.expand(R(3, 0, 5, 1))).toEqual(R(1, 0, 6, 2));
    expect(merges.expand(R(4, 3, 4, 4))).toEqual(R(4, 3, 4, 4));
    expect(new Merges().expand(R(0, 0, 9, 9))).toEqual(R(0, 0, 9, 9));
  });

  it("lists the merged cells in a range", () => {
    expect(merges.touching(R(3, 0, 5, 1))).toEqual([R(1, 0, 3, 0), R(5, 1, 6, 2)]);
    expect(merges.touching(R(4, 0, 4, 9))).toEqual([]);
  });

  it("keeps the first of two that overlap, and ignores ranges of one cell", () => {
    expect(new Merges([R(0, 0, 1, 1), R(1, 1, 2, 2), R(2, 2, 3, 3), R(5, 5, 5, 5)]).list).toEqual([R(0, 0, 1, 1), R(2, 2, 3, 3)]);
  });

  it("drops the borders inside a merged cell", () => {
    const all = { top: thin, right: thin, bottom: thin, left: thin };
    expect(merges.borderAt(5, 1, all)).toEqual({ top: thin, left: thin });
    expect(merges.borderAt(6, 2, all)).toEqual({ right: thin, bottom: thin });
    expect(merges.borderAt(2, 0, { top: thin })).toBeUndefined();
    expect(merges.borderAt(4, 4, all)).toEqual(all);
  });

  it("merges a range as one, by row or by column", () => {
    expect(mergeParts(R(0, 0, 1, 2), "all")).toEqual([R(0, 0, 1, 2)]);
    expect(mergeParts(R(0, 0, 1, 2), "rows")).toEqual([R(0, 0, 0, 2), R(1, 0, 1, 2)]);
    expect(mergeParts(R(0, 0, 1, 2), "columns")).toEqual([R(0, 0, 1, 0), R(0, 1, 1, 1), R(0, 2, 1, 2)]);
    expect(mergeParts(R(0, 0, 0, 2), "columns")).toEqual([]);
  });
});
