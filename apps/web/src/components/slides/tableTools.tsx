"use client";
import * as React from "react";
import {
  ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine, ChevronDown, Columns3, PanelTop, Rows3, Table as TableIcon, TableCellsMerge, TableCellsSplit, Trash2,
} from "lucide-react";
import {
  MAX_TABLE_COLS, MAX_TABLE_ROWS, deleteCols, deleteRows, insertCols, insertRows, mergeTable, plainParas, spansIn, splitTable, tableOf,
  type MasterSlide, type SlideElement, type SlideTable, type TableRange,
} from "@gleamsuite/core";
import { Button, Menu, cn, type MenuItem } from "@gleamsuite/ui";
import { Popup } from "./Popup";
import { tableLayout } from "@gleamsuite/core/slides";

const PICK_ROWS = 8;
const PICK_COLS = 10;

/** The button that puts a table on the slide: point at how many rows and columns it should have. */
export function InsertTable({ disabled, onInsert }: { disabled: boolean; onInsert: (rows: number, cols: number) => void }) {
  const [size, setSize] = React.useState({ r: 3, c: 3 });
  const cell = 18;
  const at = (e: React.PointerEvent) => {
    const box = e.currentTarget.getBoundingClientRect();
    return { r: Math.max(1, Math.min(PICK_ROWS, Math.ceil((e.clientY - box.top) / cell))), c: Math.max(1, Math.min(PICK_COLS, Math.ceil((e.clientX - box.left) / cell))) };
  };
  return (
    <Popup
      label="Insert table"
      icon={<TableIcon size={16} />}
      disabled={disabled}
      width={PICK_COLS * cell + 18}
      onOpen={() => setSize({ r: 3, c: 3 })}
      onKeyDown={(e, close) => {
        const by = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
        if (by) setSize((s) => ({ r: Math.max(1, Math.min(PICK_ROWS, s.r + by[0]!)), c: Math.max(1, Math.min(PICK_COLS, s.c + by[1]!)) }));
        else if (e.key === "Enter" || e.key === " ") {
          close();
          onInsert(size.r, size.c);
        } else return;
        e.preventDefault();
      }}
    >
      {(close) => (
        <>
          <div
            className="grid cursor-pointer touch-none"
            style={{ gridTemplateColumns: `repeat(${PICK_COLS}, ${cell}px)`, gridAutoRows: cell }}
            onPointerMove={(e) => setSize(at(e))}
            onPointerDown={(e) => setSize(at(e))}
            onClick={() => {
              close();
              onInsert(size.r, size.c);
            }}
          >
            {Array.from({ length: PICK_ROWS * PICK_COLS }, (_, i) => {
              const on = Math.floor(i / PICK_COLS) < size.r && i % PICK_COLS < size.c;
              return <span key={i} className={cn("m-px rounded-[2px] border", on ? "border-accent bg-accent/25" : "border-border")} />;
            })}
          </div>
          <p className="mt-1.5 text-center text-xs text-muted" aria-live="polite">
            {size.c} × {size.r} ({size.c} {size.c === 1 ? "column" : "columns"}, {size.r} {size.r === 1 ? "row" : "rows"})
          </p>
        </>
      )}
    </Popup>
  );
}

const even = (sizes: number[], from: number, to: number) => sizes.slice(from, to + 1).reduce((a, b) => a + b, 0) / (to - from + 1);

/** The Table menu, shown while a table is selected. It works on the selected cells, or on all of them. */
export function TableMenu({ el, master, range, onChange }: { el: SlideElement; master: MasterSlide; range: TableRange | null; onChange: (table: SlideTable) => void }) {
  const table = el.table!;
  const rows = table.rows.length;
  const cols = table.cols.length;
  const { r1, r2, c1, c2 } = range ?? { r1: 0, r2: rows - 1, c1: 0, c2: cols - 1 };
  const inside = spansIn(table, { r1, r2, c1, c2 });
  const nRows = range ? r2 - r1 + 1 : 1;
  const nCols = range ? c2 - c1 + 1 : 1;
  const many = (n: number, one: string) => (n === 1 ? one : `${n} ${one}s`);
  const items: MenuItem[] = [
    { label: `Insert ${many(nRows, "row")} above`, icon: <ArrowUpToLine size={14} />, disabled: rows >= MAX_TABLE_ROWS, onSelect: () => onChange(insertRows(table, r1, nRows, r1)) },
    { label: `Insert ${many(nRows, "row")} below`, icon: <ArrowDownToLine size={14} />, disabled: rows >= MAX_TABLE_ROWS, onSelect: () => onChange(insertRows(table, r2 + 1, nRows, r2)) },
    { label: `Insert ${many(nCols, "column")} to the left`, icon: <ArrowLeftToLine size={14} />, disabled: cols >= MAX_TABLE_COLS, onSelect: () => onChange(insertCols(table, c1, nCols, c1)) },
    { label: `Insert ${many(nCols, "column")} to the right`, icon: <ArrowRightToLine size={14} />, disabled: cols >= MAX_TABLE_COLS, onSelect: () => onChange(insertCols(table, c2 + 1, nCols, c2)) },
    { label: `Delete ${many(nRows, "row")}`, icon: <Trash2 size={14} />, separator: true, disabled: !range || nRows >= rows, onSelect: () => onChange(deleteRows(table, r1, r2)) },
    { label: `Delete ${many(nCols, "column")}`, icon: <Trash2 size={14} />, disabled: !range || nCols >= cols, onSelect: () => onChange(deleteCols(table, c1, c2)) },
    { label: "Merge cells", icon: <TableCellsMerge size={14} />, separator: true, disabled: !range || inside.length < 2, onSelect: () => onChange(mergeTable(table, { r1, r2, c1, c2 })) },
    { label: "Split merged cells", icon: <TableCellsSplit size={14} />, disabled: !inside.some((s) => s.across > 1 || s.down > 1), onSelect: () => onChange(splitTable(table, { r1, r2, c1, c2 })) },
    { label: "Header row", icon: <PanelTop size={14} />, checked: !!table.header, separator: true, onSelect: () => onChange({ ...table, header: !table.header }) },
    { label: "Shaded rows", icon: <Rows3 size={14} />, checked: !!table.banded, onSelect: () => onChange({ ...table, banded: !table.banded }) },
    {
      label: "Make columns equally wide", icon: <Columns3 size={14} />, separator: true, disabled: c1 === c2,
      onSelect: () => onChange({ ...table, cols: table.cols.map((c, i) => (i >= c1 && i <= c2 ? { ...c, w: even(table.cols.map((x) => x.w), c1, c2) } : c)) }),
    },
    {
      label: "Make rows equally high", icon: <Rows3 size={14} />, disabled: r1 === r2,
      onSelect: () => {
        const { ys } = tableLayout(el, master);
        const heights = ys.slice(1).map((y, i) => y - ys[i]!);
        onChange({ ...table, rows: table.rows.map((r, i) => (i >= r1 && i <= r2 ? { ...r, h: even(heights, r1, r2) } : r)) });
      },
    },
  ];
  return (
    <Menu
      trigger={
        <Button variant="ghost" size="sm" className="h-8" onMouseDown={(e) => e.preventDefault()}>
          <TableIcon size={15} /> Table <ChevronDown size={13} className="text-muted" />
        </Button>
      }
      items={items}
    />
  );
}

/** The rows of a copied table, or null when the clipboard does not hold one. */
export function copiedTable(html: string, text: string): string[][] | null {
  if (/<table[\s>]/i.test(html)) {
    const dom = new DOMParser().parseFromString(html, "text/html");
    const table = dom.querySelector("table");
    // A table on its own, not a page or a document that has one somewhere.
    const rest = dom.body.textContent!.replace(table?.textContent ?? "", "").trim();
    if (table && !rest) {
      table.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
      table.querySelectorAll("p + p, li + li").forEach((p) => p.prepend("\n"));
      const rows = Array.from(table.rows).map((tr) =>
        Array.from(tr.cells).flatMap((td) => [(td.textContent ?? "").trim().replace(/[ \t\u00a0]+/g, " ").replace(/ ?\n ?/g, "\n"), ...Array<string>(Math.max(0, Math.min(MAX_TABLE_COLS, td.colSpan) - 1)).fill("")]));
      if (rows.some((r) => r.length > 1) || rows.length > 1) return rows.filter((r) => r.length);
    }
  }
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  const rows = lines.map((l) => l.split("\t"));
  return rows[0]!.length > 1 && rows.every((r) => r.length === rows[0]!.length) ? rows : null;
}

/** A new table in the middle of the slide. */
export function tableElement(rows: string[][], options?: { header?: boolean }): Omit<SlideElement, "id" | "z"> {
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const w = Math.min(840, Math.max(240, cols * 180));
  const table = tableOf(rows.map((r) => r.map((t) => plainParas(t))), w, { header: options?.header ?? true });
  const h = table.rows.length * 36;
  return { type: "table", x: Math.round((960 - w) / 2), y: Math.max(40, Math.round((540 - h) / 2)), w, h, table };
}
