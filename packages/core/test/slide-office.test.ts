import { beforeAll, describe, expect, it } from "vitest";
import { CHART_KINDS, SLIDE_THEMES, officeChartXml, unitFormat, unitOfFormat, type ChartUnit, type SlideChart, type SlideElement } from "../src";
import {
  chartArrivals, chartOfRows, chartShapes, chartWorkbook, flyingCharts, measureWith, slideChartLoses, slideOfficeChart, slideTiming, textBoxWidth, transitionXml, type SlideData,
} from "../src/slides";

const master = SLIDE_THEMES[0]!.master;
const months = [["Month", "This year", "Last year"], ["May", "$12,800", "$9,100"], ["Jun", "$13,600", "$10,200"], ["Jul", "$20,400", "$9,800"], ["Aug", "$16,300", "$12,100"]];
const one = months.map((r) => r.slice(0, 2));
const el = (chart: Partial<SlideChart>, rows = one, more: Partial<SlideElement> = {}) =>
  ({ id: "c1", type: "chart" as const, x: 60, y: 140, w: 840, h: 350, z: 1, ...more, chart: { kind: "bar" as const, title: "", data: chartOfRows(rows), ...chart } });
const made = (chart: Partial<SlideChart>, rows = one) => slideOfficeChart(el(chart, rows), undefined, master, "Arial");
const slide = (id: string, elements: SlideElement[], more: Partial<SlideData> = {}): SlideData => ({ id, layout: "blank", background: "", notes: "", elements, ...more });
/** Opened tags are closed again, in order. */
function balanced(text: string): boolean {
  const open: string[] = [];
  for (const [, close, name, self] of text.matchAll(/<(\/?)([\w:]+)(?:\s[^<>]*?)?(\/?)>/g)) {
    if (self) continue;
    if (!close) open.push(name!);
    else if (open.pop() !== name) return false;
  }
  return !open.length;
}

beforeAll(() => measureWith((text, font) => text.length * Number(/([\d.]+)px/.exec(font)![1]) * 0.5));

describe("a chart of a slide in PowerPoint", () => {
  it("has its numbers in a workbook, where the average goes on counting", () => {
    const { rows, chart } = made({ average: true, target: 15_000, highlight: "max" });
    expect(rows[0]).toEqual(["Month", "This year", "Average", "Goal"]);
    expect(rows[1]).toEqual(["May", 12_800, { f: "AVERAGE($B$2:$B$5)", v: 15_775 }, 15_000]);
    expect(rows[2]![3]).toEqual({ f: "$D$2", v: 15_000 });
    const xml = officeChartXml(chart);
    for (const ref of ["Sheet1!$A$2:$A$5", "Sheet1!$B$2:$B$5", "Sheet1!$C$2:$C$5", "Sheet1!$D$1"]) expect(xml).toContain(`<c:f>${ref}</c:f>`);
    const files = chartWorkbook([["A & B", "x"], ["1", null]], { before: "$" });
    expect(Object.values(files).every(balanced)).toBe(true);
    expect(files["xl/worksheets/sheet1.xml"]).toContain("A &amp; B");
    expect(files["xl/worksheets/sheet1.xml"]).not.toContain('r="B2"');
  });

  it("puts the largest first in the numbers themselves, and the small slices together", () => {
    expect(made({ kind: "sideways", sorted: true }).rows.slice(1).map((r) => r[0])).toEqual(["Jul", "Aug", "Jun", "May"]);
    const many = [["", "n"], ...Array.from({ length: 12 }, (_, i) => [`p${i}`, String(20 - i)])];
    expect(made({ kind: "pie" }, many).rows.slice(1).map((r) => r[0]).slice(-2)).toEqual(["p6", "Other"]);
    expect(slideChartLoses(el({ kind: "sideways", sorted: true, average: true }))).toEqual(["the average line in a chart of sideways bars"]);
    expect(slideChartLoses(el({ average: true }))).toEqual([]);
  });

  it("comes in by itself, step by step, or not at all", () => {
    const auto = made({});
    expect([auto.by, auto.taps.length, auto.taps[0]!.map((t) => t.at)]).toEqual(["category", 1, [0, 1, 2, 3]]);
    expect(made({ kind: "line", average: true })).toMatchObject({ by: "series", taps: [[{ at: 0 }, { at: 1 }]] });
    expect(made({ play: "none" }).taps).toEqual([]);
    expect(made({ play: "steps" }, months)).toMatchObject({ by: "series", taps: [[{ at: 0 }], [{ at: 1 }]] });

    // What stands out comes later, so it is a series of its own, and the average still counts it.
    const steps = made({ play: "steps", highlight: "max", average: true });
    expect(steps.taps.map((t) => t.map((x) => x.at))).toEqual([[0], [1], [2]]);
    expect(steps.rows[3]).toEqual(["Jul", null, 20_400, { f: "AVERAGE($B$2:$C$5)", v: 15_775 }]);
    expect(officeChartXml({ ...steps.chart, title: "{top} won" })).toContain("Jul won");
    expect(made({ kind: "pie", play: "steps", highlight: "Jul" }).taps.map((t) => t.map((x) => x.at))).toEqual([[0, 1, 3], [2]]);
    // A line keeps its point, and the dot on it comes later.
    expect(made({ kind: "line", play: "steps", highlight: "max" }).rows[3]).toEqual(["Jul", 20_400, 20_400]);
  });

  it("writes every kind in every way as sound XML", () => {
    for (const kind of CHART_KINDS)
      for (const play of [undefined, "steps", "none"] as const)
        for (const rows of [one, months]) {
          const e = el({ kind, play, highlight: "max", average: true, target: 14_000, title: 'A <b> & "{top}"' }, kind === "scatter" ? rows.map((r, i) => [i ? String(i * 3) : "x", ...r.slice(1)]) : rows, { fill: "#112233" });
          const office = slideOfficeChart(e, undefined, master, "Arial");
          const xml = officeChartXml(office.chart);
          const timing = slideTiming(chartArrivals(office, "7"));
          let id = 100;
          const shapes = chartShapes(e, undefined, master, "Arial", () => String(++id), "chart 1");
          for (const text of [xml, timing, shapes.xml]) {
            expect([kind, play, balanced(text)]).toEqual([kind, play, true]);
            expect(text).not.toMatch(/undefined|NaN|\[object/);
          }
          expect(!!timing).toBe(play !== "none");
          const numbers = [...shapes.xml.matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => m[1]);
          expect(new Set(numbers).size).toBe(numbers.length);
          expect(new Set([...shapes.xml.matchAll(/<p:cNvPr id="\d+" name="([^"]+)"/g)].map((m) => m[1])).size).toBe(numbers.length);
          // Every series that is animated is there.
          if (office.by === "series") for (const t of office.taps.flat()) expect(xml).toContain(`<c:idx val="${t.at}"/><c:order val="${t.at}"/>`);
        }
  });

  it("waits for a tap where the slide does, and names each shape once", () => {
    const xml = slideTiming([[{ shape: "4", part: { by: "category", at: 0 }, how: "up", delay: 0 }, { shape: "9", how: "fade", delay: 80 }], [], [{ shape: "4", part: { by: "category", at: 1 }, how: "up", delay: 0 }]]);
    expect(xml.match(/nodeType="afterEffect"/g)).toHaveLength(1);
    expect(xml.match(/nodeType="clickEffect"/g)).toHaveLength(1);
    expect(xml.match(/<p:bldGraphic /g)).toHaveLength(1);
    expect(xml).toContain('<p:bldP spid="9" grpId="0" animBg="1"/>');
    const ids = [...xml.matchAll(/<p:cTn id="(\d+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(slideTiming([[]])).toBe("");
    expect([undefined, "fade", "slide", "morph"].map((t) => transitionXml(t as "fade"))).toEqual(["", expect.stringContaining("<p:fade/>"), expect.stringContaining("<p:cover"), expect.stringContaining("p159:morph")]);
  });

  it("gives a chart that goes on the same name on every slide", () => {
    const c = (id: string, chart: Partial<SlideChart> = {}) => el(chart, one, { id }) as SlideElement;
    const flying = flyingCharts([slide("1", [c("a")]), slide("x", [], { skip: true }), slide("2", [c("b", { kind: "line" })]), slide("3", [c("d", { play: "none" })])]);
    expect(flying.map((s) => [...s.names])).toEqual([[["a", "chart 1"]], [], [["b", "chart 1"]], []]);
    expect(flying.map((s) => s.first.size)).toEqual([1, 0, 0, 0]);
  });

  it("reads the unit out of a number format", () => {
    for (const unit of [{ before: "$" }, { after: " km" }, { percent: true }, { after: "%" }, undefined] as (ChartUnit | undefined)[]) expect(unitOfFormat(unitFormat(unit))).toEqual(unit);
    expect(unitOfFormat("[$€-407] #,##0.00;-[$€-407] #,##0.00")).toEqual({ before: "€" });
    expect(unitOfFormat('_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)')).toEqual({ before: "$" });
    expect(unitOfFormat("0.0%")).toEqual({ percent: true });
    expect(unitOfFormat("d-mmm-yy")).toBeUndefined();
    expect(unitOfFormat("#,##0")).toBeUndefined();
  });

  it("knows how wide text is that does not wrap", () => {
    const text = (t: string): SlideElement => ({ id: "t", type: "text", x: 0, y: 0, w: 20, h: 20, z: 1, text: t, fontSize: 20 });
    expect(textBoxWidth(text("May"), master)).toBeLessThan(textBoxWidth(text("May\nSeptember"), master));
    expect(textBoxWidth(text("May"), master)).toBeGreaterThan(20);
  });
});
