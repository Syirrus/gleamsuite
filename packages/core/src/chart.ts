/*
 * How numbers become a chart: what kinds there are, where every bar, line and word goes, and in which order they
 * appear. Sheets and Slides draw from it, and what the assistant asks for is checked against it. Nothing here touches
 * a page, so it runs on the server as well.
 */

export const CHART_KINDS = ["bar", "stacked", "sideways", "line", "area", "combo", "scatter", "pie", "ring", "number"] as const;
export type ChartKind = (typeof CHART_KINDS)[number];
export const isChartKind = (v: unknown): v is ChartKind => CHART_KINDS.includes(v as ChartKind);

export const CHART_NAMES: Record<ChartKind, string> = {
  bar: "Bars", stacked: "Stacked bars", sideways: "Sideways bars", line: "Lines", area: "Area", combo: "Bars and a line", scatter: "Points", pie: "Pie", ring: "Ring", number: "Big number",
};
/** As it is said in a sentence: "a chart of stacked bars". */
export const chartWords = (kind: ChartKind): string =>
  ({ bar: "bar chart", stacked: "stacked bar chart", sideways: "sideways bar chart", line: "line chart", area: "area chart", combo: "bar and line chart", scatter: "scatter chart", pie: "pie chart", ring: "ring chart", number: "big number" })[kind];

export interface ChartLook {
  /** What stands out while the rest goes quiet: "max", "min", "last", or a label of the first column. */
  highlight?: string;
  /** A dashed line at the average. */
  average?: boolean;
  /** A dashed line at a goal. */
  target?: number;
  /** Which values are written out. Without it: the one that stands out, and all of them when there are few. */
  labels?: "all" | "none";
  /** The largest first. */
  sorted?: boolean;
  /** What a big number shows. Without it: the last value. */
  show?: "total" | "average";
}

/** How a value is written: "$1,200", "35%", "12 km". */
export interface ChartUnit {
  before?: string;
  after?: string;
  percent?: boolean;
  decimals?: number;
}
export interface ChartData {
  categories: string[];
  series: { name: string; values: (number | null)[] }[];
  /** The first column as numbers, for a chart of points. */
  xs?: (number | null)[];
  /** The heading of the first column. */
  xName?: string;
  unit?: ChartUnit;
}

/** The colours of the series, on light and on dark, as chart.css has them. Neighbours are apart for the colour-blind as well. */
export const CHART_SERIES = {
  light: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  dark: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
};

export const MAX_SERIES = 8;
export const MAX_POINTS = 200;

/* ------------------------------ words and numbers ------------------------------ */

/** What stands around the digits of a value as it is shown, so that the chart writes its own numbers the same way. */
export function unitOf(text: string, value: number): ChartUnit | undefined {
  const m = /^([^\d]*)(\d(?:[\d.,\s'’]*\d)?)([^\d]*)$/u.exec(text.trim());
  if (!m) return undefined;
  const digits = m[2]!;
  const before = m[1]!.replace(/[-−(+.,]/g, "").trim();
  const after = m[3]!.replace(/\)/g, "").trimEnd();
  if (after.trim() === "%") {
    // 0.35 shown as "35%", unlike 35 with a sign behind it.
    const shown = Number(digits.replace(/,(?=\d{1,2}$)/, ".").replace(/[^\d.]/g, ""));
    return Math.abs(shown - Math.abs(value) * 100) <= Math.abs(shown - Math.abs(value)) ? { percent: true } : { after: "%" };
  }
  // "12K" and "1.2E+5" are the number itself, written shorter.
  const own = /^\s*(?:[KMBT]|E.*)$/i.test(after) ? "" : after;
  if (before.length > 4 || own.length > 6) return undefined;
  return before || own ? { ...(before ? { before } : {}), ...(own ? { after: own } : {}) } : undefined;
}

export interface ChartNumbers {
  /** In full: "$20,400". */
  full: (v: number) => string;
  /** For an axis: "$20K". */
  short: (v: number) => string;
}
export function chartNumbers(unit: ChartUnit = {}, locale?: string): ChartNumbers {
  const around = (v: number, said: string) => `${v < 0 ? "−" : ""}${unit.before ?? ""}${said}${unit.percent ? "%" : (unit.after ?? "")}`;
  const plain = new Intl.NumberFormat(locale, { maximumFractionDigits: unit.decimals ?? 2 });
  const whole = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const tight = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });
  const size = (v: number) => Math.abs(unit.percent ? v * 100 : v);
  return {
    full: (v) => around(v, size(v) >= 1_000 && unit.decimals === undefined ? whole.format(size(v)) : plain.format(size(v))),
    short: (v) => around(v, size(v) >= 10_000 ? tight.format(size(v)) : plain.format(size(v))),
  };
}
const inPercent = (x: number) => `${Math.round(x * 100)}%`;
/** How much more or less it became. From 71% to 82% is 11 points more, not 15%. */
function grownBy(from: number, to: number, unit: ChartUnit = {}): string {
  const shares = unit.percent || unit.after?.trim() === "%";
  if (!from && !shares) return "–";
  const points = Math.round(Math.abs(to - from) * (unit.percent ? 1_000 : 10)) / 10;
  return `${to >= from ? "+" : "−"}${shares ? `${points} ${points === 1 ? "point" : "points"}` : inPercent(Math.abs(to / from - 1))}`;
}

/** The value of each place: its only one, or all of it when the parts belong together. */
export function placeTotals(data: ChartData, kind: ChartKind): (number | null)[] {
  const together = kind === "stacked" || kind === "sideways";
  return data.categories.map((_, i) => {
    if (!together) return data.series[0]?.values[i] ?? null;
    const all = data.series.map((s) => s.values[i] ?? null).filter((v): v is number => v !== null);
    return all.length ? all.reduce((a, b) => a + b, 0) : null;
  });
}
/** Which place stands out, or -1. */
export function placeOf(data: ChartData, kind: ChartKind, highlight?: string): number {
  const said = highlight?.trim();
  if (!said) return -1;
  const own = data.categories.findIndex((c) => c.trim().toLowerCase() === said.toLowerCase());
  if (own >= 0) return own;
  const all = placeTotals(data, kind);
  const known = all.flatMap((v, i) => (v === null ? [] : [i]));
  if (!known.length) return -1;
  if (said === "max") return known.reduce((a, b) => (all[b]! > all[a]! ? b : a));
  if (said === "min") return known.reduce((a, b) => (all[b]! < all[a]! ? b : a));
  return said === "last" ? known.at(-1)! : -1;
}

/** What a title can count for itself. The words are chosen once, and the numbers in them follow the data. */
export const TITLE_PLACES = ["top", "top value", "low", "low value", "first", "first value", "last", "last value", "total", "average", "change", "share", "top 3 share"] as const;
export function chartTitle(title: string, data: ChartData, kind: ChartKind, look: ChartLook = {}, numbers = chartNumbers(data.unit)): string {
  if (!title.includes("{")) return title;
  const all = placeTotals(data, kind);
  const known = all.flatMap((v, i) => (v === null ? [] : [{ v, i }]));
  if (!known.length) return title;
  const sum = known.reduce((n, k) => n + k.v, 0);
  const best = known.reduce((a, b) => (b.v > a.v ? b : a));
  const worst = known.reduce((a, b) => (b.v < a.v ? b : a));
  const [first, last] = [known[0]!, known.at(-1)!];
  const own = placeOf(data, kind, look.highlight);
  const name = (i: number) => data.categories[i]!;
  const says: Record<(typeof TITLE_PLACES)[number], () => string> = {
    top: () => name(best.i), "top value": () => numbers.full(best.v),
    low: () => name(worst.i), "low value": () => numbers.full(worst.v),
    first: () => name(first.i), "first value": () => numbers.full(first.v),
    last: () => name(last.i), "last value": () => numbers.full(last.v),
    total: () => numbers.full(sum), average: () => numbers.full(Math.round((sum / known.length) * 100) / 100),
    change: () => grownBy(first.v, last.v, data.unit),
    share: () => (sum ? inPercent((all[own >= 0 ? own : best.i] ?? 0) / sum) : "–"),
    "top 3 share": () => (sum ? inPercent([...known].sort((a, b) => b.v - a.v).slice(0, 3).reduce((n, k) => n + k.v, 0) / sum) : "–"),
  };
  return title.replace(/\{\s*([a-z0-9 _]+?)\s*\}/gi, (whole, said: string, at: number) => {
    const place = said.toLowerCase().replace(/[_\s]+/g, " ") as (typeof TITLE_PLACES)[number];
    if (!Object.hasOwn(says, place)) return whole;
    // "Up 51%", not "Up +51%".
    const told = place === "change" && /\b(?:up|by|rose|grew|gained|increased|grown|risen)\s*$/i.test(title.slice(0, at));
    return told ? says[place]().replace(/^\+/, "") : says[place]();
  });
}
/** The places in a title that are none, to say so instead of showing "{sum}" on a slide. */
export const wrongPlaces = (title: string): string[] =>
  Array.from(title.matchAll(/\{([^{}]*)\}/g), (m) => m[1]!.trim()).filter((p) => !(TITLE_PLACES as readonly string[]).includes(p.toLowerCase().replace(/[_\s]+/g, " ")));

/* ---------------------------------- the scale ---------------------------------- */

export function niceTicks(min: number, max: number, target: number): number[] {
  if (min === max) {
    if (min === 0) max = 1;
    else if (min > 0) min = 0;
    else max = 0;
  }
  const rough = (max - min) / Math.max(1, target);
  const pow = 10 ** Math.floor(Math.log10(rough));
  const unit = rough / pow;
  const step = (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 2.5 ? 2.5 : unit <= 5 ? 5 : 10) * pow;
  const first = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let v = first; v < max + step * 0.999; v += step) ticks.push(Number(v.toPrecision(12)));
  return ticks;
}

/* ----------------------------------- the parts ---------------------------------- */

export interface ChartColors {
  ink: string;
  muted: string;
  /** Lines behind the chart. */
  line: string;
  /** What does not stand out. */
  quiet: string;
  /** What the chart lies on. */
  ground: string;
  series: string[];
}

type Where = Record<string, number | number[]>;
/**
 * One thing that is drawn. A part of the same name in the next drawing is the same thing: it moves there. `v` says
 * where it is and `from` where it comes from when it is new; `i` is its place in line when they come one after another.
 */
export interface ChartPart {
  k: string;
  t: "bar" | "rule" | "text" | "line" | "area" | "dot" | "slice";
  v: Where;
  from?: Where;
  i?: number;
  fill?: string;
  stroke?: string;
  wide?: number;
  dash?: string;
  /** Which end of a bar is rounded. */
  end?: "up" | "down" | "right" | "left";
  size?: number;
  bold?: boolean;
  /** A rim in the colour behind it, for words that lie over the chart. */
  rim?: string;
  anchor?: "start" | "middle" | "end";
  say?: string;
  /** For a number that counts up: how `v.n` is written. */
  num?: (n: number) => string;
}
export interface ChartDrawing {
  parts: ChartPart[];
  /** The middle of each place, for the value under the pointer. */
  spots: { x: number; y: number }[];
  along: "x" | "y" | "both" | null;
}
export interface DrawOptions {
  w: number;
  h: number;
  colors: ChartColors;
  /** How large words and lines are, with 1 as on a spreadsheet. */
  scale?: number;
  /** How many of `chartSteps` are shown. All of them without it. */
  step?: number;
  numbers?: ChartNumbers;
}

/** What comes one tap after another, in words for the menu. */
export function chartSteps(data: ChartData, kind: ChartKind, look: ChartLook = {}): string[] {
  const own = placeOf(data, kind, look.highlight) >= 0;
  const lines = [...(hasAverage(data, kind, look) ? ["the average"] : []), ...(hasTarget(kind, look) ? ["the goal"] : [])];
  if (kind === "pie" || kind === "ring") return ["the parts", ...(own ? ["what stands out"] : [])];
  if (kind === "number") return ["the number"];
  if (own || data.series.length < 2) return [kind === "line" || kind === "area" ? "the line" : kind === "scatter" ? "the points" : "the bars", ...(own ? ["what stands out"] : []), ...lines];
  return [...data.series.slice(0, MAX_SERIES).map((s) => s.name), ...lines];
}
const framed = (kind: ChartKind) => kind === "bar" || kind === "stacked" || kind === "line" || kind === "area" || kind === "combo" || kind === "sideways";
export const hasAverage = (data: ChartData, kind: ChartKind, look: ChartLook) => !!look.average && framed(kind) && placeTotals(data, kind).some((v) => v !== null);
export const hasTarget = (kind: ChartKind, look: ChartLook) => look.target !== undefined && framed(kind);
export const averageOf = (data: ChartData, kind: ChartKind): number => {
  const known = placeTotals(data, kind).filter((v): v is number => v !== null);
  return known.reduce((a, b) => a + b, 0) / (known.length || 1);
};

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s);
/** About how wide words are: nothing here can measure them. */
const wide = (s: string, size: number) => s.length * size * 0.56;

/** The slices, with what has no colour of its own left in "Other". `at` is the place in the data, or -1. */
export function chartSlices(data: ChartData, sorted = false): { label: string; value: number; at: number }[] {
  const all = (data.series[0]?.values ?? []).flatMap((v, i) => (v !== null && v > 0 ? [{ label: data.categories[i]!, value: v, at: i }] : []));
  const order = [...all].sort((a, b) => b.value - a.value);
  if (all.length <= MAX_SERIES) return sorted ? order : all;
  const keep = new Set(order.slice(0, MAX_SERIES - 1));
  const rest = all.filter((x) => !keep.has(x)).reduce((n, x) => n + x.value, 0);
  return [...(sorted ? order : all).filter((x) => keep.has(x)), { label: "Other", value: rest, at: -1 }];
}

/** The order the places are shown in. */
export const orderOf = (data: ChartData, kind: ChartKind, look: ChartLook): number[] => {
  const places = data.categories.map((_, i) => i);
  if (!look.sorted || kind === "line" || kind === "area" || kind === "scatter" || kind === "number") return places;
  const all = placeTotals(data, kind);
  return places.sort((a, b) => (all[b] ?? -Infinity) - (all[a] ?? -Infinity));
};

/** Nothing in it that this kind could draw. */
export const isEmptyChart = (data: ChartData, kind: ChartKind): boolean =>
  !data.categories.length || !data.series.some((s) => s.values.some((v) => v !== null)) || ((kind === "pie" || kind === "ring") && !chartSlices(data).length) || (kind === "scatter" && !(data.xs ?? []).some((x) => x !== null));

export function drawChart(data: ChartData, kind: ChartKind, look: ChartLook, o: DrawOptions): ChartDrawing {
  const { w, h, colors: c, scale: z = 1, step = Infinity } = o;
  const numbers = o.numbers ?? chartNumbers(data.unit);
  const parts: ChartPart[] = [];
  const f = 11 * z;
  const series = data.series.slice(0, MAX_SERIES);
  const color = (i: number) => c.series[i % c.series.length]!;
  const own = placeOf(data, kind, look.highlight);
  const put = (k: string, t: ChartPart["t"], v: Where, more: Partial<ChartPart> = {}) => parts.push({ k, t, v: { o: 1, ...v }, ...more });
  const text = (k: string, x: number, y: number, say: string, more: Partial<ChartPart> = {}) =>
    put(k, "text", { x, y }, { say, fill: c.muted, size: f, anchor: "middle", from: { o: 0 }, ...more });
  const number = (k: string, x: number, y: number, n: number, more: Partial<ChartPart> = {}, num = numbers.full) =>
    put(k, "text", { x, y, n }, { num, fill: c.ink, size: f, anchor: "middle", from: { o: 0 }, ...more });
  if (isEmptyChart(data, kind)) return { parts, spots: [], along: null };

  /* what the colours mean, in a row on top. Returns how high it is. */
  const legend = (items: { label: string; color: string }[], x0 = 0): number => {
    let x = x0;
    let row = 0;
    const gap = 16 * z;
    items.forEach((item, i) => {
      const said = clip(item.label, 24);
      const long = 16 * z + wide(said, f);
      if (x > x0 && x + long > w) {
        x = x0;
        row++;
      }
      if (row > 1) return;
      const y = row * 18 * z;
      put(`k${i}`, "bar", { x, y: y + 2 * z, w: 10 * z, h: 10 * z }, { fill: item.color, from: { o: 0 } });
      text(`kt${i}`, x + 15 * z, y + 11 * z, said, { anchor: "start" });
      x += long + gap;
    });
    return Math.min(2, row + 1) * 18 * z + 4 * z;
  };

  if (kind === "number") {
    const s = series[0]!;
    const known = s.values.flatMap((v, i) => (v === null ? [] : [{ v, i }]));
    const last = known.at(-1)!;
    const sum = known.reduce((n, k) => n + k.v, 0);
    const value = look.show === "total" ? sum : look.show === "average" ? sum / known.length : last.v;
    const line = known.length > 2;
    const said = numbers.full(Math.round(value * 100) / 100);
    const size = Math.max(16 * z, Math.min(h * (line ? 0.3 : 0.5), (w * 0.94) / (said.length * 0.58), 84 * z));
    const y = line ? size : h / 2 + size * 0.2;
    if (step > 0) {
      number("v", 0, y, value, { anchor: "start", size, bold: true, from: { o: 0, n: 0 } });
      const prior = known.at(-2);
      const under = look.show ? s.name : prior && prior.v ? `${grownBy(prior.v, last.v, data.unit)} since ${clip(data.categories[prior.i]!, 16)}` : s.name;
      text("vt", 0, y + size * 0.16 + 16 * z, under, { anchor: "start", size: 13 * z });
      if (line) {
        const [top, base] = [y + size * 0.16 + 30 * z, h - 4 * z];
        const all = known.map((k) => k.v);
        const [lo, hi] = [Math.min(...all), Math.max(...all)];
        const p = known.flatMap((k, n) => [4 * z + (n / (known.length - 1)) * (w - 10 * z), base - ((k.v - lo) / (hi - lo || 1)) * Math.max(4, base - top)]);
        put("f0", "area", { p, base: h, q: 1 }, { fill: color(0), from: { o: 0 } });
        put("l0", "line", { p, q: 1 }, { stroke: color(0), wide: 2 * z, from: { q: 0 } });
        put(`d0.${last.i}`, "dot", { x: p.at(-2)!, y: p.at(-1)!, r: 4 * z }, { fill: color(0), stroke: c.ground, wide: 2 * z, from: { r: 0 }, i: 6 });
      }
    }
    return { parts, spots: [], along: null };
  }

  if (kind === "pie" || kind === "ring") {
    const slices = chartSlices(data, look.sorted);
    const total = slices.reduce((n, s) => n + s.value, 0);
    const lit = own >= 0 && step > 1;
    const fill = (at: number, i: number) => (own < 0 ? color(i) : at === own && lit ? color(0) : c.quiet);
    const side = w > h * 1.25;
    const rows = Math.min(slices.length, Math.max(1, Math.floor((side ? h : h * 0.34) / (19 * z))));
    const under = side ? 0 : rows * 19 * z + 8 * z;
    const longest = Math.max(...slices.map((s) => wide(`${clip(s.label, 20)}  100%`, f))) + 18 * z;
    const R = Math.max(10, Math.min((h - under) / 2 - 3, side ? Math.max(w * 0.22, (w - longest - 26 * z) / 2) : w / 2 - 3));
    const cx = side ? Math.max(R + 3, (w - longest - 26 * z) / 2) : w / 2;
    const cy = (h - under) / 2;
    const r0 = kind === "ring" ? R * 0.64 : 0;
    let a = 0;
    if (step > 0)
      slices.forEach((s, i) => {
        const a0 = a;
        a += (s.value / total) * Math.PI * 2;
        put(s.at < 0 ? "so" : `s${s.at}`, "slice", { cx, cy, r0, r1: R, a0, a1: a }, { fill: fill(s.at, i), stroke: c.ground, wide: 2 * z, from: { a0: 0, a1: 0 }, i });
      });
    if (kind === "ring" && step > 0) {
      const share = own >= 0 ? (slices.find((s) => s.at === own)?.value ?? 0) / total : null;
      const size = Math.min(R * 0.42, 30 * z);
      if (share !== null && lit) number("v", cx, cy + size * 0.35, share, { size, bold: true, from: { o: 0, n: 0 } }, inPercent);
      else if (share === null) {
        const said = numbers.short(total);
        number("v", cx, cy + size * 0.35, total, { size: Math.min(size, (r0 * 1.7) / (said.length * 0.58)), bold: true, from: { o: 0, n: 0 } }, numbers.short);
      }
    }
    const x = side ? cx + R + 24 * z : Math.max(0, (w - longest) / 2);
    const y0 = side ? cy - (rows * 19 * z) / 2 : h - rows * 19 * z;
    if (step > 0)
      slices.slice(0, rows).forEach((s, i) => {
        const y = y0 + i * 19 * z;
        const strong = own >= 0 && s.at === own;
        put(`k${i}`, "bar", { x, y: y + 3 * z, w: 10 * z, h: 10 * z }, { fill: fill(s.at, i), from: { o: 0 } });
        text(`kt${i}`, x + 16 * z, y + 12 * z, `${clip(s.label, 20)}  ${inPercent(s.value / total)}`, { anchor: "start", fill: strong ? c.ink : c.muted, bold: strong });
      });
    return { parts, spots: [], along: null };
  }

  const order = orderOf(data, kind, look);
  const n = order.length;
  const totals = placeTotals(data, kind);
  const together = kind === "stacked" || kind === "sideways";
  const refs = [...(hasAverage(data, kind, look) ? [{ k: "avg", name: "Average", v: averageOf(data, kind) }] : []), ...(hasTarget(kind, look) ? [{ k: "goal", name: "Goal", v: look.target! }] : [])];
  const several = series.length > 1;
  /** Which step a series, what stands out, and the lines across come with. */
  const oneByOne = several && own < 0;
  const comes = (si: number) => step > (oneByOne ? si : 0);
  const lit = own >= 0 && step > 1;
  const refsFrom = (oneByOne ? series.length : 1) + (own >= 0 ? 1 : 0);
  const few = n <= 6 && series.length === 1;
  const written = (i: number) => look.labels !== "none" && (look.labels === "all" || (own >= 0 ? i === own && lit : few && !refs.length));

  /* the ends of the scale */
  let lo = 0;
  let hi: number;
  const seen: number[] = [];
  if (together)
    for (let i = 0; i < n; i++) {
      const all = series.map((s) => s.values[i] ?? 0);
      seen.push(all.filter((v) => v > 0).reduce((a, b) => a + b, 0), all.filter((v) => v < 0).reduce((a, b) => a + b, 0));
    }
  else for (const s of series) for (const v of s.values) if (v !== null) seen.push(v);
  for (const r of refs) seen.push(r.v);
  lo = Math.min(...seen);
  hi = Math.max(...seen);
  const lines = kind === "line" || kind === "scatter";
  // Bars start at nothing. A line may start higher, or small changes far above would not be seen.
  if (!lines || (lo >= 0 && lo < hi * 0.5)) lo = Math.min(0, lo);
  if (!lines) hi = Math.max(0, hi);

  if (kind === "sideways") {
    const top = several ? legend(series.map((s, i) => ({ label: s.name, color: color(i) }))) : 0;
    const room = h - top - (refs.length ? 16 * z : 0);
    const row = room / n;
    const every = Math.max(1, Math.ceil((13 * z) / row));
    const names = order.map((i) => clip(data.categories[i]!, Math.max(6, Math.floor((w * 0.34) / (f * 0.56)))));
    const left = Math.max(...names.map((s) => wide(s, f))) + 10 * z;
    const right = look.labels === "none" ? 6 * z : Math.max(...totals.map((v) => (v === null ? 0 : wide(numbers.full(v), f)))) + 12 * z;
    const neg = lo < 0 ? right : 0;
    const W = Math.max(10, w - left - right - neg);
    const span = hi - lo || 1;
    const X = (v: number) => left + neg + ((v - lo) / span) * W;
    const thick = Math.max(1, Math.min(24 * z, row * 0.66));
    const spots: { x: number; y: number }[] = [];
    for (const r of refs) if (step > refsFrom + refs.indexOf(r)) {
      put(r.k, "rule", { x1: X(r.v), x2: X(r.v), y1: top, y2: top + room }, { stroke: c.muted, wide: 1.5 * z, dash: `${6 * z} ${4 * z}`, from: { y2: top } });
      number(`${r.k}t`, Math.min(w - wide(`${r.name} ${numbers.full(r.v)}`, f), X(r.v)), h - 3 * z, r.v, { anchor: "start", fill: c.muted }, (v) => `${r.name} ${numbers.full(v)}`);
    }
    order.forEach((i, at) => {
      const y = top + row * at + (row - thick) / 2;
      const middle = y + thick / 2 + f * 0.36;
      const strong = i === own && lit;
      spots[i] = { x: X(totals[i] ?? 0), y: y + thick / 2 };
      let [up, down] = [0, 0];
      const ends = series.map((s) => s.values[i] ?? 0);
      series.forEach((s, si) => {
        const v = s.values[i];
        if (v === null || v === undefined || !comes(si)) return;
        const from = v >= 0 ? up : down;
        if (v >= 0) up += v;
        else down += v;
        const [a, b] = [X(Math.min(from, from + v)), X(Math.max(from, from + v))];
        const outer = !ends.slice(si + 1).some((e) => (v >= 0 ? e > 0 : e < 0));
        put(`b${si}.${i}`, "bar", { x: a + (from && v > 0 ? 2 : 0), y, w: Math.max(0, b - a - (from ? 2 : 0)), h: thick, ...(own >= 0 && several && !(i === own) && lit ? { o: 0.32 } : {}) },
          { fill: own >= 0 && !several && !strong ? c.quiet : color(si), ...(outer ? { end: v >= 0 ? "right" as const : "left" as const } : {}), from: { x: X(0), w: 0 }, i: at });
      });
      if (at % every === 0) text(`x${i}`, left - 8 * z, middle, names[at]!, { anchor: "end", ...(strong ? { fill: c.ink, bold: true } : {}) });
      const v = totals[i];
      if (v !== null && v !== undefined && look.labels !== "none" && comes(series.length - 1) && row >= 11 * z)
        number(`v${i}`, v >= 0 ? X(up) + 7 * z : X(down) - 7 * z, middle, v, { anchor: v >= 0 ? "start" : "end", ...(own >= 0 && !strong ? { fill: c.muted } : {}), bold: strong, i: at, from: { o: 0, x: X(0) } });
    });
    return { parts, spots, along: "y" };
  }

  /* bars, lines and points stand on the same frame */
  const labelled = kind === "line" || kind === "area";
  const lastOf = (s: (typeof series)[number]) => s.values.reduce<number>((a, v, i) => (v === null ? a : i), -1);
  // Lines are named at their ends when there is room, and else in a row on top.
  const ends = labelled && several && w > 260 * z && series.length <= 4;
  const top = (several && !ends ? legend(series.map((s, i) => ({ label: s.name, color: color(i) }))) : 0) + (kind === "scatter" ? 14 * z : 0) + (look.labels === "none" && own < 0 ? 6 : 18) * z;
  const mb = 20 * z + (kind === "scatter" && data.xName ? 14 * z : 0);
  const H = Math.max(10, h - top - mb);
  const ticks = niceTicks(lo, hi, Math.max(2, Math.floor(H / (38 * z))));
  const [t0, t1] = [ticks[0]!, ticks.at(-1)!];
  const Y = (v: number) => top + H - ((v - t0) / (t1 - t0)) * H;
  const says = ticks.map(numbers.short);
  const ml = Math.max(...says.map((s) => wide(s, f))) + 10 * z;
  const endW = ends ? Math.max(...series.map((s) => wide(clip(s.name, 14), f))) + 16 * z : 6 * z;
  const W = Math.max(10, w - ml - endW);
  const base = Y(Math.max(t0, Math.min(t1, 0)));
  ticks.forEach((t, i) => {
    put(`g${i}`, "rule", { x1: ml, x2: ml + W, y1: Y(t), y2: Y(t) }, { stroke: t === 0 ? c.quiet : c.line, wide: 1, from: { o: 0 } });
    text(`y${i}`, ml - 7 * z, Y(t) + f * 0.36, says[i]!, { anchor: "end" });
  });

  if (kind === "scatter") {
    const xs = data.xs ?? [];
    const known = xs.filter((x): x is number => x !== null);
    const xTicks = niceTicks(Math.min(...known), Math.max(...known), Math.max(2, Math.floor(W / (70 * z))));
    const [x0, x1] = [xTicks[0]!, xTicks.at(-1)!];
    const X = (v: number) => ml + ((v - x0) / (x1 - x0)) * W;
    const plain = chartNumbers();
    xTicks.forEach((t, i) => text(`x${i}`, X(t), top + H + 15 * z, plain.short(t)));
    if (data.xName) text("xn", ml + W, h - 3 * z, clip(data.xName, 40), { anchor: "end", fill: c.ink });
    if (!several) text("yn", 0, 11 * z, clip(series[0]!.name, 40), { anchor: "start", fill: c.ink });
    const spots: { x: number; y: number }[] = [];
    let named = false;
    series.forEach((s, si) =>
      s.values.forEach((v, i) => {
        const x = xs[i];
        if (v === null || x === null || x === undefined || !comes(si)) return;
        spots[i] ??= { x: X(x), y: Y(v) };
        const strong = i === own && lit;
        put(`d${si}.${i}`, "dot", { x: X(x), y: Y(v), r: (strong ? 6 : 4.5) * z }, { fill: own >= 0 && !strong ? c.quiet : color(si), stroke: c.ground, wide: 1.5 * z, from: { r: 0 }, i });
        if (strong && !named) text(`v${i}`, X(x), Y(v) - 11 * z, clip(data.categories[i]!, 24), { fill: c.ink, bold: true, size: 13 * z, anchor: X(x) > ml + W * 0.8 ? "end" : X(x) < ml + W * 0.2 ? "start" : "middle" });
        named ||= strong;
      }),
    );
    return { parts, spots, along: "both" };
  }

  const band = W / n;
  const middle = (at: number) => ml + band * (at + 0.5);
  const names = order.map((i) => data.categories[i]!);
  const longest = Math.min(12, Math.max(...names.map((s) => s.length)));
  const every = Math.max(1, Math.ceil((longest * f * 0.56 + 8 * z) / band));
  order.forEach((i, at) => {
    // With gaps between the names, the last one is there, and the one that stands out.
    if ((n - 1 - at) % every && i !== own) return;
    if (i !== own && own >= 0 && every > 1 && Math.abs(order.indexOf(own) - at) < every) return;
    const said = clip(names[at]!, 12);
    text(`x${i}`, Math.min(middle(at), w - wide(said, f) / 2), h - 5 * z, said, i === own && lit ? { fill: c.ink, bold: true } : {});
  });
  const spots: { x: number; y: number }[] = [];
  order.forEach((i, at) => (spots[i] = { x: middle(at), y: Y(totals[i] ?? 0) }));

  const lineOf = (si: number) => kind === "line" || kind === "area" || (kind === "combo" && several && si === series.length - 1);
  const bars = series.flatMap((_, si) => (lineOf(si) ? [] : [si]));
  const gap = 2;
  const side = together ? 1 : Math.max(1, bars.length);
  const bw = Math.max(1, Math.min((side > 1 ? 24 : 34) * z, (band * (side > 1 ? 0.76 : 0.64) - gap * (side - 1)) / side));
  const quietFor = (i: number, si: number) => (own >= 0 && !(i === own && lit) && bars.length === 1 ? c.quiet : color(si));
  order.forEach((i, at) => {
    let [up, down] = [0, 0];
    const all = bars.map((si) => series[si]!.values[i] ?? 0);
    bars.forEach((si, place) => {
      const v = series[si]!.values[i];
      if (v === null || v === undefined || !comes(si)) return;
      const from = together ? (v >= 0 ? up : down) : 0;
      if (v >= 0) up += v;
      else down += v;
      const [a, b] = [Y(Math.max(from, from + v)), Y(Math.min(from, from + v))];
      const x = middle(at) - (bw * side + gap * (side - 1)) / 2 + (together ? 0 : place * (bw + gap));
      const outer = !together || !all.slice(place + 1).some((e) => (v >= 0 ? e > 0 : e < 0));
      put(`b${si}.${i}`, "bar", { x, y: a, w: bw, h: Math.max(0, b - a - (from ? gap : 0)), ...(lit && bars.length > 1 && i !== own ? { o: 0.32 } : {}) },
        { fill: quietFor(i, si), ...(outer ? { end: v >= 0 ? "up" as const : "down" as const } : {}), from: { y: base, h: 0 }, i: at });
      if (bars.length === 1 && !together && written(i)) {
        // Not on a line that runs right above the bar.
        const near = refs.find((r) => step > refsFrom && Y(r.v) - (a - 8 * z) > -15 * z && Y(r.v) < a + 2 * z);
        const strong = i === own;
        const size = (strong ? 13 : 11) * z;
        if (strong || wide(numbers.full(v), size) < band + 4) number(`v${i}`, x + bw / 2, v >= 0 ? (near && strong ? Y(near.v) : a) - 6 * z : b + size + 3 * z, v, { size, bold: strong, i: at, rim: c.ground, from: { o: 0, y: base } });
      }
    });
    if (together && written(i) && totals[i] !== null && comes(bars.length - 1)) number(`v${i}`, middle(at), Y(up) - 6 * z, totals[i]!, { bold: i === own, size: (i === own ? 13 : 11) * z, from: { o: 0, y: base }, i: at });
  });

  const at = new Map(order.map((i, p) => [i, p]));
  const named: { si: number; y: number }[] = [];
  series.forEach((s, si) => {
    if (!lineOf(si) || !comes(si)) return;
    const runs: number[][] = [];
    let run: number[] | null = null;
    s.values.forEach((v, i) => {
      if (v === null) run = null;
      else {
        if (!run) runs.push((run = []));
        run.push(middle(at.get(i)!), Y(v));
      }
    });
    runs.forEach((p, r) => {
      const k = r ? `${si}-${r}` : `${si}`;
      if (kind === "area") put(`f${k}`, "area", { p, base, q: 1 }, { fill: color(si), from: { o: 0 } });
      put(`l${k}`, "line", { p, q: 1 }, { stroke: color(si), wide: 2 * z, from: { q: 0 } });
    });
    const end = lastOf(s);
    s.values.forEach((v, i) => {
      if (v === null) return;
      const strong = i === own && lit;
      const alone = s.values[i - 1] === null || s.values[i - 1] === undefined ? (s.values[i + 1] ?? null) === null : false;
      if (!(strong || i === end || alone || (n <= 12 && !several))) return;
      const [x, y] = [middle(at.get(i)!), Y(v)];
      put(`d${si}.${i}`, "dot", { x, y, r: (strong ? 5.5 : 4) * z }, { fill: color(si), stroke: c.ground, wide: 2 * z, from: { r: 0 }, i: at.get(i)! });
      const near = refs.map((r) => Y(r.v)).filter((r) => step > refsFrom && r - (y - 10 * z) > -15 * z && r < y + 2 * z);
      if (kind !== "combo" && (strong || (look.labels === "all" && !several) || (few && own < 0 && !refs.length && look.labels !== "none")))
        number(`v${si === 0 ? "" : `${si}.`}${i}`, Math.min(x, w - wide(numbers.full(v), 13 * z) / 2), Math.min(y - 10 * z, ...near.map((r) => r - 6 * z)), v, { rim: c.ground, bold: strong, size: (strong ? 13 : 11) * z, i: at.get(i)! });
    });
    if (end >= 0) named.push({ si, y: Y(s.values[end]!) });
  });
  if (ends) {
    named.sort((a, b) => a.y - b.y);
    // Names that would touch are moved apart a little; a colour beside each says which line it is.
    for (let i = 1; i < named.length; i++) named[i]!.y = Math.max(named[i]!.y, named[i - 1]!.y + 14 * z);
    const over = (named.at(-1)?.y ?? 0) - (top + H);
    if (over > 0) named.forEach((e) => (e.y -= over));
    for (const e of named) {
      const x = ml + W - band / 2 + 10 * z;
      text(`n${e.si}`, x, e.y + f * 0.36, clip(series[e.si]!.name, 14), { anchor: "start", fill: c.ink, bold: true });
    }
  }

  refs.forEach((r, i) => {
    if (step <= refsFrom + i) return;
    const y = Y(r.v);
    put(r.k, "rule", { x1: ml, x2: ml + W, y1: y, y2: y }, { stroke: c.muted, wide: 1.5 * z, dash: `${6 * z} ${4 * z}`, from: { x2: ml } });
    // Its name goes where the bars are lowest, away from the value that stands out.
    const said = `${r.name} ${numbers.full(Math.round(r.v * 100) / 100)}`;
    const span = Math.min(n, Math.ceil((wide(said, f) + 10 * z) / band));
    const tall = (q: number) => Math.min(...order.slice(q, q + span).map((p) => Math.min(...series.map((s) => (together ? Y(totals[p] ?? t0) : Y(s.values[p] ?? t0))))));
    const lit = order.indexOf(own);
    const spots = Array.from({ length: n - span + 1 }, (_, q) => q).sort((a, b) => tall(b) - tall(a) || a - b);
    const q = spots.find((p) => own < 0 || lit < p - 1 || lit > p + span) ?? spots.find((p) => lit < p || lit >= p + span) ?? spots[0] ?? 0;
    // Of two lines close together the lower one has its name below.
    const above = refs.some((other) => other !== r && other.v >= r.v && Y(other.v) > y - 20 * z) && (i === 0 || refs[0]!.v !== r.v) ? y + f + 4 * z : null;
    number(`${r.k}t`, ml + band * q + 4 * z, above ?? Math.max(f, Math.min(y, tall(q)) - 6 * z), Math.round(r.v * 100) / 100, { anchor: "start", fill: c.muted, rim: c.ground, i: n }, (v) => `${r.name} ${numbers.full(v)}`);
  });
  return { parts, spots, along: "x" };
}

/* ----------------------------------- as a picture ----------------------------------- */

/** A bar with its far end rounded and its foot flat on the line it stands on. */
function barPath(x: number, y: number, w: number, h: number, end: ChartPart["end"]): string {
  const r = end ? Math.min(4, (end === "up" || end === "down" ? w : h) / 2, end === "up" || end === "down" ? h : w) : 0;
  const c = (on: boolean, d: string, plain: string) => (on && r > 0.1 ? d : plain);
  const [ul, ur, dr, dl] = [end === "up" || end === "left", end === "up" || end === "right", end === "down" || end === "right", end === "down" || end === "left"];
  const [R, B] = [x + w, y + h];
  return `${c(ul, `M${x},${y + r}Q${x},${y} ${x + r},${y}`, `M${x},${y}`)}${c(ur, `H${R - r}Q${R},${y} ${R},${y + r}`, `H${R}`)}${c(dr, `V${B - r}Q${R},${B} ${R - r},${B}`, `V${B}`)}${c(dl, `H${x + r}Q${x},${B} ${x},${B - r}`, `H${x}`)}Z`;
}
function slicePath({ cx, cy, r0, r1, a0, a1 }: Record<string, number>): string {
  // A whole circle needs two halves; just short of one looks the same.
  const to = Math.min(a1!, a0! + Math.PI * 2 - 1e-4);
  const at = (r: number, a: number) => `${cx! + r * Math.sin(a)},${cy! - r * Math.cos(a)}`;
  const far = to - a0! > Math.PI ? 1 : 0;
  return `M${at(r1!, a0!)}A${r1},${r1} 0 ${far} 1 ${at(r1!, to)}${r0 ? `L${at(r0, to)}A${r0},${r0} 0 ${far} 0 ${at(r0, a0!)}` : `L${cx},${cy}`}Z`;
}
const path = (p: number[]): string => {
  let d = "";
  for (let i = 0; i < p.length; i += 2) d += `${i ? "L" : "M"}${p[i]},${p[i + 1]}`;
  return d;
};

export const PART_TAG = { bar: "path", rule: "line", text: "text", line: "path", area: "path", dot: "circle", slice: "path" } as const;
/** Where a part is, as attributes: these change while it moves. */
export function partPlace(m: ChartPart, v: Where): Record<string, string | number> {
  const n = v as Record<string, number>;
  const seen = { opacity: n.o ?? 1 };
  switch (m.t) {
    case "bar":
      return { d: barPath(n.x!, n.y!, Math.max(0, n.w!), Math.max(0, n.h!), m.end), ...seen };
    case "rule":
      return { x1: n.x1!, x2: n.x2!, y1: n.y1!, y2: n.y2!, ...seen };
    case "text":
      return { x: n.x!, y: n.y!, ...seen };
    case "dot":
      return { cx: n.x!, cy: n.y!, r: Math.max(0, n.r!), ...seen };
    case "slice":
      return { d: slicePath(n), ...seen };
    case "line":
      // A single point has no length to draw along; its dot shows it.
      return { d: path(v.p as number[]), "stroke-dashoffset": 1 - (n.q ?? 1), ...seen };
    case "area": {
      const p = v.p as number[];
      return { d: `${path(p)}L${p.at(-2)},${n.base}L${p[0]},${n.base}Z`, ...seen };
    }
  }
}
/** How a part looks: colours, thickness, letters. */
export function partLook(m: ChartPart): Record<string, string | number> {
  return {
    fill: m.fill ?? "none",
    ...(m.stroke ? { stroke: m.stroke, "stroke-width": m.wide ?? 1 } : {}),
    ...(m.t === "line" ? { "stroke-linejoin": "round", "stroke-linecap": "round", pathLength: 1, "stroke-dasharray": 1 } : m.dash ? { "stroke-dasharray": m.dash } : {}),
    ...(m.t === "area" ? { "fill-opacity": 0.16 } : {}),
    ...(m.t === "slice" ? { "stroke-linejoin": "round" } : {}),
    ...(m.t === "text" ? { "font-size": m.size ?? 11, "font-weight": m.bold ? 650 : 400, "text-anchor": m.anchor ?? "start", ...(m.rim ? { stroke: m.rim, "stroke-width": (m.size ?? 11) * 0.3, "stroke-linejoin": "round", "paint-order": "stroke" } : {}) } : {}),
  };
}
export const partText = (m: ChartPart, v: Where): string => (m.num ? m.num(v.n as number) : (m.say ?? ""));

const xmlText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** The finished drawing as one SVG. */
export function chartSvg(d: ChartDrawing, w: number, h: number, more: { font?: string; background?: string; label?: string } = {}): string {
  const attrs = (o: Record<string, string | number>) => Object.entries(o).map(([k, v]) => ` ${k}="${xmlText(String(v))}"`).join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img"${attrs({ ...(more.label ? { "aria-label": more.label } : {}), ...(more.font ? { "font-family": more.font } : {}) })}>` +
    (more.background ? `<rect width="${w}" height="${h}" fill="${xmlText(more.background)}"/>` : "") +
    d.parts.map((m) => `<${PART_TAG[m.t]}${attrs({ ...partLook(m), ...partPlace(m, m.v) })}>${m.t === "text" ? xmlText(partText(m, m.v)) : ""}</${PART_TAG[m.t]}>`).join("") +
    "</svg>"
  );
}

/** What a chart shows, in a sentence, for screen readers. */
export function chartInWords(data: ChartData, kind: ChartKind, title: string): string {
  const numbers = chartNumbers(data.unit);
  const all = placeTotals(data, kind);
  const said = data.categories.slice(0, 12).flatMap((c, i) => (all[i] === null || all[i] === undefined ? [] : [`${c} ${numbers.full(all[i]!)}`]));
  return `${title ? `${title}. ` : ""}${chartWords(kind)[0]!.toUpperCase()}${chartWords(kind).slice(1)}${said.length ? `: ${said.join(", ")}${data.categories.length > 12 ? `, and ${data.categories.length - 12} more` : ""}` : ""}.`;
}

/* --------------------------------- asked for by the assistant --------------------------------- */

/** Changes to a look; `null` takes a setting away. */
export type LookPatch = { [K in keyof ChartLook]?: ChartLook[K] | null };

const KIND_WORDS: [RegExp, ChartKind][] = [
  [/combo|combin|bars? (?:and|with) (?:a )?lines?|line and (?:bar|column)/, "combo"], [/stack/, "stacked"], [/sideways|horizontal|ranking/, "sideways"], [/bar|column|histogram/, "bar"],
  [/area/, "area"], [/line|trend/, "line"], [/scatter|point|xy|bubble/, "scatter"], [/ring|dough?nut/, "ring"], [/pie/, "pie"], [/number|kpi|metric|stat/, "number"],
];
/** The kind of chart that was meant, also when it was called by another name. */
export function readKind(value: unknown): ChartKind {
  const said = String(value ?? "").toLowerCase().replace(/[_-]+/g, " ").trim();
  const kind = isChartKind(said) ? said : KIND_WORDS.find(([words]) => words.test(said))?.[1];
  if (!kind) throw new Error(`type must be one of: ${CHART_KINDS.join(", ")}.`);
  return kind;
}
/** A title for a chart, checked for places it does not know. */
export function readTitle(value: unknown): string {
  const title = String(value ?? "").trim().slice(0, 160);
  const wrong = wrongPlaces(title);
  if (wrong.length) throw new Error(`{${wrong[0]}} is no place for a number in a title. There are: ${TITLE_PLACES.map((p) => `{${p}}`).join(", ")}.`);
  return title;
}

/** What was said about the look of a chart, checked. `null` takes a setting away. Throws what is wrong in words the model can use. */
export function readLook(a: Record<string, unknown>, labels?: string[]): LookPatch {
  const out: LookPatch = {};
  const none = (v: unknown) => v === null || v === false || (typeof v === "string" && /^(?:none|no|off|false|)$/i.test(v.trim()));
  if (a.highlight !== undefined) {
    if (none(a.highlight)) out.highlight = null;
    else {
      const said = String(a.highlight).trim();
      const short = /^(?:max|highest|best|largest|top)$/i.test(said) ? "max" : /^(?:min|lowest|worst|smallest)$/i.test(said) ? "min" : /^(?:last|latest|newest)$/i.test(said) ? "last" : null;
      const own = labels?.find((l) => l.trim().toLowerCase() === said.toLowerCase());
      if (!own && !short && labels?.length) throw new Error(`highlight must be max, min, last, or one of the labels: ${labels.slice(0, 30).join(", ")}.`);
      out.highlight = own ?? short ?? said.slice(0, 200);
    }
  }
  if (a.average !== undefined) out.average = none(a.average) ? null : true;
  if (a.target !== undefined) {
    const n = typeof a.target === "string" ? Number(a.target.replace(/[^\d.-]/g, "") || NaN) : Number(a.target);
    if (none(a.target)) out.target = null;
    else if (!Number.isFinite(n)) throw new Error("target must be a number.");
    else out.target = n;
  }
  if (a.labels !== undefined) out.labels = a.labels === "all" || a.labels === true ? "all" : a.labels === "none" || a.labels === false ? "none" : null;
  if (a.sorted !== undefined) out.sorted = none(a.sorted) ? null : true;
  if (a.show !== undefined) out.show = a.show === "total" || a.show === "average" ? a.show : null;
  return out;
}
/** A look with changes put in, without what was taken away. */
export function withLook<T extends ChartLook>(was: T, patch: LookPatch): T {
  const next = { ...was, ...patch } as Record<string, unknown>;
  for (const key of Object.keys(patch)) if (next[key] === null || next[key] === undefined) delete next[key];
  return next as T;
}
/** The changes to a look in words, for the card that asks. */
export const lookWords = (p: LookPatch): string[] =>
  [
    p.highlight === undefined ? "" : p.highlight === null ? "nothing stands out" : `highlight ${p.highlight === "max" ? "the highest" : p.highlight === "min" ? "the lowest" : p.highlight === "last" ? "the latest" : `“${p.highlight}”`}`,
    p.average === undefined ? "" : p.average ? "a line at the average" : "no average line",
    p.target === undefined ? "" : p.target === null ? "no goal line" : `a goal line at ${p.target}`,
    p.labels === undefined ? "" : p.labels === "all" ? "write out every value" : p.labels === "none" ? "no values written out" : "values written out where they help",
    p.sorted === undefined ? "" : p.sorted ? "largest first" : "in the order of the data",
    p.show === undefined ? "" : p.show ? `show the ${p.show}` : "show the last value",
  ].filter(Boolean);

/** Only what belongs to the look, out of something that carries one. */
export const lookOfChart = ({ highlight, average, target, labels, sorted, show }: ChartLook): ChartLook =>
  withLook({}, { highlight, average, target, labels, sorted, show });

/** What the tools for charts take besides the data, the same in Sheets and Slides. */
export const CHART_LOOK_SCHEMA = {
  highlight: { type: "string", description: "What stands out in colour while the rest goes quiet: max, min, last, or one label from the first column, such as Q3. Use it when the title is about one place. none removes it." },
  average: { type: "boolean", description: "true draws a dashed line at the average" },
  target: { type: "number", description: "Draws a dashed line at this goal. Only a goal the user or the data gives." },
  labels: { type: "string", enum: ["auto", "all", "none"], description: "Which values are written on the chart. auto, the default, writes those that help." },
  sorted: { type: "boolean", description: "true puts the largest first. Not for months, years or other things with an order of their own." },
  show: { type: "string", enum: ["last", "total", "average"], description: "Only for type number: which number is shown large. Default: last" },
} as const;
export const CHART_KIND_WORDS =
  "bar compares a few things; sideways suits long names and rankings; stacked shows parts of a whole per place; line and area show change over time; combo draws the last column as a line over bars in the same unit; scatter needs numbers in the first column as well; pie and ring show shares of one whole, at most six; number shows one figure large with its course below.";
export const CHART_TITLE_WORDS =
  "A short sentence with what the chart shows, such as \"{top} sold most: {top value}\". Never write a number yourself: put a place for it and the chart counts it. Places: {top}, {top value}, {low}, {low value}, {first}, {first value}, {last}, {last value}, {total}, {average}, {change} (first to last, in percent), {share} (of what stands out), {top 3 share}.";

const IN_TIME = /^(?:(?:19|20)\d\d|q[1-4]\b.*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|mrt|mei|okt)[a-z]*\b.*|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*|(?:week|day|month|year)\s*\d+|\d{1,4}[-/.]\d{1,2}(?:[-/.]\d{1,4})?|\d{1,2}:\d\d)$/i;
/** The kind that suits the numbers, for a chart that was added without choosing one. */
export function suggestKind(data: ChartData): ChartKind {
  const n = data.categories.length;
  if (n === 1 && data.series.length === 1) return "number";
  const time = n > 0 && data.categories.filter((c) => IN_TIME.test(c.trim())).length >= n * 0.8;
  if (time) return n > 8 ? "line" : "bar";
  return data.series.length === 1 && (n > 12 || data.categories.reduce((sum, c) => sum + c.length, 0) / (n || 1) > 12) ? "sideways" : "bar";
}
/** Which settings do something for a kind. */
export const lookFor = (kind: ChartKind): (keyof ChartLook)[] =>
  kind === "number" ? ["show"]
  : kind === "scatter" ? ["highlight"]
  : kind === "pie" || kind === "ring" ? ["highlight", "sorted"]
  : kind === "line" || kind === "area" ? ["highlight", "average", "target", "labels"]
  : ["highlight", "average", "target", "labels", "sorted"];
