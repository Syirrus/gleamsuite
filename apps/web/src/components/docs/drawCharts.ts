import { DOC_CHART_WORDS, chartInWords, docChartHeight, docChartTitle, drawChart, readDocChart, type ChartColors, type DocChart } from "@gleamsuite/core";
import { seriesColors } from "@gleamsuite/core/slides";
import { PAGE_COLORS } from "@/components/chart/ChartView";
import { holdChart, paintChart } from "@/components/chart/paint";

export const DOC_CHART_SCALE = DOC_CHART_WORDS / 11;
export const docChartColors = (chart: DocChart, dark: boolean): ChartColors => (chart.color ? { ...PAGE_COLORS, series: seriesColors(chart.color, dark) } : PAGE_COLORS);

/**
 * Draws the charts of a document that is shown as plain HTML: in a card with proposed changes, a template or an earlier
 * version. They are as wide as the place they are in, and stand still unless they are to `grow`.
 */
export function drawChartsIn(root: ParentNode, grow = false): void {
  const dark = document.documentElement.classList.contains("dark");
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("div[data-chart]"))) {
    const chart = readDocChart(el.dataset.chart);
    if (!chart) continue;
    const w = Math.round(6.4 * (Number(el.dataset.width) || 100));
    const h = docChartHeight(w, el.dataset.height);
    const title = docChartTitle(chart);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", chartInWords(chart.data, chart.kind, title));
    const { parts } = drawChart(chart.data, chart.kind, chart, { w, h, colors: docChartColors(chart, dark), scale: DOC_CHART_SCALE });
    if (grow) holdChart(svg, parts);
    paintChart(svg, parts, grow ? { ms: 700, each: 60 } : {});
    const box = document.createElement("div");
    box.className = "gs-chart";
    box.append(svg);
    el.classList.add("doc-chart");
    el.replaceChildren(box);
    if (!title) continue;
    const head = document.createElement("p");
    head.className = "doc-chart-title";
    head.textContent = title;
    el.prepend(head);
  }
}
