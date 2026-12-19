"use client";
import * as React from "react";
import type { CellData } from "@gleamsuite/core";
import { colToName, numberToText, rangeToA1, type Scalar } from "@gleamsuite/core/formula";
import { Button, Dialog, Field, Select } from "@gleamsuite/ui";
import { valueText } from "./format";
import type { SheetStore } from "./store";

type Aggregation = "sum" | "count" | "average" | "min" | "max";

const AGG_LABELS: Record<Aggregation, string> = { sum: "Sum", count: "Count", average: "Average", min: "Min", max: "Max" };
const MAX_SOURCE_ROWS = 50_000;
const PREVIEW_ROWS = 100;
const PREVIEW_COLS = 30;

interface Acc {
  sum: number;
  numbers: number;
  filled: number;
  min: number;
  max: number;
}

const newAcc = (): Acc => ({ sum: 0, numbers: 0, filled: 0, min: Infinity, max: -Infinity });

function add(acc: Acc, v: Scalar): void {
  if (v === null || v === "") return;
  acc.filled++;
  if (typeof v !== "number") return;
  acc.numbers++;
  acc.sum += v;
  if (v < acc.min) acc.min = v;
  if (v > acc.max) acc.max = v;
}

function result(acc: Acc | undefined, agg: Aggregation): number | null {
  if (!acc) return null;
  if (agg === "count") return acc.filled;
  if (agg === "sum") return acc.sum;
  if (!acc.numbers) return null;
  return agg === "average" ? acc.sum / acc.numbers : agg === "min" ? acc.min : acc.max;
}

interface Source {
  headers: string[];
  rows: Scalar[][];
}

interface PivotTable {
  /** Header row, body rows, then the totals row; numbers stay numbers. */
  cells: (string | number | null)[][];
}

function computePivot(src: Source, rowField: number, colField: number, valueField: number, agg: Aggregation): PivotTable {
  const sorter = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const keyOf = (v: Scalar) => valueText(v) || "(blank)";
  const cells = new Map<string, Acc>();
  const rowTotals = new Map<string, Acc>();
  const colTotals = new Map<string, Acc>();
  const grand = newAcc();
  const bump = (map: Map<string, Acc>, key: string, v: Scalar) => {
    let acc = map.get(key);
    if (!acc) map.set(key, (acc = newAcc()));
    add(acc, v);
  };
  for (const row of src.rows) {
    const rk = keyOf(row[rowField] ?? null);
    const ck = colField >= 0 ? keyOf(row[colField] ?? null) : "";
    const v = row[valueField] ?? null;
    bump(cells, `${rk}\u0000${ck}`, v);
    bump(rowTotals, rk, v);
    bump(colTotals, ck, v);
    add(grand, v);
  }
  const rowKeys = [...rowTotals.keys()].sort(sorter.compare);
  const colKeys = colField >= 0 ? [...colTotals.keys()].sort(sorter.compare) : [];
  const measure = `${AGG_LABELS[agg]} of ${src.headers[valueField]}`;

  const out: (string | number | null)[][] = [];
  if (colField >= 0) {
    out.push([src.headers[rowField]!, ...colKeys, "Total"]);
    for (const rk of rowKeys) {
      out.push([rk, ...colKeys.map((ck) => result(cells.get(`${rk}\u0000${ck}`), agg)), result(rowTotals.get(rk), agg)]);
    }
    out.push(["Total", ...colKeys.map((ck) => result(colTotals.get(ck), agg)), result(grand, agg)]);
  } else {
    out.push([src.headers[rowField]!, measure]);
    for (const rk of rowKeys) out.push([rk, result(rowTotals.get(rk), agg)]);
    out.push(["Total", result(grand, agg)]);
  }
  return { cells: out };
}

const shown = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

export function PivotDialog({ store, onClose }: { store: SheetStore; onClose: () => void }) {
  // The source is read once, when the dialog opens, from the selection at that moment.
  const [source] = React.useState(() => {
    const range = store.dataSelection();
    const r2 = Math.min(range.r2, range.r1 + MAX_SOURCE_ROWS);
    const headers: string[] = [];
    for (let c = range.c1; c <= range.c2; c++) headers.push(store.display(range.r1, c).text || `Column ${colToName(c)}`);
    const rows: Scalar[][] = [];
    for (let r = range.r1 + 1; r <= r2; r++) {
      const row: Scalar[] = [];
      let any = false;
      for (let c = range.c1; c <= range.c2; c++) {
        // A date is grouped and shown as the date the cell shows, not as the day number behind it.
        const v = store.dateKindAt(r, c) ? store.display(r, c).text : store.getValue(r, c);
        if (v !== null) any = true;
        row.push(v);
      }
      if (any) rows.push(row);
    }
    return { headers, rows, label: `${store.sheetName()}!${rangeToA1({ ...range, r2 })}` };
  });

  const firstNumeric = Math.max(0, source.headers.findIndex((_, i) => source.rows.some((r) => typeof r[i] === "number")));
  const [rowField, setRowField] = React.useState(0);
  const [colField, setColField] = React.useState(-1);
  const [valueField, setValueField] = React.useState(firstNumeric);
  const [agg, setAgg] = React.useState<Aggregation>("sum");

  const usable = source.headers.length >= 2 && source.rows.length >= 1;
  const pivot = React.useMemo(
    () => (usable ? computePivot(source, rowField, colField, valueField, agg) : null),
    [usable, source, rowField, colField, valueField, agg],
  );

  const insert = () => {
    if (!pivot) return;
    const id = store.addSheet("Pivot table");
    if (!id) return;
    const last = pivot.cells.length - 1;
    const entries: { row: number; col: number; data: CellData | null }[] = [];
    pivot.cells.forEach((line, row) => {
      line.forEach((value, col) => {
        if (value === null) return;
        const strong = row === 0 || row === last || col === 0;
        const v = typeof value === "number" ? numberToText(value) : /^[=']/.test(value) ? `'${value}` : value;
        entries.push({ row, col, data: { v, ...(strong ? { s: { bold: true } } : {}) } });
      });
    });
    store.writeCells(entries, id);
    onClose();
    store.focusGrid();
  };

  const fieldOptions = source.headers.map((h, i) => (
    <option key={i} value={i}>
      {h}
    </option>
  ));
  const preview = pivot?.cells.slice(0, PREVIEW_ROWS + 1) ?? [];
  const clipped = !!pivot && (pivot.cells.length > PREVIEW_ROWS + 1 || pivot.cells[0]!.length > PREVIEW_COLS);

  return (
    <Dialog
      open
      onClose={onClose}
      title="Pivot table"
      width="max-w-3xl"
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          {!store.readOnly && (
            <Button variant="primary" disabled={!pivot} onClick={insert}>
              Insert into new sheet
            </Button>
          )}
        </>
      }
    >
      {!usable ? (
        <p className="py-6 text-center text-sm text-muted">
          Select a range with a header row, at least two columns and one row of data, then open this dialog again.
        </p>
      ) : (
        <>
          <p className="mb-3 text-xs text-muted">
            Source: {source.label} ({source.rows.length.toLocaleString()} rows)
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="Rows">
              <Select className="w-full" value={rowField} onChange={(e) => setRowField(Number(e.target.value))}>
                {fieldOptions}
              </Select>
            </Field>
            <Field label="Columns">
              <Select className="w-full" value={colField} onChange={(e) => setColField(Number(e.target.value))}>
                <option value={-1}>None</option>
                {fieldOptions}
              </Select>
            </Field>
            <Field label="Values">
              <Select className="w-full" value={valueField} onChange={(e) => setValueField(Number(e.target.value))}>
                {fieldOptions}
              </Select>
            </Field>
            <Field label="Summarize by">
              <Select className="w-full" value={agg} onChange={(e) => setAgg(e.target.value as Aggregation)}>
                {(Object.keys(AGG_LABELS) as Aggregation[]).map((k) => (
                  <option key={k} value={k}>
                    {AGG_LABELS[k]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="mt-4 max-h-[45vh] overflow-auto rounded-md border border-border">
            <table className="w-full border-collapse text-sm">
              <tbody>
                {preview.map((line, r) => {
                  const edge = r === 0 || (pivot !== null && r === pivot.cells.length - 1);
                  return (
                    <tr key={r} className={edge ? "bg-surface-2 font-medium" : undefined}>
                      {line.slice(0, PREVIEW_COLS).map((value, c) => {
                        const Tag = r === 0 || c === 0 ? "th" : "td";
                        return (
                          <Tag
                            key={c}
                            scope={r === 0 ? "col" : c === 0 ? "row" : undefined}
                            className={`whitespace-nowrap border-b border-r border-border px-2.5 py-1 ${
                              typeof value === "number" ? "text-right tabular-nums" : "text-left"
                            } ${Tag === "th" ? "font-medium" : "font-normal"}`}
                          >
                            {typeof value === "number" ? shown.format(value) : (value ?? "")}
                          </Tag>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {clipped && <p className="mt-2 text-xs text-muted">The preview is shortened. Inserting writes the full table.</p>}
        </>
      )}
    </Dialog>
  );
}
