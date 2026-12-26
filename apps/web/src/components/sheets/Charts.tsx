"use client";
import * as React from "react";
import { Trash2 } from "lucide-react";
import { chartSource, type ChartDef } from "@gleamsuite/core";
import { colToName, quoteSheetName, rangeToA1 } from "@gleamsuite/core/formula";
import { IconButton } from "@gleamsuite/ui";
import type { Box, SheetStore, Within } from "@gleamsuite/core/sheets";
import { ChartView, MAX_SERIES, type ChartData } from "./ChartView";
import { useFloating, useTopic } from "./store";

const MAX_POINTS = 200;
const HEADER_H = 34;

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
