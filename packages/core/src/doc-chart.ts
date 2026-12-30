import { MAX_POINTS, MAX_SERIES, chartNumbers, chartTitle, isChartKind, lookOfChart, type ChartData, type ChartUnit } from "./chart";
import { markdownToHtml } from "./markdown";
import type { ChartSource, SlideChart } from "./schema";

/*
 * A chart in a document. It is one block that carries its own copy of the numbers, written down as text in one
 * attribute. That text can come from a page someone copied from, so it is checked piece by piece when it is read.
 */

/** As on a slide, without the way it comes in when presenting. */
export interface DocChart extends Omit<SlideChart, "play"> {
  /** Its main colour, when it is not the usual one. */
  color?: string;
}

/** The name of the block. */
export const DOC_CHART = "chart";
const HEX = /^#[0-9a-f]{6}$/i;
const LONGEST = 400_000;

type Loose = Record<string, unknown>;
const isObject = (v: unknown): v is Loose => !!v && typeof v === "object" && !Array.isArray(v);
const words = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const amount = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function unitFrom(v: unknown): ChartUnit | undefined {
  if (!isObject(v)) return undefined;
  const [before, after] = [words(v.before, 12), words(v.after, 12)];
  const unit: ChartUnit = {
    ...(before ? { before } : {}), ...(after ? { after } : {}), ...(v.percent === true ? { percent: true } : {}),
    ...(Number.isInteger(v.decimals) && (v.decimals as number) >= 0 && (v.decimals as number) <= 10 ? { decimals: v.decimals as number } : {}),
  };
  return Object.keys(unit).length ? unit : undefined;
}

function dataFrom(v: unknown): ChartData | null {
  if (!isObject(v) || !Array.isArray(v.categories) || !Array.isArray(v.series)) return null;
  const categories = v.categories.slice(0, MAX_POINTS).map((c) => words(c, 500));
  const line = (list: unknown) => categories.map((_, i) => amount(Array.isArray(list) ? list[i] : null));
  const series = v.series.filter(isObject).slice(0, MAX_SERIES).map((s) => ({ name: words(s.name, 500), values: line(s.values) }));
  if (!categories.length || !series.length) return null;
  const unit = unitFrom(v.unit);
  const xName = words(v.xName, 500);
  return { categories, series, ...(Array.isArray(v.xs) ? { xs: line(v.xs) } : {}), ...(xName ? { xName } : {}), ...(unit ? { unit } : {}) };
}

function sourceFrom(v: unknown): ChartSource | undefined {
  if (!isObject(v)) return undefined;
  const [fileId, sheet, range] = [words(v.fileId, 100), words(v.sheet, 200), words(v.range, 100)];
  if (!fileId || !range) return undefined;
  const chart = words(v.chart, 100);
  return { fileId, name: words(v.name, 300), sheet, tab: words(v.tab, 200), range, ...(v.whole === true ? { whole: true as const } : {}), ...(chart ? { chart } : {}), at: amount(v.at) ?? 0 };
}

function chartFrom(v: unknown): DocChart | null {
  if (!isObject(v) || !isChartKind(v.kind)) return null;
  const data = dataFrom(v.data);
  if (!data) return null;
  const source = sourceFrom(v.source);
  const highlight = words(v.highlight, 200);
  const look = lookOfChart({
    ...(highlight ? { highlight } : {}), ...(v.average === true ? { average: true } : {}), ...(amount(v.target) === null ? {} : { target: v.target as number }),
    ...(v.labels === "all" || v.labels === "none" ? { labels: v.labels } : {}), ...(v.sorted === true ? { sorted: true } : {}), ...(v.show === "total" || v.show === "average" ? { show: v.show } : {}),
  });
  return { kind: v.kind, title: words(v.title, 300), ...look, data, ...(source ? { source } : {}), ...(typeof v.color === "string" && HEX.test(v.color) ? { color: v.color.toLowerCase() } : {}) };
}

const known = new Map<string, DocChart | null>();
/** Reads the attribute of a chart; null when it holds none. The same text gives the same object, so it must not be changed. */
export function readDocChart(text: unknown): DocChart | null {
  if (typeof text !== "string" || !text || text.length > LONGEST) return null;
  const was = known.get(text);
  if (was !== undefined) return was;
  let chart: DocChart | null = null;
  try {
    chart = chartFrom(JSON.parse(text));
  } catch {
    /* no chart */
  }
  if (known.size >= 100) known.clear();
  known.set(text, chart);
  return chart;
}
/** The attribute for a chart. */
export const writeDocChart = (chart: DocChart): string => JSON.stringify(chartFrom(chart) ?? chart);

/** Its title with the numbers counted. */
export const docChartTitle = (chart: DocChart): string => chartTitle(chart.title, chart.data, chart.kind, chart, chartNumbers(chart.data.unit)).trim();

/** Its numbers as rows of text: the headings first, with the unit. */
export function chartRows({ data }: Pick<DocChart, "data">): string[][] {
  const numbers = chartNumbers(data.unit);
  return [
    [data.xName ?? "", ...data.series.map((s) => s.name)],
    ...data.categories.map((c, i) => [c, ...data.series.map((s) => (s.values[i] === null || s.values[i] === undefined ? "" : numbers.full(s.values[i]!)))]),
  ];
}

/* ----------------------------------- its size ----------------------------------- */

/** How large its words are, in pixels, on screen and in Word. */
export const DOC_CHART_WORDS = 12;
/** How tall a chart is, as a share of its width. */
export const CHART_HEIGHTS = { low: 34, normal: 48, tall: 66 } as const;
export type ChartHeight = keyof typeof CHART_HEIGHTS;
export const isChartHeight = (v: unknown): v is ChartHeight => typeof v === "string" && Object.hasOwn(CHART_HEIGHTS, v);
/** Narrower charts than this get relatively taller, so that there is still something to see. */
export const LEAST_CHART_HEIGHT = 190;
export const docChartHeight = (width: number, height: unknown): number => Math.round(Math.max(LEAST_CHART_HEIGHT, (width * CHART_HEIGHTS[isChartHeight(height) ? height : "normal"]) / 100));

/* ------------------------------ in a document made of Markdown ------------------------------ */

export interface PlacedChart {
  chart: DocChart;
  width?: number;
  height?: ChartHeight;
  align?: "left" | "center" | "right";
}
const escaped = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** The HTML that a chart is read from. */
export const docChartHtml = ({ chart, width, height, align }: PlacedChart): string =>
  `<div data-chart="${escaped(writeDocChart(chart))}"${width ? ` data-width="${width}"` : ""}${height && height !== "normal" ? ` data-height="${height}"` : ""}${align ? ` data-align="${align}"` : ""}></div>`;

/** Markdown as HTML, with charts where a line says {chart 1}, {chart 2} and so on. */
export function markdownWithCharts(markdown: string, charts: readonly PlacedChart[] = []): string {
  const html = markdownToHtml(markdown);
  return charts.length ? html.replace(/<p>\{chart (\d+)\}<\/p>/g, (all, n) => (charts[Number(n) - 1] ? docChartHtml(charts[Number(n) - 1]!) : all)) : html;
}
