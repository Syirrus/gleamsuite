"use client";
import * as React from "react";
import type { ChartDef } from "@gleamsuite/core";
import "./chart.css";

/* How numbers are drawn as a chart: in a spreadsheet, and under an answer. */

export const MAX_SERIES = 8;
const seriesColor = (i: number) => `var(--gs-series-${(i % MAX_SERIES) + 1})`;
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 2 });
const plain = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export interface ChartData {
  categories: string[];
  series: { name: string; values: (number | null)[] }[];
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
          // The last one ends at the edge instead of running over it.
          <text key={i} x={Math.min(ml + band * (i + 0.5), width - Math.min(11, label.length) * 2.8)} y={height - 7} textAnchor="middle" fontSize={10.5} fill="currentColor">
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

export function ChartView({ data, type, width, height }: { data: ChartData; type: ChartDef["type"]; width: number; height: number }) {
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
