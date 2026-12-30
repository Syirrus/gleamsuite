/**
 * Shape of the shared Yjs document for each editor. Both the editors (web) and
 * the sync server (api) import these names so they never drift apart.
 *
 * Docs
 *   XmlFragment "content"            ProseMirror document
 *
 * Sheets
 *   Array  "sheets"                  SheetTab[] (plain objects)
 *   Map    "cells"                   key `${sheetId}!${row},${col}` (0-based) -> CellData
 *   Map    "cols"                    key `${sheetId}!${col}` -> width in px
 *   Array  "charts"                  ChartDef[]
 *   Array  "cf"                      ConditionalFormat[]
 *   Array  "pictures"                SheetPicture[]
 *
 * Slides
 *   Array  "slides"                  Y.Map per slide: id, layout, background, notes, elements (Y.Map id -> SlideElement).
 *                                    The formatting of a text box is described in slide-text.ts
 *   Map    "meta"                    theme (string), master (MasterSlide)
 */
import * as Y from "yjs";
import { LIST_INDENT, fromMarkdown, pointsFrom, withParas, type TextPara } from "./slide-text";
import type { LineDash, ShapeKind, SlideLine } from "./slide-shapes";
import { joinTable, readTableCells, tableTexts, type SlideTable, type VAlign } from "./slide-table";
import type { FileKind } from "./types";
import type { ChartData, ChartKind, ChartLook } from "./chart";
import { DOC_CHART, readDocChart } from "./doc-chart";

export const DOC_FRAGMENT = "content";
/** Y.Map with a document's page setup: header, footer (text) and numbers (whether pages are numbered). */
export const DOC_PAGE = "page";
export const SHEETS_TABS = "sheets";
export const SHEETS_CELLS = "cells";
export const SHEETS_COLS = "cols";
/** Row heights set by hand, by "tab!row". Every other row is as high as its text needs. */
export const SHEETS_ROWS = "rows";
export const SHEETS_CHARTS = "charts";
export const SHEETS_CF = "cf";
export const SHEETS_PICTURES = "pictures";
export const SHEETS_DV = "dv";
/** Cells merged into one, for all tabs. Only the first cell of each holds a value. */
export const SHEETS_MERGES = "merges";
/** Settings for the whole spreadsheet: "currency" and "dateFormat", the defaults for cells that name neither, and "numbers" ("comma" or "point"), how numbers are typed and shown. */
export const SHEETS_SETTINGS = "settings";
export const SLIDES_LIST = "slides";
export const SLIDES_META = "meta";

/* ----------------------------- Sheets ----------------------------- */

/** A filter on a table: its first row is the header, and rows below it are hidden when a column shows a hidden value. */
export interface SheetFilter {
  range: CellRange;
  /** By column number: the values, as the cells show them, whose rows are hidden. */
  hide: Record<string, string[]>;
}

export interface SheetTab {
  id: string;
  name: string;
  /** How many rows at the top stay in place while the rest scrolls. */
  frozen?: number;
  /** How many columns at the left stay in place while the rest scrolls. */
  frozenCols?: number;
  filter?: SheetFilter;
  /** Rows and columns hidden by hand (Hide row / Hide column), sorted; rows a filter hides are not listed here. */
  hiddenRows?: number[];
  hiddenCols?: number[];
  /** The tab's colour in the tab strip, as #rrggbb. */
  color?: string;
}

/** A range of cells shown as one. */
export interface CellMerge {
  id: string;
  sheetId: string;
  range: CellRange;
}

/** What may be typed into a range of cells: one of a list (shown as a dropdown) or a number within limits. */
export interface DataValidation {
  id: string;
  sheetId: string;
  range: CellRange;
  kind: "list" | "number";
  values?: string[];
  min?: number;
  max?: number;
  /** Refuse anything else; otherwise other input is kept and marked. */
  strict?: boolean;
}

/** One line along the side of a cell. */
export interface BorderLine {
  style: "thin" | "medium" | "thick" | "dashed" | "dotted" | "double";
  /** Without one it has the colour of plain text, so it can be seen in the light and the dark theme. */
  color?: string;
}

/**
 * The lines on the sides of a cell. Two cells that touch share a side: it is drawn when either has a line there, and
 * the heavier one when they differ (see borders.ts).
 */
export interface CellBorder {
  top?: BorderLine;
  right?: BorderLine;
  bottom?: BorderLine;
  left?: BorderLine;
}

export interface CellStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** CSS font-family. */
  font?: string;
  /** Font size in points. */
  size?: number;
  /** Fixed number of decimal places for numbers. */
  decimals?: number;
  color?: string;
  bg?: string;
  align?: "left" | "center" | "right";
  /** Where the text sits in a row higher than it needs. Without one, at the bottom. */
  valign?: "top" | "middle" | "bottom";
  /** Breaks long text over several lines, and the row grows to show them. */
  wrap?: boolean;
  border?: CellBorder;
  /** Number format. */
  format?: "auto" | "number" | "percent" | "currency" | "text" | "date" | "datetime";
  /** ISO code of the currency a money cell shows, such as "EUR". Without one the spreadsheet's default is used. */
  currency?: string;
  /** How a date cell is written, one of DATE_FORMATS. Without one the spreadsheet's default is used. */
  dateFormat?: string;
}

export interface CellData {
  /** Raw input as typed: "12", "hello" or "=SUM(A1:A3)". */
  v?: string;
  s?: CellStyle;
  /** The formula as it read before a cell it referred to was deleted, kept so the break can be understood and undone. */
  was?: string;
}

export const cellKey = (sheetId: string, row: number, col: number) => `${sheetId}!${row},${col}`;

export function parseCellKey(key: string): { sheetId: string; row: number; col: number } | null {
  const bang = key.lastIndexOf("!");
  if (bang < 0) return null;
  const [r, c] = key.slice(bang + 1).split(",");
  const row = Number(r);
  const col = Number(c);
  if (!Number.isInteger(row) || !Number.isInteger(col)) return null;
  return { sheetId: key.slice(0, bang), row, col };
}

export interface CellRange {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

export interface ChartDef extends ChartLook {
  id: string;
  sheetId: string;
  type: ChartKind;
  /** Can hold places the chart counts itself, such as "{top} sold most" (see chart.ts). */
  title: string;
  /** First column = labels, remaining columns = series; first row = headers. */
  range: CellRange;
  /** The tab the range is on, when that is another one than the chart's own. */
  dataSheetId?: string;
  x: number;
  /** Counted in rows of the usual height (24), so it stays by the same row when rows above it grow. */
  y: number;
  w: number;
  h: number;
}

/** The tab a chart reads its numbers from. */
export const chartSource = (chart: Pick<ChartDef, "sheetId" | "dataSheetId">): string => chart.dataSheetId ?? chart.sheetId;

/** A picture or drawing floating over the cells of a tab. */
export interface SheetPicture {
  id: string;
  sheetId: string;
  src: string;
  /** What it shows, for screen readers and for the assistant. */
  alt: string;
  x: number;
  /** Counted in rows of the usual height, as for a chart. */
  y: number;
  w: number;
  h: number;
}

export interface ConditionalFormat {
  id: string;
  sheetId: string;
  range: CellRange;
  op: "gt" | "lt" | "eq" | "neq" | "between" | "contains" | "empty" | "notEmpty";
  a?: string;
  b?: string;
  bg?: string;
  color?: string;
  bold?: boolean;
}

/* ----------------------------- Slides ----------------------------- */

export const SLIDE_W = 960;
export const SLIDE_H = 540;

export type SlideElementType = "text" | "rect" | "ellipse" | "image" | "video" | "audio" | "table" | "line" | "chart";

/** Where the numbers of a chart on a slide come from, to fetch them again. */
export interface ChartSource {
  fileId: string;
  /** The name of the spreadsheet when the numbers were taken. */
  name: string;
  /** The tab, by its id and by its name. */
  sheet: string;
  tab: string;
  range: string;
  /** The range is a whole table: rows added to it later belong to the chart as well. */
  whole?: true;
  /** The chart of the spreadsheet it was made from, whose cells it follows. */
  chart?: string;
  /** When the numbers were taken, in milliseconds. */
  at: number;
}

/** A chart on a slide. It has its own copy of the numbers, so the deck shows them to whoever may open it. */
export interface SlideChart extends ChartLook {
  kind: ChartKind;
  /** Can hold places the chart counts itself, such as "{top} sold most" (see chart.ts). */
  title: string;
  data: ChartData;
  source?: ChartSource;
  /** How it comes in when presenting: it grows by itself, one part per tap, or it is just there. */
  play?: "steps" | "none";
}

export interface SlideElement {
  id: string;
  type: SlideElementType;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Stacking order; higher is in front. */
  z: number;
  rotation?: number;
  /** Text content (text elements; also allowed inside shapes). */
  text?: string;
  /** Media URL for image / video / audio. */
  src?: string;
  /** What a picture shows, for screen readers and for the assistant. */
  alt?: string;
  /** Placeholder role filled from the master slide styling. */
  role?: "title" | "subtitle" | "body";
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  align?: "left" | "center" | "right";
  color?: string;
  /** CSS font-family value; without one the theme's font is used. */
  font?: string;
  /** The words of `text` again, with lists, links and formatting that only some of them have. Read it with `parasOf`. */
  rich?: TextPara[];
  fill?: string;
  stroke?: string;
  /** Width of the border or line, in pixels. */
  strokeWidth?: number;
  dash?: LineDash;
  /** Which shape a "rect" is, when not a plain rectangle. */
  shape?: ShapeKind;
  /** For lines: which way they run, their ends, and what they are attached to. */
  line?: SlideLine;
  /** Where the text sits in its box. Shapes and table cells have it in the middle, text boxes at the top. */
  valign?: VAlign;
  /** Rows and columns of a table. Its cells are stored apart, see slide-table.ts; elements read from a deck have them here. */
  table?: SlideTable;
  /** The chart of an element of that type. */
  chart?: SlideChart;
}

/** What a chart on a slide or in a document says, a line for each row of its numbers. */
export function chartLines({ title, data }: Pick<SlideChart, "title" | "data">): string[] {
  return [
    ...(title.trim() ? [title.trim()] : []),
    [data.xName ?? "", ...data.series.map((s) => s.name)].join(" | "),
    ...data.categories.map((c, i) => [c, ...data.series.map((s) => s.values[i] ?? "")].join(" | ")),
  ];
}

export type SlideLayout = "title" | "title-content" | "two-column" | "section" | "blank";

export interface MasterSlide {
  background: string;
  titleColor: string;
  bodyColor: string;
  accent: string;
  titleFont: string;
  bodyFont: string;
  /** Text repeated at the bottom of every slide. */
  footer: string;
  showSlideNumber: boolean;
}

export interface SlideTheme {
  id: string;
  name: string;
  master: MasterSlide;
}

export const SLIDE_THEMES: SlideTheme[] = [
  {
    id: "paper",
    name: "Paper",
    master: {
      background: "#ffffff", titleColor: "#1a1a1a", bodyColor: "#3d3d3d", accent: "#2b6cb0",
      titleFont: "Georgia, 'Times New Roman', serif", bodyFont: "system-ui, sans-serif",
      footer: "", showSlideNumber: true,
    },
  },
  {
    id: "midnight",
    name: "Midnight",
    master: {
      background: "#14171f", titleColor: "#f5f1e8", bodyColor: "#c9c5bb", accent: "#e0a458",
      titleFont: "system-ui, sans-serif", bodyFont: "system-ui, sans-serif",
      footer: "", showSlideNumber: true,
    },
  },
  {
    id: "meadow",
    name: "Meadow",
    master: {
      background: "#f3f6ee", titleColor: "#23402b", bodyColor: "#3f5745", accent: "#c8553d",
      titleFont: "Georgia, 'Times New Roman', serif", bodyFont: "system-ui, sans-serif",
      footer: "", showSlideNumber: false,
    },
  },
  {
    id: "signal",
    name: "Signal",
    master: {
      background: "#fff8ee", titleColor: "#7a1f1f", bodyColor: "#40312b", accent: "#d9480f",
      titleFont: "'Helvetica Neue', Arial, sans-serif", bodyFont: "'Helvetica Neue', Arial, sans-serif",
      footer: "", showSlideNumber: true,
    },
  },
];

export const newId = () =>
  Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);

/** Elements a new slide starts with for a given layout. */
export function layoutElements(layout: SlideLayout): SlideElement[] {
  const el = (partial: Omit<SlideElement, "id" | "z" | "type"> & { type?: SlideElementType }, z: number): SlideElement => ({
    id: newId(), type: "text", z, ...partial,
  });
  switch (layout) {
    case "title":
      return [
        el({ role: "title", x: 80, y: 170, w: 800, h: 110, text: "Presentation title", fontSize: 54, bold: true, align: "center" }, 1),
        el({ role: "subtitle", x: 160, y: 300, w: 640, h: 60, text: "Subtitle", fontSize: 24, align: "center" }, 2),
      ];
    case "title-content":
      return [
        el({ role: "title", x: 60, y: 40, w: 840, h: 70, text: "Slide title", fontSize: 36, bold: true }, 1),
        el({ role: "body", x: 60, y: 130, w: 840, h: 340, text: "Add your content", fontSize: 22 }, 2),
      ];
    case "two-column":
      return [
        el({ role: "title", x: 60, y: 40, w: 840, h: 70, text: "Slide title", fontSize: 36, bold: true }, 1),
        el({ role: "body", x: 60, y: 130, w: 405, h: 340, text: "Left column", fontSize: 20 }, 2),
        el({ role: "body", x: 495, y: 130, w: 405, h: 340, text: "Right column", fontSize: 20 }, 3),
      ];
    case "section":
      return [
        el({ role: "title", x: 80, y: 210, w: 800, h: 90, text: "Section title", fontSize: 46, bold: true }, 1),
      ];
    default:
      return [];
  }
}

/**
 * The largest font size, at most `max`, at which text should fit a box: a rough measure, with an average character
 * about half the font size wide.
 */
export function fittingFontSize(text: string, w: number, h: number, max: number, min = 12, lineHeight = 1.3): number {
  for (let size = max; size > min; size--) {
    const perLine = Math.max(1, Math.floor(w / (size * 0.52)));
    const lines = text.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / perLine)), 0);
    if (lines * size * lineHeight <= h) return size;
  }
  return min;
}

/** Without the keys that are not set, so they are not stored. */
const dropUnset = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/** Builds the Y.Map for a new slide, with its placeholders' text when given. Must be inserted into a document before reading. */
export function createSlide(layout: SlideLayout, fill?: { title?: string; body?: string; notes?: string }): Y.Map<unknown> {
  const slide = new Y.Map<unknown>();
  slide.set("id", newId());
  slide.set("layout", layout);
  slide.set("background", "");
  slide.set("notes", fill?.notes ?? "");
  const elements = new Y.Map<SlideElement>();
  for (const e of layoutElements(layout)) {
    const text = e.role === "title" ? fill?.title : e.role === "body" ? fill?.body : undefined;
    if (text === undefined) {
      elements.set(e.id, e);
      continue;
    }
    const filled = withParas(e, e.role === "title" ? fromMarkdown(text, { lists: false }) : pointsFrom(text));
    // Long text is made smaller so all of it shows inside its box.
    const fontSize = filled.text && e.fontSize ? fittingFontSize(filled.text, e.w - (filled.rich ? e.fontSize * LIST_INDENT : 0), e.h, e.fontSize) : e.fontSize;
    elements.set(e.id, dropUnset({ ...filled, fontSize }));
  }
  slide.set("elements", elements);
  return slide;
}

/* ------------------------ Initial state & text ------------------------ */

/** Encoded Yjs state a newly created file of this kind starts from. */
export function createInitialState(kind: FileKind): Uint8Array | null {
  if (kind !== "sheet" && kind !== "slides") return null;
  const doc = new Y.Doc();
  if (kind === "sheet") {
    doc.getArray<SheetTab>(SHEETS_TABS).push([{ id: "s1", name: "Sheet1" }]);
  } else {
    const meta = doc.getMap(SLIDES_META);
    meta.set("theme", SLIDE_THEMES[0]!.id);
    meta.set("master", SLIDE_THEMES[0]!.master);
    doc.getArray(SLIDES_LIST).push([createSlide("title")]);
  }
  const state = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return state;
}

/** The chart that a block of a document is. */
const chartIn = (node: unknown) => (node instanceof Y.XmlElement && node.nodeName === DOC_CHART ? readDocChart(node.getAttribute("chart")) : null);

function xmlText(node: Y.XmlFragment | Y.XmlElement | Y.XmlText | Y.XmlHook, out: string[]): void {
  if (node instanceof Y.XmlText) {
    out.push(node.toString().replace(/<[^>]+>/g, ""));
    return;
  }
  if (node instanceof Y.XmlHook) return;
  const chart = chartIn(node);
  if (chart) out.push(chartLines(chart).join("\n"));
  for (const child of node.toArray()) xmlText(child as Y.XmlElement | Y.XmlText, out);
  out.push("\n");
}

/**
 * A file's content as readable text, for use as reference material: a document as its text, a spreadsheet as
 * rows per sheet tab with their row numbers, a presentation slide by slide.
 */
export function referenceText(kind: FileKind, doc: Y.Doc, limit = 20_000): { text: string; truncated: boolean } {
  let text: string;
  if (kind === "sheet") {
    const bySheet = new Map<string, Map<number, Map<number, string>>>();
    doc.getMap<CellData>(SHEETS_CELLS).forEach((cell, key) => {
      const at = parseCellKey(key);
      if (!at || !cell?.v) return;
      let rows = bySheet.get(at.sheetId);
      if (!rows) bySheet.set(at.sheetId, (rows = new Map()));
      let row = rows.get(at.row);
      if (!row) rows.set(at.row, (row = new Map()));
      row.set(at.col, cell.v);
    });
    const parts: string[] = [];
    doc.getArray<SheetTab | Y.Map<unknown>>(SHEETS_TABS).forEach((tab) => {
      const id = String(tab instanceof Y.Map ? tab.get("id") : tab.id);
      const name = String(tab instanceof Y.Map ? tab.get("name") : tab.name);
      const rows = bySheet.get(id);
      if (!rows) return;
      parts.push(`Sheet "${name}" (${rows.size} rows with content)`);
      for (const r of [...rows.keys()].sort((a, b) => a - b)) {
        const row = rows.get(r)!;
        const last = Math.max(...row.keys());
        parts.push(`${r + 1}: ${Array.from({ length: last + 1 }, (_, c) => (row.get(c) ?? "").replace(/\s+/g, " ")).join(" | ")}`);
      }
      parts.push("");
    });
    text = parts.join("\n");
  } else if (kind === "slides") {
    const parts: string[] = [];
    const cells = readTableCells(doc);
    slideMaps(doc).forEach((slide, i) => {
      parts.push(`Slide ${i + 1}:`);
      const elements = slide.get("elements") as Y.Map<SlideElement> | undefined;
      const list: SlideElement[] = [];
      elements?.forEach((e) => list.push(e));
      for (const e of list.sort((a, b) => a.y - b.y || a.x - b.x)) {
        const table = joinTable(e, cells.get(e.id));
        if (table) parts.push(...tableTexts(table).map((row) => row.map((t) => t.replace(/\s+/g, " ").trim()).join(" | ")));
        else if (e.chart) parts.push(...chartLines(e.chart));
        else if (e.text?.trim()) parts.push(e.text.trim());
      }
      const notes = slide.get("notes");
      if (typeof notes === "string" && notes.trim()) parts.push(`Speaker notes: ${notes.trim()}`);
      parts.push("");
    });
    text = parts.join("\n");
  } else {
    text = extractText(kind, doc, limit + 1);
  }
  text = text.trim();
  return text.length > limit ? { text: text.slice(0, limit), truncated: true } : { text, truncated: false };
}

/** The slides of a deck. Anything else that got into the list is passed over, as in the editor: one bad entry must not keep a deck from being saved. */
const slideMaps = (doc: Y.Doc) => doc.getArray<unknown>(SLIDES_LIST).toArray().filter((slide): slide is Y.Map<unknown> => slide instanceof Y.Map);

/** Plain text of a collaborative document, used for full-text search. */
export function extractText(kind: FileKind, doc: Y.Doc, limit = 200_000): string {
  const out: string[] = [];
  if (kind === "doc") {
    xmlText(doc.getXmlFragment(DOC_FRAGMENT), out);
  } else if (kind === "sheet") {
    doc.getMap<CellData>(SHEETS_CELLS).forEach((cell) => {
      if (cell?.v && !cell.v.startsWith("=")) out.push(cell.v, " ");
    });
  } else if (kind === "slides") {
    const cells = readTableCells(doc);
    slideMaps(doc).forEach((slide) => {
      const elements = slide.get("elements") as Y.Map<SlideElement> | undefined;
      elements?.forEach((e) => {
        if (e.text) out.push(e.text, "\n");
        if (e.chart) out.push(chartLines(e.chart).join("\n"), "\n");
        const table = joinTable(e, cells.get(e.id));
        if (table) for (const row of tableTexts(table)) out.push(row.filter(Boolean).join(" "), "\n");
      });
      const notes = slide.get("notes");
      if (typeof notes === "string" && notes) out.push(notes, "\n");
    });
  }
  return out.join("").replace(/[ \t]+/g, " ").replace(/\n{2,}/g, "\n").trim().slice(0, limit);
}

function xmlBlockText(node: Y.XmlElement | Y.XmlText | Y.XmlHook): string {
  if (node instanceof Y.XmlText) return (node.toDelta() as { insert: unknown }[]).map((d) => (typeof d.insert === "string" ? d.insert : "")).join("");
  const chart = chartIn(node);
  if (chart) return chartLines(chart).join("\n");
  if (node instanceof Y.XmlElement) return node.toArray().map(xmlBlockText).join("");
  return "";
}

/** The text of each top-level block of a document. Used to tell what changed in an original since it was translated. */
export function docBlockTexts(doc: Y.Doc): string[] {
  return doc
    .getXmlFragment(DOC_FRAGMENT)
    .toArray()
    .map((n) => xmlBlockText(n).replace(/\s+/g, " ").trim());
}

/** Whether two versions of a document's blocks say the same thing, empty blocks aside. */
export function sameBlocks(a: string[], b: string[]): boolean {
  const x = a.filter(Boolean);
  const y = b.filter(Boolean);
  return x.length === y.length && x.every((t, i) => t === y[i]);
}
