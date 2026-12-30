import {
  CHART_SERIES, MAX_POINTS, MAX_SERIES, chartNumbers, chartSteps, chartTitle, drawChart, unitOf, type ChartColors, type ChartData, type ChartDrawing, type ChartSource, type MasterSlide, type SlideChart, type SlideElement,
} from "../index";
import { commaNumberToPlain, parseNumeric } from "../formula";
import type { NumbersAsk } from "../sheets/numbers";
import { clamp, isNoColor, mixColors, readableOn, toHex6 } from "./model";
import { textBoxHeight } from "./text-layout";

/* A chart on a slide: where its title and its plot go, in which colours, and how it comes in when presenting. */

/* --------------------------------- colours --------------------------------- */

type Rgb = [number, number, number];
const linear = (color: string): Rgb => {
  const hex = toHex6(color, "#888888");
  return [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
};
/** How the two common kinds of colour blindness see a colour (Machado et al. 2009). */
const SEEN: Rgb[][] = [
  [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
];
const lab = ([r, g, b]: Rgb): Rgb => {
  const l = Math.cbrt(Math.max(0, 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b));
  const m = Math.cbrt(Math.max(0, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b));
  const s = Math.cbrt(Math.max(0, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b));
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
/** How far apart two colours are for whoever tells them apart worst. */
const apart = (a: string, b: string): number => {
  const [p, q] = [linear(a), linear(b)];
  return Math.min(...SEEN.map((see) => {
    const [x, y] = [p, q].map((c) => lab(see.map((row) => row[0] * c[0] + row[1] * c[1] + row[2] * c[2]) as Rgb)) as [Rgb, Rgb];
    return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
  }));
};
const luminance = (color: string): number => {
  const [r, g, b] = linear(color);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string): number => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

const kept = new Map<string, string[]>();
/** The colours of the series: that of the theme first, then the ones that can be told from it. */
function seriesColors(main: string, dark: boolean): string[] {
  const key = `${main}${String(dark)}`;
  const known = kept.get(key);
  if (known) return known;
  const all = dark ? CHART_SERIES.dark : CHART_SERIES.light;
  const near = all.reduce((a, b) => (apart(b, main) < apart(a, main) ? b : a));
  const rest = all.filter((c) => c !== near);
  // The order of the others keeps neighbours apart, so it is only begun at another place.
  const turned = rest.map((_, i) => [...rest.slice(i), ...rest.slice(0, i)]);
  const worst = (list: string[]) => Math.min(apart(main, list[0]!), ...list.slice(1).map((c, i) => apart(c, list[i]!)));
  // Far enough apart for everybody first, and then the second colour as far from the first as can be: most charts need no more.
  const good = (list: string[]) => Math.min(worst(list), 0.1) * 10 + apart(main, list[0]!);
  const series = [main, ...turned.reduce((a, b) => (good(b) > good(a) + 1e-6 ? b : a))];
  if (kept.size > 200) kept.clear();
  kept.set(key, series);
  return series;
}

/** What a chart lies on: a colour of its own, or the slide. */
const groundOf = (el: SlideElement, background: string | undefined, master: MasterSlide) => toHex6(isNoColor(el.fill) ? background || master.background : el.fill, "#ffffff");

export function slideChartColors(el: SlideElement, background: string | undefined, master: MasterSlide): ChartColors {
  const ground = groundOf(el, background, master);
  // The colours of the theme's text may not be readable on a slide or a card with a colour of its own.
  const text = (color: string) => (contrast(color, ground) >= 3 ? toHex6(color) : readableOn(ground));
  const body = text(master.bodyColor);
  return {
    ink: text(master.titleColor), muted: mixColors(body, ground, 0.74), line: mixColors(body, ground, 0.16), quiet: mixColors(body, ground, 0.32), ground,
    series: seriesColors(toHex6(el.color ?? master.accent, "#2b6cb0"), luminance(ground) < 0.25),
  };
}

/* ---------------------------------- places ---------------------------------- */

export interface SlideChartFrame {
  colors: ChartColors;
  /** How large its words are, for `drawChart`. */
  scale: number;
  font: string;
  /** The title as a text box, counted from the corner of the chart; null without one. */
  title: SlideElement | null;
  /** Where the chart itself is drawn, counted from the corner of the element. */
  plot: { x: number; y: number; w: number; h: number };
}

/** Words on a slide are read from afar, so they grow with the chart; `fontSize` sets them by hand. */
const scaleOf = (el: SlideElement) => (el.fontSize ? clamp(el.fontSize, 8, 40) / 11 : clamp(Math.sqrt(el.w * el.h) / 300, 0.8, 1.7));

export function slideChartFrame(el: SlideElement & { chart: SlideChart }, background: string | undefined, master: MasterSlide): SlideChartFrame {
  const { chart } = el;
  const colors = slideChartColors(el, background, master);
  const scale = scaleOf(el);
  const font = el.font ?? master.bodyFont;
  const pad = isNoColor(el.fill) ? 0 : Math.round(8 * scale);
  const said = chartTitle(chart.title, chart.data, chart.kind, chart, chartNumbers(chart.data.unit)).trim();
  let title: SlideElement | null = null;
  if (said) {
    title = { id: `${el.id}-title`, type: "text", x: pad, y: pad, w: Math.max(20, el.w - 2 * pad), h: 0, z: 0, text: said, fontSize: Math.round(14.5 * scale), bold: true, color: colors.ink, font, ...(el.align ? { align: el.align } : {}) };
    const tall = () => textBoxHeight(title!, master);
    // Two lines at the most: the chart is what counts.
    while (title.fontSize! > 11 && tall() > title.fontSize! * 1.25 * 2 + 14) title.fontSize!--;
    title.h = Math.min(tall(), Math.round(el.h * 0.45));
  }
  const y = pad + (title ? title.h + Math.round(2 * scale) : Math.round(4 * scale));
  return { colors, scale, font, title, plot: { x: pad + 8, y, w: Math.max(20, el.w - 2 * pad - 16), h: Math.max(20, el.h - y - pad - Math.round(4 * scale)) } };
}

export const drawSlideChart = (chart: SlideChart, { plot, colors, scale }: SlideChartFrame, step?: number): ChartDrawing =>
  drawChart(chart.data, chart.kind, chart, { w: plot.w, h: plot.h, colors, scale, step });

/* -------------------------------- presenting -------------------------------- */

export const isChart = (el: SlideElement): el is SlideElement & { chart: SlideChart } => el.type === "chart" && !!el.chart;

/** How many taps a slide takes before the next one comes: one for each further step of its charts, one chart after another. */
export const slideSteps = (elements: SlideElement[]): number => elements.reduce((n, el) => n + chartTaps(el), 0);
const chartTaps = (el: SlideElement): number => (isChart(el) && el.chart.play === "steps" ? chartSteps(el.chart.data, el.chart.kind, el.chart).length - 1 : 0);
/** What of a chart is shown after so many taps on its slide; undefined for all of it. */
export function stepOf(elements: SlideElement[], el: SlideElement, taps: number): number | undefined {
  const own = chartTaps(el);
  if (!own) return undefined;
  let before = 0;
  for (const e of elements) {
    if (e.id === el.id) break;
    before += chartTaps(e);
  }
  return 1 + clamp(taps - before, 0, own);
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Whether a chart goes on in another: the same numbers or the same things, shown in another way. */
export function goesOn(a: SlideChart, b: SlideChart): boolean {
  if (a.source && b.source && a.source.fileId === b.source.fileId && a.source.sheet === b.source.sheet && a.source.range === b.source.range) return true;
  const shared = a.data.categories.filter((c) => b.data.categories.some((d) => same(c, d))).length;
  return shared >= 2 && shared * 2 >= Math.min(a.data.categories.length, b.data.categories.length);
}
/** For each chart of a slide, the one of the slide before that it comes out of. */
export function chartsBefore(before: SlideElement[], now: SlideElement[]): Map<string, SlideElement & { chart: SlideChart }> {
  const free = before.filter(isChart);
  const out = new Map<string, SlideElement & { chart: SlideChart }>();
  for (const el of now.filter(isChart)) {
    const at = free.findIndex((e) => goesOn(e.chart, el.chart));
    if (at >= 0) out.set(el.id, free.splice(at, 1)[0]!);
  }
  return out;
}

/** The address its numbers are read at. */
export const numbersPath = (fileId: string, ask: NumbersAsk): string => {
  const said = Object.entries(ask).flatMap(([k, v]) => (v ? [`${k}=${v === true ? "1" : encodeURIComponent(v)}`] : []));
  return `/files/${encodeURIComponent(fileId)}/numbers${said.length ? `?${said.join("&")}` : ""}`;
};
/** Asks for the same numbers again, as they are now. */
export const askAgain = ({ sheet, range, whole, chart }: ChartSource): NumbersAsk => ({ sheet, range, ...(whole ? { whole } : {}), ...(chart ? { chart } : {}) });

/* --------------------------------- its numbers --------------------------------- */

/** The numbers as rows: the names of the series on top, the labels on the left. */
export function chartRows({ data }: Pick<SlideChart, "data">): string[][] {
  const numbers = chartNumbers(data.unit);
  return [
    [data.xName ?? "", ...data.series.map((s) => s.name)],
    ...data.categories.map((c, i) => [c, ...data.series.map((s) => (s.values[i] === null || s.values[i] === undefined ? "" : numbers.full(s.values[i]!)))]),
  ];
}

/** Reads rows as the numbers of a chart. Throws what is wrong in words that a person and the model can use. */
export function chartOfRows(given: string[][]): ChartData {
  const rows = given.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
  const cols = Math.max(0, ...rows.map((r) => r.length));
  if (rows.length < 2 || cols < 2) throw new Error("A chart needs a heading row, and rows with a label first and numbers after it.");
  if (rows.length - 1 > MAX_POINTS) throw new Error(`A chart has at most ${MAX_POINTS} rows.`);
  if (cols - 1 > MAX_SERIES) throw new Error(`A chart has at most ${MAX_SERIES} columns of numbers.`);
  const body = rows.slice(1);
  let unit: ChartData["unit"];
  const read = (text: string, r: number, c: number): number | null => {
    if (!text || /^(?:-|–|—|n\/a|null)$/i.test(text)) return null;
    const v = numberIn(text.replace(/−/g, "-"));
    if (v === null) throw new Error(`Row ${r + 1}, column ${c + 1} says “${text.slice(0, 40)}”, which is not a number.`);
    if (!unit && v !== 0 && c === 1) unit = unitOf(text, v);
    return v;
  };
  const series = Array.from({ length: cols - 1 }, (_, i) => ({ name: rows[0]![i + 1] || `Series ${i + 1}`, values: body.map((row, r) => read(row[i + 1] ?? "", r + 1, i + 1)) }));
  const xs = body.map((r) => (r[0] ? parseNumeric(r[0]) : null));
  const known = series.filter((s) => s.values.some((v) => v !== null));
  if (!known.length) throw new Error("There are no numbers in these rows.");
  return {
    categories: body.map((r, i) => r[0] || String(i + 1)), series: known,
    ...(xs.some((x) => x !== null) ? { xs } : {}), ...(rows[0]![0] ? { xName: rows[0]![0] } : {}), ...(unit ? { unit } : {}),
  };
}
/** The number a text stands for, also "12,50" and "12 km". */
function numberIn(text: string): number | null {
  const own = parseNumeric(text) ?? parseNumeric(commaNumberToPlain(text) ?? "");
  if (own !== null) return own;
  const m = /^(-?)([^\d\s-]{0,4})\s*(-?\d[\d.,]*)\s*([^\d]{0,6})$/u.exec(text);
  return m ? parseNumeric(`${m[1]!}${m[3]!}`) : null;
}
