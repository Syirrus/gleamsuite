import { describe, expect, it } from "vitest";
import {
  CHART_KINDS, chartInWords, chartNumbers, chartSlices, chartSteps, chartSvg, chartTitle, drawChart, placeOf, readLook, unitOf, withLook, wrongPlaces,
  type ChartColors, type ChartData, type ChartUnit, type ChartKind, type ChartLook,
} from "../src/chart";

const colors: ChartColors = { ink: "#111", muted: "#666", line: "#ddd", quiet: "#bbb", ground: "#fff", series: ["#257de0", "#f47230", "#00b894"] };
const one: ChartData = { categories: ["Jan", "Feb", "Mar", "Apr"], series: [{ name: "Cups", values: [10, 40, 30, 20] }] };
const two: ChartData = { categories: ["North", "South"], series: [{ name: "2024", values: [5, 8] }, { name: "2025", values: [7, 2] }] };
const draw = (d: ChartData, k: ChartKind, look: ChartLook = {}, more = {}) => drawChart(d, k, look, { w: 440, h: 260, colors, ...more });
const parts = (d: ChartData, k: ChartKind, look: ChartLook = {}, more = {}) => new Map(draw(d, k, look, more).parts.map((p) => [p.k, p]));

describe("numbers in a chart", () => {
  it("are written as their cells show them", () => {
    expect(unitOf("$1,200.50", 1200.5)).toEqual({ before: "$" });
    expect(unitOf("-€5", -5)).toEqual({ before: "€" });
    expect(unitOf("(CHF 1'200)", -1200)).toEqual({ before: "CHF" });
    expect(unitOf("35%", 0.35)).toEqual({ percent: true });
    expect(unitOf("35 %", 35)).toEqual({ after: "%" });
    expect(unitOf("12 km", 12)).toEqual({ after: " km" });
    for (const text of ["12", "1,200", "2025-01-03", "12/03/2025", "1.2E+5", "", "n/a"]) expect(unitOf(text, 12)).toBeUndefined();
    const n = chartNumbers({ before: "$" }, "en-US");
    expect([n.full(20400), n.short(20400), n.short(-1200), n.full(3.456)]).toEqual(["$20,400", "$20.4K", "−$1,200", "$3.46"]);
    expect(chartNumbers({ percent: true }, "en-US").full(0.355)).toBe("35.5%");
    // The way from one share to another is counted in points.
    const went = (values: number[], unit?: ChartUnit) => chartTitle("{change}", { categories: ["a", "b"], series: [{ name: "n", values }], unit }, "line");
    expect([went([0.71, 0.82], { percent: true }), went([52, 51], { after: "%" }), went([100, 150]), went([0, 5])]).toEqual(["+11 points", "−1 point", "+50%", "–"]);
  });
  it("in a title follow the data", () => {
    const say = (t: string, d = one, look: ChartLook = {}) => chartTitle(t, d, "bar", look, chartNumbers({}, "en-US"));
    expect(say("{top} sold most: {top value} of {total}")).toBe("Feb sold most: 40 of 100");
    expect(say("{change} since {first}, {Top_3 share} in three months")).toBe("+100% since Jan, 90% in three months");
    expect(say("{share} came in {top}", one, { highlight: "Mar" })).toBe("30% came in Feb");
    expect(say("Average {average}, low {low}")).toBe("Average 25, low Jan");
    // What is no place stays as it was typed, and no name in the data can reach further.
    expect(say("{sum} and {constructor}")).toBe("{sum} and {constructor}");
    expect(wrongPlaces("{top} {sum} {constructor}")).toEqual(["sum", "constructor"]);
    expect(say("{total}", { categories: [], series: [] })).toBe("{total}");
  });
});

describe("a chart", () => {
  it("draws every kind without a place that is no number, in any size and with odd data", () => {
    const odd: ChartData[] = [
      one, two,
      { categories: ["a"], series: [{ name: "x", values: [0] }] },
      { categories: ["a", "b"], series: [{ name: "x", values: [-5, -2] }] },
      { categories: ["a", "b", "c"], series: [{ name: "x", values: [null, 3, null] }, { name: "y", values: [1, null, -4] }] },
      { categories: Array.from({ length: 200 }, (_, i) => `Place number ${i}`), series: Array.from({ length: 8 }, (_, s) => ({ name: `Series ${s}`, values: Array.from({ length: 200 }, (_, i) => Math.sin(i + s) * 1e6) })) },
      { categories: ["a", "b"], series: [{ name: "x", values: [1e-9, 2e-9] }] },
      { categories: [], series: [] },
    ];
    for (const data of odd)
      for (const kind of CHART_KINDS)
        for (const [w, h] of [[440, 260], [60, 60], [860, 400]] as const)
          for (const look of [{}, { highlight: "max", average: true, target: 7 }, { labels: "all", sorted: true }] as ChartLook[]) {
            const d = drawChart({ ...data, xs: data.categories.map((_, i) => i * 2) }, kind, look, { w, h, colors });
            for (const p of d.parts) for (const v of [...Object.values(p.v), ...Object.values(p.from ?? {})].flat()) if (!Number.isFinite(v)) throw new Error(`${kind} ${w}×${h}: ${p.k} has ${JSON.stringify(p.v)}`);
            const names = d.parts.map((p) => p.k);
            expect([kind, w, look, names.filter((k, i) => names.indexOf(k) !== i)]).toEqual([kind, w, look, []]);
            expect(chartSvg(d, w, h)).not.toMatch(/NaN|undefined|Infinity/);
          }
  });
  it("lets one bar stand out and keeps the others quiet", () => {
    const p = parts(one, "bar", { highlight: "max", average: true });
    expect(p.get("b0.1")!.fill).toBe(colors.series[0]);
    expect(p.get("b0.0")!.fill).toBe(colors.quiet);
    expect([...p.keys()].filter((k) => k.startsWith("v"))).toEqual(["v1"]);
    expect(p.get("avgt")!.num!(p.get("avgt")!.v.n as number)).toBe("Average 25");
    expect(placeOf(one, "bar", " mar ")).toBe(2);
    expect(placeOf(one, "bar", "June")).toBe(-1);
    // What belongs together is compared as a whole: 12 against 10.
    expect(placeOf(two, "stacked", "max")).toBe(0);
    expect(placeOf(two, "bar", "max")).toBe(1);
  });
  it("names the same thing the same way, so it can move into the next drawing", () => {
    const small = parts(one, "bar");
    const sorted = parts(one, "bar", { sorted: true });
    expect([...small.keys()].filter((k) => k.startsWith("b"))).toEqual(["b0.0", "b0.1", "b0.2", "b0.3"]);
    expect(sorted.get("b0.1")!.v.x).toBe(small.get("b0.0")!.v.x);
    expect(parts(one, "sideways").has("b0.1")).toBe(true);
  });
  it("comes in steps", () => {
    const look: ChartLook = { highlight: "Feb", average: true };
    expect(chartSteps(one, "bar", look)).toEqual(["the bars", "what stands out", "the average"]);
    const at = (step: number) => parts(one, "bar", look, { step });
    expect([at(0).has("b0.1"), at(1).has("b0.1"), at(1).has("v1"), at(2).has("v1"), at(2).has("avg"), at(3).has("avg")]).toEqual([false, true, false, true, false, true]);
    expect(at(0).get("y0")!.v).toEqual(at(3).get("y0")!.v);
    expect(chartSteps(two, "bar")).toEqual(["2024", "2025"]);
    const by = parts(two, "bar", {}, { step: 1 });
    expect([by.has("b0.0"), by.has("b1.0")]).toEqual([true, false]);
  });
  it("stacks what belongs together, up and down from nothing", () => {
    const p = parts({ categories: ["a"], series: [{ name: "x", values: [4] }, { name: "y", values: [-3] }, { name: "z", values: [2] }] }, "stacked");
    const [x, y, z] = ["b0.0", "b1.0", "b2.0"].map((k) => p.get(k)!.v as Record<string, number>);
    expect(z!.y! + z!.h!).toBeLessThan(x!.y!);
    expect(y!.y!).toBeCloseTo(x!.y! + x!.h!, 5);
  });
  it("folds what has no colour of its own left into one slice", () => {
    const many: ChartData = { categories: Array.from({ length: 12 }, (_, i) => `p${i}`), series: [{ name: "n", values: Array.from({ length: 12 }, (_, i) => i + 1) }] };
    const s = chartSlices(many);
    expect(s).toHaveLength(8);
    expect(s.at(-1)).toEqual({ label: "Other", value: 15, at: -1 });
    expect(chartSlices(one, true).map((x) => x.label)).toEqual(["Feb", "Mar", "Apr", "Jan"]);
  });
  it("is safe as a picture and says what it shows", () => {
    const evil: ChartData = { categories: ['"><script>x</script>', "b"], series: [{ name: "<b>", values: [1, 2] }, { name: "ok", values: [1, 2] }] };
    expect(chartSvg(draw(evil, "sideways"), 440, 260, { label: '"<i>' })).not.toMatch(/<script|<b>|<i>/);
    expect(chartInWords(one, "bar", "Coffee")).toBe("Coffee. Bar chart: Jan 10, Feb 40, Mar 30, Apr 20.");
  });
});

describe("the look of a chart asked for", () => {
  it("is checked and changed one setting at a time", () => {
    expect(readLook({ highlight: "HIGHEST", average: "yes", target: "$1,500", labels: "all", sorted: true })).toEqual({ highlight: "max", average: true, target: 1500, labels: "all", sorted: true });
    expect(readLook({ highlight: "feb" }, one.categories)).toEqual({ highlight: "Feb" });
    expect(() => readLook({ highlight: "June" }, one.categories)).toThrow("one of the labels: Jan, Feb");
    expect(() => readLook({ target: "soon" })).toThrow("number");
    expect(withLook({ highlight: "max", average: true }, readLook({ highlight: "none", target: 5 }))).toEqual({ average: true, target: 5 });
  });
});
