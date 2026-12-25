"use client";
import * as React from "react";
import { spansIn, tableRange, tableSpans, type MasterSlide, type SlideElement, type TableRange } from "@gleamsuite/core";
import { cellId, tableLayout, type PlacedCell } from "@gleamsuite/core/slides";

/** The first and last selected cell of a table, by their ids. */
export type CellSelection = [string, string];

/** The selected cells as rows and columns; null when they are not cells of this table any more. */
export function selectedRange(el: SlideElement | undefined, cells: CellSelection | null): TableRange | null {
  const table = el?.table;
  if (!table || !cells) return null;
  const at = (id: string) => {
    const cell = cellId(id);
    return { r: cell?.element === el.id ? table.rows.findIndex((x) => x.id === cell.row) : -1, c: table.cols.findIndex((x) => x.id === cell?.col) };
  };
  const [a, b] = [at(cells[0]), at(cells[1])];
  return a.r < 0 || a.c < 0 || b.r < 0 || b.c < 0 ? null : tableRange(table, a, b);
}

/** The cell at a point of the slide, or the nearest one. */
export function cellNear(el: SlideElement, master: MasterSlide, at: { x: number; y: number }): PlacedCell {
  const { cells, xs, ys } = tableLayout(el, master);
  const x = Math.max(el.x + 0.5, Math.min(at.x, el.x + xs[xs.length - 1]! - 0.5));
  const y = Math.max(el.y + 0.5, Math.min(at.y, el.y + ys[ys.length - 1]! - 0.5));
  return cells.find(({ el: c }) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h) ?? cells[0]!;
}

/** The stretches of a line that are drawn: it does not run through merged cells. */
function pieces(n: number, drawn: (i: number) => boolean): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    if (!drawn(i)) continue;
    const last = out[out.length - 1];
    if (last?.[1] === i) last[1] = i + 1;
    else out.push([i, i + 1]);
  }
  return out;
}

const MIN_W = 16;
const MIN_H = 12;

/** What lies over a selected table: its cells, which open or are selected together, and the lines between them, which move. */
export function TableOverlay({
  el, live, master, range, px, toLogical, onMoveStart, onCell, onPreview, onCommit,
}: {
  /** The table as it is shown, also while one of its lines is dragged. */
  el: SlideElement;
  /** The table as it is in the deck. */
  live: SlideElement;
  master: MasterSlide;
  range: TableRange | null;
  px: (n: number) => number;
  toLogical: (e: { clientX: number; clientY: number }) => { x: number; y: number };
  /** The frame around the table moves it. */
  onMoveStart: { onPointerDown: React.PointerEventHandler<HTMLDivElement>; onPointerMove: React.PointerEventHandler<HTMLDivElement>; onPointerUp: React.PointerEventHandler<HTMLDivElement>; onPointerCancel: React.PointerEventHandler<HTMLDivElement> };
  onCell: (e: React.PointerEvent) => void;
  onPreview: (el: SlideElement | null) => void;
  onCommit: (el: SlideElement) => void;
}) {
  const { xs, ys, cells } = tableLayout(el, master);
  const { owner } = tableSpans(el.table!);
  const w = xs[xs.length - 1]!;
  const h = ys[ys.length - 1]!;
  const drag = React.useRef<{ axis: "col" | "row"; i: number; from: number; size: number; next: SlideElement | null } | null>(null);

  const change = (base: SlideElement, axis: "col" | "row", i: number, size: number, by: number): SlideElement => {
    const table = base.table!;
    if (axis === "row") return { ...base, table: { ...table, rows: table.rows.map((r, k) => (k === i ? { ...r, h: Math.max(MIN_H, size + by) } : r)) } };
    const [a, b] = [table.cols[i]!, table.cols[i + 1]!];
    // What one column gains the next one gives, so the table keeps its width.
    const d = Math.max(MIN_W - a.w, Math.min(by, b.w - MIN_W));
    return { ...base, table: { ...table, cols: table.cols.map((c, k) => (k === i ? { ...c, w: c.w + d } : k === i + 1 ? { ...c, w: c.w - d } : c)) } };
  };

  const line = (axis: "col" | "row", i: number): React.HTMLAttributes<HTMLDivElement> => ({
    onPointerDown: (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      const at = toLogical(e);
      drag.current = { axis, i, from: axis === "col" ? at.x : at.y, size: axis === "row" ? ys[i + 1]! - ys[i]! : 0, next: null };
    },
    onPointerMove: (e) => {
      const d = drag.current;
      if (!d) return;
      const at = toLogical(e);
      const by = (d.axis === "col" ? at.x : at.y) - d.from;
      d.next = change(live, d.axis, d.i, d.size, by);
      onPreview(d.next);
    },
    onPointerUp: () => {
      const d = drag.current;
      drag.current = null;
      if (d?.next) onCommit(d.next);
      onPreview(null);
    },
    onPointerCancel: () => {
      drag.current = null;
      onPreview(null);
    },
  });

  const picked = range ? new Set(spansIn(el.table!, range).map((s) => `${s.r},${s.c}`)) : null;
  const frame = px(7);
  const grab = px(7);
  return (
    <>
      <div {...onMoveStart} style={{ position: "absolute", left: el.x - frame, top: el.y - frame, width: w + frame * 2, height: h + frame * 2, cursor: "move" }} />
      <div
        data-slide-cells
        onPointerDown={onCell}
        style={{ position: "absolute", left: el.x, top: el.y, width: w, height: h, cursor: "text" }}
      >
        {cells.map((c) => picked?.has(`${c.r},${c.c}`) && (
          <div
            key={c.el.id}
            style={{
              position: "absolute", left: c.el.x - el.x, top: c.el.y - el.y, width: c.el.w, height: c.el.h, pointerEvents: "none",
              background: "color-mix(in srgb, var(--accent) 22%, transparent)", outline: `${px(1)}px solid var(--accent)`,
            }}
          />
        ))}
      </div>
      {ys.slice(1, -1).flatMap((y, i) => pieces(xs.length - 1, (c) => owner[i]![c] !== owner[i + 1]![c]).map(([a, b]) => (
        <div key={`r${i}-${a}`} role="presentation" title="Drag to change the row height" {...line("row", i)} style={{ position: "absolute", left: el.x + xs[a]!, top: el.y + y - grab / 2, width: xs[b]! - xs[a]!, height: grab, cursor: "row-resize" }} />
      )))}
      {xs.slice(1, -1).flatMap((x, i) => pieces(ys.length - 1, (r) => owner[r]![i] !== owner[r]![i + 1]).map(([a, b]) => (
        <div key={`c${i}-${a}`} role="presentation" title="Drag to change the column widths" {...line("col", i)} style={{ position: "absolute", left: el.x + x - grab / 2, top: el.y + ys[a]!, width: grab, height: ys[b]! - ys[a]!, cursor: "col-resize" }} />
      )))}
    </>
  );
}
