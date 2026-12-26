import type { CellData, CellRange } from "../index";
import { colToName, numberToText, rangeToA1, type Scalar } from "../formula";
import { valueText } from "./format";
import type { SheetStore } from "./store";

export type Aggregation = "sum" | "count" | "average" | "min" | "max";

export const AGG_LABELS: Record<Aggregation, string> = { sum: "Sum", count: "Count", average: "Average", min: "Min", max: "Max" };
const MAX_SOURCE_ROWS = 50_000;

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

export interface PivotSource {
  headers: string[];
  rows: Scalar[][];
  /** Where it was read, in words. */
  label: string;
}

export interface PivotTable {
  /** Header row, body rows, then the totals row; numbers stay numbers. */
  cells: (string | number | null)[][];
}

export function computePivot(src: PivotSource, rowField: number, colField: number, valueField: number, agg: Aggregation): PivotTable {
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

/** The table of a range on the active tab as a pivot reads it: names in the first row, then the rows with anything in them. */
export function pivotSource(store: SheetStore, range: CellRange): PivotSource {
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
}

/** Writes a pivot table to a tab, from its first cell. */
export function writePivot(store: SheetStore, pivot: PivotTable, sheetId: string): void {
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
  store.writeCells(entries, sheetId);
}
