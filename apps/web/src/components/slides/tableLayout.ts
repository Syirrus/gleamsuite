import { TABLE_FONT_SIZE, cellAt, cellSlot, putCells, scaleTable, tableSpans, type MasterSlide, type SlideElement, type SlideTable, type TableCell } from "@gleamsuite/core";
import { isNoColor, mixColors, readableOn } from "./model";
import { textBoxHeight } from "./textLayout";

/** A cell as it is drawn: a text box in its place on the slide, so everything that works on text works on cells. */
export interface PlacedCell {
  r: number;
  c: number;
  across: number;
  down: number;
  /** The cell as a text box. Its id is `element/row/column`. */
  el: SlideElement;
  /** The theme as this cell sees it: text on a coloured cell has a colour that can be read there. */
  master: MasterSlide;
  background: string | null;
}

export interface TableLayout {
  /** Column and row edges, counted from the table's corner. */
  xs: number[];
  ys: number[];
  cells: PlacedCell[];
  /** Colour of the lines, or null for none. */
  line: string | null;
}

/** An id that names a cell, taken apart; null for the id of an element. */
export function cellId(id: string | null | undefined): { element: string; row: string; col: string } | null {
  const [element, row, col] = id?.split("/") ?? [];
  return element && row && col ? { element, row, col } : null;
}

const isHeading = (table: SlideTable, r: number) => !!table.header && r === 0;

function cellBackground(table: SlideTable, r: number, cell: TableCell, master: MasterSlide): string | null {
  if (cell.fill !== undefined) return isNoColor(cell.fill) ? null : cell.fill;
  if (isHeading(table, r)) return master.accent;
  return table.banded && (r - (table.header ? 1 : 0)) % 2 === 0 ? mixColors(master.accent, master.background, 0.12) : null;
}

/** A cell as a text box, without its place. */
function boxOf(el: SlideElement, table: SlideTable, r: number, c: number): SlideElement {
  const cell = cellAt(table, r, c);
  return {
    id: `${el.id}/${cellSlot(table, r, c)}`, type: "text", x: 0, y: 0, w: 0, h: 0, z: el.z,
    text: cell.text, rich: cell.rich, align: cell.align, valign: cell.valign ?? "middle", fill: cell.fill, color: cell.color, font: cell.font,
    fontSize: cell.fontSize ?? TABLE_FONT_SIZE, italic: cell.italic, underline: cell.underline, strike: cell.strike,
    // A heading is bold unless it says otherwise.
    bold: cell.bold ?? isHeading(table, r),
  };
}

/** The table with a cell taken from its text box again. */
export function withBox(table: SlideTable, box: SlideElement): SlideTable {
  const id = cellId(box.id);
  const r = table.rows.findIndex((x) => x.id === id?.row);
  const c = table.cols.findIndex((x) => x.id === id?.col);
  if (r < 0 || c < 0) return table;
  const { across, down } = cellAt(table, r, c);
  return putCells(table, [{
    r, c,
    cell: {
      text: box.text, rich: box.rich, align: box.align, valign: box.valign === "middle" ? undefined : box.valign, fill: box.fill, color: box.color, font: box.font,
      fontSize: box.fontSize === TABLE_FONT_SIZE ? undefined : box.fontSize, italic: box.italic || undefined, underline: box.underline || undefined, strike: box.strike || undefined,
      bold: !!box.bold === isHeading(table, r) ? undefined : !!box.bold,
      across, down,
    },
  }]);
}

const known = new WeakMap<SlideElement, { master: MasterSlide; fonts: number; layout: TableLayout }>();
let fonts = 0;
if (typeof document !== "undefined") document.fonts?.addEventListener("loadingdone", () => fonts++);

/** Where the cells of a table sit. Rows are as tall as their text needs. */
export function tableLayout(el: SlideElement, master: MasterSlide): TableLayout {
  const table = el.table!;
  const kept = known.get(el);
  if (kept && kept.master === master && kept.fonts === fonts) return kept.layout;
  const xs = [0];
  for (const col of table.cols) xs.push(xs[xs.length - 1]! + col.w);
  const { spans } = tableSpans(table);
  const heights = table.rows.map((r) => r.h);
  const cells = spans.map((s): PlacedCell => {
    const background = cellBackground(table, s.r, cellAt(table, s.r, s.c), master);
    const box = boxOf(el, table, s.r, s.c);
    box.x = el.x + xs[s.c]!;
    box.w = xs[s.c + s.across]! - xs[s.c]!;
    const seen = background ? { ...master, bodyColor: readableOn(background) } : master;
    box.h = box.text ? textBoxHeight(box, seen) : textBoxHeight({ ...box, text: " " }, seen);
    return { ...s, el: box, master: seen, background };
  });
  for (const cell of cells) if (cell.down === 1) heights[cell.r] = Math.max(heights[cell.r]!, cell.el.h);
  for (const { r, down, el: box } of cells) {
    if (down === 1) continue;
    const room = heights.slice(r, r + down).reduce((sum, h) => sum + h, 0);
    if (box.h > room) heights[r + down - 1]! += box.h - room;
  }
  const ys = [0];
  for (const h of heights) ys.push(ys[ys.length - 1]! + h);
  for (const { r, down, el: box } of cells) {
    box.y = el.y + ys[r]!;
    box.h = ys[r + down]! - ys[r]!;
  }
  const line = el.stroke === undefined ? mixColors(master.bodyColor, master.background, 0.28) : isNoColor(el.stroke) ? null : el.stroke;
  const layout = { xs, ys, cells, line };
  known.set(el, { master, fonts, layout });
  return layout;
}

/** The element with its size taken from its rows and columns. */
export function settleTable(el: SlideElement, master: MasterSlide): SlideElement {
  const { xs, ys } = tableLayout(el, master);
  return { ...el, w: Math.round(xs[xs.length - 1]!), h: Math.round(ys[ys.length - 1]!) };
}

/** The table made to fit another size. It cannot get lower than its text. */
export function resizeTable(el: SlideElement, w: number, h: number, master: MasterSlide): SlideElement {
  const { ys } = tableLayout(el, master);
  const heights = ys.slice(1).map((y, i) => y - ys[i]!);
  return settleTable({ ...el, table: scaleTable(el.table!, w, h, heights) }, master);
}
