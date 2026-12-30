"use client";
import * as React from "react";
import { SlidersHorizontal, Trash2 } from "lucide-react";
import { CHART_NAMES, chartTitle, lookOfChart, type ChartDef } from "@gleamsuite/core";
import { quoteSheetName, rangeToA1 } from "@gleamsuite/core/formula";
import { IconButton } from "@gleamsuite/ui";
import { chartDataOf, type Box, type SheetStore, type Within } from "@gleamsuite/core/sheets";
import { ChartOptions } from "@/components/chart/ChartOptions";
import { ChartView } from "@/components/chart/ChartView";
import { useFloating, useTopic } from "./store";

const HEADER_H = 34;

/** The chart that was just put in by hand: its options open with it. */
export const justAdded = new WeakMap<SheetStore, string>();
/** The charts that were there when a file was opened. A later one grows when it appears. */
const known = new WeakMap<SheetStore, Set<string>>();

function ChartCard({ store, def, within, grow }: { store: SheetStore; def: ChartDef; within?: Within; grow: boolean }) {
  const drag = useFloating(store, def.id);
  const [title, setTitle] = React.useState(def.title);
  React.useEffect(() => setTitle(def.title), [def.title]);
  const [typing, setTyping] = React.useState(false);
  const options = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    if (justAdded.get(store) !== def.id) return;
    justAdded.delete(store);
    setOpen(true);
  }, [store, def.id]);
  const top = store.lines.place(def.y);
  const box = drag ?? { x: def.x, y: top, w: def.w, h: def.h };
  if (within && (box.x >= within.w || box.y >= within.h)) return null;
  const data = chartDataOf(store, def);
  const look = lookOfChart(def);
  const said = chartTitle(def.title, data, def.type, look);
  const fallbackTitle = `${CHART_NAMES[def.type]} from ${def.dataSheetId ? `${quoteSheetName(store.sheetName(def.dataSheetId))}!` : ""}${rangeToA1(def.range)}`;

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
      aria-label={said || fallbackTitle}
      className="absolute z-[5] m-0 flex cursor-default flex-col rounded-lg border border-border bg-surface shadow-lg"
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
    >
      <figcaption
        className={`flex shrink-0 items-center gap-1 border-b border-border pl-2 pr-1 ${store.readOnly ? "" : "cursor-move"}`}
        style={{ height: HEADER_H }}
        onMouseDown={(e) => begin(e, "move")}
      >
        {store.readOnly ? (
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{said || fallbackTitle}</span>
        ) : (
          <>
            <input
              aria-label="Chart title"
              title={typing ? undefined : said || undefined}
              // While it is changed it shows its places for numbers, and else what they count.
              value={typing ? title : said}
              onFocus={() => setTyping(true)}
              placeholder={fallbackTitle}
              onChange={(e) => setTitle(e.target.value)}
              onMouseDown={(e) => e.stopPropagation()}
              onBlur={() => {
                setTyping(false);
                if (title !== def.title) store.updateChart(def.id, { title: title.trim() });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
              }}
              className="min-w-0 flex-1 truncate rounded border border-transparent bg-transparent px-1 py-0.5 text-sm font-medium placeholder:text-muted hover:border-border focus:border-accent focus:outline-none"
            />
            <IconButton ref={options} label="Chart options" aria-expanded={open} className="h-6 w-6" onMouseDown={(e) => e.stopPropagation()} onClick={() => setOpen(!open)}>
              <SlidersHorizontal size={14} />
            </IconButton>
            {open && (
              <ChartOptions anchor={options.current} beside={options.current?.closest("figure")} type={def.type} look={look} data={data} onChange={(patch) => store.updateChart(def.id, patch)} onClose={() => setOpen(false)} />
            )}
            <IconButton label="Delete chart" className="h-6 w-6" onMouseDown={(e) => e.stopPropagation()} onClick={() => store.removeChart(def.id)}>
              <Trash2 size={14} />
            </IconButton>
          </>
        )}
      </figcaption>
      <div className="min-h-0 flex-1 p-2">
        <ChartView data={data} type={def.type} look={look} title={said} grow={grow} width={Math.max(60, box.w - 18)} height={Math.max(60, box.h - HEADER_H - 18)} />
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
  let there = known.get(store);
  if (!there) known.set(store, (there = new Set(store.charts.toArray().map((c) => c.id))));
  const before = there;
  const charts = store.sheetCharts;
  React.useEffect(() => {
    for (const c of charts) before.add(c.id);
  });
  return (
    <>
      {charts.map((def) => (
        <InGrid key={def.id}>
          <ChartCard store={store} def={def} within={within} grow={!before.has(def.id)} />
        </InGrid>
      ))}
    </>
  );
}
