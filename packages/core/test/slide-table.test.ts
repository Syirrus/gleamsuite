import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  SLIDES_CELLS, SLIDES_LIST, cellAt, tableRange, cellSlot, createInitialState, deleteCols, deleteRows, extractText, fromMarkdown, insertCols, insertRows, joinTable,
  mergeTable, putCells, readTableCells, referenceText, scaleTable, splitTable, tableOf, tableSpans, tableTexts, type SlideElement, type SlideTable,
} from "../src";

const make = (rows: string[][], header = true) => tableOf(rows.map((r) => r.map((t) => fromMarkdown(t))), 300, { header });
const grid = (t: SlideTable) => tableTexts(t);
const drawn = (t: SlideTable) => tableSpans(t).spans.filter((s) => s.across > 1 || s.down > 1).map(({ r, c, across, down }) => [r, c, across, down]);
const width = (t: SlideTable) => Math.round(t.cols.reduce((sum, c) => sum + c.w, 0));

const abc = () => make([["a1", "b1", "c1"], ["a2", "b2", "c2"], ["a3", "b3", "c3"]]);

describe("tables on slides", () => {
  it("adds and removes rows and columns around the cells", () => {
    const rows = insertRows(abc(), 1, 2, 0);
    expect(grid(rows)).toEqual([["a1", "b1", "c1"], ["", "", ""], ["", "", ""], ["a2", "b2", "c2"], ["a3", "b3", "c3"]]);
    expect(grid(deleteRows(rows, 1, 3))).toEqual([["a1", "b1", "c1"], ["a3", "b3", "c3"]]);
    const cols = insertCols(abc(), 3, 1, 2);
    expect(grid(cols)[1]).toEqual(["a2", "b2", "c2", ""]);
    expect(width(cols)).toBe(300);
    const fewer = deleteCols(abc(), 0, 1);
    expect(grid(fewer)).toEqual([["c1"], ["c2"], ["c3"]]);
    expect(width(fewer)).toBe(300);
    // A table keeps a row and a column.
    expect(deleteRows(abc(), 0, 2).rows).toHaveLength(3);
    expect(deleteCols(abc(), 0, 2).cols).toHaveLength(3);
  });

  it("gives new rows the look of the row beside them, but no second heading", () => {
    const t = putCells(abc(), [{ r: 1, c: 0, cell: { text: "a2", fill: "#ff0000", bold: true } }, { r: 0, c: 0, cell: { text: "a1", fill: "#00ff00" } }]);
    expect(cellAt(insertRows(t, 2, 1, 1), 2, 0)).toEqual({ fill: "#ff0000", bold: true });
    expect(cellAt(insertRows(t, 1, 1, 0), 1, 0)).toEqual({});
  });

  it("merges, keeps all the text, and splits again", () => {
    const m = mergeTable(abc(), { r1: 0, c1: 0, r2: 1, c2: 1 });
    expect(drawn(m)).toEqual([[0, 0, 2, 2]]);
    expect(cellAt(m, 0, 0).text).toBe("a1\nb1\na2\nb2");
    expect(grid(m)).toEqual([["a1\nb1\na2\nb2", "", "c1"], ["", "", "c2"], ["a3", "b3", "c3"]]);
    const s = splitTable(m, { r1: 1, c1: 1, r2: 1, c2: 1 });
    expect(drawn(s)).toEqual([[0, 0, 2, 2]]);
    expect(drawn(splitTable(m, { r1: 0, c1: 0, r2: 0, c2: 0 }))).toEqual([]);
    // One cell with text keeps it as it is, wherever the range starts.
    expect(cellAt(mergeTable(make([["", "x"]]), { r1: 0, c1: 0, r2: 0, c2: 1 }), 0, 0).text).toBe("x");
    // A range that cuts a merged cell takes all of it in.
    expect(tableRange(m, { r: 1, c: 1 }, { r: 1, c: 2 })).toEqual({ r1: 0, c1: 0, r2: 1, c2: 2 });
  });

  it("keeps merged cells whole when rows and columns change", () => {
    const m = mergeTable(abc(), { r1: 0, c1: 0, r2: 1, c2: 1 });
    expect(drawn(insertRows(m, 1, 1, 0))).toEqual([[0, 0, 2, 3]]);
    expect(drawn(insertCols(m, 1, 2, 0))).toEqual([[0, 0, 4, 2]]);
    expect(drawn(insertRows(m, 0, 1, 0))).toEqual([[1, 0, 2, 2]]);
    const less = deleteRows(m, 0, 0);
    expect(drawn(less)).toEqual([[0, 0, 2, 1]]);
    expect(cellAt(less, 0, 0).text).toBe("a1\nb1\na2\nb2");
    expect(drawn(deleteCols(m, 1, 1))).toEqual([[0, 0, 1, 2]]);
  });

  it("never draws merged cells over each other or past the edge", () => {
    const t = putCells(abc(), [{ r: 0, c: 0, cell: { across: 9, down: 9 } }, { r: 1, c: 1, cell: { across: 2 } }]);
    expect(drawn(t)).toEqual([[0, 0, 3, 3]]);
    const beside = putCells(abc(), [{ r: 0, c: 1, cell: { down: 3 } }, { r: 1, c: 0, cell: { across: 3 } }]);
    expect(tableSpans(beside).spans.find((s) => s.r === 1 && s.c === 0)!.across).toBe(1);
  });

  it("scales rows from the height they are drawn with", () => {
    const t = scaleTable(abc(), 600, 300, [50, 50, 50]);
    expect(width(t)).toBe(600);
    expect(t.rows.map((r) => r.h)).toEqual([100, 100, 100]);
  });

  it("joins stored cells with their table and leaves strays out", () => {
    const deck = new Y.Doc();
    Y.applyUpdate(deck, createInitialState("slides")!);
    const { cells, ...frame } = abc();
    const el: SlideElement = { id: "t1", type: "table", x: 0, y: 400, w: 300, h: 100, z: 9, table: { ...frame, cells: {} } };
    const slide = deck.getArray<Y.Map<unknown>>(SLIDES_LIST).get(0);
    (slide.get("elements") as Y.Map<SlideElement>).set("t1", el);
    const map = deck.getMap(SLIDES_CELLS);
    for (const [slot, cell] of Object.entries(cells)) map.set(`t1/${slot}`, cell);
    map.set(`t1/gone/${frame.cols[0]!.id}`, { text: "typed into a removed row" });
    map.set(`t2/${cellSlot(frame, 0, 0)}`, { text: "of a removed table" });
    const table = joinTable(el, readTableCells(deck).get("t1"))!;
    expect(grid(table)).toEqual(grid(abc()));
    expect(extractText("slides", deck)).toContain("a2 b2 c2");
    expect(extractText("slides", deck)).not.toContain("removed");
    expect(referenceText("slides", deck).text).toContain("a2 | b2 | c2");
    expect(joinTable({ ...el, table: undefined }, undefined)).toBeNull();
    expect(joinTable({ ...el, table: { cols: [], rows: [], cells: {} } }, undefined)).toBeNull();
    // An entry that is no slide does not get in the way of the others.
    deck.getArray<unknown>(SLIDES_LIST).insert(0, [{ id: "broken" }]);
    expect(extractText("slides", deck)).toContain("a2 b2 c2");
    expect(referenceText("slides", deck).text).toContain("a2 | b2 | c2");
  });
});
