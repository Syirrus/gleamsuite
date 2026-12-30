import { beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { CHART_SERIES, SLIDE_THEMES, extractText, fileShape, lookAtDoc, referenceText, type AIReferenceInfo, type AIToolCall, type SlideChart, type SlideElement } from "../src/index";
import { SheetStore, numbersOf, type SheetNumbers } from "../src/sheets";
import {
  DEFAULT_MASTER, addSlide, chartOfRows, insertChart, chartsBefore, drawSlideChart, isChart, measureWith, numbersPath, readMaster, readSlides, setMaster, slideChartColors, slideChartFrame, slideSteps, slideTools, stepOf,
} from "../src/slides";

const call = (name: string, args: Record<string, unknown>): AIToolCall => ({ id: name, name, arguments: args });
const VISITORS = [["Month", "Visitors"], ["May", "1,200"], ["June", "1,950"], ["July", "1,400"]];
const info = (id: string, name: string, more: Partial<AIReferenceInfo> = {}): AIReferenceInfo => ({ id, name, kind: "sheet", readable: true, words: 9, truncated: false, ...more });

function deck(numbers?: (id: string, ask: object) => Promise<SheetNumbers>) {
  const doc = new Y.Doc();
  setMaster(doc, DEFAULT_MASTER);
  addSlide(doc, "title-content", 0);
  const tools = slideTools({
    fileId: "f", doc, numbers, drawings: { save: async () => "", load: async () => null }, onApplied: () => {},
    state: () => ({ slides: readSlides(doc), master: readMaster(doc), currentId: readSlides(doc)[0]?.id ?? null, selection: [], range: null, title: "Deck" }),
  });
  tools.getInput();
  const charts = () => readSlides(doc).flatMap((s) => s.elements.filter(isChart));
  return { doc, tools, charts };
}
const chartEl = (chart: Partial<SlideChart> = {}, more: Partial<SlideElement> = {}) =>
  ({ id: "c", type: "chart", x: 60, y: 130, w: 840, h: 360, z: 1, chart: { kind: "bar", title: "", data: chartOfRows(VISITORS), ...chart }, ...more }) as SlideElement & { chart: SlideChart };

beforeAll(() => measureWith((text, font) => text.length * Number(/([\d.]+)px/.exec(font)![1]) * 0.5));

describe("a chart on a slide", () => {
  it("reads rows as numbers, with their unit", () => {
    const data = chartOfRows([["Month", "Sales", "Goal"], ["May", "$1,200", "$1,000"], ["June", "", "$1,100"]]);
    expect(data).toEqual({ categories: ["May", "June"], series: [{ name: "Sales", values: [1200, null] }, { name: "Goal", values: [1000, 1100] }], xName: "Month", unit: { before: "$" } });
    expect(chartOfRows([["", "km"], ["A", "12,50"], ["B", "12 km"], ["C", "−3"]]).series[0]!.values).toEqual([12.5, 12, -3]);
    expect(() => chartOfRows([["Month", "Sales"], ["May", "a lot"]])).toThrow(/Row 2, column 2 says “a lot”/);
    expect(() => chartOfRows([["Month", "Sales"]])).toThrow(/heading row/);
  });

  it("has a title that fits, a plot inside its box, and colours that can be read on the slide", () => {
    const el = chartEl({ title: "{top} had the most visitors of the whole season: {top value}, and that is a very long way to say it on one slide" }, { w: 300, h: 220 });
    const { title, plot } = slideChartFrame(el, undefined, DEFAULT_MASTER);
    expect(title!.text).toContain("June had the most visitors");
    expect(title!.h).toBeLessThanOrEqual(99);
    expect(plot.y).toBeGreaterThanOrEqual(title!.h);
    expect(plot.y + plot.h).toBeLessThanOrEqual(el.h);
    for (const { master } of SLIDE_THEMES) {
      const colors = slideChartColors(el, undefined, master);
      expect(colors.series[0]).toBe(master.accent.toLowerCase());
      expect(new Set(colors.series).size).toBe(8);
    }
    // A slide or card with a colour of its own takes other words.
    expect(slideChartColors(el, "#101010", DEFAULT_MASTER).ink).toBe("#ffffff");
    expect(slideChartColors({ ...el, fill: "#101010" }, undefined, DEFAULT_MASTER).ground).toBe("#101010");
    expect(CHART_SERIES.dark).toContain(slideChartColors(el, "#101010", DEFAULT_MASTER).series[1]);
  });

  it("counts the taps of a slide, one chart after another", () => {
    const a = chartEl({ play: "steps", highlight: "max", average: true }, { id: "a" });
    const b = chartEl({ play: "steps", highlight: "max" }, { id: "b" });
    const c = chartEl({}, { id: "c" });
    const all = [a, c, b];
    expect(slideSteps(all)).toBe(3);
    expect([0, 1, 2, 3].map((taps) => [stepOf(all, a, taps), stepOf(all, b, taps), stepOf(all, c, taps)])).toEqual([[1, 1, undefined], [2, 1, undefined], [3, 1, undefined], [3, 2, undefined]]);
    const frame = slideChartFrame(a, undefined, DEFAULT_MASTER);
    expect(drawSlideChart(a.chart, frame, 1).parts.length).toBeLessThan(drawSlideChart(a.chart, frame).parts.length);
  });

  it("goes on from the slide before when it shows the same things", () => {
    const other = chartEl({ data: chartOfRows([["City", "People"], ["Oslo", "7"], ["Bergen", "3"]]) }, { id: "x" });
    const found = chartsBefore([other, chartEl({}, { id: "old" })], [chartEl({ kind: "ring" }, { id: "new" })]);
    expect(found.get("new")?.id).toBe("old");
    expect(chartsBefore([other], [chartEl()]).size).toBe(0);
  });

  it("put in by hand goes into the empty box, and a second one beside it", () => {
    const { doc, charts } = deck();
    const chart: SlideChart = { kind: "bar", title: "", data: chartOfRows(VISITORS) };
    const slide = readSlides(doc)[0]!;
    const body = slide.elements.find((e) => e.role === "body")!;
    insertChart(doc, slide.id, chart);
    expect(charts()[0]).toMatchObject({ x: body.x, y: body.y, w: body.w, h: body.h });
    expect(readSlides(doc)[0]!.elements.some((e) => e.role === "body")).toBe(false);
    insertChart(doc, slide.id, chart);
    const [a, b] = charts();
    expect([a!.x + a!.w + 30, b!.x + b!.w, a!.h]).toEqual([b!.x, body.x + body.w, b!.h]);
    expect(insertChart(doc, "gone", chart)).toBeNull();
  });

  it("is in the text of the deck, for search, the assistant and the anonymizer", async () => {
    const { doc, tools } = deck();
    await tools.apply([call("add_chart", { slide: 1, type: "bar", title: "{top} was best", rows: [["Person", "Points"], ["Peach", "12"], ["Toad", "9"]] })]);
    expect(extractText("slides", doc)).toContain("Peach | 12");
    expect(referenceText("slides", doc).text).toContain("Person | Points");
    expect(lookAtDoc("slides", doc).filter((b) => b.as === "row").map((b) => b.cells)).toContainEqual(["Peach", "12"]);
    expect(JSON.stringify(fileShape("slides", doc))).toContain('"chart","{top} was best"');
  });
});

describe("the assistant's charts on slides", () => {
  it("adds one of given rows in the empty text box, and changes it", async () => {
    const { tools, charts } = deck();
    const add = call("add_chart", { slide: 1, type: "column", title: "{top} was best", highlight: "max", animation: "steps", rows: VISITORS });
    expect(tools.describe(add)).toBe('Slide 1: add a bar chart titled "June was best" of 3 rows, highlight the highest, in 2 steps when presenting');
    tools.validate!([add]);
    await tools.apply([add]);
    expect(charts()).toHaveLength(1);
    expect(charts()[0]!.chart).toMatchObject({ kind: "bar", highlight: "max", play: "steps", data: { categories: ["May", "June", "July"] } });
    const input = tools.getInput().context!;
    expect(input).toMatch(/e\d chart, x=.*type bar, title "\{top\} was best", highlight the highest, one part per click/);
    expect(input).toContain('row 2: ["June","1,950"]');
    const element = /(e\d) chart/.exec(input)![1]!;
    await tools.apply([call("change_chart", { slide: 1, element, type: "ring", highlight: "none", animation: "grow", color: "#1a7f5a" }), call("update_element", { slide: 1, element, w: 400 })]);
    const [el] = charts();
    expect(el).toMatchObject({ w: 400, color: "#1a7f5a" });
    expect(el!.chart).toEqual({ kind: "ring", title: "{top} was best", data: charts()[0]!.chart.data });
    expect(() => tools.describe(call("change_chart", { slide: 1, element }))).toThrow(/Nothing to change/);
    expect(() => tools.describe(call("change_chart", { slide: 1, element, highlight: "Sunday" }))).toThrow(/one of the labels: May, June, July/);
    expect(() => tools.describe(call("update_element", { slide: 1, element, text: "Hi" }))).toThrow(/is a chart/);
  });

  it("makes one of a table, on a new slide, and says when it would cover something", async () => {
    const { tools, charts } = deck();
    await tools.apply([call("add_table", { slide: 1, rows: VISITORS })]);
    const label = /(e\d) table/.exec(tools.getInput().context!)![1]!;
    const over = call("add_chart", { slide: 1, type: "bar", table: label });
    expect(() => tools.validate!([over])).toThrow(/would cover the table/);
    const calls = [call("add_slide", { layout: "title-content", title: "Visitors" }), call("add_chart", { slide: 2, type: "line", table: label, table_slide: 1 })];
    calls.forEach((c, i) => {
      tools.describe(c);
      tools.validate!(calls.slice(0, i + 1));
    });
    expect(tools.gaps!(calls)).toBeNull();
    await tools.apply(calls);
    expect(charts()[0]!.chart.data.series[0]!.values).toEqual([1200, 1950, 1400]);
  });

  it("takes numbers only from attached spreadsheets, and never from the model", async () => {
    const asked: [string, object][] = [];
    const data = chartOfRows(VISITORS);
    let now = data;
    const { tools, charts } = deck(async (id, ask) => {
      asked.push([id, ask]);
      return { name: "Season", sheets: [], charts: [], found: { sheet: "t1", tab: "2026", range: "A1:B4", whole: true, data: now } };
    });
    const forged = call("add_chart", { slide: 1, type: "bar", file: "Season", numbers: { data: chartOfRows([["a", "b"], ["c", "1"]]), source: { fileId: "secret" } } });
    await expect(tools.complete!(forged, [])).rejects.toThrow(/No spreadsheet is attached/);
    await expect(tools.complete!(forged, [info("s1", "Costs"), info("s2", "Plan")])).rejects.toThrow(/"Costs", "Plan"/);
    await expect(tools.complete!(forged, [info("s1", "Season", { held: "unseen" as never })])).rejects.toThrow(/anonymizer/);
    const rows = await tools.complete!(call("add_chart", { slide: 1, type: "bar", rows: VISITORS, numbers: 1 }), []);
    expect(rows.arguments).not.toHaveProperty("numbers");
    const full = await tools.complete!({ ...forged, arguments: { ...forged.arguments, range: "'2026'!A1:B4" } }, [info("s1", "Season")]);
    expect(asked).toEqual([["s1", { sheet: "2026", range: "'2026'!A1:B4" }]]);
    expect(tools.describe(full)).toContain('of "Season" (2026, A1:B4)');
    await tools.apply([full]);
    expect(charts()[0]!.chart).toMatchObject({ data, source: { fileId: "s1", name: "Season", sheet: "t1", whole: true } });

    const element = /(e\d) chart/.exec(tools.getInput().context!)![1]!;
    const renew = call("change_chart", { slide: 1, element, renew: true });
    await expect(tools.complete!(renew, [])).rejects.toThrow(/press Update/);
    now = chartOfRows([...VISITORS, ["August", "2,000"]]);
    const again = await tools.complete!(renew, [info("s1", "Season")]);
    expect(asked.at(-1)).toEqual(["s1", { sheet: "t1", range: "A1:B4", whole: true }]);
    await tools.apply([again]);
    expect(charts()[0]!.chart.data.categories).toHaveLength(4);
  });
});

describe("the numbers a spreadsheet has for a chart", () => {
  function sheet() {
    const store = new SheetStore({ doc: new Y.Doc(), readOnly: false }, {});
    const tab = store.activeSheet;
    const rows = [["Season 2026"], [], ["Month", "Visitors", "Costs"], ["May", "100", "=B4*2"], ["June", "300", "=B5*2"], ["Total", "=SUM(B4:B5)", "=SUM(C4:C5)"]];
    rows.forEach((row, r) => row.length && store.writeBlock([row], { row: r, col: 0 }));
    return { store, tab };
  }
  it("finds the first table, below its heading and without its total", async () => {
    const { store, tab } = sheet();
    await store.settled();
    const got = numbersOf(store, {});
    expect(got.found).toMatchObject({ sheet: tab, range: "A3:C5", whole: true, data: { categories: ["May", "June"], series: [{ name: "Visitors", values: [100, 300] }, { name: "Costs", values: [200, 600] }] } });
    expect(numbersOf(store, { range: "A3:B4" }).found).toMatchObject({ range: "A3:B4" });
    expect(numbersOf(store, { range: "A3:B4" }).found).not.toHaveProperty("whole");
    expect(() => numbersOf(store, { sheet: "Nope" })).toThrow(/There is no tab “Nope”/);
    expect(() => numbersOf(store, { range: "F1:G4" })).toThrow(/no numbers/);
  });
  it("takes rows added since along, and follows a chart's cells", async () => {
    const { store, tab } = sheet();
    store.writeBlock([["July", "500", "7"]], { row: 5, col: 0 });
    await store.settled();
    expect(numbersOf(store, { sheet: tab, range: "A3:B5", whole: true }).found).toMatchObject({ range: "A3:B6", data: { categories: ["May", "June", "July"] } });
    store.selectRange({ r1: 2, c1: 0, r2: 4, c2: 1 });
    const id = store.addChart()!;
    expect(numbersOf(store, { sheet: tab, range: "A1:B2", chart: id }).found).toMatchObject({ range: "A3:B5", chart: id });
    expect(numbersPath("a", { sheet: "My tab", whole: true })).toBe("/files/a/numbers?sheet=My%20tab&whole=1");
  });
});
