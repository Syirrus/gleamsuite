import type * as Y from "yjs";
import { textOf, parasOf, withParas, type TextPara, type TextStyle } from "./slide-text";
import type { SlideElement } from "./schema";

/**
 * Tables on slides. In memory a table is one element with everything in it. In the shared document its rows, columns
 * and options are kept with the element, and each cell is an entry of its own, so two people typing in different cells
 * never overwrite each other. Rows and columns have ids, so a cell stays where it is when others are added around it.
 */

/** Cells of every table in a deck, by `element/row/column`. */
export const SLIDES_CELLS = "slideCells";

export type VAlign = "top" | "middle" | "bottom";

export interface TableCell extends TextStyle {
  text?: string;
  rich?: TextPara[];
  align?: "left" | "center" | "right";
  valign?: VAlign;
  /** Background, or "none". Without one it follows the table's style. */
  fill?: string;
  /** How many columns and rows a merged cell covers. */
  across?: number;
  down?: number;
}

export interface TableFrame {
  /** Widths in pixels of the slide. */
  cols: { id: string; w: number }[];
  /** Least heights; a row grows with its text. */
  rows: { id: string; h: number }[];
  /** The first row stands out as a heading. */
  header?: boolean;
  /** Every other row is shaded. */
  banded?: boolean;
}

export interface SlideTable extends TableFrame {
  /** By `row/column`. Cells without content or a look of their own are left out. */
  cells: Record<string, TableCell>;
}

export const MAX_TABLE_ROWS = 60;
export const MAX_TABLE_COLS = 20;
export const TABLE_FONT_SIZE = 16;
export const TABLE_ROW_H = 36;
const MIN_COL_W = 16;
const MIN_ROW_H = 12;

const shortId = () => Math.random().toString(36).slice(2, 8).padEnd(6, "0");
const freshIds = (n: number, taken: { id: string }[]): string[] => {
  const seen = new Set(taken.map((t) => t.id));
  return Array.from({ length: n }, () => {
    let id = shortId();
    while (seen.has(id)) id = shortId();
    seen.add(id);
    return id;
  });
};

export const cellSlot = (table: TableFrame, r: number, c: number): string => `${table.rows[r]!.id}/${table.cols[c]!.id}`;
export const cellAt = (table: SlideTable, r: number, c: number): TableCell => table.cells[cellSlot(table, r, c)] ?? {};

const tidy = (cell: TableCell): TableCell | null => {
  const out = Object.fromEntries(Object.entries(cell).filter(([k, v]) => v !== undefined && !(k === "text" && v === "") && !((k === "across" || k === "down") && !(Number(v) > 1)))) as TableCell;
  return Object.keys(out).length ? out : null;
};

/** The table with some cells replaced. */
export function putCells(table: SlideTable, changes: { r: number; c: number; cell: TableCell }[]): SlideTable {
  const cells = { ...table.cells };
  for (const { r, c, cell } of changes) {
    const kept = tidy(cell);
    if (kept) cells[cellSlot(table, r, c)] = kept;
    else delete cells[cellSlot(table, r, c)];
  }
  return { ...table, cells };
}

export function newTable(rows: number, cols: number, width: number, options: Pick<TableFrame, "header" | "banded"> = { header: true }): SlideTable {
  return {
    cols: freshIds(cols, []).map((id) => ({ id, w: width / cols })),
    rows: freshIds(rows, []).map((id) => ({ id, h: TABLE_ROW_H })),
    ...options,
    cells: {},
  };
}

/** A table with these paragraphs in its cells, row by row. */
export function tableOf(rows: TextPara[][][], width: number, options?: Pick<TableFrame, "header" | "banded">): SlideTable {
  const cols = Math.min(MAX_TABLE_COLS, Math.max(1, ...rows.map((r) => r.length)));
  const kept = rows.slice(0, MAX_TABLE_ROWS);
  const table = newTable(Math.max(1, kept.length), cols, width, options);
  return putCells(table, kept.flatMap((row, r) => row.slice(0, cols).map((paras, c) => ({ r, c, cell: withParas<TableCell>({}, paras) }))));
}

export interface CellSpan {
  r: number;
  c: number;
  down: number;
  across: number;
}

/**
 * The cells that are drawn, with what each covers. Merged cells that no longer fit, because rows were taken away or
 * two people merged at once, are cut down rather than drawn over each other.
 */
export function tableSpans(table: SlideTable): { spans: CellSpan[]; owner: CellSpan[][] } {
  const owner: CellSpan[][] = table.rows.map(() => []);
  const spans: CellSpan[] = [];
  for (let r = 0; r < table.rows.length; r++) {
    for (let c = 0; c < table.cols.length; c++) {
      if (owner[r]![c]) continue;
      const cell = cellAt(table, r, c);
      const wantAcross = Math.max(1, Math.floor(Number(cell.across) || 1));
      const wantDown = Math.max(1, Math.floor(Number(cell.down) || 1));
      let across = 1;
      while (across < wantAcross && c + across < table.cols.length && !owner[r]![c + across]) across++;
      const down = Math.min(wantDown, table.rows.length - r);
      const span: CellSpan = { r, c, across, down };
      for (let y = r; y < r + down; y++) for (let x = c; x < c + across; x++) owner[y]![x] = span;
      spans.push(span);
    }
  }
  return { spans, owner };
}

export interface TableRange {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

/** The range between two cells, made large enough to take in whole merged cells. */
export function tableRange(table: SlideTable, a: { r: number; c: number }, b: { r: number; c: number }): TableRange {
  const { spans } = tableSpans(table);
  const clampR = (n: number) => Math.max(0, Math.min(table.rows.length - 1, n));
  const clampC = (n: number) => Math.max(0, Math.min(table.cols.length - 1, n));
  const range: TableRange = {
    r1: clampR(Math.min(a.r, b.r)), r2: clampR(Math.max(a.r, b.r)), c1: clampC(Math.min(a.c, b.c)), c2: clampC(Math.max(a.c, b.c)),
  };
  for (let grew = true; grew; ) {
    grew = false;
    for (const s of spans) {
      const [r2, c2] = [s.r + s.down - 1, s.c + s.across - 1];
      if (s.r > range.r2 || r2 < range.r1 || s.c > range.c2 || c2 < range.c1) continue;
      if (s.r < range.r1 || r2 > range.r2 || s.c < range.c1 || c2 > range.c2) {
        range.r1 = Math.min(range.r1, s.r);
        range.r2 = Math.max(range.r2, r2);
        range.c1 = Math.min(range.c1, s.c);
        range.c2 = Math.max(range.c2, c2);
        grew = true;
      }
    }
  }
  return range;
}

export const spansIn = (table: SlideTable, { r1, c1, r2, c2 }: TableRange): CellSpan[] =>
  tableSpans(table).spans.filter((s) => s.r >= r1 && s.r <= r2 && s.c >= c1 && s.c <= c2);

/** What a new row or column takes over from the cell next to it: its look, not its words. */
function lookOnly({ text: _text, rich: _rich, across: _across, down: _down, ...look }: TableCell): TableCell {
  return look;
}

/** Adds rows in front of row `at`. They look like the row `like`. */
export function insertRows(table: SlideTable, at: number, count: number, like: number): SlideTable {
  const n = Math.min(count, MAX_TABLE_ROWS - table.rows.length);
  if (n <= 0) return table;
  const model = table.rows[like];
  const added = freshIds(n, table.rows).map((id) => ({ id, h: model?.h ?? TABLE_ROW_H }));
  const { owner } = tableSpans(table);
  const next: SlideTable = { ...table, rows: [...table.rows.slice(0, at), ...added, ...table.rows.slice(at)], cells: { ...table.cells } };
  for (let c = 0; c < table.cols.length; c++) {
    // A merged cell that the new rows go into the middle of covers them too.
    const span = at > 0 && at < table.rows.length ? owner[at]![c]! : null;
    if (span && span.r < at) {
      if (span.c === c) next.cells[cellSlot(table, span.r, c)] = { ...cellAt(table, span.r, c), down: span.down + n };
      continue;
    }
    // A plain row below a heading does not become a second heading.
    if (!model || (table.header && like === 0)) continue;
    const look = tidy(lookOnly(cellAt(table, owner[like]![c]!.r, owner[like]![c]!.c)));
    if (look) added.forEach((row) => (next.cells[`${row.id}/${table.cols[c]!.id}`] = look));
  }
  return next;
}

/** Fits the columns into a width, keeping their proportions. */
export function fitCols(table: SlideTable, width: number): SlideTable {
  const total = table.cols.reduce((sum, c) => sum + c.w, 0) || 1;
  return { ...table, cols: table.cols.map((c) => ({ ...c, w: Math.max(MIN_COL_W, (c.w * width) / total) })) };
}

/** Adds columns in front of column `at` that look like column `like`. The table keeps its width. */
export function insertCols(table: SlideTable, at: number, count: number, like: number): SlideTable {
  const n = Math.min(count, MAX_TABLE_COLS - table.cols.length);
  if (n <= 0) return table;
  const model = table.cols[like];
  const width = table.cols.reduce((sum, c) => sum + c.w, 0);
  const added = freshIds(n, table.cols).map((id) => ({ id, w: model?.w ?? width / Math.max(1, table.cols.length) }));
  const { owner } = tableSpans(table);
  const next: SlideTable = { ...table, cols: [...table.cols.slice(0, at), ...added, ...table.cols.slice(at)], cells: { ...table.cells } };
  for (let r = 0; r < table.rows.length; r++) {
    const span = at > 0 && at < table.cols.length ? owner[r]![at]! : null;
    if (span && span.c < at) {
      if (span.r === r) next.cells[cellSlot(table, r, span.c)] = { ...cellAt(table, r, span.c), across: span.across + n };
      continue;
    }
    if (!model) continue;
    const look = tidy(lookOnly(cellAt(table, owner[r]![like]!.r, owner[r]![like]!.c)));
    if (look) added.forEach((col) => (next.cells[`${table.rows[r]!.id}/${col.id}`] = look));
  }
  return fitCols(next, width);
}

/** Takes rows out, from `from` to `to`. A table keeps at least one. */
export function deleteRows(table: SlideTable, from: number, to: number): SlideTable {
  const gone = to - from + 1;
  if (gone <= 0 || gone >= table.rows.length) return table;
  const cells = { ...table.cells };
  for (const s of tableSpans(table).spans) {
    const last = s.r + s.down - 1;
    if (s.down === 1 || last < from || s.r > to) continue;
    const down = s.down - (Math.min(last, to) - Math.max(s.r, from) + 1);
    const cell = cellAt(table, s.r, s.c);
    if (s.r < from) cells[cellSlot(table, s.r, s.c)] = { ...cell, down };
    // A merged cell that starts in a row that goes moves to the first row that stays.
    else if (down > 0) cells[cellSlot(table, to + 1, s.c)] = tidy({ ...cell, down })!;
  }
  const dropped = new Set(table.rows.slice(from, to + 1).map((r) => r.id));
  for (const key of Object.keys(cells)) if (dropped.has(key.split("/")[0]!)) delete cells[key];
  return { ...table, rows: table.rows.filter((r) => !dropped.has(r.id)), cells, ...(from === 0 && table.header ? { header: false } : {}) };
}

/** Takes columns out, from `from` to `to`. A table keeps at least one, and its width. */
export function deleteCols(table: SlideTable, from: number, to: number): SlideTable {
  const gone = to - from + 1;
  if (gone <= 0 || gone >= table.cols.length) return table;
  const cells = { ...table.cells };
  for (const s of tableSpans(table).spans) {
    const last = s.c + s.across - 1;
    if (s.across === 1 || last < from || s.c > to) continue;
    const across = s.across - (Math.min(last, to) - Math.max(s.c, from) + 1);
    const cell = cellAt(table, s.r, s.c);
    if (s.c < from) cells[cellSlot(table, s.r, s.c)] = { ...cell, across };
    else if (across > 0) cells[cellSlot(table, s.r, to + 1)] = tidy({ ...cell, across })!;
  }
  const dropped = new Set(table.cols.slice(from, to + 1).map((c) => c.id));
  for (const key of Object.keys(cells)) if (dropped.has(key.split("/")[1]!)) delete cells[key];
  const width = table.cols.reduce((sum, c) => sum + c.w, 0);
  return fitCols({ ...table, cols: table.cols.filter((c) => !dropped.has(c.id)), cells }, width);
}

/** Merges a range into its first cell, which keeps all the text. */
export function mergeTable(table: SlideTable, range: TableRange): SlideTable {
  const { r1, c1, r2, c2 } = tableRange(table, { r: range.r1, c: range.c1 }, { r: range.r2, c: range.c2 });
  if (r1 === r2 && c1 === c2) return table;
  const inside = spansIn(table, { r1, c1, r2, c2 });
  const filled = inside.filter((s) => cellAt(table, s.r, s.c).text?.trim());
  const first = cellAt(table, r1, c1);
  const merged =
    filled.length < 2 && filled[0]?.r === r1 && filled[0]?.c === c1
      ? first
      : withParas<TableCell>(first, filled.flatMap((s) => {
          const cell = cellAt(table, s.r, s.c);
          return parasOf(cell).map((p) => ({ ...p, align: p.align ?? cell.align, runs: p.runs.map((run) => ({ ...lookOnly(cell), fill: undefined, valign: undefined, align: undefined, ...run })) }));
        }) as TextPara[]);
  return putCells(table, [
    ...Array.from({ length: r2 - r1 + 1 }, (_, y) => Array.from({ length: c2 - c1 + 1 }, (_, x) => ({ r: r1 + y, c: c1 + x, cell: {} }))).flat(),
    { r: r1, c: c1, cell: { ...merged, across: c2 - c1 + 1, down: r2 - r1 + 1 } },
  ]);
}

/** Splits the merged cells in a range again. Their text stays in the first cell; the others get its look. */
export function splitTable(table: SlideTable, range: TableRange): SlideTable {
  return putCells(table, spansIn(table, range).filter((s) => s.across > 1 || s.down > 1).flatMap((s) => {
    const cell = cellAt(table, s.r, s.c);
    return Array.from({ length: s.down }, (_, y) => Array.from({ length: s.across }, (_, x) => ({
      r: s.r + y, c: s.c + x, cell: x || y ? lookOnly(cell) : { ...cell, across: undefined, down: undefined },
    }))).flat();
  }));
}

/** Gives the table another size: columns and rows keep their proportions. `heights` are the rows as they are drawn now. */
export function scaleTable(table: SlideTable, w: number, h: number, heights: number[]): SlideTable {
  const total = heights.reduce((sum, x) => sum + x, 0) || 1;
  return { ...fitCols(table, w), rows: table.rows.map((r, i) => ({ ...r, h: Math.max(MIN_ROW_H, (heights[i]! * h) / total) })) };
}

/** The words of each cell, row by row; cells that a merged one covers are empty. */
export function tableTexts(table: SlideTable): string[][] {
  const { owner } = tableSpans(table);
  return table.rows.map((_, r) => table.cols.map((_, c) => (owner[r]![c]!.r === r && owner[r]![c]!.c === c ? textOf(parasOf(cellAt(table, r, c))) : "")));
}

/* ---------------------------- Shared document ---------------------------- */

const isFrame = (v: unknown): v is TableFrame => {
  const t = v as TableFrame | null;
  const list = (x: unknown) => Array.isArray(x) && x.length > 0 && x.every((i) => i && typeof (i as { id?: unknown }).id === "string");
  return !!t && typeof t === "object" && list(t.cols) && list(t.rows);
};

/** All cells of a deck, grouped by the element they belong to. */
export function readTableCells(doc: Y.Doc): Map<string, Record<string, TableCell>> {
  const all = new Map<string, Record<string, TableCell>>();
  doc.getMap<TableCell>(SLIDES_CELLS).forEach((cell, key) => {
    const cut = key.indexOf("/");
    if (cut < 0 || !cell || typeof cell !== "object") return;
    const id = key.slice(0, cut);
    let own = all.get(id);
    if (!own) all.set(id, (own = {}));
    own[key.slice(cut + 1)] = cell;
  });
  return all;
}

/** A stored table element with its cells, or null when it is not a usable table. */
export function joinTable(el: SlideElement, cells: Record<string, TableCell> | undefined): SlideTable | null {
  if (el.type !== "table" || !isFrame(el.table)) return null;
  const known = new Set(el.table.rows.flatMap((r) => el.table!.cols.map((c) => `${r.id}/${c.id}`)));
  // Someone may have typed into a row that another person removed at the same moment.
  const own = Object.fromEntries(Object.entries(cells ?? {}).filter(([key]) => known.has(key)));
  return { ...el.table, cells: own };
}
