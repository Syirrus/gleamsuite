import { GLEAM_EXT, OFFICE_NS, isChartKind, lookOfChart, readLook, withLook, type ChartKind, type ChartLook } from "@gleamsuite/core";

/* A chart of an Excel, PowerPoint or Word file, as far as GleamSuite can show it. */

const all = (node: Document | Element, name: string) => Array.from(node.getElementsByTagNameNS("*", name)) as Element[];
const children = (node: Element | undefined) => (node ? (Array.from(node.childNodes) as Element[]).filter((n) => n.nodeType === 1) : []);
const child = (node: Element | undefined, name: string) => children(node).find((n) => n.localName === name);
const val = (node: Element | undefined) => node?.getAttribute("val") ?? "";

export interface ReadSeries {
  name: string;
  nameRef?: string;
  /** Where the values are in the workbook; without it they stand in the chart itself. */
  ref?: string;
  values: (number | null)[];
  labels: string[];
  labelsRef?: string;
  /** How the labels are written when they are numbers, such as dates. */
  labelFormat?: string;
  xs?: (number | null)[];
}
export interface ReadChart {
  type: ChartKind;
  look: ChartLook;
  title: string;
  series: ReadSeries[];
  xName?: string;
  /** How the values are written, as a number format. */
  format: string;
  /** Whether it looks as it did: 3D and other finery is left out. */
  plain: boolean;
  /** What its main colour is said in. */
  paint?: Element;
  /** How GleamSuite had it come in, when it wrote the file. */
  play?: "steps" | "none";
  /** The title stands in the middle, as Office puts it by itself. */
  centered: boolean;
}

/** The points of a cache or a list, empty ones included. */
function points(node: Element | undefined): string[] {
  const from = node && (all(node, "strCache")[0] ?? all(node, "numCache")[0] ?? all(node, "strLit")[0] ?? all(node, "numLit")[0] ?? all(node, "lvl")[0]);
  if (!from) return [];
  const n = Math.min(10_000, Number(val(child(from, "ptCount") ?? all(node!, "ptCount")[0])) || 0);
  const out = Array<string>(n).fill("");
  for (const pt of children(from)) {
    const at = Number(pt.getAttribute("idx"));
    if (pt.localName === "pt" && at >= 0 && at < n) out[at] = child(pt, "v")?.textContent ?? "";
  }
  return out;
}
const numbers = (node: Element | undefined) => points(node).map((t) => (t.trim() && Number.isFinite(Number(t)) ? Number(t) : null));
const refOf = (node: Element | undefined) => (node ? all(node, "f")[0]?.textContent?.trim() || undefined : undefined);

const FLAT: Record<string, ChartKind | undefined> = {
  barChart: "bar", bar3DChart: "bar", lineChart: "line", line3DChart: "line", areaChart: "area", area3DChart: "area", pieChart: "pie", pie3DChart: "pie", ofPieChart: "pie", doughnutChart: "ring", scatterChart: "scatter",
};
const is3D = /3D|ofPie/;

/** What GleamSuite kept for itself in a chart it wrote, when nobody changed the title since. */
function keptLook(xml: Document, title: string): { type: ChartKind; look: ChartLook; title: string; play?: "steps" | "none" } | null {
  const own = all(xml, "ext").find((e) => e.getAttribute("uri") === GLEAM_EXT);
  const raw = own && all(own, "chart")[0]?.getAttribute("look");
  if (!raw || raw.length > 4000) return null;
  try {
    const k = JSON.parse(raw) as Record<string, unknown>;
    if (!isChartKind(k.type) || typeof k.title !== "string") return null;
    // It comes from a file, so it is checked like anything else that was asked for.
    const look = withLook({}, readLook((k.look ?? {}) as Record<string, unknown>));
    return { type: k.type, look: lookOfChart(look), title: k.said === title || k.type === "number" ? k.title.slice(0, 160) : title, ...(k.play === "steps" || k.play === "none" ? { play: k.play } : {}) };
  } catch {
    return null;
  }
}

export function readOfficeChart(xml: Document): ReadChart | null {
  const chart = all(xml, "chart").find((n) => n.namespaceURI === OFFICE_NS.chart || n.localName === "chart");
  const plot = child(chart, "plotArea");
  if (!chart || !plot) return null;
  const drawn = children(plot).filter((n) => /Chart$/.test(n.localName));
  if (!drawn.length || drawn.some((n) => !FLAT[n.localName])) return null;
  const title = child(chart, "title");
  const words = title
    ? (all(title, "p").length ? all(title, "p").map((p) => all(p, "t").map((t) => t.textContent ?? "").join("")).filter(Boolean).join(" ") : (all(title, "v")[0]?.textContent ?? "")).trim().slice(0, 160)
    : "";

  const look: ChartLook = {};
  const read = (s: Element): ReadSeries => {
    const xs = child(s, "xVal");
    const cat = child(s, "cat");
    const name = child(s, "tx");
    return {
      name: points(name)[0] || (child(name, "v")?.textContent ?? ""),
      nameRef: refOf(name),
      ref: refOf(child(s, "val") ?? child(s, "yVal")),
      values: numbers(child(s, "val") ?? child(s, "yVal")),
      labels: points(cat ?? xs),
      labelsRef: refOf(cat ?? xs),
      ...(cat && all(cat, "numRef").length ? { labelFormat: all(cat, "formatCode")[0]?.textContent ?? "" } : {}),
      ...(xs ? { xs: numbers(xs) } : {}),
    };
  };
  let kinds = drawn.map((n) => ({ node: n, kind: FLAT[n.localName]!, series: children(n).filter((c) => c.localName === "ser") }));
  // Lines across, at the average or at a goal: the same value everywhere, dashed.
  kinds = kinds.map((k) => {
    if (k.kind !== "line") return k;
    return {
      ...k,
      series: k.series.filter((s) => {
        const { values, name } = read(s);
        const flat = values.length > 1 && values.every((v) => v !== null && Math.abs(v - values[0]!) < 1e-9 * Math.max(1, Math.abs(v)));
        if (!flat || !/dash|dot/i.test(val(all(s, "prstDash")[0]))) return true;
        if (/^(?:average|mean|gemiddelde|durchschnitt|moyenne|promedio)$/i.test(name.trim())) look.average = true;
        else look.target = values[0]!;
        return false;
      }),
    };
  }).filter((k) => k.series.length);
  if (!kinds.length) return null;
  const main = kinds[0]!;
  const bars = kinds.find((k) => k.kind === "bar");
  const line = kinds.find((k) => k.kind === "line");
  if (kinds.length > 2 || (kinds.length === 2 && !(bars && line))) return null;
  // Two scales in one chart cannot be told apart here.
  const axes = new Set(children(plot).filter((n) => n.localName === "valAx").map((n) => val(child(n, "axPos"))));
  if (kinds.length === 2 && axes.size > 1) return null;

  let type: ChartKind = main.kind;
  if (bars) {
    const sideways = val(child(bars.node, "barDir")) === "bar";
    const stacked = /stacked/i.test(val(child(bars.node, "grouping")));
    type = line ? "combo" : sideways ? "sideways" : stacked ? "stacked" : "bar";
  }
  const nodes = [...(bars?.series ?? []), ...(line && bars ? line.series : bars ? [] : main.series)];
  let series = nodes.map(read);
  if (type === "pie" || type === "ring") series = series.slice(0, 1);

  // One point in a series of its own: what stands out, so that it can come in later.
  let lead = nodes[0]!;
  const single = series.length === 2 && ["line", "area", "scatter"].includes(type) ? series[1]!.values.flatMap((v, i) => (v === null ? [] : [i])) : [];
  if (single.length === 1 && (series[0]!.values[single[0]!] ?? series[1]!.values[single[0]!]) === series[1]!.values[single[0]!]) {
    const at = single[0]!;
    look.highlight = series[0]!.labels[at] || undefined;
    lead = nodes[1]!;
    series = [{ ...series[0]!, values: series[0]!.values.map((v, i) => (i === at ? series[1]!.values[at]! : v)) }];
  }
  // One bar in the gap the other series leaves.
  if (bars && bars.series.length === 2 && val(child(bars.node, "overlap")) === "100" && !/stacked/i.test(val(child(bars.node, "grouping")))) {
    const [rest, lit] = series as [ReadSeries, ReadSeries];
    const at = lit.values.findIndex((v) => v !== null);
    if (at >= 0 && lit.values.filter((v) => v !== null).length === 1 && (rest.values[at] ?? null) === null) {
      look.highlight = rest.labels[at] || undefined;
      lead = nodes[1]!;
      series = [{ ...rest, values: rest.values.map((v, i) => (i === at ? lit.values[at]! : v)) }, ...series.slice(2)];
      if (type === "combo" && series.length === 1) type = "bar";
    }
  } else if ((type === "bar" || type === "stacked" || type === "sideways") && series.length === 1) {
    const own = children(nodes[0]).filter((n) => n.localName === "dPt");
    if (own.length === 1) {
      look.highlight = series[0]!.labels[Number(val(child(own[0], "idx")))] || undefined;
      lead = own[0]!;
    }
  }
  if (type === "pie" || type === "ring") lead = children(nodes[0]).find((n) => n.localName === "dPt") ?? lead;
  if (!look.highlight) delete look.highlight;

  const kept = keptLook(xml, words);
  // What stands out may have been changed by hand in Office; "the highest" is kept while it is still that one.
  const same = kept && (kept.type === type || (kept.type === "number" && type === "area") || ((kept.type === "sideways" || kept.type === "stacked" || kept.type === "combo") && (type === "bar" || type === "stacked")));
  const valueAxis = children(plot).filter((n) => n.localName === "valAx").at(-1);
  const xAxis = type === "scatter" ? children(plot).find((n) => n.localName === "valAx" && val(child(n, "axPos")) === "b") : undefined;
  const xTitle = child(xAxis, "title");
  return {
    type: same ? kept.type : type,
    // The lines are read from the chart itself; one of sideways bars has no room for them in Office.
    look: withLook({}, same ? { ...look, ...kept.look, ...(type === "sideways" ? {} : { average: look.average, target: look.target }) } : look),
    title: same ? kept.title : words,
    series,
    ...(xTitle ? { xName: all(xTitle, "t").map((t) => t.textContent ?? "").join("").trim() } : {}),
    format: child(valueAxis, "numFmt")?.getAttribute("formatCode") || (all(nodes[0]!, "formatCode").at(-1)?.textContent ?? "General"),
    ...(child(lead, "spPr") ? { paint: child(lead, "spPr")! } : {}),
    ...(kept?.play ? { play: kept.play } : {}),
    centered: !!title && !all(title, "manualLayout").length,
    plain: !drawn.some((n) => is3D.test(n.localName)) && !/percentStacked/.test(val(child(bars?.node, "grouping"))),
  };
}
