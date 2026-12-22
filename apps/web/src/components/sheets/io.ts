import type { Cell, Workbook, Worksheet } from "exceljs";
import { parseCellKey, parseCsv, toCsv, type CellData, type CellRange, type CellStyle, type DataValidation, type SheetPicture, type SheetTab } from "@gleamsuite/core";
import { DATE_FORMATS, MAX_COLS, formatDate, isFormula, parseNumeric } from "@gleamsuite/core/formula";
import { downloadBlob } from "@/lib/api";
import { asBitmap } from "@/lib/drawings";
import { dateKind, valueText } from "./format";
import { DEFAULT_COL_W, ROW_H, type SheetStore } from "./store";

/** Imports stop here so a huge file cannot freeze the tab or the sync server. */
const MAX_IMPORT_CELLS = 300_000;

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const safeFileName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Spreadsheet";

async function newWorkbook(): Promise<Workbook> {
  const mod = await import("exceljs");
  // The browser bundle is CommonJS, so the classes may sit on `default`.
  const lib = "Workbook" in mod ? mod : (mod as unknown as { default: typeof mod }).default;
  return new lib.Workbook();
}

/* ----------------------------------- CSV ----------------------------------- */

export function exportCsv(store: SheetStore): void {
  const used = store.usedRange();
  const rows: string[][] = [];
  if (used) {
    for (let r = 0; r <= used.r2; r++) {
      const row: string[] = [];
      for (let c = 0; c <= used.c2; c++) {
        const value = store.getValue(r, c);
        // A date is written as a date (2026-03-09), not as the day number behind it.
        const kind = typeof value === "number" ? store.dateKindAt(r, c) : null;
        row.push(kind ? formatDate(value as number, kind === "datetime") : valueText(value));
      }
      rows.push(row);
    }
  }
  const blob = new Blob(["\uFEFF", toCsv(rows)], { type: "text/csv;charset=utf-8" });
  downloadBlob(blob, `${safeFileName(`${store.collab.file.name} - ${store.sheetName()}`)}.csv`);
}

function detectDelimiter(text: string): string {
  const line = text.slice(0, text.search(/\r|\n/) >>> 0 || text.length).slice(0, 5000);
  const count = (ch: string) => line.split(ch).length - 1;
  const tabs = count("\t");
  const semis = count(";");
  const commas = count(",");
  if (tabs > commas && tabs >= semis) return "\t";
  if (semis > commas) return ";";
  return ",";
}

/** Writes CSV text at A1 of the current sheet or of a new one. Returns false when the file was cut short. */
export function importCsv(store: SheetStore, text: string, target: "current" | "new", name: string): boolean {
  let rows = parseCsv(text, detectDelimiter(text));
  const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const maxRows = Math.max(1, Math.floor(MAX_IMPORT_CELLS / Math.max(1, width)));
  const complete = rows.length <= maxRows && width <= MAX_COLS;
  if (rows.length > maxRows) rows = rows.slice(0, maxRows);
  const sheetId = target === "new" ? store.addSheet(name.replace(/\.[^.]+$/, "")) : store.activeSheet;
  if (!sheetId) return complete;
  store.writeBlock(rows, { row: 0, col: 0 }, sheetId);
  store.select(0, 0);
  return complete;
}

/* ----------------------------------- XLSX ---------------------------------- */

const NUM_FORMATS: Partial<Record<NonNullable<CellStyle["format"]>, string>> = {
  number: "#,##0.00",
  percent: "0.00%",
  currency: '"$"#,##0.00',
  text: "@",
};

const MONEY_SYMBOL: Record<string, string> = { USD: "$", EUR: "€", GBP: "£", JPY: "¥", CNY: "¥", INR: "₹", KRW: "₩" };

/** Excel's pattern for a money cell: the symbol where there is a common one, else the code. */
function moneyFormat(code: string): string {
  const digits = code === "JPY" || code === "KRW" ? "#,##0" : "#,##0.00";
  return `"${MONEY_SYMBOL[code] ?? `${code} `}"${digits}`;
}

const excelDate = (id: string | undefined) => DATE_FORMATS.find((f) => f.id === id)?.excel ?? "yyyy-mm-dd";

/** Which of our date formats an Excel date pattern is closest to. */
function dateFormatOf(numFmt: string): string | undefined {
  const p = numFmt.replace(/\[[^\]]*\]|"[^"]*"|\\/g, "").toLowerCase().split(/[ ;]h/)[0]!;
  const [y, m, d] = [p.indexOf("y"), p.indexOf("m"), p.indexOf("d")];
  if (y < 0 || m < 0 || d < 0) return undefined;
  if (p.includes("mmm")) return m < d ? "month-d-y" : p.includes("mmmm") ? "d-month-y" : "d-mon-y";
  if (y < m) return p.includes("/") ? "ymd-slash" : "iso";
  if (m < d) return "mdy";
  return p.includes(".") ? "dmy-dot" : p.includes("-") ? "dmy-dash" : "dmy";
}

function toArgb(color: string | undefined): string | null {
  if (!color) return null;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return null;
  const hex = m[1]!.length === 3 ? m[1]!.replace(/./g, "$&$&") : m[1]!;
  return `FF${hex.toUpperCase()}`;
}

const fromArgb = (argb: string | undefined) => (argb && /^[0-9a-f]{8}$/i.test(argb) ? `#${argb.slice(2).toLowerCase()}` : undefined);

/** Worksheet names: at most 31 characters, none of []:*?/\ and no duplicates. */
function worksheetName(name: string, taken: Set<string>): string {
  const base = name.replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31) || "Sheet";
  let out = base;
  for (let i = 2; taken.has(out.toLowerCase()); i++) {
    const suffix = ` ${i}`;
    out = base.slice(0, 31 - suffix.length) + suffix;
  }
  taken.add(out.toLowerCase());
  return out;
}

export async function exportXlsx(store: SheetStore): Promise<void> {
  const made = await buildXlsx(store);
  downloadBlob(made.blob, made.filename);
}

/** The workbook as an .xlsx file. */
export const buildXlsx = (store: SheetStore) =>
  buildXlsxFrom({
    cells: store.cells,
    sheets: store.sheets,
    cols: store.cols,
    getValue: (r, c, id) => store.getValue(r, c, id),
    name: store.collab.file.name,
    dv: store.dv,
    pictures: store.pictures.toArray(),
    defaults: store.defaults,
    dateKindAt: (r, c, id) => store.dateKindAt(r, c, id),
  });

/** What the .xlsx writer needs: the open editor's store, or the saved state of a spreadsheet that is not open. */
export interface XlsxSource {
  cells: { forEach: (fn: (data: CellData, key: string) => void) => void };
  sheets: SheetTab[];
  dv?: { forEach: (fn: (rule: DataValidation) => void) => void };
  cols: { forEach: (fn: (width: number, key: string) => void) => void };
  pictures?: SheetPicture[];
  /** The cell's value; for a formula, its result when known. */
  getValue: (row: number, col: number, sheetId: string) => unknown;
  /** Whether the cell reads as a date; without it only the cell's own format and text are looked at. */
  dateKindAt?: (row: number, col: number, sheetId: string) => "date" | "datetime" | null;
  /** The spreadsheet's own currency and date format, for cells that name none. */
  defaults?: { currency?: string; dateFormat?: string };
  name: string;
}

/** A picture as Excel can hold it, or null when it cannot be read. */
async function excelPicture(src: string): Promise<{ data: string; extension: "png" | "jpeg" | "gif" } | null> {
  try {
    const res = await fetch(src);
    if (!res.ok) return null;
    const blob = await asBitmap(await res.blob());
    const extension = /png/.test(blob.type) ? "png" : /jpe?g/.test(blob.type) ? "jpeg" : /gif/.test(blob.type) ? "gif" : null;
    if (!extension) return null;
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    return { data, extension };
  } catch {
    return null;
  }
}

/** Excel measures inside a cell in these; a pixel is this many. */
const EMU = 9525;
/** Sizes, in pixels, of a column and a row in Excel when the file names none. */
const EXCEL_COL = 64;
const EXCEL_ROW = 20;

/** Where a picture starts, as Excel counts it: a column and a row, and how far into that cell. */
function excelSpot(store: XlsxSource, p: SheetPicture) {
  const tab = store.sheets.find((t) => t.id === p.sheetId);
  const widths = new Map<number, number>();
  store.cols.forEach((width, key) => {
    if (key.startsWith(`${p.sheetId}!`)) widths.set(Number(key.slice(p.sheetId.length + 1)), width);
  });
  const along = (at: number, size: (n: number) => number, hidden: number[] | undefined, limit: number) => {
    let left = at;
    for (let n = 0; n < limit; n++) {
      if (hidden?.includes(n)) continue;
      if (left < size(n)) return { n, part: left / size(n) };
      left -= size(n);
    }
    return { n: limit, part: 0 };
  };
  const col = along(p.x, (c) => widths.get(c) ?? DEFAULT_COL_W, tab?.hiddenCols, MAX_COLS - 1);
  const row = along(p.y, () => ROW_H, tab?.hiddenRows, 100_000);
  return {
    nativeCol: col.n,
    nativeColOff: Math.round(col.part * (widths.get(col.n) ?? EXCEL_COL) * EMU),
    nativeRow: row.n,
    nativeRowOff: Math.round(row.part * EXCEL_ROW * EMU),
  };
}

export async function buildXlsxFrom(store: XlsxSource): Promise<{ blob: Blob; filename: string }> {
  const workbook = await newWorkbook();
  const bySheet = new Map<string, { row: number; col: number; data: CellData }[]>();
  store.cells.forEach((data, key) => {
    const pos = parseCellKey(key);
    if (!pos || !data) return;
    let list = bySheet.get(pos.sheetId);
    if (!list) bySheet.set(pos.sheetId, (list = []));
    list.push({ row: pos.row, col: pos.col, data });
  });

  const taken = new Set<string>();
  for (const tab of store.sheets) {
    const sheet = workbook.addWorksheet(worksheetName(tab.name, taken));
    const prefix = `${tab.id}!`;
    store.cols.forEach((width, key) => {
      if (key.startsWith(prefix)) sheet.getColumn(Number(key.slice(prefix.length)) + 1).width = Math.round((width / 7) * 10) / 10;
    });
    if (tab.frozen) sheet.views = [{ state: "frozen", ySplit: tab.frozen }];
    for (const r of tab.hiddenRows ?? []) sheet.getRow(r + 1).hidden = true;
    for (const c of tab.hiddenCols ?? []) sheet.getColumn(c + 1).hidden = true;
    if (tab.color) sheet.properties.tabColor = { argb: `FF${tab.color.slice(1).toUpperCase()}` };
    if (tab.filter) {
      const f = tab.filter.range;
      sheet.autoFilter = { from: { row: f.r1 + 1, column: f.c1 + 1 }, to: { row: f.r2 + 1, column: f.c2 + 1 } };
    }
    store.dv?.forEach((rule) => {
      if (rule.sheetId !== tab.id) return;
      const list = rule.kind === "list" ? (rule.values ?? []).join(",") : "";
      // Excel keeps a typed list only up to 255 characters.
      if (rule.kind === "list" && (list.length > 250 || /"/.test(list))) return;
      const q = rule.range;
      if ((q.r2 - q.r1 + 1) * (q.c2 - q.c1 + 1) > 20_000) return;
      for (let row = q.r1; row <= q.r2; row++) {
        for (let col = q.c1; col <= q.c2; col++) {
          sheet.getCell(row + 1, col + 1).dataValidation =
            rule.kind === "list"
              ? { type: "list", allowBlank: true, formulae: [`"${list}"`], showErrorMessage: !!rule.strict }
              : {
                  type: "decimal",
                  allowBlank: true,
                  operator: rule.min !== undefined && rule.max !== undefined ? "between" : rule.min !== undefined ? "greaterThanOrEqual" : "lessThanOrEqual",
                  formulae: [rule.min ?? rule.max ?? 0, ...(rule.min !== undefined && rule.max !== undefined ? [rule.max] : [])],
                  showErrorMessage: !!rule.strict,
                };
        }
      }
    });
    for (const { row, col, data } of bySheet.get(tab.id) ?? []) {
      const cell = sheet.getCell(row + 1, col + 1);
      const value = store.getValue(row, col, tab.id);
      if (data.v) {
        if (isFormula(data.v)) {
          const computed = typeof value === "number" || typeof value === "string" || typeof value === "boolean" ? value : undefined;
          cell.value = { formula: data.v.slice(1), result: computed };
        } else if (typeof value === "number" || typeof value === "boolean" || typeof value === "string") {
          cell.value = value;
        }
      }
      // A number shown as a date is one in Excel too, once the cell says so.
      const kind = typeof value === "number" ? (store.dateKindAt ? store.dateKindAt(row, col, tab.id) : dateKind(data.s, data.v)) : null;
      const datePattern = excelDate(data.s?.dateFormat ?? store.defaults?.dateFormat);
      if (kind) cell.numFmt = kind === "date" ? datePattern : `${datePattern} hh:mm`;
      const s = data.s;
      if (!s) continue;
      const color = toArgb(s.color);
      if (s.bold || s.italic || s.underline || color) {
        cell.font = {
          ...(s.bold ? { bold: true } : {}),
          ...(s.italic ? { italic: true } : {}),
          ...(s.underline ? { underline: true } : {}),
          ...(color ? { color: { argb: color } } : {}),
        };
      }
      const fill = toArgb(s.bg);
      if (fill) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
      if (s.align) cell.alignment = { horizontal: s.align };
      const numFmt = s.format === "currency" ? moneyFormat(s.currency ?? store.defaults?.currency ?? "USD") : s.format ? NUM_FORMATS[s.format] : undefined;
      if (numFmt && !kind) cell.numFmt = numFmt;
    }
  }
  const sheets = new Map(store.sheets.map((t, i) => [t.id, workbook.worksheets[i]]));
  for (const p of store.pictures ?? []) {
    const image = await excelPicture(p.src);
    const sheet = sheets.get(p.sheetId);
    if (!image || !sheet) continue;
    const imageId = workbook.addImage({ base64: image.data, extension: image.extension });
    const spot = excelSpot(store, p);
    // The library takes this exact form too, though its types only name the rounded one.
    sheet.addImage(imageId, { tl: spot as unknown as { col: number; row: number }, ext: { width: p.w, height: p.h }, editAs: "oneCell" });
  }
  const buffer = await workbook.xlsx.writeBuffer();
  return { blob: new Blob([buffer as unknown as ArrayBuffer], { type: XLSX_MIME }), filename: `${safeFileName(store.name)}.xlsx` };
}

const pad = (n: number) => String(n).padStart(2, "0");

function dateText(d: Date): string {
  // Excel dates carry no time zone; ExcelJS reads them as UTC.
  const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const hasTime = d.getUTCHours() || d.getUTCMinutes() || d.getUTCSeconds();
  // A time of day with no date comes through as a day in 1899: keep the time, as text.
  if (d.getUTCFullYear() < 1900) return `'${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  return hasTime ? `${day} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : day;
}

/** Keeps text that would otherwise be retyped as a number, boolean or formula. */
function literalText(text: string): string {
  if (text === "") return "";
  const looksTyped = text.startsWith("=") || text.startsWith("'") || parseNumeric(text) !== null || /^(true|false)$/i.test(text.trim());
  return looksTyped ? `'${text}` : text;
}

function plainRaw(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "string") return literalText(value);
  if (value instanceof Date) return dateText(value);
  if (typeof value === "object") {
    const v = value as { richText?: { text: string }[]; text?: unknown; error?: string };
    if (Array.isArray(v.richText)) return literalText(v.richText.map((part) => part.text).join(""));
    if (v.text !== undefined) return plainRaw(v.text);
    if (typeof v.error === "string") return v.error;
  }
  return "";
}

function cellRaw(cell: Cell): string {
  const value = cell.value;
  if (value && typeof value === "object" && !(value instanceof Date) && ("formula" in value || "sharedFormula" in value)) {
    // For cells of a shared formula ExcelJS returns the formula already moved to this cell.
    const formula = cell.formula;
    if (formula) return `=${formula.replace(/^=/, "")}`;
    return plainRaw(value.result);
  }
  return plainRaw(value);
}

function cellStyle(cell: Cell): CellStyle | undefined {
  const style: CellStyle = {};
  const font = cell.font;
  if (font?.bold) style.bold = true;
  if (font?.italic) style.italic = true;
  if (font?.underline && font.underline !== "none") style.underline = true;
  const color = fromArgb(font?.color?.argb);
  if (color && color !== "#000000") style.color = color;
  const fill = cell.fill;
  if (fill && fill.type === "pattern" && fill.pattern === "solid") {
    const bg = fromArgb(fill.fgColor?.argb);
    if (bg) style.bg = bg;
  }
  const horizontal = cell.alignment?.horizontal;
  if (horizontal === "left" || horizontal === "center" || horizontal === "right") style.align = horizontal;
  const numFmt = cell.numFmt;
  if (numFmt) {
    if (numFmt === "@") style.format = "text";
    else if (numFmt.includes("%")) style.format = "percent";
    else if (/[$€£¥₹₩]|\b[A-Z]{3}\b/.test(numFmt) && !/[ymd]/i.test(numFmt.replace(/\[[^\]]*\]|"[^"]*"/g, ""))) {
      style.format = "currency";
      const code = /\b(EUR|GBP|JPY|CHF|SEK|NOK|DKK|PLN|CZK|CAD|MXN|BRL|AUD|NZD|CNY|KRW|INR|SGD|HKD|AED|TRY|ZAR|USD)\b/.exec(numFmt)?.[1];
      const symbol = /[€£¥₹₩]/.exec(numFmt)?.[0];
      style.currency = code ?? (symbol ? { "€": "EUR", "£": "GBP", "¥": "JPY", "₹": "INR", "₩": "KRW" }[symbol] : undefined) ?? "USD";
    }
    else if (/^#,##0\.0+$/.test(numFmt) || /^0\.0+$/.test(numFmt)) style.format = "number";
    // A formula that gives a date keeps looking like one.
    else if (/[ymd]/i.test(numFmt.replace(/\[[^\]]*\]|"[^"]*"/g, ""))) {
      if (cell.formula) style.format = /h/i.test(numFmt) ? "datetime" : "date";
      const dateFormat = dateFormatOf(numFmt);
      if (dateFormat && dateFormat !== "iso") style.dateFormat = dateFormat;
    }
  }
  return Object.keys(style).length ? style : undefined;
}

const a1Range = (text: string): CellRange | null => {
  const hit = /^\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/i.exec(text.trim());
  if (!hit) return null;
  const col = (name: string) => [...name.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const r1 = Number(hit[2]) - 1;
  const c1 = col(hit[1]!);
  return { r1, c1, r2: hit[4] ? Number(hit[4]) - 1 : r1, c2: hit[3] ? col(hit[3]) : c1 };
};

function filterRange(filter: unknown): CellRange | null {
  if (typeof filter === "string") return a1Range(filter);
  const f = filter as { from?: unknown; to?: unknown } | null | undefined;
  if (!f?.from || !f.to) return null;
  const point = (p: unknown) => (typeof p === "string" ? a1Range(p) : { r1: Number((p as { row: number }).row) - 1, c1: Number((p as { column: number }).column) - 1 });
  const from = point(f.from);
  const to = point(f.to);
  return from && to && Number.isFinite(from.r1) && Number.isFinite(to.r1) ? { r1: from.r1, c1: from.c1, r2: to.r1, c2: to.c1 } : null;
}

type ImportedRule = { range: CellRange; rule: Omit<DataValidation, "id" | "sheetId" | "range"> };

/** Typed lists and number limits of a worksheet. Rules of other kinds (dates, lists read from cells) are left out. */
function readValidations(sheet: Worksheet): ImportedRule[] {
  const model = (sheet as unknown as { dataValidations?: { model?: Record<string, { type?: string; operator?: string; formulae?: unknown[]; showErrorMessage?: boolean }> } }).dataValidations?.model;
  if (!model) return [];
  // Excel files list them cell by cell; cells of one column with the same rule are joined again.
  const runs = new Map<string, { rule: ImportedRule["rule"]; cells: Map<number, number[]> }>();
  for (const [address, v] of Object.entries(model).slice(0, 50_000)) {
    const at = a1Range(address);
    if (!at) continue;
    let rule: ImportedRule["rule"] | null = null;
    if (v.type === "list") {
      const text = /^"(.*)"$/.exec(String(v.formulae?.[0] ?? ""))?.[1];
      const values = text?.split(",").map((x) => x.trim()).filter(Boolean);
      if (values?.length) rule = { kind: "list", values, strict: !!v.showErrorMessage };
    } else if (v.type === "decimal" || v.type === "whole") {
      const [a, b] = (v.formulae ?? []).map(Number);
      const op = v.operator ?? "between";
      if (op === "between" && Number.isFinite(a) && Number.isFinite(b)) rule = { kind: "number", min: a, max: b, strict: !!v.showErrorMessage };
      else if (op === "greaterThanOrEqual" && Number.isFinite(a)) rule = { kind: "number", min: a, strict: !!v.showErrorMessage };
      else if (op === "lessThanOrEqual" && Number.isFinite(a)) rule = { kind: "number", max: a, strict: !!v.showErrorMessage };
    }
    if (!rule) continue;
    const key = JSON.stringify(rule);
    let entry = runs.get(key);
    if (!entry) runs.set(key, (entry = { rule, cells: new Map() }));
    for (let col = at.c1; col <= at.c2 && col < MAX_COLS; col++) {
      let rows = entry.cells.get(col);
      if (!rows) entry.cells.set(col, (rows = []));
      for (let row = at.r1; row <= Math.min(at.r2, at.r1 + 20_000); row++) rows.push(row);
    }
  }
  const out: ImportedRule[] = [];
  for (const { rule, cells } of runs.values()) {
    for (const [col, rows] of cells) {
      rows.sort((x, y) => x - y);
      let start = rows[0]!;
      rows.forEach((row, i) => {
        if (rows[i + 1] !== row + 1 && rows[i + 1] !== row) {
          out.push({ range: { r1: start, c1: col, r2: row, c2: col }, rule });
          start = rows[i + 1] ?? row;
        }
      });
    }
  }
  return out.slice(0, 500);
}

/** Adds every worksheet of an .xlsx file as a new tab. Returns how many tabs were added and whether cells were dropped. */
export async function importXlsx(store: SheetStore, data: ArrayBuffer): Promise<{ sheets: number; complete: boolean }> {
  const workbook = await newWorkbook();
  await workbook.xlsx.load(data as unknown as Parameters<Workbook["xlsx"]["load"]>[0]);
  let budget = MAX_IMPORT_CELLS;
  let first: string | null = null;
  let sheets = 0;
  for (const sheet of workbook.worksheets) {
    if (budget <= 0) break;
    const entries: { row: number; col: number; data: CellData | null }[] = [];
    sheet.eachRow((row, r) => {
      row.eachCell((cell, c) => {
        if (budget <= 0 || c > MAX_COLS) return;
        const v = cellRaw(cell);
        const s = cellStyle(cell);
        if (!v && !s) return;
        budget--;
        entries.push({ row: r - 1, col: c - 1, data: { ...(v ? { v } : {}), ...(s ? { s } : {}) } });
      });
    });
    const id = store.addSheet(sheet.name, false);
    if (!id) break;
    first ??= id;
    sheets++;
    store.writeCells(entries, id);
    (sheet.columns ?? []).forEach((column, i) => {
      if (column.width && Math.abs(column.width * 7 - 104) > 8) store.setColWidth(i, Math.min(600, column.width * 7), id);
    });
    // Rows kept in place, the filter, and dropdowns or number limits come along too.
    const frozen = ((sheet.views ?? []) as { state?: string; ySplit?: number }[]).find((v) => v.state === "frozen")?.ySplit;
    if (frozen && frozen > 0) store.setFrozen(Math.min(20, Math.round(frozen)), id);
    const filter = filterRange(sheet.autoFilter);
    if (filter) store.setFilter(filter, id);
    for (const rule of readValidations(sheet)) store.setValidation(rule.range, rule.rule, id);
    // Rows and columns hidden by hand, and the tab's colour.
    const hiddenCols: number[] = [];
    (sheet.columns ?? []).forEach((column, i) => {
      if (column.hidden && i < MAX_COLS) hiddenCols.push(i);
    });
    for (const c of hiddenCols) store.setHidden("col", c, 1, true, id);
    let hiddenRows = 0;
    sheet.eachRow({ includeEmpty: true }, (row, n) => {
      if (row.hidden && hiddenRows++ < 5000) store.setHidden("row", n - 1, 1, true, id);
    });
    const argb = (sheet.properties?.tabColor as { argb?: string } | undefined)?.argb;
    if (argb && /^[0-9a-f]{8}$/i.test(argb)) store.setSheetColor(id, `#${argb.slice(2)}`);
  }
  if (first) store.setActiveSheet(first);
  return { sheets, complete: budget > 0 };
}
