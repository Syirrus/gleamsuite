import { CHART_SERIES, DOC_CHART_WORDS, docChartHeight, docChartTitle, escapeXml, officeLoses, type DocChart, type MasterSlide, type SlideElement } from "../index";
import { slideOfficeChart, type SlideOfficeChart } from "../slides/office";
import type { ChartAttrs, PictureAlign } from "./schema";

/* A chart of a document for Word: a real one, with its numbers in a small workbook. It is made as one on a white slide. */

const PAPER: MasterSlide = { background: "#ffffff", titleColor: "#1a1a1a", bodyColor: "#3d3d3d", accent: CHART_SERIES.light[0]!, titleFont: "", bodyFont: "Arial, sans-serif", footer: "", showSlideNumber: false };

export interface WordChart extends SlideOfficeChart {
  /** Its size in pixels. */
  w: number;
  h: number;
}
/** `room` is the width of the text it stands in, in pixels. */
export function wordChart(chart: DocChart, { width, height }: Pick<ChartAttrs, "width" | "height">, room: number, font: string): WordChart {
  const w = Math.round((room * (width ?? 100)) / 100);
  const h = docChartHeight(w, height) + (docChartTitle(chart) ? 28 : 0);
  const { color, ...rest } = chart;
  const el: SlideElement & { chart: DocChart } = { id: "chart", type: "chart", x: 0, y: 0, w, h, z: 0, fontSize: DOC_CHART_WORDS, chart: rest, ...(color ? { color } : {}) };
  return { ...slideOfficeChart(el, undefined, PAPER, font), w, h };
}

/** What charts lose in a Word file, in words, each once. */
export const wordChartLoses = (charts: DocChart[]): string[] => [...new Set(charts.flatMap((c) => officeLoses(c.kind, c, true)))];

const EMU = 9525;
/** The place of a chart in the text of a Word file: in a line of its own, or at an edge with the text beside it. */
export function chartDrawingXml({ w, h, words }: Pick<WordChart, "w" | "h" | "words">, align: PictureAlign | null, id: number, rel: string): string {
  const size = `cx="${Math.round(w * EMU)}" cy="${Math.round(h * EMU)}"`;
  const inner =
    `<wp:docPr id="${id}" name="Chart ${id}" descr="${escapeXml(words)}"/><wp:cNvGraphicFramePr/>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">` +
    `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${rel}"/></a:graphicData></a:graphic>`;
  const ns = `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"`;
  if (align !== "left" && align !== "right") return `<w:drawing><wp:inline ${ns} distT="0" distB="0" distL="0" distR="0"><wp:extent ${size}/><wp:effectExtent l="0" t="0" r="0" b="0"/>${inner}</wp:inline></w:drawing>`;
  const [l, r] = align === "left" ? [0, 190500] : [190500, 0];
  return (
    `<w:drawing><wp:anchor ${ns} distT="0" distB="114300" distL="${l}" distR="${r}" simplePos="0" relativeHeight="${251658240 + id}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="0">` +
    `<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:align>${align}</wp:align></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>` +
    `<wp:extent ${size}/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapSquare wrapText="bothSides"/>${inner}</wp:anchor></w:drawing>`
  );
}
