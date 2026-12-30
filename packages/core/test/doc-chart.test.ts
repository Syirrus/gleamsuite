import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  DOC_CHART, DOC_FRAGMENT, chartRows, docBlockTexts, docChartHeight, docChartTitle, extractText, lookAtDoc, markdownWithCharts, referenceText, readDocChart, withinLook, writeDocChart, type DocChart,
} from "../src/index";
import { changeWords, changesBetween, fileShape } from "../src/change-log";
import { chartDrawingXml, docSchema, wordChart, wordChartLoses } from "../src/docs/index";
import { measureWith } from "../src/slides/index";

measureWith((text, font) => text.length * Number(/([\d.]+)px/.exec(font)![1]) * 0.5);

const chart: DocChart = {
  kind: "bar", title: "{top} sold the most", highlight: "max",
  data: { categories: ["May", "June"], series: [{ name: "Sales", values: [1200, 3400] }], xName: "Month", unit: { before: "$" } },
};

describe("a chart in a document", () => {
  it("is read as it was written", () => {
    expect(readDocChart(writeDocChart(chart))).toEqual(chart);
    const from = { ...chart, color: "#aa3300", source: { fileId: "s1", name: "Shop", sheet: "t1", tab: "Sales", range: "A1:B3", at: 5 } };
    expect(readDocChart(writeDocChart(from))).toEqual(from);
    // The same text is one object, so that a page with it does not draw it again.
    expect(readDocChart(writeDocChart(chart))).toBe(readDocChart(writeDocChart(chart)));
  });
  it.each([
    undefined, 7, "", "nonsense", "[]", "null", "{}", '{"kind":"bar"}', '{"kind":"constructor","data":{"categories":["a"],"series":[{"name":"b","values":[1]}]}}',
    '{"kind":"bar","data":{"categories":[],"series":[]}}', '{"kind":"bar","data":{"categories":["a"],"series":"x"}}', `{"kind":"bar","title":"${"x".repeat(500_000)}"}`,
  ])("is nothing where the text holds none: %#", (text) => expect(readDocChart(text)).toBeNull());
  it("takes only what a chart can be from a page that was copied", () => {
    const odd = readDocChart(JSON.stringify({
      kind: "line", title: 5, color: "url(https://x.example/)", play: "steps", onload: "x", labels: "loud", target: "9", average: 1,
      data: { categories: ["a", 2, null], series: [{ name: "n", values: ["1", 2, Infinity] }, "x"], xs: "no" },
      source: { fileId: 3, range: "A1" },
    }))!;
    expect(odd).toEqual({ kind: "line", title: "", data: { categories: ["a", "", ""], series: [{ name: "n", values: [null, 2, null] }] } });
  });
  it("counts its title, and says its numbers as rows", () => {
    expect(docChartTitle(chart)).toBe("June sold the most");
    expect(chartRows(chart)).toEqual([["Month", "Sales"], ["May", "$1,200"], ["June", "$3,400"]]);
  });
  it("is as tall as chosen, and never too flat to read", () => {
    expect([docChartHeight(600, null), docChartHeight(600, "low"), docChartHeight(600, "tall"), docChartHeight(600, "toString")]).toEqual([288, 204, 396, 288]);
    expect(docChartHeight(200, "low")).toBe(190);
  });
  it("stands in Markdown where a line names it", () => {
    const html = markdownWithCharts("# Sales\n\n{chart 1}\n\nSee {chart 1} and\n\n{chart 2}", [{ chart: { ...chart, title: 'A "quote" <b>' }, width: 50, height: "low", align: "left" }]);
    expect(html).toContain('data-width="50" data-height="low" data-align="left"></div>');
    expect(html).not.toContain("<b>");
    expect(html.match(/data-chart/g)).toHaveLength(1);
    expect(html).toContain("<p>{chart 2}</p>");
  });
  it("is found by searching, and read by the assistant as rows", () => {
    const doc = new Y.Doc();
    const el = new Y.XmlElement(DOC_CHART);
    el.setAttribute("chart", writeDocChart(chart));
    doc.getXmlFragment(DOC_FRAGMENT).push([el]);
    expect(extractText("doc", doc)).toContain("June | 3400");
    expect(docBlockTexts(doc)[0]).toContain("Month | Sales");
    const seen = lookAtDoc("doc", doc);
    expect(JSON.stringify(seen)).toContain("May");
    expect(withinLook(referenceText("doc", doc).text, seen)).toBe(true);
  });
  it("is followed in the list of changes: its title, its looks and its numbers", () => {
    const doc = new Y.Doc();
    const el = new Y.XmlElement(DOC_CHART);
    el.setAttribute("chart", writeDocChart(chart));
    const intro = new Y.XmlElement("paragraph");
    intro.insert(0, [new Y.XmlText("Our sales")]);
    doc.getXmlFragment(DOC_FRAGMENT).push([intro, el]);
    const shape = () => structuredClone(fileShape("doc", doc)!);
    const words = (change: Partial<DocChart>) => {
      const was = shape();
      el.setAttribute("chart", writeDocChart({ ...readDocChart(el.getAttribute("chart"))!, ...change }));
      return changesBetween(was, shape()).items.map(changeWords);
    };
    expect(words({})).toEqual([]);
    expect(words({ title: "Up and up" }).join()).toContain("Up and up");
    expect(words({ kind: "line" })).toHaveLength(1);
    expect(words({ data: { ...chart.data, categories: ["May", "July"] } })).toHaveLength(1);
  });
  it("is a block with its numbers as a table where nothing draws it", () => {
    const node = docSchema().nodes[DOC_CHART]!.create({ chart: writeDocChart(chart) });
    expect(JSON.stringify(node.type.spec.toDOM!(node))).toContain('["td","$3,400"]');
    expect(node.textContent || node.type.spec.leafText!(node)).toContain("June sold the most");
  });
});

describe("a chart of a document in Word", () => {
  it("is a real chart of the size it has on the page, with its title inside", () => {
    const made = wordChart(chart, { width: 50, height: null }, 640, "Calibri");
    expect([made.w, made.h]).toEqual([320, 218]);
    expect(made.words).toContain("June sold the most");
    expect(wordChart({ ...chart, title: "" }, { width: null, height: "low" }, 640, "Calibri")).toMatchObject({ w: 640, h: 218 });
  });
  it("stands in its own line, or at an edge with the text beside it", () => {
    const at = { w: 320, h: 200, words: 'Bars & "more"' };
    const line = chartDrawingXml(at, "center", 3, "rId9");
    expect(line).toContain("<wp:inline");
    expect(line).toContain('cx="3048000" cy="1905000"');
    expect(line).toContain('descr="Bars &amp; &quot;more&quot;"');
    expect(line).toContain('r:id="rId9"');
    expect(chartDrawingXml(at, "right", 3, "rId9")).toMatch(/<wp:anchor .*<wp:align>right<\/wp:align>.*<wp:wrapSquare/);
  });
  it("says what it loses", () => {
    expect(wordChartLoses([chart, chart])).toEqual([...new Set(wordChartLoses([chart]))]);
  });
});
