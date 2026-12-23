import { describe, expect, it } from "vitest";
import { bordersBetween, borderRuns, heavier, sidesFor } from "../src/borders";
import type { BorderLine, CellBorder } from "../src/schema";

const thin: BorderLine = { style: "thin" };
const thick: BorderLine = { style: "thick", color: "#b3261e" };
const area = { r1: 1, c1: 1, r2: 3, c2: 2 };

describe("borders", () => {
  it("picks the sides a choice reaches", () => {
    expect(sidesFor("all", 2, 1, area)).toEqual(["top", "right", "bottom", "left"]);
    expect(sidesFor("outer", 1, 1, area)).toEqual(["top", "left"]);
    expect(sidesFor("outer", 2, 2, area)).toEqual(["right"]);
    expect(sidesFor("inner", 1, 1, area)).toEqual(["right", "bottom"]);
    expect(sidesFor("horizontal", 2, 1, area)).toEqual(["top", "bottom"]);
    expect(sidesFor("vertical", 2, 1, area)).toEqual(["right"]);
    expect(sidesFor("bottom", 3, 1, area)).toEqual(["bottom"]);
    expect(sidesFor("bottom", 2, 1, area)).toEqual([]);
    expect(sidesFor("inner", 0, 0, { r1: 0, c1: 0, r2: 0, c2: 0 })).toEqual([]);
  });

  it("draws the heavier of two lines that meet", () => {
    expect(heavier(thin, undefined)).toBe(thin);
    expect(heavier(thin, thick)).toBe(thick);
    expect(heavier(thick, thin)).toBe(thick);
    expect(heavier(undefined, undefined)).toBeUndefined();
  });

  it("joins the sides of neighbouring cells into lines", () => {
    // A 2 by 3 table with an outline, where one lower corner cell is boxed in thick.
    const cells: Record<string, CellBorder> = {};
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 3; c++) {
        const own: CellBorder = {};
        for (const side of sidesFor("outer", r, c, { r1: 0, c1: 0, r2: 1, c2: 2 })) own[side] = thin;
        cells[`${r},${c}`] = own;
      }
    }
    cells["1,2"] = { top: thick, right: thick, bottom: thick, left: thick };
    const runs = borderRuns([0, 1], [0, 1, 2], (r, c) => cells[`${r},${c}`]);
    expect(runs.filter((r) => r.axis === "row")).toEqual([
      { axis: "row", at: 0, from: 0, to: 2, line: thin },
      { axis: "row", at: 1, from: 2, to: 2, line: thick },
      { axis: "row", at: 2, from: 0, to: 1, line: thin },
      { axis: "row", at: 2, from: 2, to: 2, line: thick },
    ]);
    expect(runs.filter((r) => r.axis === "col")).toEqual([
      { axis: "col", at: 0, from: 0, to: 1, line: thin },
      { axis: "col", at: 2, from: 1, to: 1, line: thick },
      { axis: "col", at: 3, from: 0, to: 0, line: thin },
      { axis: "col", at: 3, from: 1, to: 1, line: thick },
    ]);
    expect(borderRuns([0, 1], [0, 1], () => undefined)).toEqual([]);
  });

  it("treats the cells on either side of a hidden row as neighbours", () => {
    const runs = borderRuns([0, 2], [0], (r) => (r === 2 ? { top: thin } : undefined));
    expect(runs).toEqual([{ axis: "row", at: 1, from: 0, to: 0, line: thin }]);
  });

  it("carries on the lines that run through a new row", () => {
    const boxed = { top: thin, right: thin, bottom: thin, left: thin };
    expect(bordersBetween("row", boxed, boxed)).toEqual(boxed);
    // Inside an outline only the sides carry on.
    expect(bordersBetween("row", { left: thin }, { left: thin, bottom: thin })).toEqual({ left: thin });
    // The line under a header stays under the header.
    expect(bordersBetween("row", { bottom: thin }, {})).toBeUndefined();
    expect(bordersBetween("col", { top: thin }, { top: thin })).toEqual({ top: thin });
    expect(bordersBetween("row", undefined, boxed)).toBeUndefined();
  });
});
