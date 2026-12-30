import { describe, expect, it } from "vitest";
import { CHART_KINDS, suggestKind, type ChartColors, type ChartData, type ChartKind, type ChartLook } from "../src/chart";
import { linesAcross, officeChartXml, officeLoses, unitFormat } from "../src/office-chart";

const colors: ChartColors = { ink: "#111111", muted: "#666666", line: "#dddddd", quiet: "#bbbbbb", ground: "#ffffff", series: ["#257de0", "#f47230", "#00b894"] };
const months = ["Jan", "Feb", "Mar"];
const xml = (type: ChartKind, look: ChartLook = {}, title = "", series = [{ name: "Sales", ref: "S!$B$2:$B$4", values: [10, 40, 30] as (number | undefined)[] }]) =>
  officeChartXml({ type, look, title, series, labels: { texts: months, ref: "S!$A$2:$A$4" }, xs: { values: [1, 2, 3] }, unit: { before: "$" }, style: { colors, size: 10, titleSize: 14 } });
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

describe("a chart for Office", () => {
  it("is a real one for every kind, with its cells", () => {
    const own: Record<ChartKind, string> = {
      bar: "barChart", stacked: "barChart", sideways: "barChart", line: "lineChart", area: "areaChart", combo: "barChart", scatter: "scatterChart", pie: "pieChart", ring: "doughnutChart", number: "areaChart",
    };
    for (const kind of CHART_KINDS)
      for (const look of [{}, { highlight: "max", average: true, target: 20 }, { labels: "all", sorted: true }, { labels: "none", highlight: "Jan" }] as ChartLook[]) {
        const out = xml(kind, look, 'Tom & "Jo" <3: {total}');
        expect([kind, look, balanced(out)]).toEqual([kind, look, true]);
        expect(out).toContain(`<c:${own[kind]}>`);
        expect(out).toContain("S!$B$2:$B$4");
        expect(out).not.toMatch(/undefined|NaN|\[object/);
        expect(out).toContain("Tom &amp; &quot;Jo&quot; &lt;3: $80");
      }
  });

  it("colours the bar that stands out and draws the lines across", () => {
    const out = xml("bar", { highlight: "max", average: true, target: 35 });
    expect(out).toMatch(/<c:dPt><c:idx val="1"\/>.*?<a:srgbClr val="257DE0">/);
    expect(out.match(/<c:lineChart>/g)).toHaveLength(1);
    expect(out).toContain(">Average<");
    expect(out).toContain(">Goal<");
    const data: ChartData = { categories: months, series: [{ name: "Sales", values: [10, 40, 40] }] };
    expect(linesAcross(data, "bar", { average: true, target: 35 })).toEqual([{ name: "Average", value: 30 }, { name: "Goal", value: 35 }]);
    expect(linesAcross(data, "pie", { average: true, target: 35 })).toEqual([]);
  });

  it("leaves values out that only Excel can work out", () => {
    const out = xml("bar", {}, "", [{ name: "Sales", ref: "S!$B$2:$B$4", values: [10, undefined, 30] }]);
    expect(out).toContain("<c:val><c:numRef><c:f>S!$B$2:$B$4</c:f></c:numRef></c:val>");
  });

  it("says what gets lost", () => {
    expect(officeLoses("bar", { average: true, target: 3, highlight: "max" })).toEqual([]);
    expect(officeLoses("sideways", { average: true, sorted: true })).toEqual(["the average line in a chart of sideways bars", "the order of a chart with the largest first"]);
    expect(officeLoses("sideways", { sorted: true }, true)).toEqual([]);
  });

  it("writes units the way spreadsheets do", () => {
    expect([unitFormat(undefined), unitFormat({ percent: true }), unitFormat({ before: "$" }), unitFormat({ after: " km" })]).toEqual(["General", "0%", '"$"#,##0', 'General" km"']);
  });
});

describe("the kind for a table", () => {
  const data = (categories: string[], ...values: number[][]): ChartData => ({ categories, series: values.map((v, i) => ({ name: `s${i}`, values: v })) });
  it("follows what the labels are", () => {
    expect(suggestKind(data(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb"], Array.from({ length: 14 }, (_, i) => i)))).toBe("line");
    expect(suggestKind(data(["Rent", "Food"], [900, 350]))).toBe("bar");
    expect(CHART_KINDS).toContain(suggestKind({ categories: [], series: [] }));
  });
});
