import { beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { TEMPLATES, TEMPLATE_TOOL, chartTitle, docChartTitle, isEmptyChart, markdownWithCharts, readDocChart, writeDocChart, wrongPlaces, type Template } from "../src";
import { SheetStore, chartDataOf } from "../src/sheets";
import { chartsBefore, isChart, isStarter, measureWith, readMaster, readSlides, slideChartFrame } from "../src/slides";
import { wordChartLoses } from "../src/docs";
import { templateDoc, templateState } from "../src/template-state";

const made = (t: Template) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, templateState(t)!);
  return doc;
};
const deck = (id: string) => readSlides(made(TEMPLATES.find((t) => t.id === id)!));

beforeAll(() => measureWith((text, font) => text.length * Number(/([\d.]+)px/.exec(font)![1]) * 0.5));

describe("templates", () => {
  it("each have an id of their own, and what their kind needs", () => {
    expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(TEMPLATES.length);
    for (const t of TEMPLATES) expect([t.id, !!t.doc, !!t.sheet, !!t.slides]).toEqual([t.id, t.kind === "doc", t.kind === "sheet", t.kind === "slides"]);
    expect(TEMPLATE_TOOL).toBe("create_from_template");
    // They are named after what you get, never after what makes it move.
    for (const t of TEMPLATES) expect(`${t.name} ${t.description}`).not.toMatch(/three|tailwind|react|\.js|animation/i);
  });

  it("make spreadsheets without errors, whose charts have numbers and stand beside the cells", () => {
    for (const t of TEMPLATES.filter((x) => x.sheet)) {
      const store = new SheetStore({ doc: made(t), readOnly: true });
      const tab = store.sheets[0]!;
      t.sheet!.rows.forEach((row, r) => row.forEach((_, c) => expect([t.id, r, c, store.display(r, c, tab.id).text]).not.toEqual([t.id, r, c, expect.stringMatching(/^#/)])));
      const charts = store.chartsOn(tab.id);
      expect(charts).toHaveLength(t.sheet!.charts?.length ?? 0);
      for (const c of charts) {
        const data = chartDataOf(store, c);
        expect([t.id, c.title, isEmptyChart(data, c.type), wrongPlaces(c.title)]).toEqual([t.id, c.title, false, []]);
        expect(chartTitle(c.title, data, c.type, c)).not.toMatch(/[{}]/);
        expect(c.x).toBeGreaterThan(t.sheet!.widths!.reduce((a, b) => a + b));
      }
      store.destroy();
    }
  });

  it("make documents whose charts all stand in the text, and have numbers", () => {
    for (const t of TEMPLATES.filter((x) => x.doc)) {
      const { markdown, charts } = templateDoc(t);
      const html = markdownWithCharts(markdown, charts);
      expect([t.id, html.match(/data-chart=/g)?.length ?? 0, /\{chart/.test(html)]).toEqual([t.id, charts.length, false]);
      for (const { chart } of charts) {
        expect([t.id, chart.title, isEmptyChart(chart.data, chart.kind), wrongPlaces(chart.title)]).toEqual([t.id, chart.title, false, []]);
        expect(docChartTitle(chart)).not.toMatch(/[{}]/);
        expect(readDocChart(writeDocChart(chart))).toEqual(chart);
        // The pictures of one template use what a Word file can show as well.
        expect(wordChartLoses([chart])).toEqual([]);
      }
    }
  });

  it("make decks with nothing left to fill in by accident, and charts inside the slide", () => {
    for (const t of TEMPLATES.filter((x) => x.slides)) {
      const doc = made(t);
      const slides = readSlides(doc);
      expect(slides).toHaveLength(t.slides!.outline.length + 1);
      for (const slide of slides) {
        for (const el of slide.elements) {
          expect([t.id, isStarter(el.text)]).toEqual([t.id, false]);
          expect(el.x >= 0 && el.x + el.w <= 960 && el.y + el.h <= 540).toBe(true);
          if (!isChart(el)) continue;
          expect(isEmptyChart(el.chart.data, el.chart.kind)).toBe(false);
          expect(slideChartFrame(el, slide.background, readMaster(doc)).title?.text ?? "").not.toMatch(/[{}]/);
          const text = slide.elements.find((e) => e.role === "body");
          if (text) expect(text.x + text.w).toBeLessThanOrEqual(el.x);
        }
      }
    }
  });

  it("have a deck whose bars go on to the next slide", () => {
    const [, months, best] = deck("sales-results");
    expect(chartsBefore(months!.elements, best!.elements.filter(isChart)).size).toBe(1);
  });
});
