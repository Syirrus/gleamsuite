import { ROW_H, type CellStyle } from "@gleamsuite/core";

/** How high rows must be to show text that is wrapped, large or written on several lines. */

export const MIN_ROW_H = 6;
export const MAX_ROW_H = 1000;

/** Room left and right of a cell's text, the grid line, and a pixel to spare. */
const SIDES = 12;

export const fontPx = (style: CellStyle | undefined) => (style?.size ? (style.size * 4) / 3 : 13);
/** The height of one line of a cell's text. */
export const lineHeight = (style: CellStyle | undefined) => Math.round(fontPx(style) * 1.35);

/** The row height that shows so many lines of that height, with the usual row as the least. */
const heightFor = (lines: number, line: number) => Math.min(MAX_ROW_H, Math.max(ROW_H, lines > 1 ? lines * line + 6 : line + 2));

let probe: HTMLDivElement | null = null;
let ink: CanvasRenderingContext2D | null = null;
/** Lines already counted, by font, width and text. */
const counted = new Map<string, number>();

/** Forgets what was measured, for when a font has arrived that was not there yet. */
export const forgetMeasures = () => counted.clear();

/** How many lines a text takes in a cell of a given width. */
function countLines(shown: string, width: number, style: CellStyle | undefined, bold: boolean, wrap: boolean): number {
  // A line break at the very end shows nothing after it.
  const text = shown.replace(/\n$/, "");
  const written = text.split("\n").length;
  const room = Math.max(8, width - SIDES);
  if (!wrap) return written;
  const px = fontPx(style);
  if (typeof document === "undefined") return text.split("\n").reduce((n, part) => n + Math.max(1, Math.ceil((part.length * px * 0.54) / room)), 0);
  const key = `${style?.font ?? ""}|${px}|${bold ? "b" : ""}${style?.italic ? "i" : ""}|${room}|${text}`;
  const known = counted.get(key);
  if (known !== undefined) return known;
  let lines = written;
  ink ??= document.createElement("canvas").getContext("2d");
  if (ink) ink.font = `${style?.italic ? "italic " : ""}${bold ? 600 : 400} ${px}px ${style?.font || getComputedStyle(document.body).fontFamily}`;
  // Most text fits on one line, which is quick to see. The rest is laid out by the browser, so it breaks as it will in the cell.
  if (!ink || written > 1 || ink.measureText(text).width > room * 0.97) {
    if (!probe?.isConnected) {
      probe = document.createElement("div");
      probe.setAttribute("aria-hidden", "true");
      probe.style.cssText = "position:absolute;left:-10000px;top:0;visibility:hidden;contain:layout style;white-space:pre-wrap;overflow-wrap:anywhere;line-height:20px";
      document.body.appendChild(probe);
    }
    const s = probe.style;
    s.width = `${room}px`;
    s.fontFamily = style?.font ?? "";
    s.fontSize = `${px}px`;
    s.fontWeight = bold ? "600" : "400";
    s.fontStyle = style?.italic ? "italic" : "normal";
    probe.textContent = text;
    lines = Math.max(1, Math.round(probe.offsetHeight / 20));
  }
  if (counted.size > 20_000) counted.clear();
  counted.set(key, lines);
  return lines;
}

export interface FitCell {
  text: string;
  /** Text wraps; numbers and dates stay on one line. */
  isText: boolean;
  width: number;
  style: CellStyle | undefined;
  bold: boolean;
}

/** The row height one cell asks for. */
export function cellHeight(cell: FitCell): number {
  return heightFor(countLines(cell.text, cell.width, cell.style, cell.bold, !!cell.style?.wrap && cell.isText), lineHeight(cell.style));
}

/** Whether a cell can ask for more than the usual height. */
export const mayGrow = (style: CellStyle | undefined, value: unknown) =>
  !!style?.wrap || (style?.size ?? 0) > 12 || (typeof value === "string" && value.includes("\n"));

/** The rows of a tab of a spreadsheet that is not open that need more than the usual height. */
export function fitRows(cells: Iterable<{ row: number; cell: FitCell }>): Map<number, number> {
  const out = new Map<number, number>();
  for (const { row, cell } of cells) {
    const height = cellHeight(cell);
    if (height > (out.get(row) ?? ROW_H)) out.set(row, height);
  }
  return out;
}

/** Measuring stops after this long and goes on a moment later, so a large import does not freeze the page. */
const BUDGET_MS = 120;

/**
 * Keeps, for every tab, the rows that need more than the usual height. Only rows whose cells changed are measured
 * again.
 */
export class RowFit {
  /** The cells that can make a row grow: tab, row, columns. */
  private readonly cells = new Map<string, Map<number, Set<number>>>();
  private readonly heights = new Map<string, Map<number, number>>();
  private readonly dirty = new Map<string, Set<number>>();

  /** Takes note of a cell that changed. */
  note(sheetId: string, row: number, col: number, grows: boolean): void {
    let rows = this.cells.get(sheetId);
    const cols = rows?.get(row);
    if (!grows && !cols?.has(col)) return;
    if (!rows) this.cells.set(sheetId, (rows = new Map()));
    if (grows) {
      if (cols) cols.add(col);
      else rows.set(row, new Set([col]));
    } else {
      cols!.delete(col);
      if (!cols!.size) rows.delete(row);
    }
    this.touch(sheetId, row);
  }

  private touch(sheetId: string, row: number): void {
    const set = this.dirty.get(sheetId);
    if (set) set.add(row);
    else this.dirty.set(sheetId, new Set([row]));
  }

  /** Every row has to be measured again: columns got another width, or cells another look. */
  again(sheetId?: string): void {
    for (const [id, rows] of this.cells) {
      if (sheetId !== undefined && id !== sheetId) continue;
      for (const row of rows.keys()) this.touch(id, row);
    }
  }

  drop(sheetId: string): void {
    this.cells.delete(sheetId);
    this.heights.delete(sheetId);
    this.dirty.delete(sheetId);
  }

  /**
   * The rows of a tab that need more than the usual height. `read` gives what a cell shows, or null for one that takes
   * no part. `later` is called when there was too much to measure at once; left out, everything is measured now.
   */
  rows(sheetId: string, read: (row: number, col: number) => FitCell | null, later?: () => void): Map<number, number> {
    let known = this.heights.get(sheetId);
    const dirty = this.dirty.get(sheetId);
    if (!known) this.heights.set(sheetId, (known = new Map()));
    if (!dirty?.size) return known;
    const next = new Map(known);
    let changed = false;
    const until = later ? performance.now() + BUDGET_MS : Infinity;
    for (const row of dirty) {
      if (performance.now() > until) {
        later!();
        break;
      }
      dirty.delete(row);
      let height = ROW_H;
      for (const col of this.cells.get(sheetId)?.get(row) ?? []) {
        const cell = read(row, col);
        if (cell) height = Math.max(height, cellHeight(cell));
      }
      if ((next.get(row) ?? ROW_H) === height) continue;
      changed = true;
      if (height === ROW_H) next.delete(row);
      else next.set(row, height);
    }
    if (!changed) return known;
    this.heights.set(sheetId, next);
    return next;
  }
}
