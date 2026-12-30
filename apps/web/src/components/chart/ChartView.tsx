"use client";
import * as React from "react";
import {
  chartInWords, chartNumbers, drawChart, isEmptyChart, placeTotals, type ChartColors, type ChartData, type ChartKind, type ChartLook, type ChartPart,
} from "@gleamsuite/core";
import { holdChart, paintChart } from "./paint";
import "./chart.css";

/* How numbers are drawn as a chart: in a spreadsheet, on a slide, and under an answer. */

/** The colours of the page, which follow its theme. */
export const PAGE_COLORS: ChartColors = {
  ink: "var(--text)",
  muted: "var(--muted)",
  line: "var(--gs-chart-line)",
  quiet: "var(--gs-chart-quiet)",
  ground: "var(--surface)",
  series: Array.from({ length: 8 }, (_, i) => `var(--gs-series-${i + 1})`),
};

interface Tip {
  x: number;
  y: number;
  name: string;
  values: { label: string; said: string; color?: string }[];
}

export interface ChartViewProps {
  data: ChartData;
  type: ChartKind;
  look?: ChartLook;
  /** Said to screen readers. */
  title?: string;
  width: number;
  height: number;
  colors?: ChartColors;
  scale?: number;
  /** How many of its steps are shown. */
  step?: number;
  /** Whether it grows when it first appears. Later changes of its numbers always move, those of its size never. */
  grow?: boolean;
  /** Waits to grow until this is no longer said. */
  hold?: boolean;
  /** Comes out of another chart, which was drawn just before in the same place. */
  from?: ChartPart[];
  /** How long it waits before it grows, in milliseconds. */
  wait?: number;
  /** Never moves: in a small picture of a page, and on paper. */
  still?: boolean;
  /** Whether pointing at it shows the values. */
  tips?: boolean;
  empty?: React.ReactNode;
}

const NO_LOOK: ChartLook = {};

export function ChartView({ data, type, look = NO_LOOK, title = "", width, height, colors = PAGE_COLORS, scale = 1, step, grow = false, hold = false, from, wait = 0, still = false, tips = true, empty }: ChartViewProps) {
  const svg = React.useRef<SVGSVGElement>(null);
  const [tip, setTip] = React.useState<Tip | null>(null);
  // The data is read anew at every change in the file; only different numbers are a different chart.
  const key = JSON.stringify([data, type, look, colors, step]);
  const drawing = React.useMemo(() => drawChart(data, type, look, { w: width, h: height, colors, scale, step }), [key, width, height, scale]);
  const before = React.useRef<string | null>(null);
  const painted = React.useRef<typeof drawing | null>(null);
  const none = isEmptyChart(data, type);

  React.useLayoutEffect(() => {
    if (!svg.current) return;
    if (hold) return holdChart(svg.current, drawing.parts);
    const first = before.current === null;
    // The same drawing again would put what is on its way at its end.
    if (!first && painted.current === drawing) return;
    painted.current = drawing;
    const moves = !still && (first ? grow || !!from : before.current !== key);
    before.current = key;
    if (first && from && moves) paintChart(svg.current, from);
    paintChart(svg.current, drawing.parts, moves ? { ms: 700, each: first && !from ? 60 : 12, wait: first ? wait : 0 } : {});
  }, [drawing, key, grow, hold, from, wait, still]);
  React.useEffect(() => {
    if (none) before.current = null;
  }, [none]);

  if (none) {
    return (
      <p className="flex h-full items-center justify-center px-4 text-center text-xs text-muted">
        {empty ?? (type === "scatter" ? "No points to plot. This kind needs numbers in the first column too." : "No numbers to plot. Pick a range with a header row, labels in the first column and numbers in the others.")}
      </p>
    );
  }

  const point = (e: React.PointerEvent) => {
    const box = svg.current!.getBoundingClientRect();
    // The page can be zoomed: a pixel here is not one of the drawing.
    const x = ((e.clientX - box.left) / box.width) * width;
    const y = ((e.clientY - box.top) / box.height) * height;
    const numbers = chartNumbers(data.unit);
    let at = -1;
    if (drawing.along) {
      let near = Infinity;
      drawing.spots.forEach((s, i) => {
        if (!s) return;
        const far = drawing.along === "x" ? Math.abs(s.x - x) : drawing.along === "y" ? Math.abs(s.y - y) : Math.hypot(s.x - x, s.y - y);
        if (far < near) [near, at] = [far, i];
      });
      if (drawing.along === "both" && near > 28 * scale) at = -1;
    } else at = Number(/^s(\d+)$/.exec((e.target as SVGElement).dataset?.k ?? "")?.[1] ?? -1);
    if (at < 0) return setTip(null);
    const many = data.series.length > 1;
    const total = placeTotals(data, "pie").reduce<number>((n, v) => n + Math.max(0, v ?? 0), 0);
    const values =
      type === "pie" || type === "ring"
        ? [{ label: "", said: `${numbers.full(data.series[0]!.values[at]!)} (${Math.round((data.series[0]!.values[at]! / total) * 100)}%)` }]
        : data.series.flatMap((s, i) => {
            const v = s.values[at];
            return v === null || v === undefined ? [] : [{ label: many ? s.name : "", said: numbers.full(v), color: many ? colors.series[i % colors.series.length] : undefined }];
          });
    const spot = drawing.spots[at];
    setTip({ x: drawing.along === "x" ? spot!.x : x, y: drawing.along === "x" ? Math.min(y, spot!.y) : y, name: data.categories[at]!, values });
  };

  const wide = Math.min(220, width);
  return (
    <div className="gs-chart relative" style={{ width, height }}>
      <svg
        ref={svg}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="block overflow-visible"
        role="img"
        aria-label={chartInWords(data, type, title)}
        onPointerMove={tips ? point : undefined}
        onPointerLeave={tips ? () => setTip(null) : undefined}
      />
      {tip && (
        <div
          aria-hidden
          className="pointer-events-none absolute z-10 rounded-md border border-border bg-surface px-2 py-1 text-xs text-text shadow-md"
          style={{ maxWidth: wide, left: Math.max(0, Math.min(tip.x, width - 40)), top: tip.y, transform: `translate(${tip.x > width / 2 ? "calc(-100% - 10px)" : "10px"}, ${tip.y > height / 2 ? "-100%" : "0"})` }}
        >
          <div className="truncate font-medium">{tip.name}</div>
          {tip.values.map((v, i) => (
            <div key={i} className="flex items-center gap-1.5 whitespace-nowrap text-muted">
              {v.color && <span className="h-2 w-2 shrink-0 rounded-[2px]" style={{ background: v.color }} />}
              {v.label && <span className="truncate">{v.label}</span>}
              <span className="ml-auto pl-2 text-text">{v.said}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
