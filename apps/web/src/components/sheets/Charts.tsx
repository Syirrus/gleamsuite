"use client";
import * as React from "react";
import { Trash2 } from "lucide-react";
import { chartSource, type ChartDef } from "@gleamsuite/core";
import { colToName, quoteSheetName, rangeToA1 } from "@gleamsuite/core/formula";
import { IconButton } from "@gleamsuite/ui";
import type { Box, SheetStore, Within } from "@gleamsuite/core/sheets";
import { useFloating, useTopic } from "./store";

const MAX_SERIES = 8;
const MAX_POINTS = 200;
const HEADER_H = 34;

const seriesColor = (i: number) => `var(--gs-series-${(i % MAX_SERIES) + 1})`;
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 2 });
const plain = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

interface ChartData {
  categories: string[];
  series: { name: string; values: (number | null)[] }[];
}

/** First row = series names, first column = category labels, everything else = numbers. */
function readChartData(store: SheetStore, def: ChartDef): ChartData {
  const { r1, c1 } = def.range;
  const from = chartSource(def);
  const r2 = Math.min(def.range.r2, r1 + MAX_POINTS);
  const text = (r: number, c: number) => store.display(r, c, from).text;
  const num = (r: number, c: number) => {
    const v = store.getValue(r, c, from);
    return typeof v === "number" ? v : null;
  };
  const single = def.range.c1 === def.range.c2;
  const firstSeries = single ? c1 : c1 + 1;
  const lastSeries = Math.min(def.range.c2, firstSeries + MAX_SERIES - 1);

  const categories: string[] = [];
  const series: ChartData["series"] = [];
  for (let c = firstSeries; c <= lastSeries; c++) series.push({ name: text(r1, c) || colToName(c), values: [] });
  for (let r = r1 + 1; r <= r2; r++) {
    categories.push(single ? String(r - r1) : text(r, c1) || String(r - r1));
    series.forEach((s, i) => s.values.push(num(r, firstSeries + i)));
  }
  // Drop empty rows at the end, which whole-column selections bring along.
  let end = categories.length;
  while (end > 0 && series.every((s) => s.values[end - 1] === null)) end--;
  categories.length = end;
  series.forEach((s) => (s.values.length = end));
  return { categories, series: series.filter((s) => s.values.some((v) => v !== null)) };
}

function niceTicks(min: number, max: number, target: number): number[] {
  if (min === max) {
    if (min === 0) max = 1;
    else if (min > 0) min = 0;
    else max = 0;
  }
  const rough = (max - min) / Math.max(1, target);
  const pow = 10 ** Math.floor(Math.log10(rough));
  const unit = rough / pow;
  const step = (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * pow;
  const first = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let v = first; v < max + step * 0.999; v += step) ticks.push(Number(v.toPrecision(12)));
  return ticks;
}

/** A bar with its far end rounded and its base flat on the baseline. */
function barPath(x: number, base: number, end: number, w: number): string {
  const r = Math.min(4, w / 2, Math.abs(end - base));
  const dir = end < base ? 1 : -1;
  return `M${x},${base}V${end + dir * r}Q${x},${end} ${x + r},${end}H${x + w - r}Q${x + w},${end} ${x + w},${end + dir * r}V${base}Z`;
}

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul className="flex max-h-10 shrink-0 flex-wrap gap-x-3 gap-y-0.5 overflow-hidden px-1 text-[11px] leading-5 text-muted">
      {items.map((item, i) => (
        <li key={i} className="flex min-w-0 items-center gap-1.5">
          <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: item.color }} />
          <span className="truncate">{item.label}</span>
        </li>
      ))}
    </ul>
  );
}

function CartesianChart({ data, type, width, height }: { data: ChartData; type: "bar" | "line"; width: number; height: number }) {
  const n = data.categories.length;
  const values = data.series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (type === "bar" || (lo >= 0 && lo < hi * 0.5)) lo = Math.min(0, lo);
  if (type === "bar") hi = Math.max(0, hi);
  const mt = 8;
  const mb = 22;
  const plotH = Math.max(10, height - mt - mb);
  const ticks = niceTicks(lo, hi, Math.max(2, Math.floor(plotH / 36)));
  const t0 = ticks[0]!;
  const t1 = ticks[ticks.length - 1]!;
  const labels = ticks.map((t) => compact.format(t));
  const ml = 10 + Math.max(...labels.map((l) => l.length)) * 6.2;
  const plotW = Math.max(10, width - ml - 10);
  const band = plotW / n;
  const y = (v: number) => mt + plotH - ((v - t0) / (t1 - t0)) * plotH;
  const base = y(Math.max(t0, Math.min(t1, 0)));
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotW / 58))));
  const count = data.series.length;
  const gap = 2;
  const barW = Math.max(1, Math.min(32, (band * 0.76 - gap * (count - 1)) / count));
  const groupW = barW * count + gap * (count - 1);
  const tip = (name: string, i: number, v: number) => `${name} · ${data.categories[i]}: ${plain.format(v)}`;

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block text-muted" role="img" aria-label={`${type} chart`}>
      {ticks.map((t, i) => (
        <g key={t}>
          <line x1={ml} x2={ml + plotW} y1={y(t)} y2={y(t)} stroke="currentColor" strokeOpacity={t === 0 ? 0.5 : 0.16} />
          <text x={ml - 6} y={y(t) + 3.5} textAnchor="end" fontSize={10.5} fill="currentColor">
            {labels[i]}
          </text>
        </g>
      ))}
      {data.categories.map((label, i) =>
        i % every === 0 ? (
          <text key={i} x={ml + band * (i + 0.5)} y={height - 7} textAnchor="middle" fontSize={10.5} fill="currentColor">
            {clip(label, 11)}
          </text>
        ) : null,
      )}
      {type === "bar"
        ? data.series.map((s, si) =>
            s.values.map((v, i) =>
              v === null ? null : (
                <path key={`${si}-${i}`} d={barPath(ml + band * i + (band - groupW) / 2 + si * (barW + gap), base, y(v), barW)} fill={seriesColor(si)}>
                  <title>{tip(s.name, i, v)}</title>
                </path>
              ),
            ),
          )
        : data.series.map((s, si) => {
            let d = "";
            let pen = false;
            s.values.forEach((v, i) => {
              if (v === null) {
                pen = false;
                return;
              }
              d += `${pen ? "L" : "M"}${ml + band * (i + 0.5)},${y(v)}`;
              pen = true;
            });
            return (
              <g key={si}>
                <path d={d} fill="none" stroke={seriesColor(si)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                {s.values.map((v, i) =>
                  v === null ? null : (
                    <g key={i}>
                      {n <= 40 && <circle cx={ml + band * (i + 0.5)} cy={y(v)} r={4} fill={seriesColor(si)} stroke="var(--surface)" strokeWidth={2} />}
                      <circle cx={ml + band * (i + 0.5)} cy={y(v)} r={Math.max(4, Math.min(10, band / 2))} fill="transparent">
                        <title>{tip(s.name, i, v)}</title>
                      </circle>
                    </g>
                  ),
                )}
              </g>
            );
          })}
    </svg>
  );
}

interface Slice {
  label: string;
  value: number;
}

function pieSlices(data: ChartData): Slice[] {
  const s = data.series[0]!;
  const slices: Slice[] = [];
  s.values.forEach((v, i) => {
    if (v !== null && v > 0) slices.push({ label: data.categories[i]!, value: v });
  });
  if (slices.length <= MAX_SERIES) return slices;
  // More slices than colors: the smallest ones fold into "Other".
  const sorted = [...slices].sort((a, b) => b.value - a.value);
  const keep = new Set(sorted.slice(0, MAX_SERIES - 1));
  const rest = slices.filter((x) => !keep.has(x)).reduce((sum, x) => sum + x.value, 0);
  return [...slices.filter((x) => keep.has(x)), { label: "Other", value: rest }];
}

function PieChart({ slices, width, height }: { slices: Slice[]; width: number; height: number }) {
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  const cx = width / 2;
  const cy = height / 2;
  const r = Math.max(10, Math.min(width, height) / 2 - 6);
  let angle = -Math.PI / 2;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block" role="img" aria-label="pie chart">
      {slices.map((s, i) => {
        const share = s.value / total;
        const title = <title>{`${s.label}: ${plain.format(s.value)} (${plain.format(share * 100)}%)`}</title>;
        if (share > 0.9999) {
          return (
            <circle key={i} cx={cx} cy={cy} r={r} fill={seriesColor(i)}>
              {title}
            </circle>
          );
        }
        const a0 = angle;
        const a1 = (angle += share * Math.PI * 2);
        const d = `M${cx},${cy}L${cx + r * Math.cos(a0)},${cy + r * Math.sin(a0)}A${r},${r} 0 ${share > 0.5 ? 1 : 0} 1 ${cx + r * Math.cos(a1)},${cy + r * Math.sin(a1)}Z`;
        return (
          <path key={i} d={d} fill={seriesColor(i)} stroke="var(--surface)" strokeWidth={2} strokeLinejoin="round">
            {title}
          </path>
        );
      })}
    </svg>
  );
}

function ChartView({ data, type, width, height }: { data: ChartData; type: ChartDef["type"]; width: number; height: number }) {
  const slices = type === "pie" && data.series.length ? pieSlices(data) : [];
  if (!data.series.length || !data.categories.length || (type === "pie" && !slices.length)) {
    return (
      <p className="flex h-full items-center justify-center px-4 text-center text-xs text-muted">
        No numbers to plot. Pick a range with a header row, labels in the first column and numbers in the others.
      </p>
    );
  }
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  const legend =
    type === "pie"
      ? slices.map((s, i) => ({ label: `${s.label} (${plain.format((s.value / total) * 100)}%)`, color: seriesColor(i) }))
      : data.series.length > 1
        ? data.series.map((s, i) => ({ label: s.name, color: seriesColor(i) }))
        : [];
  const legendH = legend.length ? (legend.length > 4 ? 40 : 20) : 0;
  const plotH = Math.max(40, height - legendH);
  return (
    <div className="flex h-full flex-col">
      {legend.length > 0 && <Legend items={legend} />}
      {type === "pie" ? (
        <PieChart slices={slices} width={width} height={plotH} />
      ) : (
        <CartesianChart data={data} type={type} width={width} height={plotH} />
      )}
    </div>
  );
}

function ChartCard({ store, def, within }: { store: SheetStore; def: ChartDef; within?: Within }) {
  const drag = useFloating(store, def.id);
  const [title, setTitle] = React.useState(def.title);
  React.useEffect(() => setTitle(def.title), [def.title]);
  const top = store.lines.place(def.y);
  const box = drag ?? { x: def.x, y: top, w: def.w, h: def.h };
  if (within && (box.x >= within.w || box.y >= within.h)) return null;
  const data = readChartData(store, def);
  const fallbackTitle = `${def.type[0]!.toUpperCase()}${def.type.slice(1)} chart of ${def.dataSheetId ? `${quoteSheetName(store.sheetName(def.dataSheetId))}!` : ""}${rangeToA1(def.range)}`;

  const begin = (e: React.MouseEvent, mode: "move" | "resize") => {
    if (store.readOnly || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX;
    const sy = e.clientY;
    const start: Box = { x: def.x, y: top, w: def.w, h: def.h };
    let next = start;
    const move = (ev: MouseEvent) => {
      const dx = (ev.clientX - sx) / store.zoom;
      const dy = (ev.clientY - sy) / store.zoom;
      next =
        mode === "move"
          ? { ...start, x: Math.max(0, start.x + dx), y: Math.max(0, start.y + dy) }
          : { ...start, w: Math.max(240, start.w + dx), h: Math.max(180, start.h + dy) };
      store.setFloating({ id: def.id, box: next });
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      store.setFloating(null);
      if (next !== start) store.updateChart(def.id, { ...next, y: mode === "move" ? store.lines.store(next.y) : def.y });
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  return (
    <figure
      data-nogrid
      aria-label={def.title || fallbackTitle}
      className="absolute z-[5] m-0 flex cursor-default flex-col rounded-lg border border-border bg-surface shadow-lg"
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
    >
      <figcaption
        className={`flex shrink-0 items-center gap-1 border-b border-border pl-2 pr-1 ${store.readOnly ? "" : "cursor-move"}`}
        style={{ height: HEADER_H }}
        onMouseDown={(e) => begin(e, "move")}
      >
        {store.readOnly ? (
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{def.title || fallbackTitle}</span>
        ) : (
          <>
            <input
              aria-label="Chart title"
              value={title}
              placeholder={fallbackTitle}
              onChange={(e) => setTitle(e.target.value)}
              onMouseDown={(e) => e.stopPropagation()}
              onBlur={() => {
                if (title !== def.title) store.updateChart(def.id, { title: title.trim() });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
              }}
              className="min-w-0 flex-1 truncate rounded border border-transparent bg-transparent px-1 py-0.5 text-sm font-medium placeholder:text-muted hover:border-border focus:border-accent focus:outline-none"
            />
            <select
              aria-label="Chart type"
              value={def.type}
              onMouseDown={(e) => e.stopPropagation()}
              onChange={(e) => store.updateChart(def.id, { type: e.target.value as ChartDef["type"] })}
              className="h-6 rounded border border-border bg-surface px-1 text-xs"
            >
              <option value="bar">Bar</option>
              <option value="line">Line</option>
              <option value="pie">Pie</option>
            </select>
            <IconButton label="Delete chart" className="h-6 w-6" onMouseDown={(e) => e.stopPropagation()} onClick={() => store.removeChart(def.id)}>
              <Trash2 size={14} />
            </IconButton>
          </>
        )}
      </figcaption>
      <div className="min-h-0 flex-1 p-2">
        <ChartView data={data} type={def.type} width={Math.max(60, box.w - 18)} height={Math.max(60, box.h - HEADER_H - 18)} />
      </div>
      {!store.readOnly && (
        <span
          aria-hidden
          title="Drag to resize"
          className="absolute bottom-0 right-0 h-3.5 w-3.5 cursor-nwse-resize rounded-br-lg border-b-2 border-r-2 border-muted/60"
          onMouseDown={(e) => begin(e, "resize")}
        />
      )}
    </figure>
  );
}

/**
 * Charts of the active sheet, floating over the cells and scrolling with them. A frozen pane draws those that reach
 * into it as well, so they are not cut off by it.
 */
/** What floats over the cells is a cell as well to a screen reader, which knows nothing else in a grid. */
export const InGrid = ({ children }: { children: React.ReactNode }) => (
  <div role="row" className="contents">
    <div role="gridcell" className="contents">
      {children}
    </div>
  </div>
);

export function ChartLayer({ store, within }: { store: SheetStore; within?: Within }) {
  useTopic(store, "charts");
  useTopic(store, "data");
  return (
    <>
      {store.sheetCharts.map((def) => (
        <InGrid key={def.id}>
          <ChartCard store={store} def={def} within={within} />
        </InGrid>
      ))}
    </>
  );
}
