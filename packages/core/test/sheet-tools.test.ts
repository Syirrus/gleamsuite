import { beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { ROW_H, chartTitle, type AIToolCall } from "../src/index";
import { WorkbookEngine } from "../src/formula";
import { createEngineHost } from "../src/formula/host";
import { inZone } from "../src/formula/functions";
import { SheetStore, chartDataOf, sheetInput, sheetTools, type EngineWorker } from "../src/sheets";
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
    expect(calls.map((c) => tools.describe(c))[0]).toBe("Set 2 cells: A4, B4");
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

describe("work on more than the open tab", () => {
  beforeAll(() => measureWith((text, font) => text.length * Number(/([\d.]+)px/.exec(font)![1]) * 0.5));

  const prices = [["State", "Cents per kWh"], ["Texas", "15"], ["Ohio", "17"], ["Maine", "28"]];
  /** Proposes steps one after the other, as the loop does, then applies them. */
  async function carryOut(tools: ReturnType<typeof sheet>["tools"], calls: AIToolCall[]) {
    tools.getInput();
    const said = calls.map((c, i) => tools.describe(c, calls.slice(0, i)));
    const seen = tools.preview(calls);
    await tools.apply(calls);
    return { said, seen };
  }
  const idOf = (store: SheetStore, name: string) => store.sheets.find((t) => t.name === name)!.id;

  it("puts a chart of the prices on a new tab, in one request", async () => {
    const { store, tools } = sheet(prices);
    const { said } = await carryOut(tools, [
      call("add_sheet", { name: "Chart" }),
      call("add_chart", { type: "bar", range: "A1:B4", title: "Prices", to_sheet: "Chart" }),
      call("set_cells", { cells: [{ cell: "A20", value: "Average" }, { cell: "B20", value: "=AVERAGE(Sheet1!B2:B4)" }], sheet: "Chart" }),
      call("format_cells", { range: "Chart!A20:B20", bold: true, underline: true, decimals: 1, font: "Lora", font_size: 14 }),
    ]);
    expect(said[1]).toBe("Add a bar chart of A1:B4 titled Prices on the tab Chart");
    expect(said[3]).toContain("on the tab Chart");
    const chart = idOf(store, "Chart");
    expect(store.chartsOn(store.activeSheet)).toHaveLength(0);
    expect(store.chartsOn(chart)).toMatchObject([{ title: "Prices", dataSheetId: store.activeSheet, range: { r1: 0, c1: 0, r2: 3, c2: 1 } }]);
    expect(store.display(19, 1, chart).text).toBe("20.0");
    expect(store.getCell(19, 0, chart)?.s).toMatchObject({ bold: true, underline: true, decimals: 1, size: 14 });
    // The person stays where they were, and one undo takes all of it back.
    expect(store.sheetName()).toBe("Sheet1");
    store.undo();
    expect([store.sheets.length, store.charts.length]).toEqual([1, 0]);
  });

  it("understands a chart's tab given as the other tools take it", () => {
    const { tools } = sheet(prices);
    tools.getInput();
    const before = [call("add_sheet", { name: "Chart" }), call("set_range", { sheet: "Chart", start: "D1", rows: [["a", "b"], ["c", "4"]] })];
    const said = (args: Record<string, unknown>) => tools.describe(call("add_chart", { type: "bar", ...args }), before);
    expect(said({ range: "A1:B4", sheet: "Chart" })).toBe("Add a bar chart of A1:B4 on the tab Chart");
    expect(said({ range: "Sheet1!A1:B4", sheet: "Chart" })).toBe("Add a bar chart of A1:B4 on the tab Chart");
    expect(said({ range: "D1:E2", sheet: "Chart" })).toBe("Add a bar chart of Chart!D1:E2");
    expect(() => said({ range: "F1:G4", sheet: "Chart" })).toThrow(/nothing to plot/);
  });

  it("shows what a formula on a new tab will show, and one that reads it", async () => {
    const { tools } = sheet(prices);
    tools.getInput();
    const calls = [
      call("add_sheet", { name: "Totals" }),
      call("set_cells", { sheet: "Totals", cells: [{ cell: "A1", value: "=SUM(Sheet1!B2:B4)" }] }),
      call("set_cells", { cells: [{ cell: "D1", value: "=Totals!A1*2" }] }),
    ];
    const report = await tools.check!(calls);
    expect(report).toContain("Totals!A1: =SUM(Sheet1!B2:B4) shows 60");
    expect(report).toContain("D1: =Totals!A1*2 shows 120");
    // Nothing is kept: the tab does not exist yet.
    expect(await tools.read(call("test_formula", { cell: "D1", formula: "=Totals!A1" }))).toContain("#REF!");
  });

  it("moves, copies and changes a chart that is there", async () => {
    const { store, tools } = sheet(prices);
    const home = store.activeSheet;
    await carryOut(tools, [call("add_chart", { type: "bar", range: "A1:B4", title: "Prices" }), call("add_sheet", { name: "Charts" })]);
    expect(tools.getInput().context).toContain("Charts: chart 1, bar Prices, of A1:B4 at ");
    const { said } = await carryOut(tools, [call("change_chart", { chart: 1, to_sheet: "Charts" })]);
    expect(said).toEqual(["Chart 1 (Prices): move to the tab Charts"]);
    const charts = idOf(store, "Charts");
    expect(store.chartsOn(home)).toHaveLength(0);
    expect(store.chartsOn(charts)).toMatchObject([{ dataSheetId: home }]);
    expect(tools.getInput().context).toContain("- Charts: no cells filled. Charts: chart 1, bar Prices, of Sheet1!A1:B4");
    // A copy back, as a line chart; then the first one is removed.
    await carryOut(tools, [call("change_chart", { chart: 1, sheet: "Charts", to_sheet: "Sheet1", copy: true, type: "line", cell: "D2" })]);
    const back = store.chartsOn(home)[0]!;
    expect(back).toMatchObject({ type: "line", title: "Prices", y: ROW_H });
    expect(back.dataSheetId).toBeUndefined();
    await carryOut(tools, [call("change_chart", { chart: 1, sheet: "Charts", remove: true })]);
    expect(store.chartsOn(charts)).toHaveLength(0);
    expect(() => tools.describe(call("change_chart", { chart: 1, sheet: "Charts" }))).toThrow(/The charts are on: Sheet1/);
  });

  it("lets the assistant choose how a chart looks, with numbers that come from the cells", async () => {
    const { store, tools } = sheet([["Month", "Sales"], ["Jan", "$10"], ["Feb", "$40"], ["Mar", "$30"]]);
    const made = call("add_chart", { type: "column chart", range: "A1:B4", title: "{top} was best: {top value}", highlight: "highest", average: true, target: "$35" });
    expect(tools.describe(made)).toBe("Add a bar chart of A1:B4 titled {top} was best: {top value}: highlight the highest, a line at the average, a goal line at 35");
    await carryOut(tools, [made]);
    const [chart] = store.chartsOn();
    expect(chart).toMatchObject({ type: "bar", highlight: "max", average: true, target: 35 });
    expect(chartDataOf(store, chart!)).toEqual({ categories: ["Jan", "Feb", "Mar"], series: [{ name: "Sales", values: [10, 40, 30] }], xName: "Month", unit: { before: "$" } });
    expect(chartTitle(chart!.title, chartDataOf(store, chart!), "bar", chart)).toBe("Feb was best: $40");
    expect(tools.getInput().context).toContain("(highlight the highest, a line at the average, a goal line at 35)");
    // One thing changes, the rest stays; what is taken away leaves nothing behind.
    await carryOut(tools, [call("change_chart", { chart: 1, type: "horizontal bars", highlight: "feb", average: false })]);
    expect(store.chartsOn()[0]).toMatchObject({ type: "sideways", highlight: "feb", target: 35 });
    expect(Object.keys(store.chartsOn()[0]!)).not.toContain("average");
    // The numbers change, and so does the title.
    store.setRaw(3, 1, "$90");
    expect(chartTitle(chart!.title, chartDataOf(store, chart!), "bar", chart)).toBe("Mar was best: $90");

    const wrong = (args: Record<string, unknown>) => () => tools.describe(call("change_chart", { chart: 1, ...args }));
    expect(wrong({ type: "gantt" })).toThrow(/type must be one of: bar, stacked/);
    expect(wrong({ title: "{sum} sold" })).toThrow(/\{sum\} is no place/);
    expect(wrong({})).toThrow(/Nothing to change/);
    // Labels that an earlier step writes are not there to be compared with yet.
    const later = [call("set_cells", { cells: [{ cell: "A5", value: "Apr" }, { cell: "B5", value: "50" }] }), call("add_chart", { type: "line", range: "A1:B5", highlight: "Apr" })];
    await expect(carryOut(tools, later)).resolves.toBeTruthy();
    await expect(carryOut(tools, [call("add_chart", { type: "scatter", range: "A1:B4" })])).rejects.toThrow(/numbers in the first column/);
  });

  it("keeps a chart on its data when rows move, and lets it go with the data's tab", async () => {
    const { store, tools } = sheet(prices);
    const home = store.activeSheet;
    await carryOut(tools, [call("add_sheet", { name: "Chart" }), call("add_chart", { type: "pie", range: "A1:B4", to_sheet: "Chart" })]);
    const chart = idOf(store, "Chart");
    store.restructure("row", 0, 2);
    expect(store.chartsOn(chart)[0]!.range).toMatchObject({ r1: 2, r2: 5 });
    await carryOut(tools, [call("move_cells", { range: "A3:B6", to: "D1", to_sheet: "Chart" })]);
    expect(store.chartsOn(chart)).toMatchObject([{ range: { r1: 0, c1: 3, r2: 3, c2: 4 } }]);
    expect(store.chartsOn(chart)[0]!.dataSheetId).toBeUndefined();
    await carryOut(tools, [call("move_cells", { range: "Chart!D1:E4", to: "Sheet1!A1" })]);
    expect(store.usedRange(chart)).toBeNull();
    expect(tools.describe(call("delete_sheet", { name: "Sheet1" }))).toContain("and 1 chart on other tabs that shows its cells");
    store.setActiveSheet(chart);
    store.deleteSheet(home);
    expect(store.charts.length).toBe(0);
  });

  it("says what is wrong while the model can still correct it", () => {
    const { tools } = sheet(prices);
    tools.getInput();
    const add = call("add_sheet", { name: "Chart" });
    const fails = (c: AIToolCall, before: AIToolCall[] = []) => expect(() => tools.describe(c, before));
    fails(call("add_chart", { type: "bar", range: "A1:B4", to_sheet: "Chart" })).toThrow(/call add_sheet first/);
    fails(call("add_chart", { type: "bar", range: "Chart!A1:B4" }), [add]).toThrow(/nothing to plot in A1:B4 on the tab Chart/);
    fails(add, [add]).toThrow(/already adds a tab named "Chart"/);
    fails(call("add_sheet", { name: "sheet1" })).toThrow(/already a tab named/);
    fails(call("change_chart", { chart: 1 })).toThrow(/no charts yet/);
    // Data that an earlier step writes counts.
    expect(tools.describe(call("add_chart", { type: "bar", range: "Chart!A1:B2" }), [add, call("set_range", { sheet: "Chart", start: "A1", rows: [["a", "b"], ["x", "3"]] })])).toContain("of Chart!A1:B2");
  });

  it("moves, copies, continues and clears cells", async () => {
    const { store, tools } = sheet([["Item", "Price", "Qty", "Total"], ["Pear", "2", "3", "=B2*C2"], ["Plum", "4", "5"], ["Fig", "6", "7"], [], ["1"], ["2"]]);
    store.writeCells([{ row: 0, col: 5, data: { v: "=D2" } }]);
    await carryOut(tools, [
      call("copy_cells", { range: "D2", to: "D3:D4" }),
      call("format_cells", { range: "A1:D1", bold: true, fill_color: "#ffe08a" }),
      call("fill_cells", { range: "A6:A7", to: "A6:A10" }),
      call("add_sheet", { name: "Copy" }),
      call("copy_cells", { range: "A1:D4", to: "Copy!B2", what: "values" }),
      call("copy_cells", { range: "A1:D1", to: "B2", to_sheet: "Copy", what: "formatting" }),
    ]);
    const copy = idOf(store, "Copy");
    expect([1, 2, 3].map((r) => store.display(r, 3).text)).toEqual(["6", "20", "42"]);
    expect(store.getRaw(3, 3)).toBe("=B4*C4");
    expect([5, 6, 7, 8, 9].map((r) => store.getRaw(r, 0))).toEqual(["1", "2", "3", "4", "5"]);
    expect(store.getRaw(1, 1, copy)).toBe("Item");
    expect(store.getCell(1, 1, copy)?.s).toMatchObject({ bold: true, bg: "#ffe08a" });
    await carryOut(tools, [call("move_cells", { range: "A1:D4", to: "H1" })]);
    expect(store.getCell(0, 0)).toBeUndefined();
    expect(store.getRaw(1, 10)).toBe("=I2*J2");
    expect(store.getRaw(0, 5)).toBe("=K2");
    expect(store.getCell(0, 7)?.s?.bold).toBe(true);
    await carryOut(tools, [call("clear_cells", { range: "H1:K1", what: "all" }), call("clear_cells", { range: "A6:A10" }), call("format_cells", { range: "H2", fill_color: "none", strikethrough: true })]);
    expect([store.getCell(0, 7), store.getRaw(6, 0), store.getCell(1, 7)?.s]).toEqual([undefined, "", { strike: true }]);
    // Nothing was selected or opened along the way.
    expect([store.range, store.sheetName()]).toEqual([{ r1: 0, c1: 0, r2: 0, c2: 0 }, "Sheet1"]);
  });

  it("adds a pivot table and works on a tab by name", async () => {
    const { store, tools } = sheet([["Region", "Year", "Sales"], ["North", "2024", "10"], ["South", "2024", "20"], ["North", "2025", "5"]]);
    const { said } = await carryOut(tools, [
      call("add_pivot_table", { range: "A1:C4", rows: "Region", columns: "B", values: "sales", name: "By region" }),
      call("set_column_width", { sheet: "By region", first_column: "A", width: 200 }),
      call("freeze", { sheet: "By region", rows: 1 }),
      call("rename_sheet", { sheet: "Sheet1", name: "Data" }),
      call("sort_range", { range: "Data!A1:C4", by_column: "C", descending: true }),
    ]);
    expect(said[0]).toBe("Add a pivot table on a new tab named By region: sum of Sales by Region and Year, from A1:C4");
    const pivot = idOf(store, "By region");
    expect([0, 1, 2, 3].map((r) => [0, 1, 2, 3].map((c) => store.getRaw(r, c, pivot)))).toEqual([["Region", "2024", "2025", "Total"], ["North", "10", "5", "15"], ["South", "20", "", "20"], ["Total", "30", "5", "35"]]);
    expect(store.sheets.find((t) => t.id === pivot)).toMatchObject({ frozen: 1 });
    expect(store.cols.get(`${pivot}!0`)).toBe(200);
    expect(store.getRaw(1, 0)).toBe("South");
    expect(store.sheetName()).toBe("Data");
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
