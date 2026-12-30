import type { Cell, ConditionalFormattingRule, Workbook, Worksheet } from "exceljs";
import type JSZip from "jszip";
import {
  Merges, PAPER_MARGINS, chartSource, linesAcross, officeLoses, parseCellKey, parseCsv, toCsv,
  type CellData, type CellMerge, type CellRange, type CellStyle, type ChartDef, type ConditionalFormat, type DataValidation, type OfficeChart, type Paper, type SheetPicture, type SheetTab,
} from "@gleamsuite/core";
import { MAX_COLS, colToName, formatDate, isFormula, parseNumeric, parseRangeA1, quoteSheetName, renameSheetInFormula } from "@gleamsuite/core/formula";
import { DOC_FONTS } from "@/components/docs/fonts";
import { downloadBlob, uploadMedia } from "@/lib/api";
import { asBitmap } from "@/lib/drawings";
import { dateKind, DEFAULT_COL_W, DENSE_LIMIT, MAX_ROW_H, mayGrow, MIN_ROW_H, ROW_H, valueText } from "@gleamsuite/core/sheets";
import type { SheetStore } from "./store";
import { PLACEHOLDER, chartContent, placeCharts, readCharts, sheetPaths, type FileChart } from "./xlsxCharts";
import {
  hasDiagonal, notInExcel, readBorder, readColor, readDefaultFont, readExcelFormula, readExcelRule, readFill, readFont, readNumFmt, readTheme,
  toArgb, toDateFmt, toExcelBorder, toExcelFont, toExcelFormula, toExcelRule, toNumFmt,
} from "./xlsxStyle";

/** Imports stop here so a huge file cannot freeze the tab or the sync server. */
const MAX_IMPORT_CELLS = 300_000;
const MAX_IMPORT_HEIGHTS = 5000;
const MAX_IMPORT_MERGES = 5000;
/** Empty cells brought in for their fill or borders alone. Some files style a million of them. */
const MAX_IMPORT_LOOKS = 50_000;
/** The hidden tab of a workbook made here with the lines across its charts. */
const LINES_TAB = "Chart lines";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const safeFileName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Spreadsheet";

async function newWorkbook(): Promise<Workbook> {
  const mod = await import("exceljs");
  // The browser bundle is CommonJS, so the classes may sit on `default`.
  const lib = "Workbook" in mod ? mod : (mod as unknown as { default: typeof mod }).default;
  return new lib.Workbook();
}

/** The file as the parts it is zipped from, for what the library above leaves out. */
async function openZip(data: ArrayBuffer): Promise<JSZip> {
  const mod = await import("jszip");
  return (mod.default ?? (mod as unknown as typeof mod.default)).loadAsync(data);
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

/** Worksheet names: at most 31 characters, none of []:*?/\, no quote at either end, not "History" (Excel's own) and no duplicates. */
function worksheetName(name: string, taken: Set<string>): string {
  taken.add("history");
  const base = name.replace(/[[\]:*?/\\]/g, " ").slice(0, 31).replace(/^[\s']+|[\s']+$/g, "") || "Sheet";
  let out = base;
  for (let i = 2; taken.has(out.toLowerCase()); i++) {
    const suffix = ` ${i}`;
    out = base.slice(0, 31 - suffix.length) + suffix;
  }
  taken.add(out.toLowerCase());
  return out;
}

/** "a, b and c". */
export const listOf = (parts: string[]) => (parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);

/** Downloads the workbook. Returns what an Excel file could not hold, in words. */
export async function exportXlsx(store: SheetStore): Promise<string[]> {
  const made = await buildXlsx(store);
  downloadBlob(made.blob, made.filename);
  return made.left;
}

/** The workbook as an .xlsx file. */
export const buildXlsx = (store: SheetStore) =>
  buildXlsxFrom({
    cells: store.cells,
    sheets: store.sheets,
    cols: store.cols,
    rows: store.rows,
    merges: store.merges.toArray(),
    fitted: (id) => store.fittedHeights(id, true),
    getValue: (r, c, id) => store.getValue(r, c, id),
    name: store.collab.file.name,
    dv: store.dv,
    pictures: store.pictures.toArray(),
    charts: store.charts.toArray(),
    rules: store.cf.toArray(),
    page: store.pageSetup(),
    defaults: store.defaults,
    dateKindAt: (r, c, id) => store.dateKindAt(r, c, id),
    textAt: (r, c, id) => store.display(r, c, id).text,
  });

/** What the .xlsx writer needs: the open editor's store, or the saved state of a spreadsheet that is not open. */
export interface XlsxSource {
  cells: { forEach: (fn: (data: CellData, key: string) => void) => void };
  sheets: SheetTab[];
  dv?: { forEach: (fn: (rule: DataValidation) => void) => void };
  cols: { forEach: (fn: (width: number, key: string) => void) => void };
  /** Row heights set by hand, by "tab!row". */
  rows?: { forEach: (fn: (height: number, key: string) => void) => void };
  merges?: CellMerge[];
  /** The rows of a tab that are higher than usual because of their text. */
  fitted?: (sheetId: string) => ReadonlyMap<number, number>;
  pictures?: SheetPicture[];
  charts?: ChartDef[];
  rules?: ConditionalFormat[];
  page?: { paper: Paper; fit: boolean };
  /** The cell's value; for a formula, its result when known. */
  getValue: (row: number, col: number, sheetId: string) => unknown;
  /** Whether the cell reads as a date; without it only the cell's own format and text are looked at. */
  dateKindAt?: (row: number, col: number, sheetId: string) => "date" | "datetime" | null;
  /** The cell's text as the grid shows it, for the names and labels of a chart. */
  textAt?: (row: number, col: number, sheetId: string) => string;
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
/** An Excel column's width counts characters, of about this many pixels. */
const CHAR = 7;
/** Points in a pixel, for row heights. */
const PT = 0.75;

/** The highest a row can be in Excel, in points. */
const EXCEL_MAX_PT = 409;

/** Where a picture or chart starts, as Excel counts it: a column and a row, and how far into that cell. */
function excelSpot(store: XlsxSource, p: { sheetId: string; x: number; y: number }, heights: ReadonlyMap<number, number> | undefined) {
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
    nativeColOff: Math.round(col.part * (widths.get(col.n) ?? DEFAULT_COL_W) * EMU),
    nativeRow: row.n,
    nativeRowOff: Math.round(row.part * (heights?.get(row.n) ?? ROW_H) * EMU),
  };
}

/** Excel's numbers for the paper sizes. */
const PAPER_CODE: Record<Paper["size"], number> = { letter: 1, legal: 5, a4: 9, a5: 11 };

/** Tabs whose name Excel does not allow get another one, so formulas that name them have to follow. */
function renamer(tabs: { from: string; to: string }[]): (formula: string) => string {
  const changed = tabs.filter((t) => t.from !== t.to);
  if (!changed.length) return (formula) => formula;
  // By way of names no tab has, or a new name could be taken for another tab's old one.
  const steps = [...changed.map((t, i) => [t.from, `gs_tab_${i}_`] as const), ...changed.map((t, i) => [`gs_tab_${i}_`, t.to] as const)];
  return (formula) => steps.reduce((f, [from, to]) => renameSheetInFormula(f, from, to), formula);
}

/** The workbook as an .xlsx file, and what the file could not hold, in words. */
export async function buildXlsxFrom(store: XlsxSource): Promise<{ blob: Blob; filename: string; left: string[] }> {
  const workbook = await newWorkbook();
  const left = new Set<string>();
  const raws = new Map<string, string>();
  const bySheet = new Map<string, { row: number; col: number; data: CellData }[]>();
  store.cells.forEach((data, key) => {
    const pos = parseCellKey(key);
    if (!pos || !data) return;
    let list = bySheet.get(pos.sheetId);
    if (!list) bySheet.set(pos.sheetId, (list = []));
    list.push({ row: pos.row, col: pos.col, data });
    if (data.v) raws.set(`${pos.sheetId}!${pos.row},${pos.col}`, data.v);
  });

  /** By tab, the height of every row that is not the usual one, and which of those only follow their text. */
  const heights = new Map<string, Map<number, number>>();
  const follow = new Map<number, Set<number>>();
  const taken = new Set<string>();
  const names = new Map(store.sheets.map((tab) => [tab.id, worksheetName(tab.name, taken)]));
  const renamed = renamer(store.sheets.map((tab) => ({ from: tab.name, to: names.get(tab.id)! })));
  for (const tab of store.sheets) {
    const sheet = workbook.addWorksheet(names.get(tab.id)!);
    // Excel's own cells are narrower and lower; dates would turn into ### and charts cover other cells.
    sheet.properties.defaultColWidth = Math.round((DEFAULT_COL_W / CHAR) * 100) / 100;
    sheet.properties.defaultRowHeight = ROW_H * PT;
    if (store.page) {
      const inches = PAPER_MARGINS.find((m) => m.id === store.page!.paper.margin)!.inches;
      sheet.pageSetup = {
        paperSize: PAPER_CODE[store.page.paper.size],
        orientation: store.page.paper.landscape ? "landscape" : "portrait",
        margins: { left: inches, right: inches, top: inches, bottom: inches, header: 0.3, footer: 0.3 },
        ...(store.page.fit ? { fitToPage: true, fitToWidth: 1, fitToHeight: 0 } : {}),
      };
    }
    const prefix = `${tab.id}!`;
    store.cols.forEach((width, key) => {
      if (key.startsWith(prefix)) sheet.getColumn(Number(key.slice(prefix.length)) + 1).width = Math.round((width / CHAR) * 100) / 100;
    });
    const own = new Map(store.fitted?.(tab.id));
    const auto = new Set(own.keys());
    store.rows?.forEach((height, key) => {
      if (!key.startsWith(prefix)) return;
      own.set(Number(key.slice(prefix.length)), height);
      auto.delete(Number(key.slice(prefix.length)));
    });
    for (const [row, height] of own) sheet.getRow(row + 1).height = Math.min(EXCEL_MAX_PT, Math.round(height * PT * 100) / 100);
    heights.set(tab.id, own);
    if (auto.size) follow.set(sheet.id, auto);
    if (tab.frozen || tab.frozenCols) sheet.views = [{ state: "frozen", ySplit: tab.frozen ?? 0, xSplit: tab.frozenCols ?? 0 }];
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
      const q = rule.range;
      if ((rule.kind === "list" && (list.length > 250 || /"/.test(list))) || (q.r2 - q.r1 + 1) * (q.c2 - q.c1 + 1) > 20_000) {
        left.add("some dropdowns or number limits");
        return;
      }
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
          if (notInExcel(data.v)) left.add("the function COUNTUNIQUE");
          cell.value = { formula: toExcelFormula(renamed(data.v).slice(1)), result: computed };
        } else if (typeof value === "number" || typeof value === "boolean" || typeof value === "string") {
          cell.value = value;
        }
      }
      // A number shown as a date is one in Excel too, once the cell says so.
      const kind = typeof value === "number" ? (store.dateKindAt ? store.dateKindAt(row, col, tab.id) : dateKind(data.s, data.v)) : null;
      const datePattern = toDateFmt(data.s?.dateFormat ?? store.defaults?.dateFormat);
      const numFmt = kind ? (kind === "date" ? datePattern : `${datePattern} hh:mm`) : toNumFmt(data.s, data.v, value, store.defaults);
      if (numFmt) cell.numFmt = numFmt;
      const s = data.s;
      // Excel shows a line break only in a cell that wraps.
      const wraps = s?.wrap || (typeof value === "string" && value.includes("\n"));
      if (wraps || s?.align || s?.valign) {
        cell.alignment = { ...(s?.align ? { horizontal: s.align } : {}), ...(s?.valign ? { vertical: s.valign } : {}), ...(wraps ? { wrapText: true } : {}) };
      }
      if (!s) continue;
      const font = toExcelFont(s);
      if (font) cell.font = font;
      const fill = toArgb(s.bg);
      if (fill) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
      if (s.border) cell.border = toExcelBorder(s.border);
    }
    // After the cells, because a value set on a covered cell would land in the first one. Each keeps its own look, or borders would go.
    for (const m of new Merges((store.merges ?? []).filter((m) => m.sheetId === tab.id).map((m) => m.range)).list) {
      sheet.mergeCellsWithoutStyle(m.r1 + 1, m.c1 + 1, m.r2 + 1, m.c2 + 1);
    }
    // Where several rules fit a cell the first one wins, so they are numbered in order across the whole tab.
    (store.rules ?? []).filter((rule) => rule.sheetId === tab.id).forEach((rule, i) => {
      const test = toExcelRule(rule);
      const color = toArgb(rule.color);
      const bg = toArgb(rule.bg);
      if (!test || !(color || bg || rule.bold)) return;
      sheet.addConditionalFormatting({
        ref: `${colToName(rule.range.c1)}${rule.range.r1 + 1}:${colToName(rule.range.c2)}${rule.range.r2 + 1}`,
        rules: [
          {
            ...test,
            priority: i + 1,
            style: {
              ...(color || rule.bold ? { font: { ...(rule.bold ? { bold: true } : {}), ...(color ? { color: { argb: color } } : {}) } } : {}),
              ...(bg ? { fill: { type: "pattern", pattern: "solid", bgColor: { argb: bg } } } : {}),
            },
          } as ConditionalFormattingRule,
        ],
      });
    });
  }
  const sheets = new Map(store.sheets.map((t, i) => [t.id, workbook.worksheets[i]]));
  for (const p of store.pictures ?? []) {
    const sheet = sheets.get(p.sheetId);
    if (!sheet) continue;
    const image = await excelPicture(p.src);
    if (!image) {
      left.add("some pictures");
      continue;
    }
    const imageId = workbook.addImage({ base64: image.data, extension: image.extension });
    const spot = excelSpot(store, p, heights.get(p.sheetId));
    // The library takes this exact form too, though its types only name the rounded one.
    sheet.addImage(imageId, { tl: spot as unknown as { col: number; row: number }, ext: { width: p.w, height: p.h }, editAs: "oneCell" });
  }
  const charts: { media: string; name: string; content: OfficeChart }[] = [];
  /** The lines across a chart have cells of their own, on a tab nobody sees, so that the average follows the numbers in Excel too. */
  let hidden: Worksheet | null = null;
  let lineCount = 0;
  const lineCells = (content: OfficeChart): OfficeChart["lines"] => {
    const known = !content.series.some((s) => s.values.includes(undefined));
    const data = { categories: content.series[0]!.values.map(String), series: content.series.map((s) => ({ name: s.name, values: s.values.map((v) => v ?? null) })) };
    return linesAcross(data, content.type, content.look).map(({ name, value }) => {
      hidden ??= workbook.addWorksheet(worksheetName(LINES_TAB, taken), { state: "veryHidden" });
      const col = ++lineCount;
      const at = (row: number) => `$${colToName(col - 1)}$${row}`;
      const n = data.categories.length;
      const parts = content.type === "stacked" ? content.series : content.series.slice(0, 1);
      const result = name === "Goal" || known ? value : undefined;
      hidden.getCell(1, col).value = name;
      hidden.getCell(2, col).value = name === "Goal" ? value : { formula: `SUM(${parts.map((s) => s.ref).join(",")})/COUNT(${parts[0]!.ref})`, result };
      for (let row = 3; row <= n + 1; row++) hidden.getCell(row, col).value = { formula: at(2), result };
      const tab = quoteSheetName(hidden.name);
      return { name, value: result, nameRef: `${tab}!${at(1)}`, ref: `${tab}!${at(2)}:${at(n + 1)}` };
    });
  };
  for (const def of store.charts ?? []) {
    const sheet = sheets.get(def.sheetId);
    // The numbers can be on another tab.
    const source = chartSource(def);
    const data = sheets.get(source);
    const content =
      sheet &&
      data &&
      chartContent(
        def,
        data.name,
        (r, c) => store.textAt?.(r, c, source) ?? valueText((store.getValue(r, c, source) ?? null) as Parameters<typeof valueText>[0]),
        (r, c) => {
          const value = store.getValue(r, c, source);
          if (typeof value === "number") return value;
          // The result of a formula in a file that is not open.
          return value === undefined && isFormula(raws.get(`${source}!${r},${c}`) ?? "") ? undefined : null;
        },
      );
    // A chart without numbers draws nothing here either.
    if (!content) continue;
    for (const lost of officeLoses(def.type, def)) left.add(lost);
    content.lines = lineCells(content);
    const imageId = workbook.addImage({ base64: PLACEHOLDER, extension: "png" });
    sheet.addImage(imageId, { tl: excelSpot(store, def, heights.get(def.sheetId)) as unknown as { col: number; row: number }, ext: { width: def.w, height: def.h }, editAs: "oneCell" });
    charts.push({ media: `image${imageId + 1}.png`, name: `Chart ${charts.length + 1}`, content });
  }
  let buffer = (await workbook.xlsx.writeBuffer()) as unknown as ArrayBuffer;
  if (charts.length || store.rules?.length || follow.size) {
    const zip = await openZip(buffer);
    await placeCharts(zip, charts);
    // The library cannot say that no further rule applies once one fits.
    for (const path of Object.keys(zip.files).filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/.test(p))) {
      const xml = await zip.file(path)!.async("string");
      let next = xml.replace(/<cfRule /g, '<cfRule stopIfTrue="1" ');
      // Nor that a row's height follows its text: it marks every height as set by hand, and then the row never grows again.
      const auto = follow.get(Number(/(\d+)\.xml$/.exec(path)![1]));
      if (auto) next = next.replace(/<row r="(\d+)" ht="[\d.]+" customHeight="1"/g, (all, r: string) => (auto.has(Number(r) - 1) ? all.replace(' customHeight="1"', "") : all));
      if (next !== xml) zip.file(path, next);
    }
    buffer = await zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
  }
  return { blob: new Blob([buffer], { type: XLSX_MIME }), filename: `${safeFileName(store.name)}.xlsx`, left: [...left] };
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

function cellRaw(cell: Cell, missing: Set<string>): string {
  const value = cell.value;
  if (value && typeof value === "object" && !(value instanceof Date) && ("formula" in value || "sharedFormula" in value)) {
    // For cells of a shared formula ExcelJS returns the formula already moved to this cell.
    const formula = cell.formula;
    if (formula) return `=${readExcelFormula(formula.replace(/^=/, ""), missing)}`;
    return plainRaw(value.result);
  }
  return plainRaw(value);
}

/** What the looks in one file are measured against: its theme's colours and its usual font. */
interface FileLook {
  theme: string[];
  font: { name?: string; size?: number };
}

function cellStyle(cell: Cell, look: FileLook): CellStyle | undefined {
  const style: CellStyle = { ...readFont(cell.font, look.font, look.theme, DOC_FONTS), ...readNumFmt(cell.numFmt, !!cell.formula) };
  const bg = readFill(cell.fill, look.theme);
  if (bg) style.bg = bg;
  const border = readBorder(cell.border, look.theme);
  if (border) style.border = border;
  const horizontal = cell.alignment?.horizontal;
  if (horizontal === "left" || horizontal === "center" || horizontal === "right") style.align = horizontal;
  // At the bottom is where text is anyway.
  const vertical = cell.alignment?.vertical;
  if (vertical === "top" || vertical === "middle") style.valign = vertical;
  if (cell.alignment?.wrapText) style.wrap = true;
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

/** Typed lists and number limits of a worksheet, and whether rules of other kinds (dates, lists read from cells) were left out. */
function readValidations(sheet: Worksheet): { rules: ImportedRule[]; left: boolean } {
  const model = (sheet as unknown as { dataValidations?: { model?: Record<string, { type?: string; operator?: string; formulae?: unknown[]; showErrorMessage?: boolean }> } }).dataValidations?.model;
  if (!model) return { rules: [], left: false };
  let left = false;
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
    if (!rule) {
      // "Any value" is not a limit.
      if (v.type && (v.type as string) !== "any") left = true;
      continue;
    }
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
  return { rules: out.slice(0, 500), left: left || out.length > 500 };
}

/** The highlight rules of a worksheet that GleamSuite has too, first one first, and whether others were left out. */
function readRules(sheet: Worksheet, theme: string[]): { rules: Omit<ConditionalFormat, "id" | "sheetId">[]; left: boolean } {
  const blocks = (sheet as unknown as { conditionalFormattings?: { ref: string; rules: ConditionalFormattingRule[] }[] }).conditionalFormattings ?? [];
  const found: { priority: number; rule: Omit<ConditionalFormat, "id" | "sheetId"> }[] = [];
  let left = false;
  for (const block of blocks) {
    const ranges = String(block.ref).split(/[\s,]+/).map(a1Range);
    for (const r of block.rules) {
      const test = readExcelRule(r as unknown as Parameters<typeof readExcelRule>[0]);
      const style = (r as { style?: { font?: Cell["font"]; fill?: Cell["fill"] } }).style;
      const color = readColor(style?.font?.color, theme);
      const bg = readFill(style?.fill, theme, true);
      if (!test || !(color || bg || style?.font?.bold)) {
        left = true;
        continue;
      }
      for (const range of ranges) {
        if (range) found.push({ priority: r.priority ?? 0, rule: { ...test, range, ...(bg ? { bg } : {}), ...(color ? { color } : {}), ...(style?.font?.bold ? { bold: true } : {}) } });
      }
    }
  }
  found.sort((a, b) => a.priority - b.priority);
  return { rules: found.slice(0, 200).map((f) => f.rule), left: left || found.length > 200 };
}

/** A worksheet's column widths as we took them over, and its row heights in the file and here, in pixels. */
interface FileGrid {
  widths: Map<number, number>;
  rowHeight: (row: number) => number;
  /** The height a row gets here, as far as it is known before its text is measured. */
  ours: (row: number) => number;
}

/** Row heights set by hand in a worksheet, in pixels. Others follow their text, there as here. */
function readRowHeights(xml: string): Map<number, number> {
  const out = new Map<number, number>();
  for (const [tag] of xml.matchAll(/<row\b[^>]*>/g)) {
    if (!/\scustomHeight="(1|true)"/.test(tag)) continue;
    const row = Number(/\sr="(\d+)"/.exec(tag)?.[1]) - 1;
    const height = Number(/\sht="([\d.]+)"/.exec(tag)?.[1]) / PT;
    if (row >= 0 && height > 0) out.set(row, Math.min(MAX_ROW_H, Math.max(MIN_ROW_H, Math.round(height))));
  }
  return out;
}

/** The merged cells of a worksheet, as far as our columns go. */
function readMerges(sheet: Worksheet): CellRange[] {
  return (((sheet.model as { merges?: string[] }).merges ?? []) as string[]).flatMap((a1) => {
    const range = parseRangeA1(a1);
    return range && range.c1 < MAX_COLS ? [{ ...range, c2: Math.min(range.c2, MAX_COLS - 1) }] : [];
  });
}

/** How far apart two corners in the file are on our grid, from top to bottom. */
function drop(grid: FileGrid, from: { row: number; dy: number }, to: { row: number; dy: number }): number {
  const into = (at: { row: number; dy: number }) => Math.min(1, at.dy / grid.rowHeight(at.row)) * grid.ours(at.row);
  let high = into(to) - into(from);
  for (let row = from.row; row < Math.min(to.row, from.row + 5000); row++) high += grid.ours(row);
  return high;
}

/** Where a corner in the file is stored here: along the columns as they are, and down as if every row had the usual height. */
function spotOf({ widths, rowHeight }: FileGrid, at: { col: number; dx: number; row: number; dy: number }): { x: number; y: number } {
  let x = 0;
  for (let c = 0; c < Math.min(at.col, MAX_COLS); c++) x += widths.get(c) ?? DEFAULT_COL_W;
  return { x: Math.round(x + Math.min(at.dx, widths.get(at.col) ?? DEFAULT_COL_W)), y: Math.round((at.row + Math.min(1, at.dy / rowHeight(at.row))) * ROW_H) };
}

interface NativeAnchor {
  nativeCol: number;
  nativeColOff: number;
  nativeRow: number;
  nativeRowOff: number;
}
const cornerOf = (a: NativeAnchor) => ({ col: a.nativeCol, dx: a.nativeColOff / EMU, row: a.nativeRow, dy: a.nativeRowOff / EMU });

const MAX_IMPORT_PICTURES = 100;

/** Copies a worksheet's pictures into this spreadsheet. Returns whether any could not be. */
async function readPictures(fileId: string, workbook: Workbook, sheet: Worksheet, grid: FileGrid): Promise<{ pictures: Omit<SheetPicture, "id" | "sheetId">[]; left: boolean }> {
  const pictures: Omit<SheetPicture, "id" | "sheetId">[] = [];
  let left = false;
  for (const placed of sheet.getImages()) {
    try {
      const image = workbook.getImage(Number(placed.imageId)) as { buffer?: ArrayBuffer | Uint8Array; extension: string };
      const { tl, br, ext } = placed.range as unknown as { tl: NativeAnchor; br?: NativeAnchor; ext?: { width: number; height: number } };
      if (!image.buffer || !/^(png|jpe?g|gif)$/.test(image.extension) || pictures.length >= MAX_IMPORT_PICTURES) throw new Error("not a picture we show");
      const type = `image/${image.extension === "jpg" ? "jpeg" : image.extension}`;
      const src = await uploadMedia(fileId, new File([new Uint8Array(image.buffer as ArrayBuffer)], `picture.${image.extension}`, { type }));
      const from = spotOf(grid, cornerOf(tl));
      const to = br ? spotOf(grid, cornerOf(br)) : null;
      pictures.push({ src, alt: "", ...from, w: Math.max(8, Math.round(ext?.width ?? to!.x - from.x)), h: Math.max(8, Math.round(ext?.height ?? drop(grid, cornerOf(tl), cornerOf(br!)))) });
    } catch {
      left = true;
    }
  }
  return { pictures, left };
}

function placeChart(chart: FileChart, grid: FileGrid): Omit<ChartDef, "id" | "sheetId"> {
  const from = spotOf(grid, chart.from);
  const size = "w" in chart.to ? chart.to : { w: spotOf(grid, chart.to).x - from.x, h: drop(grid, chart.from, chart.to) };
  return { ...chart.look, type: chart.type, title: chart.title, range: chart.range, ...from, w: Math.max(240, Math.round(size.w)), h: Math.max(180, Math.round(size.h)) };
}

/**
 * Adds every worksheet of an .xlsx file as a new tab. Returns how many tabs were added, whether cells were dropped
 * because there were too many, and what else in the file GleamSuite does not have, in words.
 */
export async function importXlsx(store: SheetStore, data: ArrayBuffer): Promise<{ sheets: number; complete: boolean; left: string[] }> {
  const workbook = await newWorkbook();
  await workbook.xlsx.load(data as unknown as Parameters<Workbook["xlsx"]["load"]>[0]);
  const zip = await openZip(data);
  const look: FileLook = {
    theme: readTheme(await zip.file("xl/theme/theme1.xml")?.async("string")),
    font: readDefaultFont(await zip.file("xl/styles.xml")?.async("string")),
  };
  const charts = await readCharts(zip);
  const paths = await sheetPaths(zip);
  const left = new Set<string>();
  const missing = new Set<string>();
  let budget = MAX_IMPORT_CELLS;
  let looks = MAX_IMPORT_LOOKS;
  let first: string | null = null;
  /** The new tabs by their name in the file, and the charts, which can show cells of a tab that comes later. */
  const tabs = new Map<string, string>();
  const drawnOn: { id: string; grid: FileGrid; charts: FileChart[] }[] = [];
  let sheets = 0;
  for (const sheet of workbook.worksheets) {
    if (budget <= 0) break;
    if (sheet.state === "veryHidden" && sheet.name.startsWith(LINES_TAB)) continue;
    const entries: { row: number; col: number; data: CellData | null }[] = [];
    sheet.eachRow((row, r) => {
      row.eachCell((cell, c) => {
        if (budget <= 0 || c > MAX_COLS) return;
        if (hasDiagonal(cell.border)) left.add("diagonal lines in cells");
        if (cell.note) left.add("cell notes");
        // The cells a merge covers repeat its value; only the first one holds it.
        const v = cell.isMerged && cell.master !== cell ? "" : cellRaw(cell, missing);
        const s = cellStyle(cell, look);
        if (!v && !s) return;
        budget--;
        entries.push({ row: r - 1, col: c - 1, data: { ...(v ? { v } : {}), ...(s ? { s } : {}) } });
      });
    });
    // Empty cells count too when they can be seen: the boxes of a blank form, the coloured end of a header row.
    for (let r = 1; r <= sheet.rowCount && budget > 0; r++) {
      const row = sheet.findRow(r);
      for (let c = 1; row && c <= Math.min(row.cellCount, MAX_COLS); c++) {
        const cell = row.findCell(c);
        // Zero is an empty cell; the others were read above.
        if (!cell || cell.type !== 0) continue;
        const s = cellStyle(cell, look);
        if (!s?.border && !s?.bg) continue;
        if (looks <= 0) {
          left.add("the look of some empty cells");
          break;
        }
        looks--;
        entries.push({ row: r - 1, col: c - 1, data: { s } });
      }
      if (looks <= 0) break;
    }
    const id = store.addSheet(sheet.name, false);
    if (!id) break;
    first ??= id;
    tabs.set(sheet.name.toLowerCase(), id);
    sheets++;
    store.writeCells(entries, id);
    const merges = readMerges(sheet);
    const fitting = merges.filter((m) => (m.r2 - m.r1 + 1) * (m.c2 - m.c1 + 1) <= DENSE_LIMIT).slice(0, MAX_IMPORT_MERGES);
    if (fitting.length < merges.length) left.add("some merged cells");
    store.addMerges(fitting, id);
    // A height that is about the usual one says nothing, unless the row would grow without it.
    const grows = new Set(entries.filter((e) => mayGrow(e.data?.s, e.data?.v)).map((e) => e.row));
    const custom = readRowHeights((await zip.file(paths.get(sheet.name) ?? "")?.async("string")) ?? "");
    const fixed = [...custom].filter(([row, height]) => Math.abs(height - ROW_H) > 4 || grows.has(row));
    if (fixed.length > MAX_IMPORT_HEIGHTS) left.add("some row heights");
    store.batch(() => fixed.slice(0, MAX_IMPORT_HEIGHTS).forEach(([row, height]) => store.setRowHeight(row, 1, height, id)));
    const widths = new Map<number, number>();
    (sheet.columns ?? []).forEach((column, i) => {
      if (column.width && Math.abs(column.width * CHAR - DEFAULT_COL_W) > 8) {
        const width = Math.min(600, Math.round(column.width * CHAR));
        store.setColWidth(i, width, id);
        widths.set(i, width);
      }
    });
    // Rows and columns kept in place, the filter, and dropdowns or number limits come along too.
    const pane = ((sheet.views ?? []) as { state?: string; ySplit?: number; xSplit?: number }[]).find((v) => v.state === "frozen");
    if (pane?.ySplit || pane?.xSplit) store.setFrozen({ rows: Math.round(pane.ySplit ?? 0), cols: Math.round(pane.xSplit ?? 0) }, id);
    const filter = filterRange(sheet.autoFilter);
    if (filter) store.setFilter(filter, id);
    const limits = readValidations(sheet);
    for (const rule of limits.rules) store.setValidation(rule.range, rule.rule, id);
    if (limits.left) left.add("some dropdowns or input limits");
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
    // What lies over the cells: highlight rules, charts and pictures.
    const rules = readRules(sheet, look.theme);
    if (rules.left) left.add("some highlight rules");
    const drawn = charts.get(sheet.name);
    if (drawn?.skipped) left.add(drawn.skipped === 1 ? "a chart" : `${drawn.skipped} charts`);
    if (drawn?.simplified) left.add(drawn.simplified === 1 ? "the exact look of a chart" : `the exact look of ${drawn.simplified} charts`);
    const usual = sheet.properties?.defaultRowHeight || 15;
    const rowHeight = (row: number) => (sheet.findRow(row + 1)?.height || usual) / PT;
    const grid: FileGrid = {
      widths,
      rowHeight,
      ours: (row) => custom.get(row) ?? (rowHeight(row) > (usual / PT) * 1.4 ? rowHeight(row) : ROW_H),
    };
    const placed = await readPictures(store.collab.fileId, workbook, sheet, grid);
    if (placed.left) left.add("some pictures");
    store.addToSheet(id, { rules: rules.rules, charts: [], pictures: placed.pictures });
    if (drawn?.charts.length) drawnOn.push({ id, grid, charts: drawn.charts });
  }
  for (const { id, grid, charts } of drawnOn) {
    const placed = charts.flatMap((chart) => {
      const from = tabs.get(chart.sheet.toLowerCase());
      return from ? [{ ...placeChart(chart, grid), ...(from === id ? {} : { dataSheetId: from }) }] : [];
    });
    if (placed.length < charts.length) left.add(charts.length - placed.length === 1 ? "a chart" : `${charts.length - placed.length} charts`);
    store.addToSheet(id, { rules: [], charts: placed, pictures: [] });
  }
  if (missing.size) {
    const names = [...missing];
    left.add(`functions GleamSuite does not have yet (${names.slice(0, 4).join(", ")}${names.length > 4 ? ` and ${names.length - 4} more` : ""})`);
  }
  if (first) store.setActiveSheet(first);
  return { sheets, complete: budget > 0, left: [...left] };
}
