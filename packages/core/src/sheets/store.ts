import * as Y from "yjs";
import {
  SHEETS_CELLS, SHEETS_CF, SHEETS_CHARTS, SHEETS_COLS, SHEETS_DV, SHEETS_MERGES, SHEETS_PICTURES, SHEETS_ROWS, SHEETS_SETTINGS, SHEETS_TABS, DEFAULT_COL_W, Merges, OPPOSITE, ROW_H, RowLines, bordersBetween, cellKey, chartSource, cleanPaper, isInside, isOneCell, mergeParts, rangesTouch, newId, sameRange, parseCellKey, parseCsv, sidesFor, toCsv,
  type BorderLine, type BorderPlace, type BorderSide, type CellBorder, type CellData, type CellMerge, type CellRange, type CellStyle, type ChartDef, type ConditionalFormat, type DataValidation, type MergeWay, type Paper, type SheetFilter, type SheetPicture, type SheetTab,
} from "../index";
import { MAX_COLS, formatDate, commaNumberToPlain, dayFirstToIso, isCurrency, isDateFormat, isDayFirst, quoteSheetName, hasBrokenRef, isFormula, moveFormulaRefs, parseLiteral, parseNumeric, parseRangeA1, rangeToA1, renameSheetInFormula, restructureFormula, shiftFormula, type Scalar, type SheetTest } from "../formula";
import { suggestKind, withLook, type ChartLook, type LookPatch } from "../chart";
import { ASSISTANT_ORIGIN } from "../sync";
import { createEngineHost, type EngineAnswer, type EngineQuery, type EngineRequest, type EngineResponse, type RawCell } from "../formula";
import { chartDataOf } from "./chart-data";
import { formatDefaults, formatValue, matchesRule, type Display, type FormatDefaults, dateKind } from "./format";
import { MAX_ROW_H, MIN_ROW_H, RowFit, mayGrow, type FitCell } from "./rowFit";

/** How a spreadsheet prints. */
export interface SheetPage {
  paper: Paper;
  /** Print the column letters and row numbers. */
  headings: boolean;
  /** Shrink a sheet wider than the paper so every column fits on one page across. */
  fit: boolean;
  /** Print the faint lines between all cells. Borders are printed either way. */
  gridlines: boolean;
}

export { DEFAULT_COL_W, ROW_H };
export const HEAD_H = 26;
export const HEAD_W = 48;
export const MIN_COL_W = 32;

const BASE_ROWS = 1000;
const BASE_COLS = 26;
const MAX_GRID_ROWS = 500_000;
const CLIPBOARD_MIME = "application/x-gleamsuite-cells";
/** Above this many cells, range operations visit only cells that already exist. */
export const DENSE_LIMIT = 20_000;

/** Where a chart or picture is, in pixels from the first cell's corner. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The part of the sheet a frozen pane shows, from the first cell's corner. */
export interface Within {
  w: number;
  h: number;
}

export type Topic = "data" | "sel" | "edit" | "layout" | "charts" | "floating";

export interface Pos {
  row: number;
  col: number;
}

export interface Editing extends Pos {
  sheetId: string;
  text: string;
  /** True while the formula bar, not the in-cell editor, has the focus. */
  inBar: boolean;
  /** Span of the reference last inserted by clicking cells; the next click replaces it. */
  pick?: { start: number; end: number };
}

/** Characters after which a click on the grid inserts a cell reference into the formula. */
const REF_OPENERS = "=+-*/^&(,:<>";

const REF_PATTERN = /\$?[A-Za-z]{1,3}\$?\d{1,7}(?::\$?[A-Za-z]{1,3}\$?\d{1,7})?/g;

/** Cell references in a formula, outside string literals, in order of appearance. */
export function formulaRefs(text: string): CellRange[] {
  if (!text.startsWith("=")) return [];
  const out: CellRange[] = [];
  const code = text.replace(/"[^"]*"?/g, (m) => " ".repeat(m.length));
  for (const m of code.matchAll(REF_PATTERN)) {
    const before = code[m.index - 1];
    const after = code[m.index + m[0].length];
    if ((before && /[A-Za-z0-9_.]/.test(before)) || (after && /[A-Za-z0-9_(]/.test(after))) continue;
    const range = parseRangeA1(m[0].replace(/\$/g, "").toUpperCase());
    if (range) out.push(range);
  }
  return out;
}

interface ClipboardPayload {
  r1: number;
  c1: number;
  cells: (CellData | null)[][];
  /** Merged cells, counted from the first cell copied. */
  merges?: CellRange[];
  /** Set when the cells were cut: pasting them is a move, and formulas that pointed at them follow. */
  cut?: string;
}

const vkey = (row: number, col: number) => row * MAX_COLS + col;
const shiftRange = (r: CellRange, dRow: number, dCol: number): CellRange => ({ r1: r.r1 + dRow, c1: r.c1 + dCol, r2: r.r2 + dRow, c2: r.c2 + dCol });

export const MAX_FROZEN = 20;
/** Frozen rows and columns must leave this much of the window for the rest, or nothing could be scrolled into view. */
const MIN_SCROLL_H = 72;
const MIN_SCROLL_W = 96;
const NO_ROWS: number[] = [];

/** Whether a rule accepts what a cell holds, given as its text and its value. */
function allows(rule: DataValidation, text: string, value: Scalar): boolean {
  if (rule.kind === "list") {
    const wanted = text.trim().toLowerCase();
    return (rule.values ?? []).some((v) => v.trim().toLowerCase() === wanted);
  }
  if (typeof value !== "number") return false;
  return (rule.min === undefined || value >= rule.min) && (rule.max === undefined || value <= rule.max);
}

/** A rule in words: "one of: Open, Closed" or "a number from 1 to 10". */
export function describeRule(rule: Pick<DataValidation, "kind" | "values" | "min" | "max">): string {
  if (rule.kind === "list") {
    const values = rule.values ?? [];
    return `one of: ${values.slice(0, 8).join(", ")}${values.length > 8 ? ", …" : ""}`;
  }
  if (rule.min !== undefined && rule.max !== undefined) return `a number from ${rule.min} to ${rule.max}`;
  if (rule.min !== undefined) return `a number of ${rule.min} or more`;
  if (rule.max !== undefined) return `a number of ${rule.max} or less`;
  return "a number";
}

function cleanStyle(style: CellStyle | undefined): CellStyle | undefined {
  if (!style) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(style)) {
    if (v === undefined || v === false || v === "" || (k === "format" && v === "auto")) continue;
    if (k === "border" && !Object.keys(v as CellBorder).length) continue;
    out[k] = v;
  }
  return Object.keys(out).length ? (out as CellStyle) : undefined;
}

export const normalizeRange = (a: Pos, b: Pos): CellRange => ({
  r1: Math.min(a.row, b.row),
  c1: Math.min(a.col, b.col),
  r2: Math.max(a.row, b.row),
  c2: Math.max(a.col, b.col),
});

export const rangeSize = (r: CellRange) => (r.r2 - r.r1 + 1) * (r.c2 - r.c1 + 1);

/** The spreadsheet a store works on. */
export interface SheetFile {
  doc: Y.Doc;
  readOnly: boolean;
  /** Tells the others in the file which cell the person is on. */
  awareness?: { setLocalStateField(field: string, value: unknown): void };
}

/** What a store needs of a formula worker. */
export interface EngineWorker {
  onmessage: ((event: { data: EngineResponse }) => void) | null;
  onerror: (() => void) | null;
  postMessage(msg: EngineRequest): void;
  terminate(): void;
}

export interface StoreOptions {
  /** Starts a worker for the formulas. Without one, or when it cannot start, they are worked out right here. */
  startWorker?: () => EngineWorker;
  /** The time zone that today and now are in, for formulas worked out right here. */
  zone?: string;
}

/** Where cells are copied to and pasted from. */
export interface Clipboard {
  setData(type: string, text: string): void;
  getData(type: string): string;
}

/**
 * Everything the Sheets UI shares: the Yjs types, computed values coming back
 * from the formula worker, selection and editing state. Components subscribe
 * to a topic and re-render when it changes; nothing is kept in per-cell React state.
 */
export class SheetStore {
  readonly doc: Y.Doc;
  readonly tabs: Y.Array<SheetTab>;
  readonly cells: Y.Map<CellData>;
  readonly cols: Y.Map<number>;
  /** Row heights set by hand. */
  readonly rows: Y.Map<number>;
  readonly charts: Y.Array<ChartDef>;
  readonly pictures: Y.Array<SheetPicture>;
  readonly dv: Y.Array<DataValidation>;
  readonly merges: Y.Array<CellMerge>;
  /** Told when typed input is refused by a validation rule. Set by the editor, which can show a message. */
  onReject: (message: string) => void = () => {};
  private hiddenCache: { data: number; layout: number; sheet: string; rows: number[] } | null = null;
  private dvCache: { version: number; sheet: string; rules: DataValidation[] } | null = null;
  readonly cf: Y.Array<ConditionalFormat>;
  readonly readOnly: boolean;

  activeSheet: string;
  anchor: Pos = { row: 0, col: 0 };
  focus: Pos = { row: 0, col: 0 };
  editing: Editing | null = null;
  /** Cell the grid should scroll into view after the next selection change. */
  reveal: Pos | null = null;
  focusGrid: () => void = () => {};
  pageRows = 20;
  scroll = { left: 0, top: 0 };
  /** The part of the window that shows cells, and the rows and columns really kept in place in it. Set by the grid. */
  room: { w: number; h: number } | null = null;
  pinned = { rows: 0, cols: 0, w: 0, h: 0 };
  /** The chart or picture being dragged, and where it is now. It can be drawn in more than one part of the grid. */
  floating: { id: string; box: Box } | null = null;

  readonly undoManager: Y.UndoManager;
  private readonly values = new Map<string, Map<number, Scalar>>();
  private readonly extents = new Map<string, Pos>();
  private readonly grown = new Map<string, { rows: number; cols: number }>();
  private readonly saved = new Map<string, { anchor: Pos; focus: Pos; wholeLines: boolean }>();
  private readonly versions: Record<Topic, number> = { data: 0, sel: 0, edit: 0, layout: 0, charts: 0, floating: 0 };
  private readonly listeners: Record<Topic, Set<() => void>> = {
    data: new Set(), sel: new Set(), edit: new Set(), layout: new Set(), charts: new Set(), floating: new Set(),
  };
  private widthCache: { version: number; sheet: string; map: Map<number, number> } | null = null;
  private ruleCache: { version: number; sheet: string; rules: ConditionalFormat[] } | null = null;
  /** The cells last cut, until they are pasted or something else is cut or copied. */
  private cutSource: { stamp: string; sheetId: string; range: CellRange } | null = null;
  private asked = 0;
  private readonly asking = new Map<number, { resolve: (answer: EngineAnswer) => void; reject: (why: Error) => void }>();
  /** Why the formulas are not worked out any more. */
  private broken: string | null = null;
  private worker: EngineWorker | null = null;
  private post: (msg: EngineRequest) => void = () => {};
  protected readonly cleanup: (() => void)[] = [];

  constructor(private readonly source: SheetFile, private readonly options: StoreOptions = {}) {
    this.doc = source.doc;
    this.readOnly = source.readOnly;
    this.tabs = this.doc.getArray<SheetTab>(SHEETS_TABS);
    this.cells = this.doc.getMap<CellData>(SHEETS_CELLS);
    this.cols = this.doc.getMap<number>(SHEETS_COLS);
    this.rows = this.doc.getMap<number>(SHEETS_ROWS);
    this.charts = this.doc.getArray<ChartDef>(SHEETS_CHARTS);
    this.pictures = this.doc.getArray<SheetPicture>(SHEETS_PICTURES);
    this.cf = this.doc.getArray<ConditionalFormat>(SHEETS_CF);
    this.dv = this.doc.getArray<DataValidation>(SHEETS_DV);
    this.merges = this.doc.getArray<CellMerge>(SHEETS_MERGES);
    this.settings = this.doc.getMap<string>(SHEETS_SETTINGS);
    this.readDefaults();
    this.undoManager = new Y.UndoManager([this.cells, this.cols, this.rows, this.charts, this.pictures, this.cf, this.dv, this.merges, this.tabs, this.settings], { trackedOrigins: new Set<unknown>([this, ASSISTANT_ORIGIN]), captureTimeout: 0 });

    if (this.tabs.length === 0 && !this.readOnly) this.tabs.push([{ id: "s1", name: "Sheet1" }]);
    this.activeSheet = this.tabs.length ? this.tabs.get(0).id : "s1";

    this.startEngine();
    this.loadAll();

    const onCells = (event: Y.YMapEvent<CellData>) => {
      const batches: Record<string, RawCell[]> = {};
      const rowsBefore = this.rowCount;
      const colsBefore = this.colCount;
      event.keysChanged.forEach((key) => {
        const pos = parseCellKey(key);
        if (!pos) return;
        const raw = this.cells.get(key)?.v || null;
        this.noteLiteral(pos.sheetId, pos.row, pos.col, raw);
        this.noteFit(pos.sheetId, pos.row, pos.col);
        (batches[pos.sheetId] ??= []).push([pos.row, pos.col, raw]);
      });
      this.post({ type: "set", sheets: batches });
      // A paste, import or remote edit beyond the current grid makes it longer or wider.
      if (this.rowCount !== rowsBefore || this.colCount !== colsBefore) this.emit("layout");
      this.emit("data");
    };
    const onTabs = () => {
      this.postSheets();
      if (!this.sheets.some((t) => t.id === this.activeSheet) && this.tabs.length) {
        this.setActiveSheet(this.tabs.get(0).id);
      }
      // A column may have been hidden or shown, and wrapped text in it counts or no longer does.
      this.fit.again();
      this.emit("layout");
    };
    const onCols = (event: Y.YMapEvent<number>) => {
      for (const id of new Set([...event.keysChanged].map((key) => key.slice(0, key.lastIndexOf("!"))))) this.fit.again(id);
      this.emit("layout");
      this.emit("data");
    };
    const onRows = () => {
      this.handHeights.clear();
      this.emit("layout");
      this.emit("data");
    };
    const onCf = () => {
      // Bold text is wider, so a rule can add a line.
      this.fit.again();
      this.emit("data");
    };
    const onMerges = () => {
      this.mergeCache.clear();
      // Text that wraps has the width of the merged cell.
      this.fit.again();
      this.emit("layout");
      this.emit("data");
      this.emit("sel");
    };
    const onCharts = () => this.emit("charts");
    this.cells.observe(onCells);
    this.tabs.observe(onTabs);
    this.cols.observe(onCols);
    this.rows.observe(onRows);
    this.cf.observe(onCf);
    this.dv.observe(onCf);
    this.merges.observe(onMerges);
    this.charts.observe(onCharts);
    this.pictures.observe(onCharts);
    const onSettings = () => {
      this.readDefaults();
      this.emit("data");
      this.emit("sel");
    };
    this.settings.observe(onSettings);
    this.cleanup.push(
      () => this.settings.unobserve(onSettings),
      () => this.cells.unobserve(onCells),
      () => this.tabs.unobserve(onTabs),
      () => this.cols.unobserve(onCols),
      () => this.rows.unobserve(onRows),
      () => this.cf.unobserve(onCf),
      () => this.dv.unobserve(onCf),
      () => this.merges.unobserve(onMerges),
      () => this.charts.unobserve(onCharts),
      () => this.pictures.unobserve(onCharts),
      () => clearTimeout(this.fitTimer),
    );
    this.publishCell();
  }

  /* ------------------------- spreadsheet-wide formats ------------------------ */

  readonly settings: Y.Map<string>;
  /** The currency and date format of cells that name none, and (from the date format) whether typed dates are day first. */
  defaults: FormatDefaults = {};

  private readDefaults(): void {
    this.defaults = formatDefaults(this.settings);
  }

  /** How the spreadsheet prints: the paper, whether the A, B, C and 1, 2, 3 headings show, and whether a wide sheet is shrunk to one page across. */
  pageSetup(): SheetPage {
    const s = this.settings;
    return {
      paper: cleanPaper({ size: s.get("paper"), landscape: s.get("landscape") === "true", margin: s.get("margin") }),
      headings: s.get("printHeadings") !== "false",
      fit: s.get("printFit") !== "false",
      gridlines: s.get("printGridlines") !== "false",
    };
  }

  setPageSetup(patch: Partial<SheetPage>): void {
    if (this.readOnly) return;
    this.transact(() => {
      if (patch.paper) {
        const paper = cleanPaper(patch.paper);
        this.settings.set("paper", paper.size);
        this.settings.set("landscape", String(paper.landscape));
        this.settings.set("margin", paper.margin);
      }
      if (patch.headings !== undefined) this.settings.set("printHeadings", String(patch.headings));
      if (patch.fit !== undefined) this.settings.set("printFit", String(patch.fit));
      if (patch.gridlines !== undefined) this.settings.set("printGridlines", String(patch.gridlines));
    });
  }

  /** `numbers: null` goes back to following each reader's browser. */
  setDefaults(next: Omit<FormatDefaults, "numbers"> & { numbers?: FormatDefaults["numbers"] | null }): void {
    if (this.readOnly) return;
    this.transact(() => {
      if (next.numbers === null) this.settings.delete("numbers");
      else if (next.numbers) this.settings.set("numbers", next.numbers);
      if (next.currency !== undefined && isCurrency(next.currency)) this.settings.set("currency", next.currency);
      if (next.dateFormat !== undefined && isDateFormat(next.dateFormat)) this.settings.set("dateFormat", next.dateFormat);
    });
  }

  /**
   * What was typed or pasted, rewritten the way cells store it: a slash date read day first when this spreadsheet's
   * dates are, and "12,50" read as a number when its numbers use a decimal comma.
   */
  private typed(raw: string): string {
    if (isFormula(raw) || raw.charCodeAt(0) === 39) return raw;
    if (this.defaults.numbers === "comma") {
      const plain = commaNumberToPlain(raw);
      if (plain !== null) return plain;
    }
    return isDayFirst(this.defaults.dateFormat) ? dayFirstToIso(raw) ?? raw : raw;
  }

  /** Measures the rows again, for when a font has arrived. */
  refit(): void {
    this.fit.again();
    this.emit("layout");
  }

  destroy(): void {
    this.cleanup.forEach((fn) => fn());
    this.worker?.terminate();
    this.worker = null;
    this.post = () => {};
    this.undoManager.destroy();
  }

  /* ----------------------------- subscriptions ----------------------------- */

  subscribe(topic: Topic, listener: () => void): () => void {
    this.listeners[topic].add(listener);
    return () => this.listeners[topic].delete(listener);
  }

  version(topic: Topic): number {
    return this.versions[topic];
  }

  emit(topic: Topic): void {
    this.versions[topic]++;
    this.listeners[topic].forEach((l) => l());
  }

  /* -------------------------------- engine -------------------------------- */

  private startEngine(): void {
    const local = () => {
      this.worker?.terminate();
      this.worker = null;
      this.post = createEngineHost((msg) => this.onValues(msg), this.options.zone);
    };
    if (!this.options.startWorker) return local();
    try {
      const worker = this.options.startWorker();
      worker.onmessage = (event) => this.onValues(event.data);
      worker.onerror = () => {
        // The worker script could not load: compute on this thread instead.
        local();
        this.loadAll();
      };
      this.worker = worker;
      this.post = (msg) => worker.postMessage(msg);
    } catch {
      local();
    }
  }

  /** Tab names decide what "Sales!A1" means, so the engine hears of every change to them. */
  private postSheets(): void {
    this.post({ type: "sheets", sheets: this.sheets.map((t) => ({ id: t.id, name: t.name })) });
  }

  /** Asks the engine something only it knows: what a formula would give, what a cell reads, what reads it. */
  ask<K extends EngineQuery["kind"]>(query: Extract<EngineQuery, { kind: K }>): Promise<Extract<EngineAnswer, { kind: K }>> {
    if (this.broken) return Promise.reject(new Error(this.broken));
    return new Promise((resolve, reject) => {
      const id = ++this.asked;
      this.asking.set(id, { resolve: resolve as (answer: EngineAnswer) => void, reject });
      this.post({ type: "ask", id, query });
    });
  }

  /** No more answers come from the formulas: whoever asks is told why. */
  giveUp(why: string): void {
    this.broken = why;
    const left = [...this.asking.values()];
    this.asking.clear();
    left.forEach(({ reject }) => reject(new Error(why)));
  }

  /** Waits until everything the formulas give is known. */
  async settled(): Promise<void> {
    await this.ask({ kind: "tryCells", cells: [] });
  }

  private loadAll(): void {
    this.postSheets();
    const batches: Record<string, RawCell[]> = {};
    this.cells.forEach((cell, key) => {
      const raw = cell?.v;
      if (!raw) return;
      const pos = parseCellKey(key);
      if (!pos) return;
      this.noteLiteral(pos.sheetId, pos.row, pos.col, raw);
      this.noteFit(pos.sheetId, pos.row, pos.col);
      (batches[pos.sheetId] ??= []).push([pos.row, pos.col, raw]);
    });
    this.post({ type: "set", sheets: batches });
    this.emit("data");
  }

  /** Shows typed literals at once; formulas keep their previous value until the engine answers. */
  private noteLiteral(sheetId: string, row: number, col: number, raw: string | null): void {
    let map = this.values.get(sheetId);
    if (!map) this.values.set(sheetId, (map = new Map()));
    if (!raw) {
      map.delete(vkey(row, col));
      return;
    }
    if (!isFormula(raw)) map.set(vkey(row, col), parseLiteral(raw));
    const extent = this.extents.get(sheetId);
    if (!extent) this.extents.set(sheetId, { row, col });
    else {
      if (row > extent.row) extent.row = row;
      if (col > extent.col) extent.col = col;
    }
  }

  private onValues(msg: EngineResponse): void {
    if (msg.type === "answer") {
      this.asking.get(msg.id)?.resolve(msg.answer);
      this.asking.delete(msg.id);
      return;
    }
    for (const [sheetId, cells] of Object.entries(msg.sheets)) {
      let map = this.values.get(sheetId);
      if (!map) this.values.set(sheetId, (map = new Map()));
      for (const [row, col, value] of cells) {
        if (value === null) map.delete(vkey(row, col));
        else map.set(vkey(row, col), value);
        this.noteFit(sheetId, row, col);
      }
    }
    this.emit("data");
  }

  /* --------------------------------- reads --------------------------------- */

  get sheets(): SheetTab[] {
    // Two people changing one tab at the same moment can leave it listed twice; the first entry is the tab.
    const seen = new Set<string>();
    return this.tabs.toArray().filter((tab) => !seen.has(tab.id) && seen.add(tab.id));
  }

  sheetName(id = this.activeSheet): string {
    return this.sheets.find((t) => t.id === id)?.name ?? "Sheet";
  }

  getCell(row: number, col: number, sheetId = this.activeSheet): CellData | undefined {
    return this.cells.get(cellKey(sheetId, row, col));
  }

  getRaw(row: number, col: number, sheetId = this.activeSheet): string {
    return this.cells.get(cellKey(sheetId, row, col))?.v ?? "";
  }

  getValue(row: number, col: number, sheetId = this.activeSheet): Scalar {
    return this.values.get(sheetId)?.get(vkey(row, col)) ?? null;
  }

  display(row: number, col: number, sheetId = this.activeSheet): Display {
    const cell = this.getCell(row, col, sheetId);
    const kind = this.dateKindAt(row, col, sheetId);
    return formatValue(this.getValue(row, col, sheetId), kind && cell?.s?.format !== kind ? { ...cell?.s, format: kind } : cell?.s, cell?.v, this.defaults);
  }

  /**
   * Whether a cell reads as a date. Besides what the cell itself says, a formula that is one cell plus or minus a
   * number ("=E1+30") is a date when that cell is.
   */
  dateKindAt(row: number, col: number, sheetId = this.activeSheet, depth = 0): "date" | "datetime" | null {
    const cell = this.getCell(row, col, sheetId);
    const kind = dateKind(cell?.s, cell?.v);
    if (kind || depth > 4 || !cell?.v || (cell.s?.format && cell.s.format !== "auto")) return kind;
    const hit = /^=\s*\$?([A-Za-z]{1,3})\$?(\d+)\s*([+-]\s*[\d.]+\s*)?$/.exec(cell.v);
    const ref = hit ? parseRangeA1(`${hit[1]}${hit[2]}`) : null;
    return ref ? this.dateKindAt(ref.r1, ref.c1, sheetId, depth + 1) : null;
  }

  /** Bottom-right corner of the cells ever filled in a sheet (never shrinks during a session). */
  extent(sheetId = this.activeSheet): Pos {
    return this.extents.get(sheetId) ?? { row: 0, col: 0 };
  }

  /** Smallest range from A1 that holds every non-empty cell, or null for an empty sheet. */
  usedRange(sheetId = this.activeSheet): CellRange | null {
    let r2 = -1;
    let c2 = -1;
    this.cells.forEach((cell, key) => {
      if (!cell?.v) return;
      const pos = parseCellKey(key);
      if (!pos || pos.sheetId !== sheetId) return;
      if (pos.row > r2) r2 = pos.row;
      if (pos.col > c2) c2 = pos.col;
    });
    return r2 < 0 ? null : { r1: 0, c1: 0, r2, c2 };
  }

  /** The part of a sheet to print: every cell with something in it, and empty ones with borders, as in a blank form. */
  printRange(sheetId = this.activeSheet): CellRange | null {
    const used = this.usedRange(sheetId);
    let r2 = -1;
    let c2 = -1;
    this.cells.forEach((cell, key) => {
      if (!cell?.s?.border) return;
      const pos = parseCellKey(key);
      if (pos?.sheetId !== sheetId) return;
      r2 = Math.max(r2, pos.row);
      c2 = Math.max(c2, pos.col);
    });
    // A title across the table reaches as far as its merged cell does.
    for (const m of this.mergesOf(sheetId).list) {
      if (m.r1 > Math.max(r2, used?.r2 ?? -1) || m.c1 > Math.max(c2, used?.c2 ?? -1)) continue;
      r2 = Math.max(r2, m.r2);
      c2 = Math.max(c2, m.c2);
    }
    if (r2 < 0) return used;
    // Borders on whole columns or rows go on long after the table ends, and are not worth pages of empty lines.
    const rows = r2 - (used?.r2 ?? 0) <= 200 ? r2 : -1;
    const cols = c2 - (used?.c2 ?? 0) <= 40 ? c2 : -1;
    return { r1: 0, c1: 0, r2: Math.max(rows, used?.r2 ?? 0), c2: Math.max(cols, used?.c2 ?? 0) };
  }

  /** Existing cells inside a range. */
  private existing(range: CellRange, sheetId: string): { row: number; col: number; data: CellData }[] {
    const out: { row: number; col: number; data: CellData }[] = [];
    if (rangeSize(range) <= DENSE_LIMIT) {
      for (let row = range.r1; row <= range.r2; row++) {
        for (let col = range.c1; col <= range.c2; col++) {
          const data = this.cells.get(cellKey(sheetId, row, col));
          if (data) out.push({ row, col, data });
        }
      }
      return out;
    }
    this.cells.forEach((data, key) => {
      const pos = parseCellKey(key);
      if (!pos || pos.sheetId !== sheetId) return;
      if (pos.row < range.r1 || pos.row > range.r2 || pos.col < range.c1 || pos.col > range.c2) return;
      out.push({ row: pos.row, col: pos.col, data });
    });
    return out;
  }

  get rules(): ConditionalFormat[] {
    const version = this.versions.data;
    if (!this.ruleCache || this.ruleCache.version !== version || this.ruleCache.sheet !== this.activeSheet) {
      this.ruleCache = {
        version,
        sheet: this.activeSheet,
        rules: this.cf.toArray().filter((r) => r.sheetId === this.activeSheet),
      };
    }
    return this.ruleCache.rules;
  }

  /** A cell's colours and weight as drawn, with the first highlight rule that fits it applied. */
  look(row: number, col: number, sheetId = this.activeSheet): { bg?: string; color?: string; bold?: boolean } {
    const s = this.getCell(row, col, sheetId)?.s;
    const out = { bg: s?.bg, color: s?.color, bold: s?.bold };
    const rules = sheetId === this.activeSheet ? this.rules : this.cf.toArray().filter((r) => r.sheetId === sheetId);
    for (const rule of rules) {
      const q = rule.range;
      if (row < q.r1 || row > q.r2 || col < q.c1 || col > q.c2 || !matchesRule(rule, this.getValue(row, col, sheetId))) continue;
      if (rule.bg) out.bg = rule.bg;
      if (rule.color) out.color = rule.color;
      if (rule.bold) out.bold = true;
      break;
    }
    return out;
  }

  /* -------------------------------- row heights ------------------------------- */

  private readonly fit = new RowFit();
  private fitTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly handHeights = new Map<string, Map<number, number>>();
  private heightCache: { fit: Map<number, number>; hand: Map<number, number>; all: Map<number, number> } | null = null;
  private lineCache: { hidden: number[]; tall: Map<number, number>; lines: RowLines } | null = null;

  private noteFit(sheetId: string, row: number, col: number): void {
    this.fit.note(sheetId, row, col, mayGrow(this.cells.get(cellKey(sheetId, row, col))?.s, this.getValue(row, col, sheetId)));
  }

  /** The rows of a tab that need more than the usual height for their text. With `all`, measuring is not spread out. */
  fittedHeights(sheetId = this.activeSheet, all = false): Map<number, number> {
    const hidden = new Set(this.tab(sheetId)?.hiddenCols);
    const merges = this.mergesOf(sheetId);
    const read = (row: number, col: number): FitCell | null => {
      const value = this.getValue(row, col, sheetId);
      if (value === null || value === "" || hidden.has(col)) return null;
      // Merged cells wrap at their full width. Over several rows, no single one of them has to make room.
      const m = merges.at(row, col);
      if (m && (m.r1 !== m.r2 || m.c1 !== col)) return null;
      let width = 0;
      for (let c = col; c <= (m?.c2 ?? col); c++) if (!hidden.has(c)) width += this.cols.get(`${sheetId}!${c}`) ?? DEFAULT_COL_W;
      return {
        text: this.display(row, col, sheetId).text,
        isText: typeof value === "string",
        width,
        style: this.getCell(row, col, sheetId)?.s,
        bold: !!this.look(row, col, sheetId).bold,
      };
    };
    const later = () => {
      clearTimeout(this.fitTimer);
      this.fitTimer = setTimeout(() => this.emit("layout"), 30);
    };
    return this.fit.rows(sheetId, read, all ? undefined : later);
  }

  /** Heights set by hand on a tab. */
  setHeights(sheetId = this.activeSheet): Map<number, number> {
    let map = this.handHeights.get(sheetId);
    if (!map) {
      map = new Map();
      const prefix = `${sheetId}!`;
      for (const [key, height] of this.rows) if (key.startsWith(prefix)) map.set(Number(key.slice(prefix.length)), height);
      this.handHeights.set(sheetId, map);
    }
    return map;
  }

  /** The rows of the active tab as they are drawn. The same object is returned until a row moves. */
  get lines(): RowLines {
    const fit = this.fittedHeights();
    const hand = this.setHeights();
    if (this.heightCache?.fit !== fit || this.heightCache.hand !== hand) {
      this.heightCache = { fit, hand, all: hand.size ? new Map([...fit, ...hand]) : fit };
    }
    const tall = this.heightCache!.all;
    const hidden = this.hiddenRows;
    const cache = this.lineCache;
    if (cache && cache.hidden === hidden && cache.tall === tall && cache.lines.count === this.rowCount) return cache.lines;
    this.lineCache = { hidden, tall, lines: new RowLines(this.rowCount, hidden, tall) };
    return this.lineCache.lines;
  }

  /** Gives rows a height, or with null lets them follow their text again. */
  setRowHeight(first: number, count: number, height: number | null, sheetId = this.activeSheet): void {
    if (this.readOnly) return;
    this.transact(() => {
      for (let row = first; row < Math.min(first + count, MAX_GRID_ROWS); row++) {
        const key = `${sheetId}!${row}`;
        if (height !== null) this.rows.set(key, Math.min(MAX_ROW_H, Math.max(MIN_ROW_H, Math.round(height))));
        else if (this.rows.has(key)) this.rows.delete(key);
      }
    });
  }

  /* ---------------------- frozen rows, filter, validation --------------------- */

  private tab(id = this.activeSheet): SheetTab | undefined {
    return this.sheets.find((t) => t.id === id);
  }

  private updateTab(id: string, patch: Partial<SheetTab>): void {
    const index = this.sheets.findIndex((t) => t.id === id);
    if (this.readOnly || index < 0) return;
    const next: SheetTab = { ...this.sheets[index]!, ...patch };
    for (const key of Object.keys(next) as (keyof SheetTab)[]) if (next[key] === undefined) delete next[key];
    this.transact(() => this.replaceTab(id, next));
  }

  /** Puts a tab's new record in its place. Any second entry for the same tab (left by two people editing at once) goes too. */
  private replaceTab(id: string, next: SheetTab | null): void {
    const raw = this.tabs.toArray();
    const first = raw.findIndex((t) => t.id === id);
    if (first < 0) return;
    for (let i = raw.length - 1; i >= first; i--) if (raw[i]!.id === id) this.tabs.delete(i, 1);
    if (next) this.tabs.insert(first, [next]);
  }

  /** How many rows at the top of the active tab stay in place. */
  get frozen(): number {
    return Math.max(0, Math.min(MAX_FROZEN, this.tab()?.frozen ?? 0));
  }

  /** How many columns at the left of the active tab stay in place. */
  get frozenCols(): number {
    return Math.max(0, Math.min(MAX_FROZEN, this.tab()?.frozenCols ?? 0));
  }

  /** Keeps rows at the top or columns at the left in place; what is left out stays as it is. */
  setFrozen(counts: { rows?: number; cols?: number }, sheetId = this.activeSheet): void {
    const patch: Partial<SheetTab> = {};
    const limit = (n: number) => Math.max(0, Math.min(MAX_FROZEN, Math.trunc(n))) || undefined;
    if (counts.rows !== undefined) patch.frozen = limit(counts.rows);
    if (counts.cols !== undefined) patch.frozenCols = limit(counts.cols);
    this.updateTab(sheetId, patch);
  }

  /** Whether rows or columns of this size can stay in place and leave enough of the window to scroll in. */
  canPin(axis: "row" | "col", size: number): boolean {
    if (!this.room) return true;
    return axis === "row" ? this.room.h - size >= MIN_SCROLL_H : this.room.w - size >= MIN_SCROLL_W;
  }

  /** Where a column of the active tab begins, counted from the first one. */
  leftOf(col: number): number {
    const hidden = this.hiddenCols;
    let x = 0;
    for (let c = 0; c < col; c++) if (!hidden.has(c)) x += this.widths.get(c) ?? DEFAULT_COL_W;
    return x;
  }

  setFloating(next: { id: string; box: Box } | null): void {
    this.floating = next;
    this.emit("floating");
  }

  get filter(): SheetFilter | undefined {
    return this.tab()?.filter;
  }

  /** Puts a filter on a table whose first row is its header, or removes the filter. */
  setFilter(range: CellRange | null, sheetId = this.activeSheet): void {
    this.updateTab(sheetId, { filter: range ? { range, hide: {} } : undefined });
  }

  /**
   * What a filter remembers a cell by: the value itself rather than how it is shown, so a hidden row stays hidden
   * for a reader with another number style, and after the column's format changes.
   */
  private filterKey(row: number, col: number, sheetId = this.activeSheet): string {
    const value = this.getValue(row, col, sheetId);
    if (typeof value !== "number") return this.display(row, col, sheetId).text;
    const kind = this.dateKindAt(row, col, sheetId);
    return kind ? formatDate(value, kind === "datetime") : String(value);
  }

  /** The shown values of a filter column that are hidden now. */
  filterHidden(col: number): Set<string> {
    const stored = new Set(this.filter?.hide[String(col)] ?? []);
    const rows = this.filterRows();
    const shown = new Set<string>();
    if (rows && stored.size) {
      for (let row = rows.r1; row <= rows.r2; row++) {
        const text = this.display(row, col).text;
        if (stored.has(this.filterKey(row, col)) || stored.has(text)) shown.add(text);
      }
    }
    return shown;
  }

  /** Hides the rows whose cell in `col` shows one of `values`; an empty list shows them all again. */
  setFilterHide(col: number, values: string[], sheetId = this.activeSheet): void {
    const filter = this.tab(sheetId)?.filter;
    if (!filter || col < filter.range.c1 || col > filter.range.c2) return;
    const hide = { ...filter.hide };
    const wanted = new Set(values);
    const keys = new Set<string>();
    const last = Math.max(filter.range.r2, this.extent(sheetId).row);
    for (let row = filter.range.r1 + 1; row <= last; row++) {
      const text = this.display(row, col, sheetId).text;
      if (wanted.delete(text)) keys.add(this.filterKey(row, col, sheetId));
      else if (values.includes(text)) keys.add(this.filterKey(row, col, sheetId));
    }
    // A value no row shows right now is kept as given.
    for (const value of wanted) keys.add(value);
    values = [...keys];
    if (values.length) hide[String(col)] = [...new Set(values)];
    else delete hide[String(col)];
    this.updateTab(sheetId, { filter: { range: filter.range, hide } });
  }

  /** The rows of a filter that hold data: everything under its header, down to the last used row. */
  filterRows(filter = this.filter): CellRange | null {
    if (!filter) return null;
    const last = Math.max(filter.range.r2, this.extent().row);
    return last > filter.range.r1 ? { ...filter.range, r1: filter.range.r1 + 1, r2: last } : null;
  }

  /** What the cells of a filter column show, each once, in order. */
  filterValues(col: number): string[] {
    const rows = this.filterRows();
    if (!rows) return [];
    const seen = new Set<string>();
    for (let row = rows.r1; row <= rows.r2 && seen.size < 2000; row++) seen.add(this.display(row, col).text);
    return [...seen].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  /** Rows of the active tab hidden by its filter or by hand, in order. The same array is returned until they change. */
  get hiddenRows(): number[] {
    const { data, layout } = this.versions;
    const cache = this.hiddenCache;
    if (cache && cache.data === data && cache.layout === layout && cache.sheet === this.activeSheet) return cache.rows;
    const filter = this.filter;
    const rows: number[] = [];
    const span = this.filterRows(filter);
    const tests = Object.entries(filter?.hide ?? {}).map(([col, values]) => ({ col: Number(col), values: new Set(values) }));
    if (span && tests.length) {
      for (let row = span.r1; row <= span.r2; row++) {
        if (tests.some((t) => t.values.has(this.filterKey(row, t.col)) || t.values.has(this.display(row, t.col).text))) rows.push(row);
      }
    }
    // Rows hidden by hand join the filter's.
    const manual = this.tab()?.hiddenRows;
    if (manual?.length) {
      const all = new Set(rows);
      for (const r of manual) if (Number.isInteger(r) && r >= 0) all.add(r);
      rows.length = 0;
      rows.push(...[...all].sort((a, b) => a - b));
    }
    const same = cache && cache.sheet === this.activeSheet && cache.rows.length === rows.length && cache.rows.every((r, i) => r === rows[i]);
    this.hiddenCache = { data, layout, sheet: this.activeSheet, rows: same ? cache.rows : rows.length ? rows : NO_ROWS };
    return this.hiddenCache.rows;
  }

  /** Rows hidden by hand on the active tab, not by its filter. */
  get handHiddenRows(): number[] {
    return this.tab()?.hiddenRows ?? NO_ROWS;
  }

  /** Columns hidden by hand on the active tab. The same set is returned until they change. */
  get hiddenCols(): Set<number> {
    const list = this.tab()?.hiddenCols;
    if (!this.hiddenColCache || this.hiddenColCache.list !== list) this.hiddenColCache = { list, set: new Set(list ?? []) };
    return this.hiddenColCache.set;
  }
  private hiddenColCache: { list: number[] | undefined; set: Set<number> } | null = null;

  /** Hides or shows `count` rows or columns from `first`, as Google Sheets' Hide row / Unhide rows. */
  setHidden(axis: "row" | "col", first: number, count: number, hide: boolean, sheetId = this.activeSheet): void {
    const tab = this.tab(sheetId);
    if (!tab || count < 1) return;
    const key = axis === "row" ? "hiddenRows" : "hiddenCols";
    const limit = axis === "row" ? MAX_GRID_ROWS : MAX_COLS;
    const set = new Set(tab[key] ?? []);
    for (let i = first; i < first + count && i < limit; i++) {
      if (hide) set.add(i);
      else set.delete(i);
    }
    // At least one column stays visible, or nothing could be selected.
    if (axis === "col" && set.size >= this.colCount) return;
    const list = [...set].sort((a, b) => a - b);
    this.updateTab(sheetId, { [key]: list.length ? list : undefined });
    // The cursor does not stay on a line that is now hidden.
    if (hide && sheetId === this.activeSheet) {
      const at = axis === "row" ? this.anchor.row : this.anchor.col;
      if (at >= first && at < first + count) {
        let next = first + count;
        const hidden = (n: number) => (axis === "row" ? this.isHidden(n) : this.hiddenCols.has(n));
        while (next < limit && hidden(next)) next++;
        if (next >= limit) for (next = first - 1; next > 0 && hidden(next); next--);
        if (axis === "row") this.select(Math.max(0, next), this.anchor.col);
        else this.select(this.anchor.row, Math.max(0, next));
      }
    }
  }

  isHidden(row: number): boolean {
    const rows = this.hiddenRows;
    let lo = 0;
    let hi = rows.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (rows[mid] === row) return true;
      if (rows[mid]! < row) lo = mid + 1;
      else hi = mid - 1;
    }
    return false;
  }

  /** Validation rules of the active tab. */
  get validations(): DataValidation[] {
    const version = this.versions.data;
    if (!this.dvCache || this.dvCache.version !== version || this.dvCache.sheet !== this.activeSheet) {
      this.dvCache = { version, sheet: this.activeSheet, rules: this.dv.toArray().filter((r) => r.sheetId === this.activeSheet) };
    }
    return this.dvCache.rules;
  }

  /** The rule that covers a cell; the newest wins where rules overlap. */
  validationAt(row: number, col: number, sheetId = this.activeSheet): DataValidation | undefined {
    const rules = sheetId === this.activeSheet ? this.validations : this.dv.toArray().filter((r) => r.sheetId === sheetId);
    for (let i = rules.length - 1; i >= 0; i--) {
      const q = rules[i]!.range;
      if (row >= q.r1 && row <= q.r2 && col >= q.c1 && col <= q.c2) return rules[i];
    }
    return undefined;
  }

  /** Whether what a cell holds breaks its rule. Empty cells and formulas are checked by their result. */
  isInvalid(row: number, col: number, sheetId = this.activeSheet): boolean {
    const rule = this.validationAt(row, col, sheetId);
    const raw = this.getRaw(row, col, sheetId);
    if (!rule || !raw) return false;
    return isFormula(raw) ? !allows(rule, this.display(row, col, sheetId).text, this.getValue(row, col, sheetId)) : !allows(rule, raw, parseLiteral(raw));
  }

  /** Sets the rule for a range, replacing rules that lie wholly inside it; null only removes them. */
  setValidation(range: CellRange, rule: Omit<DataValidation, "id" | "sheetId" | "range"> | null, sheetId = this.activeSheet): void {
    if (this.readOnly) return;
    this.transact(() => {
      for (let i = this.dv.length - 1; i >= 0; i--) {
        const r = this.dv.get(i);
        const q = r.range;
        if (r.sheetId === sheetId && q.r1 >= range.r1 && q.r2 <= range.r2 && q.c1 >= range.c1 && q.c2 <= range.c2) this.dv.delete(i, 1);
      }
      if (rule) this.dv.push([{ ...rule, id: newId(), sheetId, range }]);
    });
  }

  /* --------------------------------- layout -------------------------------- */

  get rowCount(): number {
    const grown = this.grown.get(this.activeSheet)?.rows ?? BASE_ROWS;
    const needed = Math.ceil((this.extent().row + 101) / 500) * 500;
    return Math.min(MAX_GRID_ROWS, Math.max(grown, needed));
  }

  get colCount(): number {
    const grown = this.grown.get(this.activeSheet)?.cols ?? BASE_COLS;
    const needed = Math.ceil((this.extent().col + 6) / 26) * 26;
    return Math.min(MAX_COLS, Math.max(grown, needed));
  }

  growRows(atLeast = 0): void {
    const rows = Math.min(MAX_GRID_ROWS, Math.max(this.rowCount + 500, Math.ceil((atLeast + 1) / 500) * 500));
    if (rows === this.rowCount) return;
    this.grown.set(this.activeSheet, { rows, cols: this.colCount });
    this.emit("layout");
  }

  growCols(atLeast = 0): void {
    const cols = Math.min(MAX_COLS, Math.max(this.colCount + 26, Math.ceil((atLeast + 1) / 26) * 26));
    if (cols === this.colCount) return;
    this.grown.set(this.activeSheet, { rows: this.rowCount, cols });
    this.emit("layout");
  }

  private ensureDims(row: number, col: number): void {
    if (row >= this.rowCount - 5) this.growRows(row + 5);
    if (col >= this.colCount - 1) this.growCols(col + 1);
  }

  /** Custom column widths of the active sheet. */
  get widths(): Map<number, number> {
    const version = this.versions.layout;
    if (!this.widthCache || this.widthCache.version !== version || this.widthCache.sheet !== this.activeSheet) {
      const map = new Map<number, number>();
      const prefix = `${this.activeSheet}!`;
      this.cols.forEach((width, key) => {
        if (key.startsWith(prefix)) map.set(Number(key.slice(prefix.length)), width);
      });
      this.widthCache = { version, sheet: this.activeSheet, map };
    }
    return this.widthCache.map;
  }

  setColWidth(col: number, width: number, sheetId = this.activeSheet): void {
    if (this.readOnly) return;
    this.transact(() => this.cols.set(`${sheetId}!${col}`, Math.max(MIN_COL_W, Math.round(width))));
  }

  /* ------------------------------- merged cells ------------------------------ */

  private readonly mergeCache = new Map<string, Merges>();

  mergesOf(sheetId = this.activeSheet): Merges {
    let found = this.mergeCache.get(sheetId);
    if (!found) this.mergeCache.set(sheetId, (found = new Merges(this.merges.toArray().filter((m) => m.sheetId === sheetId).map((m) => m.range))));
    return found;
  }

  private dropMerges(sheetId: string, which: (range: CellRange) => boolean): void {
    for (let i = this.merges.length - 1; i >= 0; i--) {
      const m = this.merges.get(i);
      if (m.sheetId === sheetId && which(m.range)) this.merges.delete(i, 1);
    }
    this.mergeCache.clear();
  }

  /** Adds merged cells. */
  addMerges(ranges: CellRange[], sheetId = this.activeSheet): void {
    if (!ranges.length) return;
    this.transact(() => this.merges.push(ranges.map((range) => ({ id: newId(), sheetId, range }))));
    this.mergeCache.clear();
  }

  /** Puts merged cells into an area that was written over. One already there stays only if nothing but its first cell was written. */
  private pasteMerges(area: CellRange, added: CellRange[]): void {
    const sheetId = this.activeSheet;
    this.dropMerges(sheetId, (m) => rangesTouch(m, area) && !(Math.min(area.r2, m.r2) === m.r1 && Math.min(area.c2, m.c2) === m.c1));
    this.addMerges(added.filter((m) => m.c2 < MAX_COLS), sheetId);
  }

  /** Splits the merged cell that a cell with a value of its own would be hidden under. */
  private uncover(row: number, col: number, sheetId: string): void {
    const m = this.mergesOf(sheetId).at(row, col);
    if (m && (m.r1 !== row || m.c1 !== col)) this.dropMerges(sheetId, (r) => sameRange(r, m));
  }

  /** What merging a range makes. Hidden rows are left alone: no value may go that is not on screen. */
  private partsOf(range: CellRange, how: MergeWay): CellRange[] {
    return mergeParts(range, how).filter((part) => how !== "rows" || !this.isHidden(part.r1));
  }

  /** How many values merging a range would drop: a merged cell keeps the first one found in it. */
  valuesLost(range: CellRange, how: MergeWay = "all"): number {
    return this.partsOf(range, how).reduce((sum, part) => sum + Math.max(0, this.existing(part, this.activeSheet).filter(({ data }) => data.v).length - 1), 0);
  }

  /** Whether a range can be merged; when not, why. */
  cannotMerge(range: CellRange, how: MergeWay = "all"): string | null {
    if (!mergeParts(range, how).length) return isOneCell(range) ? "Select more than one cell to merge." : `There is only one cell in each ${how === "rows" ? "row" : "column"} of the selection.`;
    if (rangeSize(range) > DENSE_LIMIT) return "The selection is too large to merge. Select only the cells that should become one.";
    if (this.filter && how !== "rows" && range.r1 !== range.r2 && rangesTouch(range, this.filter.range))
      return "Rows in a filtered table cannot be merged together. Remove the filter first.";
    return null;
  }

  /**
   * Turns a range into one cell, or each of its rows or columns into one. A merged cell keeps the first value found in
   * it; returns how many other values were dropped.
   */
  mergeCells(range: CellRange, how: MergeWay = "all"): number {
    if (this.readOnly || this.cannotMerge(range, how)) return 0;
    const sheetId = this.activeSheet;
    let dropped = 0;
    this.transact(() => {
      const parts = this.partsOf(range, how);
      this.dropMerges(sheetId, (m) => parts.some((part) => rangesTouch(m, part)));
      for (const part of parts) {
        const filled = this.existing(part, sheetId).filter(({ data }) => data.v).sort((a, b) => a.row - b.row || a.col - b.col);
        const first = filled[0];
        const s = first?.data.s ?? this.getCell(part.r1, part.c1, sheetId)?.s;
        dropped += Math.max(0, filled.length - 1);
        // All of it looks alike, so splitting it again leaves no odd cells. Borders stay where they are.
        for (let row = part.r1; row <= part.r2; row++) {
          for (let col = part.c1; col <= part.c2; col++) {
            const holds = row === part.r1 && col === part.c1;
            this.put(sheetId, row, col, { v: holds ? first?.data.v : undefined, was: holds ? first?.data.was : undefined, s: { ...s, border: this.getCell(row, col, sheetId)?.s?.border } });
          }
        }
        if (first && (first.row !== part.r1 || first.col !== part.c1)) {
          this.followMove(sheetId, { r1: first.row, c1: first.col, r2: first.row, c2: first.col }, sheetId, part.r1 - first.row, part.c1 - first.col);
        }
      }
      this.addMerges(parts, sheetId);
    });
    return dropped;
  }

  /** Splits the merged cells that a range touches. Returns how many there were. */
  unmerge(range = this.range): number {
    const found = this.mergesOf().touching(range).length;
    if (found) this.transact(() => this.dropMerges(this.activeSheet, (m) => rangesTouch(m, range)));
    return found;
  }

  /* -------------------------------- selection ------------------------------- */

  /** Whole rows or columns were picked. They stay as picked: a title merged over the table must not pull in all its columns. */
  private wholeLines = false;

  get range(): CellRange {
    const range = normalizeRange(this.anchor, this.focus);
    return this.wholeLines ? range : this.mergesOf().expand(range);
  }

  /** The active cell. Under a merged cell this is its first cell, which holds the value. */
  get cell(): Pos {
    return this.snap(this.anchor.row, this.anchor.col);
  }

  private snap(row: number, col: number, sheetId = this.activeSheet): Pos {
    const m = this.mergesOf(sheetId).at(row, col);
    return m ? { row: m.r1, col: m.c1 } : { row, col };
  }

  /** Whether a range is one cell, plain or merged. */
  oneCell(range = this.range): boolean {
    return isOneCell(range) || !!this.mergesOf().list.some((m) => sameRange(m, range));
  }

  private clamp(row: number, col: number): Pos {
    return {
      row: Math.max(0, Math.min(MAX_GRID_ROWS - 1, row)),
      col: Math.max(0, Math.min(MAX_COLS - 1, col)),
    };
  }

  select(row: number, col: number, extend = false, reveal = true): void {
    let pos = this.clamp(row, col);
    this.ensureDims(pos.row, pos.col);
    if (!extend) pos = this.snap(pos.row, pos.col);
    this.wholeLines = false;
    this.focus = pos;
    if (!extend) this.anchor = pos;
    if (reveal) this.reveal = pos;
    this.publishCell();
    this.emit("sel");
  }

  selectRange(range: CellRange, anchor?: Pos): void {
    const a = anchor ?? { row: range.r1, col: range.c1 };
    this.wholeLines = (range.r1 === 0 && range.r2 >= this.rowCount - 1) || (range.c1 === 0 && range.c2 >= this.colCount - 1);
    this.anchor = a;
    this.focus = { row: a.row === range.r1 ? range.r2 : range.r1, col: a.col === range.c1 ? range.c2 : range.c1 };
    this.publishCell();
    this.emit("sel");
  }

  move(dRow: number, dCol: number, extend = false): void {
    if (extend && this.mergesOf().list.length) {
      // One step may stay within a merged cell, and change nothing.
      const before = this.range;
      for (let n = 0; n < 1000; n++) {
        const { row, col } = this.focus;
        this.step(dRow, dCol, true);
        if (!sameRange(before, this.range) || (this.focus.row === row && this.focus.col === col)) return;
      }
      return;
    }
    this.step(dRow, dCol, extend);
  }

  /** Where a move starts: from a merged cell, its edge on that side. */
  private edge(dRow: number, dCol: number, extend: boolean): Pos {
    if (extend) return this.focus;
    const m = this.mergesOf().at(this.anchor.row, this.anchor.col);
    return m ? { row: dRow > 0 ? m.r2 : m.r1, col: dCol > 0 ? m.c2 : m.c1 } : this.anchor;
  }

  private step(dRow: number, dCol: number, extend: boolean): void {
    const from = this.edge(dRow, dCol, extend);
    let row = Math.max(0, from.row + dRow);
    // Rows hidden by a filter are stepped over.
    const step = dRow < 0 ? -1 : 1;
    while (dRow !== 0 && this.isHidden(row) && row + step >= 0) row += step;
    if (this.isHidden(row)) row = from.row;
    // So are hidden columns.
    let col = Math.max(0, from.col + dCol);
    const cstep = dCol < 0 ? -1 : 1;
    while (dCol !== 0 && this.hiddenCols.has(col) && col + cstep >= 0 && col + cstep < MAX_COLS) col += cstep;
    if (this.hiddenCols.has(col)) col = from.col;
    this.select(row, col, extend);
  }

  /** Ctrl/Cmd+arrow: jump to the edge of the current block of data. */
  jump(dRow: number, dCol: number, extend = false): void {
    const from = this.edge(dRow, dCol, extend);
    const limit = this.extent();
    const inside = (r: number, c: number) => r >= 0 && c >= 0 && r <= limit.row && c <= limit.col;
    const filled = (r: number, c: number) => {
      const at = this.snap(r, c);
      return !!this.getRaw(at.row, at.col);
    };
    let { row, col } = from;
    if (filled(row, col) && inside(row + dRow, col + dCol) && filled(row + dRow, col + dCol)) {
      while (inside(row + dRow, col + dCol) && filled(row + dRow, col + dCol)) {
        row += dRow;
        col += dCol;
      }
    } else {
      row += dRow;
      col += dCol;
      while (inside(row, col) && !filled(row, col)) {
        row += dRow;
        col += dCol;
      }
      if (!inside(row, col)) {
        row = dRow < 0 ? 0 : dRow > 0 ? Math.max(from.row, limit.row) : from.row;
        col = dCol < 0 ? 0 : dCol > 0 ? Math.max(from.col, limit.col) : from.col;
      }
    }
    this.select(row, col, extend);
  }

  private publishCell(): void {
    this.source.awareness?.setLocalStateField("cell", {
      sheetId: this.activeSheet,
      row: this.anchor.row,
      col: this.anchor.col,
    });
  }

  /* --------------------------------- editing -------------------------------- */

  startEdit(text?: string, inBar = false): void {
    if (this.readOnly) return;
    if (this.editing) {
      if (this.editing.inBar === inBar) return;
      this.editing = { ...this.editing, inBar };
    } else {
      const { row, col } = this.cell;
      this.editing = { row, col, sheetId: this.activeSheet, text: text ?? this.getRaw(row, col), inBar };
      this.reveal = { row, col };
      this.emit("sel");
    }
    this.emit("edit");
  }

  setEditText(text: string): void {
    if (!this.editing) return;
    this.editing = { ...this.editing, text, pick: undefined };
    this.emit("edit");
  }

  /** Caret position in the active editor, reported by the cell editor and the formula bar. */
  editCaret: number | null = null;

  setCaret(pos: number | null): void {
    this.editCaret = pos;
    const e = this.editing;
    if (e?.pick && pos !== e.pick.end) this.editing = { ...e, pick: undefined };
  }

  /** True when a click on the grid should add a reference to the formula being typed. */
  canPointRef(): boolean {
    const e = this.editing;
    if (!e || !e.text.startsWith("=")) return false;
    if (e.pick) return true;
    const caret = this.editCaret ?? e.text.length;
    const prev = e.text.slice(0, caret).trimEnd().slice(-1);
    return prev !== "" && REF_OPENERS.includes(prev);
  }

  /** Inserts a reference at the caret, or replaces the one inserted by the previous click or drag. */
  pointRef(range: CellRange): void {
    const e = this.editing;
    if (!e) return;
    const caret = Math.min(this.editCaret ?? e.text.length, e.text.length);
    const start = e.pick?.start ?? caret;
    const end = e.pick?.end ?? caret;
    // A merged cell is named by its first cell.
    range = this.mergesOf().expand(range);
    if (this.oneCell(range)) range = { ...range, r2: range.r1, c2: range.c1 };
    // A cell picked on another tab is written with that tab's name in front.
    const a1 = (this.activeSheet === e.sheetId ? "" : `${quoteSheetName(this.sheetName())}!`) + rangeToA1(range);
    this.editing = { ...e, text: e.text.slice(0, start) + a1 + e.text.slice(end), pick: { start, end: start + a1.length } };
    this.editCaret = start + a1.length;
    this.emit("edit");
  }

  commitEdit(): void {
    const e = this.editing;
    if (!e) return;
    this.editCaret = null;
    this.editing = null;
    e.text = this.typed(e.text);
    // Someone may have merged the cell away while it was being typed in.
    Object.assign(e, this.snap(e.row, e.col, e.sheetId));
    const rule = this.validationAt(e.row, e.col, e.sheetId);
    const refused = !!rule?.strict && e.text !== "" && !isFormula(e.text) && !allows(rule, e.text, parseLiteral(e.text));
    if (refused) this.onReject(`${rangeToA1({ r1: e.row, c1: e.col, r2: e.row, c2: e.col })} only takes ${describeRule(rule!)}.`);
    else if (e.text !== this.getRaw(e.row, e.col, e.sheetId)) this.setRaw(e.row, e.col, e.text, e.sheetId);
    this.emit("edit");
    // A formula finished while looking at another tab returns to the cell it belongs to.
    if (e.sheetId !== this.activeSheet && this.sheets.some((t) => t.id === e.sheetId)) this.setActiveSheet(e.sheetId);
  }

  cancelEdit(): void {
    const e = this.editing;
    if (!e) return;
    this.editCaret = null;
    this.editing = null;
    this.emit("edit");
    if (e.sheetId !== this.activeSheet && this.sheets.some((t) => t.id === e.sheetId)) this.setActiveSheet(e.sheetId);
  }

  /* --------------------------------- writes --------------------------------- */

  private transact(fn: () => void): void {
    if (this.readOnly) return;
    this.doc.transact(fn, this);
  }

  /** Runs several edits as one change, so a single undo reverts all of them. */
  batch(fn: () => void): void {
    this.transact(fn);
  }

  private put(sheetId: string, row: number, col: number, data: CellData | null | undefined): void {
    const key = cellKey(sheetId, row, col);
    const v = data?.v ? data.v : undefined;
    const s = cleanStyle(data?.s);
    if (v === undefined && !s) {
      if (this.cells.has(key)) this.cells.delete(key);
      return;
    }
    const next: CellData = {};
    if (v !== undefined) next.v = v;
    if (s) next.s = s;
    // Only a formula that is still broken keeps what it used to say; typing over it lets that go.
    if (data?.was && v !== undefined && hasBrokenRef(v)) next.was = data.was;
    this.cells.set(key, next);
  }

  private refused: { count: number; rule: DataValidation } | null = null;

  /**
   * Whether a value being entered (typed, pasted, filled, imported or written by the assistant) may go into a cell.
   * A range that refuses anything else refuses it here too; formulas are judged by their result, later.
   */
  private mayEnter(sheetId: string, row: number, col: number, v: string | undefined): boolean {
    if (!v || isFormula(v)) return true;
    const rule = this.validationAt(row, col, sheetId);
    if (!rule?.strict || allows(rule, v, parseLiteral(v))) return true;
    this.refused = { count: (this.refused?.count ?? 0) + 1, rule: this.refused?.rule ?? rule };
    return false;
  }

  /** Says once what a paste, fill or import left out. */
  private reportRefused(): void {
    const r = this.refused;
    this.refused = null;
    if (r) this.onReject(`${r.count === 1 ? "One cell was" : `${r.count} cells were`} left as ${r.count === 1 ? "it was" : "they were"}: only ${describeRule(r.rule)} is accepted there.`);
  }

  /** `exact` stores the text as given, for values already written the way cells store them (the assistant's). */
  setRaw(row: number, col: number, raw: string, sheetId = this.activeSheet, exact = false): void {
    const v = exact ? raw : this.typed(raw);
    if (this.mayEnter(sheetId, row, col, v))
      this.transact(() => {
        if (v) this.uncover(row, col, sheetId);
        this.put(sheetId, row, col, { v, s: this.getCell(row, col, sheetId)?.s });
      });
    this.reportRefused();
  }

  /** Writes a block of raw values starting at a cell, keeping existing styles. A merged cell with values for more than its first cell is split. */
  writeBlock(rows: (string | null | undefined)[][], at: Pos = { row: 0, col: 0 }, sheetId = this.activeSheet, exact = false): void {
    this.transact(() => {
      const merges = this.mergesOf(sheetId);
      if (merges.list.length) {
        const split = new Set<CellRange>();
        rows.forEach((line, r) => line.forEach((raw, c) => raw && merges.covered(at.row + r, at.col + c) && split.add(merges.at(at.row + r, at.col + c)!)));
        this.dropMerges(sheetId, (m) => split.has(m));
      }
      rows.forEach((line, r) => {
        line.forEach((raw, c) => {
          const row = at.row + r;
          const col = at.col + c;
          if (col >= MAX_COLS) return;
          const existing = this.cells.get(cellKey(sheetId, row, col));
          if (!raw && !existing) return;
          const v = raw ? (exact ? raw : this.typed(raw)) : undefined;
          if (this.mayEnter(sheetId, row, col, v)) this.put(sheetId, row, col, { v, s: existing?.s });
        });
      });
    });
    this.reportRefused();
  }

  /** Writes full cells (value and style), replacing what is there. */
  writeCells(entries: { row: number; col: number; data: CellData | null }[], sheetId = this.activeSheet): void {
    this.transact(() => {
      for (const e of entries) this.put(sheetId, e.row, e.col, e.data);
    });
  }

  clearRange(range = this.range): void {
    const sheetId = this.activeSheet;
    this.transact(() => {
      for (const { row, col, data } of this.existing(range, sheetId)) {
        // Rows a filter hides are left alone: clearing what is on screen must not empty what is not.
        if (data.v && !this.isHidden(row)) this.put(sheetId, row, col, { s: data.s });
      }
    });
  }

  clearSheet(sheetId = this.activeSheet): void {
    this.transact(() => {
      const prefix = `${sheetId}!`;
      for (const key of [...this.cells.keys()]) if (key.startsWith(prefix)) this.cells.delete(key);
      this.dropMerges(sheetId, () => true);
    });
  }

  get activeStyle(): CellStyle {
    return this.getCell(this.cell.row, this.cell.col)?.s ?? {};
  }

  /** Merges a style into the selection; null removes all formatting. Returns false when only filled cells were styled. */
  applyStyle(patch: Partial<CellStyle> | null, replace = false, range = this.range): boolean {
    const sheetId = this.activeSheet;
    const dense = rangeSize(range) <= DENSE_LIMIT;
    this.transact(() => {
      const merge = (row: number, col: number, data: CellData | undefined) => {
        // Formatting goes to the rows on screen, not to rows a filter hides.
        if (this.isHidden(row)) return;
        this.put(sheetId, row, col, { v: data?.v, s: patch ? (replace ? patch : { ...data?.s, ...patch }) : undefined });
      };
      if (dense) {
        for (let row = range.r1; row <= range.r2; row++) {
          for (let col = range.c1; col <= range.c2; col++) merge(row, col, this.cells.get(cellKey(sheetId, row, col)));
        }
      } else {
        for (const { row, col, data } of this.existing(range, sheetId)) merge(row, col, data);
      }
    });
    return dense;
  }

  /**
   * Draws lines on the sides of a range that `place` names, or takes them away when `line` is null. Returns false when
   * the range was so large that only cells with something in them were reached.
   */
  applyBorders(place: BorderPlace, line: BorderLine | null, range = this.range): boolean {
    if (place === "none") line = null;
    const sheetId = this.activeSheet;
    // Rows that a filter hides are left alone, so the edge of the range is its first and last row on screen.
    let { r1, r2 } = range;
    while (r1 < r2 && this.isHidden(r1)) r1++;
    while (r2 > r1 && this.isHidden(r2)) r2--;
    const area = { ...range, r1, r2 };
    const inside = place === "all" || place === "none" || place === "inner" || place === "horizontal" || place === "vertical";
    const size = inside ? rangeSize(area) : 2 * (r2 - r1 + 1 + area.c2 - area.c1 + 1);
    const dense = size <= DENSE_LIMIT;

    const draw = (row: number, col: number, sides: BorderSide[]) => {
      if (!sides.length || row < 0 || col < 0) return;
      const data = this.cells.get(cellKey(sheetId, row, col));
      const border: CellBorder = { ...data?.s?.border };
      for (const side of sides) {
        if (line) border[side] = { ...line };
        else delete border[side];
      }
      this.put(sheetId, row, col, { ...data, s: { ...data?.s, border } });
    };
    const visit = (row: number, col: number) => {
      if (this.isHidden(row)) return;
      const sides = sidesFor(place, row, col, area);
      draw(row, col, sides);
      // A neighbour outside the range that had a line on the shared side gets the same change, or both would show.
      for (const side of sides) {
        const next = { top: [row - 1, col], bottom: [row + 1, col], left: [row, col - 1], right: [row, col + 1] }[side] as [number, number];
        if (next[0] >= area.r1 && next[0] <= area.r2 && next[1] >= area.c1 && next[1] <= area.c2) continue;
        if (this.getCell(...next, sheetId)?.s?.border?.[OPPOSITE[side]]) draw(...next, [OPPOSITE[side]]);
      }
    };
    this.transact(() => {
      if (!line || !dense) {
        for (const { row, col } of this.existing(area, sheetId)) visit(row, col);
        if (line) return;
        // The line to take away may belong to the cells around the range alone.
        const around = { r1: Math.max(0, area.r1 - 1), c1: Math.max(0, area.c1 - 1), r2: area.r2 + 1, c2: area.c2 + 1 };
        for (const { row, col, data } of this.existing(around, sheetId)) {
          if (!data.s?.border || (row >= area.r1 && row <= area.r2 && col >= area.c1 && col <= area.c2)) continue;
          const at = { row: Math.min(area.r2, Math.max(area.r1, row)), col: Math.min(area.c2, Math.max(area.c1, col)) };
          if (at.row !== row && at.col !== col) continue;
          const touching: BorderSide = row < at.row ? "bottom" : row > at.row ? "top" : col < at.col ? "right" : "left";
          if (sidesFor(place, at.row, at.col, area).includes(OPPOSITE[touching])) draw(row, col, [touching]);
        }
        return;
      }
      for (let row = area.r1; row <= area.r2; row++) {
        const edge = inside || row === area.r1 || row === area.r2;
        for (let col = area.c1; col <= area.c2; col += edge ? 1 : Math.max(1, area.c2 - area.c1)) visit(row, col);
      }
    });
    return dense || !line;
  }

  /** Formatting copied by paint format, waiting for the next selection. */
  paint: CellStyle | null = null;

  setPaint(style: CellStyle | null): void {
    this.paint = style;
    this.emit("sel");
  }

  /** Applies the copied formatting to the selection and disarms paint format. */
  finishPaint(): void {
    const style = this.paint;
    if (!style) return;
    this.paint = null;
    this.applyStyle(Object.keys(style).length ? style : null, true);
    this.emit("sel");
  }

  /** View zoom for this user only; not stored in the document. */
  zoom = 1;

  setZoom(zoom: number): void {
    this.zoom = Math.min(2, Math.max(0.5, zoom));
    this.emit("layout");
  }

  /** Selects the next cell whose content or shown value contains the text. Returns false when nothing matches. */
  find(query: string): boolean {
    const q = query.trim().toLowerCase();
    if (!q) return false;
    const prefix = `${this.activeSheet}!`;
    const hits: Pos[] = [];
    for (const [key, data] of this.cells) {
      if (!key.startsWith(prefix)) continue;
      const pos = parseCellKey(key);
      if (!pos) continue;
      const shown = this.display(pos.row, pos.col).text.toLowerCase();
      if ((data.v ?? "").toLowerCase().includes(q) || shown.includes(q)) hits.push({ row: pos.row, col: pos.col });
    }
    if (!hits.length) return false;
    hits.sort((a, b) => a.row - b.row || a.col - b.col);
    const { row, col } = this.anchor;
    const next = hits.find((h) => h.row > row || (h.row === row && h.col > col)) ?? hits[0]!;
    this.select(next.row, next.col);
    return true;
  }

  /**
   * Replaces text in the cells of the active tab, or in `range` when given. Formulas are left alone unless `formulas`
   * is set, as in Google Sheets. Returns how many cells changed.
   */
  replaceAll(query: string, replacement: string, opts: { matchCase?: boolean; formulas?: boolean; range?: CellRange; dryRun?: boolean } = {}): number {
    if ((this.readOnly && !opts.dryRun) || !query) return 0;
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), opts.matchCase ? "g" : "gi");
    const prefix = `${this.activeSheet}!`;
    const sheetId = this.activeSheet;
    const r = opts.range;
    let changed = 0;
    const visit = () => {
      for (const [key, data] of [...this.cells]) {
        if (!key.startsWith(prefix) || !data.v) continue;
        const pos = parseCellKey(key);
        if (!pos || (r && (pos.row < r.r1 || pos.row > r.r2 || pos.col < r.c1 || pos.col > r.c2))) continue;
        if (isFormula(data.v) && !opts.formulas) continue;
        pattern.lastIndex = 0;
        if (!pattern.test(data.v)) continue;
        pattern.lastIndex = 0;
        const next = data.v.replace(pattern, () => replacement);
        const v = isFormula(next) ? next : this.typed(next);
        if (v === data.v) continue;
        // A dry run only counts the cells that would change.
        if (opts.dryRun) {
          changed++;
          continue;
        }
        if (!this.mayEnter(sheetId, pos.row, pos.col, v || undefined)) continue;
        this.put(sheetId, pos.row, pos.col, { v: v || undefined, s: data.s });
        changed++;
      }
    };
    if (opts.dryRun) {
      visit();
      return changed;
    }
    this.transact(visit);
    this.reportRefused();
    return changed;
  }

  /** Puts today's date in the active cell, as Ctrl + ; does in Google Sheets. */
  insertToday(): void {
    if (this.readOnly) return;
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    this.setRaw(this.cell.row, this.cell.col, `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
  }

  toggleStyle(key: "bold" | "italic" | "underline"): boolean {
    return this.applyStyle({ [key]: !this.activeStyle[key] });
  }

  undo(): void {
    if (!this.readOnly) this.undoManager.undo();
  }

  redo(): void {
    if (!this.readOnly) this.undoManager.redo();
  }

  /* -------------------------------- clipboard ------------------------------- */

  /** Runs something as if another tab were open, without showing it: what works on the active tab then works on that one. */
  onTab<T>(id: string, fn: () => T): T {
    const was = this.activeSheet;
    this.activeSheet = id;
    try {
      return fn();
    } finally {
      this.activeSheet = was;
    }
  }

  /** Runs something with a range selected, and puts the selection back. */
  private selecting<T>(range: CellRange, fn: () => T): T {
    const { anchor, focus, wholeLines } = this;
    this.anchor = { row: range.r1, col: range.c1 };
    this.focus = { row: range.r2, col: range.c2 };
    this.wholeLines = false;
    try {
      return fn();
    } finally {
      Object.assign(this, { anchor, focus, wholeLines });
      this.publishCell();
      this.emit("sel");
    }
  }

  /**
   * Moves or copies cells as cutting or copying and pasting them does: formulas that read moved cells follow them, and
   * copied formulas shift. A copy is repeated to fill `to`. Moved cells land from its first cell on.
   */
  transfer(from: { sheetId: string; range: CellRange }, to: { sheetId: string; range: CellRange }, how: "move" | "copy" | "values" = "copy"): void {
    if (this.readOnly) return;
    const held = new Map<string, string>();
    const board: Clipboard = { setData: (type, text) => void held.set(type, text), getData: (type) => held.get(type) ?? "" };
    const waiting = this.cutSource;
    const { range } = from;
    const h = range.r2 - range.r1 + 1;
    const w = range.c2 - range.c1 + 1;
    this.transact(() => {
      this.onTab(from.sheetId, () => this.selecting(range, () => this.copyTo(board, how === "move")));
      if (how === "move") for (const { row, col } of this.existing(range, from.sheetId)) this.put(from.sheetId, row, col, null);
      this.onTab(to.sheetId, () => {
        const paste = (target: CellRange) => this.selecting(target, () => this.pasteFrom(board, how === "values"));
        const { r1, c1, r2, c2 } = to.range;
        if (how === "move") paste({ r1, c1, r2: r1, c2: c1 });
        else if (h === 1 && w === 1 && how === "copy") paste(to.range);
        else for (let row = r1; row <= r2; row += h) for (let col = c1; col <= c2; col += w) paste({ r1: row, c1: col, r2: row, c2: col });
      });
    });
    this.cutSource = waiting;
  }

  /** Continues a range of the active tab over a larger one, as dragging the fill handle does. */
  fillFrom(range: CellRange, target: CellRange): void {
    this.selecting(range, () => this.fill(target));
  }

  /** Gives cells of the active tab the look of a range, repeated to fill them; their values stay. */
  paintFrom(from: { sheetId: string; range: CellRange }, target: CellRange): void {
    const sheetId = this.activeSheet;
    const { r1, c1, r2, c2 } = from.range;
    const looks = new Map<string, CellStyle | undefined>();
    for (let row = r1; row <= r2; row++) for (let col = c1; col <= c2; col++) looks.set(`${row - r1},${col - c1}`, this.getCell(row, col, from.sheetId)?.s);
    this.transact(() => {
      for (let row = target.r1; row <= target.r2; row++) {
        for (let col = target.c1; col <= target.c2; col++) {
          const s = looks.get(`${(row - target.r1) % (r2 - r1 + 1)},${(col - target.c1) % (c2 - c1 + 1)}`);
          this.put(sheetId, row, col, { ...this.getCell(row, col, sheetId), s });
        }
      }
    });
  }

  /** The selection clipped to the part of the sheet that has content. */
  dataSelection(): CellRange {
    const range = this.range;
    const extent = this.extent();
    return {
      r1: range.r1,
      c1: range.c1,
      r2: Math.max(range.r1, Math.min(range.r2, extent.row)),
      c2: Math.max(range.c1, Math.min(range.c2, extent.col)),
    };
  }

  /** What a copy takes: the cells with content, and those further on that only have borders or a fill. */
  private copySelection(): CellRange {
    const out = this.dataSelection();
    // A merged cell is copied whole, however far its text reaches.
    if (!this.wholeLines) Object.assign(out, this.mergesOf().expand(out));
    if (rangeSize(this.range) > DENSE_LIMIT) return out;
    for (const { row, col, data } of this.existing(this.range, this.activeSheet)) {
      if (!data.s?.border && !data.s?.bg) continue;
      out.r2 = Math.max(out.r2, row);
      out.c2 = Math.max(out.c2, col);
    }
    return out;
  }

  copyTo(clipboard: Clipboard, cut = false): void {
    const range = this.copySelection();
    const text: string[][] = [];
    const cells: (CellData | null)[][] = [];
    for (let row = range.r1; row <= range.r2; row++) {
      const textRow: string[] = [];
      const cellRow: (CellData | null)[] = [];
      for (let col = range.c1; col <= range.c2; col++) {
        textRow.push(this.display(row, col).text);
        cellRow.push(this.getCell(row, col) ?? null);
      }
      text.push(textRow);
      cells.push(cellRow);
    }
    // A merged cell is one value to another app, not a value and some empty cells.
    clipboard.setData("text/plain", toCsv(this.oneCell(range) ? [[text[0]![0]!]] : text, "\t"));
    const payload: ClipboardPayload = { r1: range.r1, c1: range.c1, cells };
    const merges = this.mergesOf().touching(range).filter((m) => isInside(m, range));
    if (merges.length) payload.merges = merges.map((m) => shiftRange(m, -range.r1, -range.c1));
    this.cutSource = cut ? { stamp: newId(), sheetId: this.activeSheet, range } : null;
    if (this.cutSource) payload.cut = this.cutSource.stamp;
    clipboard.setData(CLIPBOARD_MIME, JSON.stringify(payload));
  }

  /** Pastes; with `valuesOnly` only the values as shown, keeping the formatting of the cells pasted into. */
  pasteFrom(clipboard: Clipboard, valuesOnly = false): void {
    if (this.readOnly) return;
    const sel = this.range;
    const sheetId = this.activeSheet;
    let payload: ClipboardPayload | null = null;
    try {
      const json = valuesOnly ? "" : clipboard.getData(CLIPBOARD_MIME);
      if (json) payload = JSON.parse(json) as ClipboardPayload;
    } catch {
      payload = null;
    }

    if (payload && Array.isArray(payload.cells) && payload.cells.length) {
      const src = payload;
      const h = src.cells.length;
      const w = src.cells[0]!.length;
      // A single copied cell fills the whole selection; otherwise the block lands at its top-left corner.
      // Cut cells keep their formulas as written and everything that pointed at them follows; copies shift.
      const moved = src.cut && this.cutSource?.stamp === src.cut ? this.cutSource : null;
      this.cutSource = null;
      const tile = !moved && h === 1 && w === 1;
      const merges = this.mergesOf();
      const target: CellRange = tile ? sel : { r1: sel.r1, c1: sel.c1, r2: sel.r1 + h - 1, c2: sel.c1 + w - 1 };
      this.transact(() => {
        for (let row = target.r1; row <= target.r2; row++) {
          for (let col = target.c1; col <= target.c2; col++) {
            if (col >= MAX_COLS || (tile && merges.covered(row, col))) continue;
            const sr = tile ? 0 : row - target.r1;
            const sc = tile ? 0 : col - target.c1;
            const cell = src.cells[sr]?.[sc] ?? null;
            const v = !cell?.v ? undefined : moved ? cell.v : shiftFormula(cell.v, row - (src.r1 + sr), col - (src.c1 + sc));
            // Cells that are being moved always land; copies obey the rules of where they are pasted.
            if (moved || this.mayEnter(sheetId, row, col, v)) this.put(sheetId, row, col, cell ? { v, s: cell.s, was: moved ? cell.was : undefined } : null);
          }
        }
        if (!tile) this.pasteMerges(target, (src.merges ?? []).map((m) => shiftRange(m, target.r1, target.c1)));
        // Cut cells leave with their merged cells.
        if (moved) this.dropMerges(moved.sheetId, (m) => isInside(m, moved.range) && !(moved.sheetId === sheetId && isInside(m, target)));
        if (moved) this.followMove(moved.sheetId, moved.range, sheetId, target.r1 - moved.range.r1, target.c1 - moved.range.c1);
      });
      this.reportRefused();
      this.selectRange(target);
      return;
    }

    const text = clipboard.getData("text/plain");
    if (!text) return;
    const rows = parseCsv(text, "\t");
    if (!rows.length) return;
    const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
    this.writeBlock(rows, { row: sel.r1, col: sel.c1 });
    this.selectRange({ r1: sel.r1, c1: sel.c1, r2: sel.r1 + rows.length - 1, c2: Math.min(MAX_COLS - 1, sel.c1 + width - 1) });
  }

  /** Fill handle: repeats the selection over `target`, shifting formulas and continuing number series. */
  fill(target: CellRange): void {
    if (this.readOnly) return;
    const src = this.range;
    const sheetId = this.activeSheet;
    const h = src.r2 - src.r1 + 1;
    const w = src.c2 - src.c1 + 1;
    const vertical = target.r2 > src.r2;

    const seriesStep = (line: number): { first: number; step: number } | null => {
      const count = vertical ? h : w;
      if (count < 2) return null;
      const nums: number[] = [];
      for (let i = 0; i < count; i++) {
        const raw = vertical ? this.getRaw(src.r1 + i, line) : this.getRaw(line, src.c1 + i);
        const n = raw && !isFormula(raw) ? parseNumeric(raw) : null;
        if (n === null || /[%$,]/.test(raw)) return null;
        nums.push(n);
      }
      const step = nums[1]! - nums[0]!;
      for (let i = 2; i < nums.length; i++) if (Math.abs(nums[i]! - nums[i - 1]! - step) > 1e-9) return null;
      return { first: nums[0]!, step };
    };
    const series = new Map<number, { first: number; step: number } | null>();
    // The merged cells of the selection are repeated as often as they fit; others in the way go.
    const free = vertical ? { ...target, r1: src.r2 + 1 } : { ...target, c1: src.c2 + 1 };
    const mine = this.mergesOf().touching(src);
    const repeated: CellRange[] = [];
    for (let n = 1; mine.length && n * (vertical ? h : w) <= (vertical ? target.r2 - src.r1 : target.c2 - src.c1); n++) {
      for (const m of mine) repeated.push(shiftRange(m, vertical ? n * h : 0, vertical ? 0 : n * w));
    }

    this.transact(() => {
      this.pasteMerges(free, repeated.filter((m) => isInside(m, free)));
      const kept = this.mergesOf(sheetId);
      for (let row = target.r1; row <= target.r2; row++) {
        for (let col = target.c1; col <= target.c2; col++) {
          if ((row <= src.r2 && col <= src.c2) || kept.covered(row, col)) continue;
          const sr = src.r1 + ((row - src.r1) % h);
          const sc = src.c1 + ((col - src.c1) % w);
          const cell = this.getCell(sr, sc);
          const line = vertical ? col : row;
          if (!series.has(line)) series.set(line, seriesStep(line));
          const run = series.get(line);
          if (run) {
            const index = vertical ? row - src.r1 : col - src.c1;
            const n = Number((run.first + run.step * index).toPrecision(12));
            if (this.mayEnter(sheetId, row, col, String(n))) this.put(sheetId, row, col, { v: String(n), s: cell?.s });
          } else {
            const v = cell?.v ? shiftFormula(cell.v, row - sr, col - sc) : undefined;
            if (this.mayEnter(sheetId, row, col, v)) this.put(sheetId, row, col, cell ? { v, s: cell.s } : null);
          }
        }
      }
    });
    this.reportRefused();
    this.selectRange(target, { row: src.r1, col: src.c1 });
  }

  /* ---------------------------------- tabs ---------------------------------- */

  setActiveSheet(id: string): void {
    if (id === this.activeSheet) return;
    // While a formula is being typed, changing tab is how a cell on another tab is picked: the formula stays
    // open in the formula bar.
    if (this.editing?.text.startsWith("=") && !this.readOnly) this.editing = { ...this.editing, inBar: true, pick: undefined };
    else this.commitEdit();
    this.saved.set(this.activeSheet, { anchor: this.anchor, focus: this.focus, wholeLines: this.wholeLines });
    this.activeSheet = id;
    const saved = this.saved.get(id);
    this.anchor = saved?.anchor ?? { row: 0, col: 0 };
    this.focus = saved?.focus ?? { row: 0, col: 0 };
    this.wholeLines = saved?.wholeLines ?? false;
    this.reveal = this.anchor;
    this.publishCell();
    this.emit("layout");
    this.emit("data");
    this.emit("charts");
    this.emit("sel");
  }

  private uniqueName(base: string): string {
    const names = new Set(this.sheets.map((t) => t.name.toLowerCase()));
    if (!names.has(base.toLowerCase())) return base;
    for (let i = 2; ; i++) {
      const name = `${base} ${i}`;
      if (!names.has(name.toLowerCase())) return name;
    }
  }

  /** What a new tab without a name is called, when tabs named `more` come before it. */
  nextTabName(more: string[] = []): string {
    const names = new Set([...this.sheets.map((t) => t.name), ...more].map((n) => n.toLowerCase()));
    let n = this.tabs.length + more.length + 1;
    while (names.has(`sheet${n}`)) n++;
    return `Sheet${n}`;
  }

  addSheet(name?: string, activate = true): string | null {
    if (this.readOnly) return null;
    const id = newId();
    const label = name?.trim() || this.nextTabName();
    const tab = { id, name: this.uniqueName(label.slice(0, 60)) };
    this.doc.transact(() => this.tabs.push([tab]));
    if (activate) this.setActiveSheet(id);
    return id;
  }

  renameSheet(id: string, name: string): void {
    const label = name.trim().slice(0, 60);
    const index = this.sheets.findIndex((t) => t.id === id);
    if (this.readOnly || index < 0 || !label || this.sheets[index]!.name === label) return;
    if (this.sheets.some((t) => t.id !== id && t.name.toLowerCase() === label.toLowerCase())) return;
    const tab = this.sheets[index]!;
    const old = tab.name;
    this.transact(() => {
      this.replaceTab(id, { ...tab, name: label });
      // Formulas that name the tab are rewritten, so they keep pointing at it.
      for (const [key, data] of [...this.cells]) {
        if (!data?.v || !isFormula(data.v) || !data.v.includes("!")) continue;
        const v = renameSheetInFormula(data.v, old, label);
        const was = data.was ? renameSheetInFormula(data.was, old, label) : undefined;
        if (v !== data.v || was !== data.was) this.cells.set(key, { ...data, v, ...(was ? { was } : {}) });
      }
    });
  }

  /** Tests, for a formula on tab `on`, whether a reference in it points at tab `target`. */
  private pointsAt(target: string, on: string): SheetTest {
    const name = this.sheetName(target).toLowerCase();
    return on === target ? (sheet) => sheet === undefined || sheet.toLowerCase() === name : (sheet) => sheet !== undefined && sheet.toLowerCase() === name;
  }

  /** Writes a rewritten formula back, remembering what it said if the rewrite broke a reference in it. */
  private rewrite(key: string, data: CellData, v: string): void {
    if (v === data.v) return;
    const was = data.was ?? (hasBrokenRef(v) && !hasBrokenRef(data.v!) ? data.v : undefined);
    const next: CellData = { v };
    if (data.s) next.s = data.s;
    if (was && hasBrokenRef(v)) next.was = was;
    this.cells.set(key, next);
  }

  /** After cells were moved, every formula in the workbook that pointed at them is pointed at where they went. */
  private followMove(fromSheet: string, from: CellRange, toSheet: string, dRow: number, dCol: number): void {
    if (fromSheet === toSheet && dRow === 0 && dCol === 0) return;
    const toName = this.sheetName(toSheet);
    // A chart of cells that moved goes on showing them.
    for (let i = this.charts.length - 1; i >= 0; i--) {
      const { dataSheetId, ...chart } = this.charts.get(i);
      if ((dataSheetId ?? chart.sheetId) !== fromSheet || !isInside(chart.range, from)) continue;
      this.charts.delete(i, 1);
      this.charts.insert(i, [{ ...chart, range: shiftRange(chart.range, dRow, dCol), ...(toSheet === chart.sheetId ? {} : { dataSheetId: toSheet }) }]);
    }
    for (const [key, data] of [...this.cells]) {
      if (!data?.v || !isFormula(data.v)) continue;
      const pos = parseCellKey(key);
      if (!pos) continue;
      // The moved cells themselves were written on the tab they landed on, as formulas of the tab they left.
      const landed = pos.sheetId === toSheet && pos.row >= from.r1 + dRow && pos.row <= from.r2 + dRow && pos.col >= from.c1 + dCol && pos.col <= from.c2 + dCol;
      const home = landed ? fromSheet : pos.sheetId;
      const to = fromSheet === toSheet ? undefined : pos.sheetId === toSheet ? null : toName;
      // A formula that changed tab keeps reading the cells it left behind.
      const stay = landed && fromSheet !== toSheet ? this.sheetName(fromSheet) : undefined;
      this.rewrite(key, data, moveFormulaRefs(data.v, from, dRow, dCol, this.pointsAt(fromSheet, home), to, stay));
    }
  }

  /** Sets or clears a tab's colour in the tab strip. */
  setSheetColor(id: string, color: string | null): void {
    const ok = color && /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : undefined;
    this.updateTab(id, { color: ok });
  }

  /**
   * Copies a tab with everything on it (cells, column widths, row heights, charts, pictures, conditional formatting, dropdowns, merged cells, frozen rows and columns,
   * filter, hidden rows and columns, colour) to a new tab right after it, named "Copy of …". Returns its id.
   */
  duplicateSheet(id: string, name?: string, activate = true): string | null {
    const index = this.sheets.findIndex((t) => t.id === id);
    if (this.readOnly || index < 0) return null;
    const source = this.sheets[index]!;
    const copyId = newId();
    const from = `${id}!`;
    const to = `${copyId}!`;
    const tab: SheetTab = { ...structuredClone(source), id: copyId, name: this.uniqueName((name?.trim() || `Copy of ${source.name}`).slice(0, 60)) };
    this.doc.transact(() => {
      const at = this.tabs.toArray().findIndex((t) => t.id === id);
      this.tabs.insert(at + 1, [tab]);
      for (const [key, data] of [...this.cells]) if (key.startsWith(from)) this.cells.set(to + key.slice(from.length), structuredClone(data));
      for (const sizes of [this.cols, this.rows]) for (const [key, size] of [...sizes]) if (key.startsWith(from)) sizes.set(to + key.slice(from.length), size);
      for (const chart of this.charts.toArray()) if (chart.sheetId === id) this.charts.push([{ ...structuredClone(chart), id: newId(), sheetId: copyId }]);
      for (const picture of this.pictures.toArray()) if (picture.sheetId === id) this.pictures.push([{ ...picture, id: newId(), sheetId: copyId }]);
      for (const rule of this.cf.toArray()) if (rule.sheetId === id) this.cf.push([{ ...structuredClone(rule), id: newId(), sheetId: copyId }]);
      for (const rule of this.dv.toArray()) if (rule.sheetId === id) this.dv.push([{ ...structuredClone(rule), id: newId(), sheetId: copyId }]);
      for (const m of this.merges.toArray()) if (m.sheetId === id) this.merges.push([{ ...structuredClone(m), id: newId(), sheetId: copyId }]);
    });
    if (activate) this.setActiveSheet(copyId);
    return copyId;
  }

  deleteSheet(id: string): void {
    const index = this.sheets.findIndex((t) => t.id === id);
    if (this.readOnly || index < 0 || this.tabs.length <= 1) return;
    const prefix = `${id}!`;
    // Deleting a tab cannot be undone, and earlier steps are forgotten with it, so no undo can bring back
    // cells or settings of a tab that no longer exists. (Also when this runs inside a larger change.)
    this.doc.once("afterAllTransactions", () => this.undoManager.clear());
    this.doc.transact(() => {
      this.replaceTab(id, null);
      for (const key of [...this.cells.keys()]) if (key.startsWith(prefix)) this.cells.delete(key);
      for (const sizes of [this.cols, this.rows]) for (const key of [...sizes.keys()]) if (key.startsWith(prefix)) sizes.delete(key);
      // A chart elsewhere that showed this tab's cells has nothing left to show.
      for (let i = this.charts.length - 1; i >= 0; i--) if (this.charts.get(i).sheetId === id || chartSource(this.charts.get(i)) === id) this.charts.delete(i, 1);
      for (let i = this.pictures.length - 1; i >= 0; i--) if (this.pictures.get(i).sheetId === id) this.pictures.delete(i, 1);
      for (let i = this.cf.length - 1; i >= 0; i--) if (this.cf.get(i).sheetId === id) this.cf.delete(i, 1);
      for (let i = this.dv.length - 1; i >= 0; i--) if (this.dv.get(i).sheetId === id) this.dv.delete(i, 1);
      this.dropMerges(id, () => true);
    });
    this.post({ type: "drop", sheetId: id });
    this.values.delete(id);
    this.extents.delete(id);
    this.fit.drop(id);
  }

  /* ------------------------- charts and format rules ------------------------- */

  get sheetCharts(): ChartDef[] {
    return this.chartsOn();
  }

  /** Puts a chart of the selected cells in view, of the kind that suits them. */
  addChart(): string | null {
    if (this.readOnly) return null;
    const n = this.sheetCharts.length;
    const chart: ChartDef = {
      id: newId(),
      sheetId: this.activeSheet,
      type: suggestKind(chartDataOf(this, { sheetId: this.activeSheet, range: this.dataSelection() })),
      title: "",
      range: this.dataSelection(),
      x: Math.round(this.scroll.left + this.pinned.w + 120 + n * 24),
      y: this.lines.store(this.scroll.top + this.pinned.h + 60 + n * 24),
      w: 460,
      h: 300,
    };
    this.transact(() => this.charts.push([chart]));
    return chart.id;
  }

  /** The charts on a tab, in the order the assistant numbers them. */
  chartsOn(sheetId = this.activeSheet): ChartDef[] {
    return this.charts.toArray().filter((c) => c.sheetId === sheetId);
  }

  /** The charts on other tabs that show cells of this one. */
  chartsReading(sheetId: string): ChartDef[] {
    return this.charts.toArray().filter((c) => c.sheetId !== sheetId && chartSource(c) === sheetId);
  }

  /** A free place for a chart: just right of the data it shows when that is on the tab, else right of what is there. */
  private chartSpot(sheetId: string, source: string, range: CellRange): { x: number; y: number } {
    const n = this.chartsOn(sheetId).length;
    const beside = source === sheetId ? range : this.usedRange(sheetId);
    const at = beside ? this.cornerOf(beside.r1, beside.c2 + 1, sheetId) : { x: 0, y: 0 };
    return { x: Math.round(at.x + 24 + n * 24), y: Math.round(at.y + 12 + n * 24) };
  }

  /** Adds a chart over a given range. It can stand on another tab than its data: `on` is the chart's, `from` the data's. */
  addChartFor(
    type: ChartDef["type"],
    range: CellRange,
    title = "",
    { on = this.activeSheet, from = on, at, size }: { on?: string; from?: string; at?: Pos; size?: Partial<Pick<ChartDef, "w" | "h">> & ChartLook } = {},
  ): void {
    if (this.readOnly) return;
    const chart: ChartDef = {
      id: newId(),
      sheetId: on,
      type,
      title: title.slice(0, 160),
      range,
      ...(from === on ? {} : { dataSheetId: from }),
      ...(at ? this.cornerOf(at.row, at.col, on) : this.chartSpot(on, from, range)),
      w: 460,
      h: 300,
      ...size,
    };
    this.transact(() => this.charts.push([chart]));
  }

  /** Puts a chart, or a copy of it, on another tab or cell, with `patch` changed. Without `from` it goes on showing cells of the same tab. */
  moveChart(id: string, to: { sheetId?: string; at?: Pos; copy?: boolean; from?: string; patch?: Partial<Pick<ChartDef, "type" | "title" | "range" | "w" | "h">> & LookPatch }): void {
    const index = this.charts.toArray().findIndex((c) => c.id === id);
    if (this.readOnly || index < 0) return;
    const { dataSheetId: _, ...chart } = this.charts.get(index);
    const from = to.from ?? chartSource(this.charts.get(index));
    const range = to.patch?.range ?? chart.range;
    const on = to.sheetId ?? chart.sheetId;
    const next: ChartDef = {
      ...withLook(chart, to.patch ?? {}),
      ...(to.copy ? { id: newId() } : {}),
      sheetId: on,
      ...(from === on ? {} : { dataSheetId: from }),
      ...(to.at ? this.cornerOf(to.at.row, to.at.col, on) : on === chart.sheetId && !to.copy ? {} : this.chartSpot(on, from, range)),
    };
    this.transact(() => {
      if (!to.copy) this.charts.delete(index, 1);
      this.charts.push([next]);
    });
  }

  /** Changes a chart where it is. A setting of its look given as `null` is taken away. */
  updateChart(id: string, patch: Partial<Omit<ChartDef, keyof ChartLook>> & LookPatch): void {
    const index = this.charts.toArray().findIndex((c) => c.id === id);
    if (this.readOnly || index < 0) return;
    const next = withLook(this.charts.get(index), patch);
    this.transact(() => {
      this.charts.delete(index, 1);
      this.charts.insert(index, [next]);
    });
  }

  removeChart(id: string): void {
    const index = this.charts.toArray().findIndex((c) => c.id === id);
    if (this.readOnly || index < 0) return;
    this.transact(() => this.charts.delete(index, 1));
  }

  /* -------------------------------- pictures -------------------------------- */

  /** The pictures on a tab, in the order the assistant numbers them. */
  picturesOn(sheetId = this.activeSheet): SheetPicture[] {
    return this.pictures.toArray().filter((p) => p.sheetId === sheetId);
  }

  /** Where a chart or picture is stored to sit on a cell (see RowLines for how rows count). */
  cornerOf(row: number, col: number, sheetId = this.activeSheet): { x: number; y: number } {
    const active = sheetId === this.activeSheet;
    const tab = this.tab(sheetId);
    let hidden = 0;
    // What a filter hides is only worked out for the active tab.
    for (const r of active ? this.hiddenRows : (tab?.hiddenRows ?? NO_ROWS)) if (r < row) hidden++;
    const y = (row - hidden) * ROW_H;
    if (active) return { x: this.leftOf(col), y };
    let x = 0;
    for (let c = 0; c < col; c++) if (!tab?.hiddenCols?.includes(c)) x += this.cols.get(`${sheetId}!${c}`) ?? DEFAULT_COL_W;
    return { x, y };
  }

  /** The cell of the active tab a stored chart or picture sits on, for saying where it is. */
  cellAt(x: number, y: number): Pos {
    let col = 0;
    for (let left = 0; col < MAX_COLS - 1; col++) {
      if (this.hiddenCols.has(col)) continue;
      left += this.widths.get(col) ?? DEFAULT_COL_W;
      if (left > x) break;
    }
    let row = 0;
    for (let left = Math.floor(y / ROW_H); ; row++) if (!this.isHidden(row) && left-- <= 0) break;
    return { row, col };
  }

  addPicture(picture: Omit<SheetPicture, "id" | "sheetId">): void {
    if (this.readOnly) return;
    this.transact(() => this.pictures.push([{ ...picture, id: newId(), sheetId: this.activeSheet }]));
  }

  updatePicture(id: string, patch: Partial<SheetPicture>): void {
    const index = this.pictures.toArray().findIndex((p) => p.id === id);
    if (this.readOnly || index < 0) return;
    const next = { ...this.pictures.get(index), ...patch };
    this.transact(() => {
      this.pictures.delete(index, 1);
      this.pictures.insert(index, [next]);
    });
  }

  removePicture(id: string): void {
    const index = this.pictures.toArray().findIndex((p) => p.id === id);
    if (this.readOnly || index < 0) return;
    this.transact(() => this.pictures.delete(index, 1));
  }

  /* ------------------------------ view options ------------------------------ */

  /** Display options for this user only; not stored in the document. */
  view = { formulaBar: true, gridlines: true, formulas: false };

  /** Cells to outline, by cell key: those whose content, or only whose look, differs from another version. */
  marked: ReadonlyMap<string, "value" | "look"> | null = null;

  setMarked(marked: ReadonlyMap<string, "value" | "look"> | null): void {
    this.marked = marked;
    this.emit("data");
  }

  /** True while the toolbar's find box is open. */
  findOpen = false;

  setFindOpen(open: boolean): void {
    this.findOpen = open;
    this.emit("layout");
  }

  /** The Find and replace dialog (Edit menu, or Ctrl + H). */
  replaceOpen = false;
  setReplaceOpen(open: boolean): void {
    this.replaceOpen = open;
    this.emit("layout");
  }

  setView(patch: Partial<SheetStore["view"]>): void {
    this.view = { ...this.view, ...patch };
    this.emit("layout");
    this.emit("data");
  }

  /* ------------------------------ rows and columns --------------------------- */

  /**
   * Inserts (count > 0) or deletes (count < 0) whole rows or columns at `index`,
   * moving cells, column widths, row heights, charts and rules, and rewriting formulas that refer to them.
   */
  restructure(axis: "row" | "col", index: number, count: number): void {
    if (this.readOnly || count === 0) return;
    // One step to undo: the cells, and the tab's filter, frozen and hidden rows.
    this.batch(() => this.moveLines(axis, index, count));
  }

  private moveLines(axis: "row" | "col", index: number, count: number): void {
    const sheetId = this.activeSheet;
    const prefix = `${sheetId}!`;
    const removed = count < 0 ? -count : 0;
    const limit = axis === "row" ? MAX_GRID_ROWS : MAX_COLS;
    const move = (n: number): number | null => {
      if (count > 0) return n >= index ? n + count : n;
      if (n >= index && n < index + removed) return null;
      return n >= index + removed ? n - removed : n;
    };
    const moveRange = (r: CellRange): CellRange | null => {
      const lo = axis === "row" ? r.r1 : r.c1;
      const hi = axis === "row" ? r.r2 : r.c2;
      const a = move(lo) ?? index;
      const b = move(hi) ?? index - 1;
      if (b < a) return null;
      return axis === "row" ? { ...r, r1: a, r2: b } : { ...r, c1: a, c2: b };
    };

    const own = this.pointsAt(sheetId, sheetId);
    this.transact(() => {
      // A merged cell that loses only its first row or column keeps its value: it moves to what is left, and formulas follow.
      for (const m of removed ? this.mergesOf(sheetId).list : []) {
        const data = this.getCell(m.r1, m.c1, sheetId);
        if (!data?.v || move(axis === "row" ? m.r1 : m.c1) !== null || !moveRange(m)) continue;
        const to = axis === "row" ? { row: index + removed, col: m.c1 } : { row: m.r1, col: index + removed };
        this.put(sheetId, to.row, to.col, { ...data, s: { ...data.s, border: this.getCell(to.row, to.col, sheetId)?.s?.border } });
        this.put(sheetId, m.r1, m.c1, { s: data.s });
        this.followMove(sheetId, { r1: m.r1, c1: m.c1, r2: m.r1, c2: m.c1 }, sheetId, to.row - m.r1, to.col - m.c1);
      }
      const entries: { row: number; col: number; data: CellData }[] = [];
      /** Borders just before and just after the place where lines are inserted, by the column (or row) they are in. */
      const before = new Map<number, CellBorder>();
      const after = new Map<number, CellBorder>();
      for (const [key, data] of [...this.cells]) {
        if (!key.startsWith(prefix)) continue;
        const pos = parseCellKey(key);
        if (!pos) continue;
        this.cells.delete(key);
        const [line, cross] = axis === "row" ? [pos.row, pos.col] : [pos.col, pos.row];
        if (count > 0 && data.s?.border && (line === index - 1 || line === index)) (line === index ? after : before).set(cross, data.s.border);
        const n = move(line);
        if (n === null || n >= limit) continue;
        const v = data.v && isFormula(data.v) ? restructureFormula(data.v, axis, index, count, own) : data.v;
        const was = data.was ?? (v && data.v && v !== data.v && hasBrokenRef(v) && !hasBrokenRef(data.v) ? data.v : undefined);
        entries.push({ row: axis === "row" ? n : pos.row, col: axis === "col" ? n : pos.col, data: { v, s: data.s, was } });
      }
      for (const e of entries) this.put(sheetId, e.row, e.col, e.data);
      for (let i = this.merges.length - 1; i >= 0; i--) {
        const own = this.merges.get(i);
        if (own.sheetId !== sheetId) continue;
        const range = moveRange(own.range);
        if (range && sameRange(range, own.range)) continue;
        this.merges.delete(i, 1);
        if (range && !isOneCell(range)) this.merges.insert(i, [{ ...own, range }]);
      }
      this.mergeCache.clear();
      // A row put into a ruled table is ruled too.
      for (const [cross, border] of before) {
        const ruled = bordersBetween(axis, border, after.get(cross));
        for (let n = index; ruled && n < Math.min(index + count, limit); n++) {
          this.put(sheetId, axis === "row" ? n : cross, axis === "row" ? cross : n, { s: { border: ruled } });
        }
      }
      // Formulas on other tabs that point into this one move with it too.
      for (const [key, data] of [...this.cells]) {
        if (key.startsWith(prefix) || !data?.v || !isFormula(data.v) || !data.v.includes("!")) continue;
        const pos = parseCellKey(key);
        if (pos) this.rewrite(key, data, restructureFormula(data.v, axis, index, count, this.pointsAt(sheetId, pos.sheetId)));
      }

      const sizes = axis === "col" ? this.cols : this.rows;
      const moved: [number, number][] = [];
      for (const [key, size] of [...sizes]) {
        if (!key.startsWith(prefix)) continue;
        sizes.delete(key);
        const n = move(Number(key.slice(prefix.length)));
        if (n !== null && n < limit) moved.push([n, size]);
      }
      for (const [n, size] of moved) sizes.set(`${prefix}${n}`, size);
      for (let i = this.charts.length - 1; i >= 0; i--) {
        const chart = this.charts.get(i);
        if (chartSource(chart) !== sheetId) continue;
        const range = moveRange(chart.range);
        if (range && sameRange(range, chart.range)) continue;
        this.charts.delete(i, 1);
        if (range) this.charts.insert(i, [{ ...chart, range }]);
      }
      for (let i = this.cf.length - 1; i >= 0; i--) {
        const rule = this.cf.get(i);
        if (rule.sheetId !== sheetId) continue;
        const range = moveRange(rule.range);
        this.cf.delete(i, 1);
        if (range) this.cf.insert(i, [{ ...rule, range }]);
      }
      for (let i = this.dv.length - 1; i >= 0; i--) {
        const rule = this.dv.get(i);
        if (rule.sheetId !== sheetId) continue;
        const range = moveRange(rule.range);
        this.dv.delete(i, 1);
        if (range) this.dv.insert(i, [{ ...rule, range }]);
      }
    });
    // The filter and the frozen rows and columns move with the rows and columns they sit on.
    const tab = this.tab(sheetId);
    if (!tab) return;
    const patch: Partial<SheetTab> = {};
    if (tab.filter) {
      const range = moveRange(tab.filter.range);
      const hide: Record<string, string[]> = {};
      for (const [key, values] of Object.entries(tab.filter.hide)) {
        const n = axis === "col" ? move(Number(key)) : Number(key);
        if (n !== null) hide[String(n)] = values;
      }
      // A filter whose header row was deleted is gone.
      const headerGone = axis === "row" && move(tab.filter.range.r1) === null;
      patch.filter = range && !headerGone ? { range, hide } : undefined;
    }
    for (const key of ["hiddenRows", "hiddenCols"] as const) {
      if ((key === "hiddenRows") !== (axis === "row") || !tab[key]?.length) continue;
      const list = tab[key]!.map(move).filter((n): n is number => n !== null && n < limit);
      patch[key] = list.length ? list : undefined;
    }
    const pin = axis === "row" ? "frozen" : "frozenCols";
    const pins = tab[pin] ?? 0;
    if (index < pins) patch[pin] = Math.max(0, count > 0 ? pins + count : pins - Math.min(removed, pins - index)) || undefined;
    if (Object.keys(patch).length) this.updateTab(sheetId, patch);
  }

  /** Rows or columns covered by the selection, as [first, count]. */
  selectedLines(axis: "row" | "col"): [number, number] {
    const r = this.range;
    return axis === "row" ? [r.r1, r.r2 - r.r1 + 1] : [r.c1, r.c2 - r.c1 + 1];
  }

  /* ---------------------------------- data ---------------------------------- */

  /** The selection when it spans several cells, otherwise everything with content. */
  dataTarget(): CellRange | null {
    return this.oneCell() ? this.usedRange() : this.dataSelection();
  }

  private readRows(range: CellRange): (CellData | undefined)[][] {
    const rows: (CellData | undefined)[][] = [];
    for (let row = range.r1; row <= range.r2; row++) {
      const line: (CellData | undefined)[] = [];
      for (let col = range.c1; col <= range.c2; col++) line.push(this.getCell(row, col));
      rows.push(line);
    }
    return rows;
  }

  /**
   * Writes rows back into a range; `from[i]` is the row each line came from, so relative formulas follow. Borders stay
   * where they are: they belong to the table, not to the row that happened to be last.
   */
  private writeRows(range: CellRange, rows: (CellData | undefined)[][], from: number[]): void {
    const sheetId = this.activeSheet;
    this.transact(() => {
      for (let i = 0; i <= range.r2 - range.r1; i++) {
        const line = rows[i];
        const row = range.r1 + i;
        for (let j = 0; j <= range.c2 - range.c1; j++) {
          const data = line?.[j];
          const v = data?.v && isFormula(data.v) ? shiftFormula(data.v, row - from[i]!, 0) : data?.v;
          const border = this.getCell(row, range.c1 + j, sheetId)?.s?.border;
          this.put(sheetId, row, range.c1 + j, { v, s: { ...data?.s, border } });
        }
      }
    });
  }

  /**
   * Why the rows of a range cannot be moved: a merged cell among them would end up over other cells' values. Null when
   * there is none.
   */
  mergeInWay(range: CellRange, doing = "sorted"): string | null {
    const m = this.mergesOf().touching(range)[0];
    return m ? `${rangeToA1(m)} is a merged cell, so these rows cannot be ${doing}. Unmerge it, or select only the rows without merged cells.` : null;
  }

  /** Sorts the rows of a range by one column. Numbers come before text; blanks stay last. */
  sortRange(range: CellRange, col: number, ascending: boolean): void {
    if (this.readOnly || this.mergeInWay(range)) return;
    const rows = this.readRows(range).map((cells, i) => ({ cells, from: range.r1 + i, key: this.getValue(range.r1 + i, col) }));
    const rank = (v: Scalar) => (v === null || v === "" ? 3 : typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2);
    rows.sort((a, b) => {
      const ra = rank(a.key);
      const rb = rank(b.key);
      if (ra === 3 || rb === 3) return ra - rb || a.from - b.from;
      let cmp = ra - rb;
      if (cmp === 0) {
        cmp =
          typeof a.key === "number" && typeof b.key === "number"
            ? a.key - b.key
            : String(typeof a.key === "object" ? "" : a.key).localeCompare(String(typeof b.key === "object" ? "" : b.key), undefined, {
                numeric: true,
                sensitivity: "base",
              });
      }
      return (ascending ? cmp : -cmp) || a.from - b.from;
    });
    this.writeRows(range, rows.map((r) => r.cells), rows.map((r) => r.from));
  }

  /** Removes rows that repeat an earlier row of the range and closes the gaps. Returns how many were removed. */
  removeDuplicates(range: CellRange): number {
    if (this.readOnly || this.mergeInWay(range)) return 0;
    const seen = new Set<string>();
    const keep: { cells: (CellData | undefined)[]; from: number }[] = [];
    this.readRows(range).forEach((cells, i) => {
      const row = range.r1 + i;
      const key = cells.map((_, j) => this.display(row, range.c1 + j).text).join("\u0001");
      if (seen.has(key)) return;
      seen.add(key);
      keep.push({ cells, from: row });
    });
    const removed = range.r2 - range.r1 + 1 - keep.length;
    if (removed > 0) {
      const from = keep.map((k) => k.from);
      while (from.length <= range.r2 - range.r1) from.push(0);
      this.writeRows(range, keep.map((k) => k.cells), from);
    }
    return removed;
  }

  /** Trims leading, trailing and repeated spaces in the text cells of a range. Returns how many cells changed. */
  trimWhitespace(range: CellRange): number {
    let changed = 0;
    const sheetId = this.activeSheet;
    this.transact(() => {
      for (const { row, col, data } of this.existing(range, sheetId)) {
        if (!data.v || isFormula(data.v)) continue;
        const next = data.v.trim().replace(/[ \t]{2,}/g, " ");
        if (next === data.v) continue;
        this.put(sheetId, row, col, { v: next, s: data.s });
        changed++;
      }
    });
    return changed;
  }

  /** Splits the text in the first column of a range into the columns to its right. Returns the rows split. */
  splitToColumns(range: CellRange): number {
    const texts: { row: number; raw: string }[] = [];
    for (let row = range.r1; row <= range.r2; row++) {
      const raw = this.getRaw(row, range.c1);
      if (raw && !isFormula(raw)) texts.push({ row, raw });
    }
    const sample = texts.map((t) => t.raw).join("\n");
    const sep = [",", "\t", ";", "|"].find((d) => sample.includes(d)) ?? " ";
    let split = 0;
    const sheetId = this.activeSheet;
    this.transact(() => {
      for (const { row, raw } of texts) {
        const parts = raw.split(sep).map((p) => p.trim());
        if (parts.length < 2) continue;
        split++;
        parts.forEach((part, i) => {
          const col = range.c1 + i;
          if (col >= MAX_COLS) return;
          this.uncover(row, col, sheetId);
          this.put(sheetId, row, col, { v: part, s: this.getCell(row, col)?.s });
        });
      }
    });
    return split;
  }

  /** Count, sum and friends for the numbers in the selection. */
  stats(range = this.dataSelection()): { cells: number; numbers: number; sum: number; min: number; max: number } {
    let cells = 0;
    let numbers = 0;
    let sum = 0;
    let min = Infinity;
    let max = -Infinity;
    for (const { row, col } of this.existing(range, this.activeSheet)) {
      const v = this.getValue(row, col);
      if (v === null || v === "") continue;
      cells++;
      if (typeof v !== "number") continue;
      numbers++;
      sum += v;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return { cells, numbers, sum, min, max };
  }

  /** Adds the highlight rules, charts and pictures of an imported tab. */
  addToSheet(
    sheetId: string,
    parts: { rules: Omit<ConditionalFormat, "id" | "sheetId">[]; charts: Omit<ChartDef, "id" | "sheetId">[]; pictures: Omit<SheetPicture, "id" | "sheetId">[] },
  ): void {
    if (this.readOnly) return;
    const own = <T>(list: T[]) => list.map((item) => ({ ...item, id: newId(), sheetId }));
    this.transact(() => {
      if (parts.rules.length) this.cf.push(own(parts.rules));
      if (parts.charts.length) this.charts.push(own(parts.charts));
      if (parts.pictures.length) this.pictures.push(own(parts.pictures));
    });
  }

  addRule(rule: Omit<ConditionalFormat, "id" | "sheetId">): void {
    if (this.readOnly) return;
    this.transact(() => this.cf.push([{ ...rule, id: newId(), sheetId: this.activeSheet }]));
  }

  removeRule(id: string): void {
    const index = this.cf.toArray().findIndex((r) => r.id === id);
    if (this.readOnly || index < 0) return;
    this.transact(() => this.cf.delete(index, 1));
  }
}
