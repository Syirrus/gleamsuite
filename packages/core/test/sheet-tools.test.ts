import { beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { ROW_H, type AIToolCall } from "../src/index";
import { WorkbookEngine } from "../src/formula";
import { createEngineHost } from "../src/formula/host";
import { inZone } from "../src/formula/functions";
import { SheetStore, sheetInput, sheetTools, type EngineWorker } from "../src/sheets";
import { measureWith } from "../src/slides";

const call = (name: string, args: Record<string, unknown>): AIToolCall => ({ id: name, name, arguments: args });

function sheet(rows: string[][] = [], more: ConstructorParameters<typeof SheetStore>[1] = {}) {
  const doc = new Y.Doc();
  const store = new SheetStore({ doc, readOnly: false }, more);
  if (rows.length) store.writeBlock(rows, { row: 0, col: 0 });
  const saved: string[] = [];
  const tools = sheetTools({
    fileId: "f",
    store,
    getInput: () => sheetInput(store),
    drawings: { save: async (svg) => `/media/${saved.push(svg)}`, load: async (src) => (src === "/media/1" ? saved[0]! : null) },
  });
  return { doc, store, tools, saved };
}

describe("the assistant's tools for a spreadsheet, without a browser", () => {
  // About as wide as letters are, without a canvas.
  beforeAll(() => measureWith((text, font) => text.length * Number(/([\d.]+)px/.exec(font)![1]) * 0.5));

  it("reads, tries out and applies changes", async () => {
    const { store, tools, saved } = sheet([["Item", "Cost"], ["Rent", "900"], ["Food", "350"]]);
    const input = tools.getInput();
    expect(input.context).toContain("Rent,900");
    expect(input.context).toContain("cells A1:B3");
    expect(input.meta).toMatchObject({ activeCell: "A1", sheet: "Sheet1" });
    expect(await tools.read(call("read_range", { range: "A1:B3" }))).toContain("B2: 900");
    expect(await tools.read(call("test_formula", { cell: "B4", formula: "=SUM(B2:B3)" }))).toContain("would show 1250");
    const calls = [
      call("set_cells", { cells: [{ cell: "A4", value: "Total" }, { cell: "B4", value: "=SUM(B2:B3)" }] }),
      call("format_cells", { range: "A4:B4", bold: true }),
      call("add_drawing", { cell: "D2", svg: '<svg viewBox="0 0 10 10"><rect width="10" height="10" fill="#f00"/></svg>', description: "A red square" }),
      call("add_chart", { type: "bar", range: "A1:B3", title: "Costs" }),
    ];
    expect(calls.map(tools.describe)[0]).toBe("Set 2 cells: A4, B4");
    expect(await tools.check!(calls)).toContain("B4: =SUM(B2:B3) shows 1250");
    const { text, changes } = tools.preview(calls);
    expect(text).toContain("B4: (empty) -> =SUM(B2:B3) (shows 1250)");
    expect(changes).toMatchObject({ cells: [{ cell: "A4" }, { cell: "B4", shows: "1250" }], more: 0, drawings: [{ alt: "A red square" }] });
    expect(store.getRaw(3, 1)).toBe("");
    await tools.apply(calls);
    expect(store.display(3, 1).text).toBe("1250");
    expect(store.getCell(3, 1)?.s?.bold).toBe(true);
    expect(saved).toHaveLength(1);
    expect(store.picturesOn()).toMatchObject([{ src: "/media/1", y: ROW_H }]);
    // All of it is one step to undo.
    store.undo();
    expect([store.getRaw(3, 1), store.picturesOn().length, store.charts.length]).toEqual(["", 0, 0]);
    expect(() => tools.describe(call("set_cells", { cells: [{ cell: "nowhere", value: "1" }] }))).toThrow(/A1 notation/);
  });

  it("makes rows as high as wrapped text needs", () => {
    const { store } = sheet([["short"], ["a rather long note that will not fit in the column at all"], ["one\ntwo\nthree"], ["w".repeat(60)]]);
    store.applyStyle({ wrap: true }, false, { r1: 0, c1: 0, r2: 3, c2: 0 });
    const heights = store.fittedHeights();
    expect(heights.has(0)).toBe(false);
    expect(heights.get(1)).toBe(4 * 18 + 6);
    expect(heights.get(2)).toBe(3 * 18 + 6);
    expect(heights.get(3)).toBe(5 * 18 + 6);
  });

  it("says why when the formulas are not worked out any more", async () => {
    const worker: EngineWorker = { onmessage: null, onerror: null, postMessage: () => {}, terminate: () => {} };
    const { store, tools } = sheet([["1"]], { startWorker: () => worker });
    const asked = store.settled();
    // A formula being tried for the preview is not waited for.
    tools.describe(call("set_cells", { cells: [{ cell: "B1", value: "=A1" }] }));
    store.giveUp("Too much.");
    await expect(asked).rejects.toThrow("Too much.");
    await expect(store.settled()).rejects.toThrow("Too much.");
  });
});

describe("today in the person's own time zone", () => {
  it("is a day further in the east than in the west", () => {
    const day = (zone: string) => inZone(zone, () => new WorkbookEngine().tryFormula("s1", 0, 0, "=TODAY()").value as number);
    // 26 hours apart, so never the same day.
    expect(day("Pacific/Kiritimati") - day("Etc/GMT+12")).toBeGreaterThan(0);
    expect(day("Nowhere/Known")).toBe(day(""));
    const shown: unknown[] = [];
    const host = createEngineHost((m) => shown.push(m), "Pacific/Kiritimati");
    host({ type: "ask", id: 1, query: { kind: "try", sheetId: "s1", row: 0, col: 0, raw: "=TODAY()" } });
    expect(shown).toMatchObject([{ answer: { value: day("Pacific/Kiritimati") } }]);
  });
});
