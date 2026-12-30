import { BORDER_PLACES, BORDER_STYLES, DOC_FONTS, MERGE_WAYS, SHEET_TAB_TOOLS, chartSource, cleanDrawing, parseCellKey, type AIToolCall, type BorderLine, type BorderPlace, type CellRange, type CellStyle, type ChartDef, type MergeWay, type SheetPicture } from "../index";
import { colToName, hasBrokenRef, isError, isFormula, nameToCol, parseA1, parseRangeA1, quoteSheetName, rangeToA1, refToA1, CURRENCY_CODES, DATE_FORMATS, DATE_FORMAT_IDS, FUNCTION_NAMES, isCurrency, isDateFormat, type SheetInfo } from "../formula";
import { drawingWords, hasDrawing, readDrawing, saveDrawings, unsaved, type AgentTools, type DrawingSource, type DrawingStore } from "../agent";
import { chartWords, lookOfChart, lookWords, readKind, readLook, readTitle, withLook, type ChartKind, type LookPatch } from "../chart";
import { chartDataOf } from "./chart-data";
import { valueText } from "./format";
import { AGG_LABELS, computePivot, pivotSource, writePivot, type Aggregation } from "./pivot";
import { MAX_ROW_H, MIN_ROW_H } from "./rowFit";
import { MAX_FROZEN, describeRule, type SheetPage, type SheetStore } from "./store";
import { PAPER_MARGINS, PAPER_SIZES, cleanPaper, describePaper } from "../index";

const MAX_READ_CELLS = 4000;
const MAX_WRITE_CELLS = 5000;
const MAX_LINES = 1000;

const fail = (message: string): never => {
  throw new Error(message);
};

function cell(value: unknown, what = "cell") {
  const pos = typeof value === "string" ? parseA1(value.replace(/\$/g, "").trim().toUpperCase()) : null;
  return pos ?? fail(`"${String(value)}" is not a valid ${what}. Use A1 notation such as B7.`);
}

function range(value: unknown): CellRange {
  const r = typeof value === "string" ? parseRangeA1(value.replace(/\$/g, "").trim().toUpperCase()) : null;
  return r ?? fail(`"${String(value)}" is not a valid range. Use A1 notation such as A1:C10.`);
}

/** Splits "Sales!B2" or "'Q1 totals'!A1:C9" into the tab name and the cells. */
function splitTab(value: unknown): { tab?: string; cells: unknown } {
  if (typeof value !== "string") return { cells: value };
  const hit = /^\s*(?:'((?:[^']|'')+)'|([^'!]+))!(.*)$/.exec(value);
  return hit ? { tab: (hit[1]?.replace(/''/g, "'") ?? hit[2]!).trim(), cells: hit[3] } : { cells: value };
}

const namedTab = (tabs: readonly SheetInfo[], name: string) => tabs.find((t) => t.name.toLowerCase() === name.trim().toLowerCase());

/**
 * The tab a tool call is about: the one it names, in `sheet` or in front of the cells, else the tab the user is on.
 * `coming` are the tabs that earlier steps of the same request add or rename.
 */
function tabId(store: SheetStore, active: string, coming: readonly SheetInfo[], ...names: unknown[]): string {
  const name = names.find((n): n is string => typeof n === "string" && !!n.trim());
  if (name === undefined) return active;
  const tab = namedTab(coming, name) ?? namedTab(store.sheets, name);
  const all = [...store.sheets, ...coming.filter((t) => isNew(t.id))].map((t) => t.name).join(", ");
  return tab?.id ?? fail(`There is no tab named "${name.trim()}". The tabs are: ${all}. To work on a new tab, call add_sheet first and then use its name.`);
}

/** The id a tab goes by while it is only proposed. */
const NEW_TAB = "new:";
const isNew = (sheetId: string) => sheetId.startsWith(NEW_TAB);

/** A cell or range as the user and the model read it: with the tab name unless it is the tab the user is on. */
const label = (store: SheetStore, active: string, sheetId: string, a1: string, coming: readonly SheetInfo[] = []) =>
  sheetId === active ? a1 : `${quoteSheetName(tabName(store, coming, sheetId))}!${a1}`;
const tabName = (store: SheetStore, coming: readonly SheetInfo[], sheetId: string) => (isNew(sheetId) ? coming.find((t) => t.id === sheetId)?.name : undefined) ?? store.sheetName(sheetId);

function count(value: unknown): number {
  if (value === undefined || value === null) return 1;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > MAX_LINES) fail(`count must be a whole number from 1 to ${MAX_LINES}.`);
  return n;
}

function rowIndex(value: unknown): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) fail("The row must be a whole number starting at 1.");
  return n - 1;
}

function colIndex(value: unknown): number {
  const name = String(value ?? "").trim().toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(name)) fail(`"${String(value)}" is not a column letter.`);
  return nameToCol(name);
}

// No space before the bracket: "DATE(2026,3,9)" is a call, "Max (kg)" is a label.
const BARE_CALL = /^\s*([A-Za-z][A-Za-z0-9.]*)\(.*\)\s*$/;
/** A value for a cell. A function call without its "=" would land as text, so it is sent back instead. */
const text = (value: unknown): string => {
  const s = value === null || value === undefined ? "" : String(value);
  const call = BARE_CALL.exec(s)?.[1]?.toUpperCase();
  if (call && FUNCTION_NAMES.includes(call)) fail(`"${s.trim().slice(0, 40)}" is a formula, so it must start with "=". For a plain date write it as 2026-03-09.`);
  return s;
};
const hex = (value: unknown, what: string): string =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : fail(`${what} must be a hex colour such as #b3261e.`);
const quote = (s: string) => (s.length > 40 ? `${s.slice(0, 40)}…` : s);
const lines = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A proposed edit, checked and ready to run. */
interface Step {
  summary: string;
  /** `real` gives the id of a tab that an earlier step added, for the one it was planned with. */
  run: (store: SheetStore, real: (sheetId: string) => string) => void;
  /** The tab the step adds or renames, for the steps after it. */
  tab?: SheetInfo;
  /** Set on a step that adds that tab. */
  adds?: (store: SheetStore) => string | null;
  /** Raw values the step writes, when it is a plain write; lets the result be shown before it is applied. */
  writes?: { sheetId: string; row: number; col: number; value: string }[];
  /** A drawing the step adds, to show before it is applied. */
  drawing?: { src: string; alt: string };
}

/** What the steps before one bring about, as far as it can build on it. */
interface Before {
  tabs: SheetInfo[];
  writes: NonNullable<Step["writes"]>;
  /** Cells change place, so where data will be is not known. */
  moves: boolean;
}

/** The steps of a request, each planned knowing the ones before it. */
function planAll(calls: AIToolCall[], store: SheetStore, active: string, source: DrawingSource = unsaved, skipErrors = false): { steps: Step[]; before: Before } {
  const before: Before = { tabs: [], writes: [], moves: false };
  const steps: Step[] = [];
  for (const call of calls) {
    let step: Step;
    try {
      step = plan(call, store, active, before, source);
    } catch (err) {
      if (skipErrors) continue;
      throw err;
    }
    steps.push(step);
    if (step.tab) before.tabs.push(step.tab);
    if (step.writes) before.writes.push(...step.writes);
    before.moves ||= /^(insert|delete)_(rows|columns)$|^(sort_range|clean_data|move_cells|copy_cells|fill_cells|clear_cells)$/.test(call.name);
  }
  return { steps, before };
}

/** Whether a chart of this range would have anything to draw: something in its number columns, there now or written by an earlier step. */
function hasData(store: SheetStore, sheetId: string, range: CellRange, before: Before): boolean {
  if (before.moves) return true;
  if (before.writes.some((w) => w.sheetId === sheetId && w.value && w.row > range.r1 && w.row <= range.r2 && w.col > range.c1 && w.col <= range.c2)) return true;
  const used = isNew(sheetId) ? null : store.usedRange(sheetId);
  if (!used) return false;
  for (let row = Math.max(range.r1 + 1, used.r1); row <= Math.min(range.r2, used.r2); row++) {
    for (let col = Math.max(range.c1 + 1, used.c1); col <= Math.min(range.c2, used.c2); col++) if (store.getRaw(row, col, sheetId)) return true;
  }
  return false;
}

/** The look asked for a chart, checked against its labels where they are known. */
function chartLook(store: SheetStore, before: Before | null, a: Record<string, unknown>, type: ChartKind, target: CellRange, sheetId: string): LookPatch {
  // What an earlier step writes or moves is not in the cells yet.
  const known = before && !before.moves && !before.writes.some((w) => w.sheetId === sheetId) && !isNew(sheetId);
  const data = known ? chartDataOf(store, { sheetId, range: target }) : null;
  if (data && type === "scatter" && !data.xs) fail("A chart of points needs numbers in the first column of its range as well. Give a range whose first two columns are numbers, or take another type.");
  return readLook(a, data?.categories);
}

/** The cells a chart shows, checked: `sheetId` is their tab. */
function chartRange(store: SheetStore, before: Before | null, value: unknown, sheetId: string): CellRange {
  const target = range(value);
  if (target.c2 === target.c1) fail("A chart needs at least two columns: labels in the first, numbers in the others.");
  if (target.r2 === target.r1) fail("A chart needs a header row and at least one row of data.");
  if (before && !hasData(store, sheetId, target, before))
    fail(`There is nothing to plot in ${rangeToA1(target)} on the tab ${tabName(store, before.tabs, sheetId)}. If the data is on another tab, put its name in front of the range, such as Sales!A1:B6.`);
  return target;
}

function chartSize(a: Record<string, unknown>): { w?: number; h?: number } {
  const side = (value: unknown, name: string, least: number) => {
    if (value === undefined || value === null) return undefined;
    const n = Math.round(Number(value));
    return n >= least && n <= 2000 ? n : fail(`${name} must be a number of pixels from ${least} to 2000.`);
  };
  const w = side(a.width, "width", 240);
  const h = side(a.height, "height", 180);
  return { ...(w ? { w } : {}), ...(h ? { h } : {}) };
}

/** A chart on a tab, by the number it is listed under. */
function chartAt(store: SheetStore, sheetId: string, value: unknown): { chart: ChartDef; n: number } {
  const list = isNew(sheetId) ? [] : store.chartsOn(sheetId);
  if (!list.length) {
    const where = store.sheets.filter((t) => store.chartsOn(t.id).length).map((t) => t.name);
    fail(where.length ? `That tab has no charts. The charts are on: ${where.join(", ")}. Give the tab the chart is on now in sheet.` : "This file has no charts yet. Make one with add_chart.");
  }
  const n = value === undefined || value === null ? (list.length === 1 ? 1 : 0) : Number(value);
  if (!Number.isInteger(n) || n < 1 || n > list.length) fail(`chart must be a number from 1 to ${list.length}.`);
  return { chart: list[n - 1]!, n };
}

/** A tab a step adds, as the steps after it know it. A name that is taken is an error when `strict`; else the tab gets a number behind it. */
function newTab(store: SheetStore, tabs: readonly SheetInfo[], wanted: unknown, strict: boolean): SheetInfo {
  const asked = typeof wanted === "string" ? wanted.trim().slice(0, 60) : "";
  if (strict && asked) {
    if (tabs.some((t) => isNew(t.id) && namedTab([t], asked))) fail(`This request already adds a tab named "${asked}". Use that name in the other steps.`);
    if (namedTab(store.sheets, asked)) fail(`There is already a tab named "${asked}". Use it by that name, or give the new tab another name.`);
  }
  const name = asked || store.nextTabName(tabs.filter((t) => isNew(t.id)).map((t) => t.name));
  return { id: NEW_TAB + name.toLowerCase(), name };
}

/** A picture on the tab the user is on, by the number it is listed under. */
function pictureAt(store: SheetStore, sheetId: string, value: unknown, what = "picture"): { picture: SheetPicture; n: number } {
  const list = store.picturesOn(sheetId);
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > list.length) fail(list.length ? `${what} must be a number from 1 to ${list.length}.` : "This tab has no pictures.");
  return { picture: list[n - 1]!, n };
}

const pictureWidth = (value: unknown): number => {
  const w = Math.round(Number(value));
  return w >= 24 && w <= 2000 ? w : fail("width must be a number of pixels from 24 to 2000.");
};

const merged = (ranges: CellRange[]) => (ranges.length ? `. This splits the merged ${ranges.length === 1 ? "cell" : "cells"} ${ranges.slice(0, 4).map(rangeToA1).join(", ")}${ranges.length > 4 ? ", …" : ""}` : "");
/** Said with a step that moves rows: merged cells among them are split. */
const splits = (store: SheetStore, sheetId: string, range: CellRange) => merged(store.mergesOf(sheetId).touching(range));
/** Said with values for cells that lie under a merged one: it is split, or the values could not be seen. */
const covers = (store: SheetStore, writes: { sheetId: string; row: number; col: number; value: string }[]) =>
  merged([...new Set(writes.flatMap((w) => (w.value && store.mergesOf(w.sheetId).covered(w.row, w.col) ? [store.mergesOf(w.sheetId).at(w.row, w.col)!] : [])))]);

/** `strict` is for a step as it is proposed: the model hears of a mistake then. A step that was approved is carried out as well as it can be. */
function plan(call: AIToolCall, store: SheetStore, active: string, before: Before, source: DrawingSource = unsaved, strict = false): Step {
  if (!SHEET_TAB_TOOLS.has(call.name)) return planOn(call, store, active, before, source, strict);
  // Work on one tab: the one named in `sheet` or in front of the cells, else the one the user is on.
  const args = { ...call.arguments };
  let named: unknown = args.sheet;
  for (const key of ["range", "cell"]) {
    const at = splitTab(args[key]);
    if (at.tab === undefined) continue;
    named = at.tab;
    args[key] = at.cells;
  }
  const on = tabId(store, active, before.tabs, named);
  const step = store.onTab(on, () => planOn({ ...call, arguments: args }, store, on, before, source, strict));
  if (on === active) return step;
  const name = `the tab ${quote(tabName(store, before.tabs, on))}`;
  return {
    ...step,
    summary: /\bthis tab\b/.test(step.summary) ? step.summary.replace(/\bthis tab\b/, name) : `${step.summary}, on ${name}`,
    run: (store, real) => store.onTab(real(on), () => step.run(store, real)),
  };
}

const HOW_FILLED = "to must be one cell, or a range that the copied cells fit into a whole number of times.";

function planOn(call: AIToolCall, store: SheetStore, active: string, before: Before, source: DrawingSource, strict: boolean): Step {
  const a = call.arguments;
  const { tabs } = before;
  switch (call.name) {
    case "set_cells": {
      const list = Array.isArray(a.cells) ? a.cells : fail("cells must be a list of { cell, value }.");
      if (!list.length) fail("cells is empty.");
      if (list.length > MAX_WRITE_CELLS) fail(`Too many cells in one call (limit ${MAX_WRITE_CELLS}).`);
      const writes = list.map((item) => {
        const entry = (item ?? {}) as Record<string, unknown>;
        const at = splitTab(entry.cell);
        return { sheetId: tabId(store, active, tabs, at.tab, a.sheet), ...cell(at.cells), value: text(entry.value) };
      });
      const first = writes[0]!;
      const name = (w: (typeof writes)[number]) => label(store, active, w.sheetId, refToA1(w.row, w.col), tabs);
      return {
        summary:
          (writes.length === 1
            ? first.value
              ? `Set ${name(first)} to ${quote(first.value)}`
              : `Clear ${name(first)}`
            : `Set ${writes.length} cells: ${writes.slice(0, 4).map(name).join(", ")}${writes.length > 4 ? ", …" : ""}`) + covers(store, writes),
        run: (store, real) => writes.forEach((w) => store.setRaw(w.row, w.col, w.value, real(w.sheetId), true)),
        writes,
      };
    }
    case "set_range": {
      const at = splitTab(a.start);
      const sheetId = tabId(store, active, tabs, at.tab, a.sheet);
      const start = cell(at.cells, "start cell");
      const rows = Array.isArray(a.rows) ? a.rows : fail("rows must be a list of rows.");
      if (!rows.length) fail("rows is empty.");
      const block = rows.map((row) => (Array.isArray(row) ? row.map(text) : fail("Each row must be a list of values.")));
      const width = Math.max(...block.map((r) => r.length));
      if (!width) fail("The rows have no values.");
      if (block.length * width > MAX_WRITE_CELLS) fail(`Too many cells in one call (limit ${MAX_WRITE_CELLS}).`);
      const target = { r1: start.row, c1: start.col, r2: start.row + block.length - 1, c2: start.col + width - 1 };
      const writes = block.flatMap((row, r) => row.map((value, c) => ({ sheetId, row: start.row + r, col: start.col + c, value })));
      return {
        summary: `Write ${lines(block.length, "row")} × ${lines(width, "column")} into ${label(store, active, sheetId, rangeToA1(target), tabs)}${covers(store, writes)}`,
        run: (store, real) => store.writeBlock(block, start, real(sheetId), true),
        writes,
      };
    }
    case "insert_rows": {
      const at = rowIndex(a.before_row);
      const n = count(a.count);
      return { summary: `Insert ${lines(n, "row")} above row ${at + 1}`, run: (store) => store.restructure("row", at, n) };
    }
    case "insert_columns": {
      const at = colIndex(a.before_column);
      const n = count(a.count);
      return { summary: `Insert ${lines(n, "column")} left of column ${colToName(at)}`, run: (store) => store.restructure("col", at, n) };
    }
    case "delete_rows": {
      const at = rowIndex(a.first_row);
      const n = count(a.count);
      return {
        summary: n === 1 ? `Delete row ${at + 1}` : `Delete rows ${at + 1}-${at + n}`,
        run: (store) => store.restructure("row", at, -n),
      };
    }
    case "delete_columns": {
      const at = colIndex(a.first_column);
      const n = count(a.count);
      return {
        summary: n === 1 ? `Delete column ${colToName(at)}` : `Delete columns ${colToName(at)}-${colToName(at + n - 1)}`,
        run: (store) => store.restructure("col", at, -n),
      };
    }
    case "format_cells": {
      const target = range(a.range);
      const patch: Partial<CellStyle> = {};
      const parts: string[] = [];
      if (typeof a.bold === "boolean") {
        patch.bold = a.bold;
        parts.push(a.bold ? "bold" : "not bold");
      }
      if (typeof a.italic === "boolean") {
        patch.italic = a.italic;
        parts.push(a.italic ? "italic" : "not italic");
      }
      for (const [key, prop, word] of [["underline", "underline", "underlined"], ["strikethrough", "strike", "struck through"]] as const) {
        if (typeof a[key] !== "boolean") continue;
        patch[prop] = a[key];
        parts.push(a[key] ? word : `not ${word}`);
      }
      if (a.font !== undefined && a.font !== null) {
        const wanted = String(a.font).trim().toLowerCase();
        const font = DOC_FONTS.find((f) => f.name.toLowerCase() === wanted);
        if (!font && wanted !== "default") fail(`font must be one of: ${DOC_FONTS.map((f) => f.name).join(", ")}, or "default".`);
        patch.font = font?.family;
        parts.push(font ? `font ${font.name}` : "the default font");
      }
      if (a.font_size !== undefined && a.font_size !== null) {
        const size = Number(a.font_size);
        if (!Number.isFinite(size) || size < 6 || size > 96) fail("font_size must be a number of points from 6 to 96. The usual size is 10.");
        patch.size = Math.round(size);
        parts.push(`text size ${patch.size}`);
      }
      if (a.number_format !== undefined) {
        const f = String(a.number_format);
        if (!["auto", "number", "percent", "currency", "text", "date", "datetime"].includes(f)) fail(`Unknown number_format "${f}".`);
        patch.format = f as CellStyle["format"];
        patch.decimals = undefined;
        parts.push(`${f} format`);
      }
      if (a.currency !== undefined && a.currency !== null) {
        const code = String(a.currency).trim().toUpperCase();
        if (!isCurrency(code)) fail(`currency must be one of: ${CURRENCY_CODES.join(", ")}.`);
        patch.currency = code;
        patch.format = "currency";
        parts.push(`in ${code}`);
      }
      if (a.date_format !== undefined && a.date_format !== null) {
        const id = String(a.date_format);
        if (!isDateFormat(id)) fail(`date_format must be one of: ${DATE_FORMAT_IDS.join(", ")}.`);
        patch.dateFormat = id;
        if (patch.format !== "datetime") patch.format = "date";
        parts.push(`dates as ${DATE_FORMATS.find((f) => f.id === id)!.label}`);
      }
      if (a.decimals !== undefined && a.decimals !== null) {
        const n = Number(a.decimals);
        if (!Number.isInteger(n) || n < 0 || n > 10) fail("decimals must be a whole number from 0 to 10.");
        patch.decimals = n;
        parts.push(lines(n, "decimal"));
      }
      const colour = (value: unknown, what: string) => (String(value).trim().toLowerCase() === "none" ? undefined : hex(value, what));
      if (a.text_color !== undefined && a.text_color !== null) {
        patch.color = colour(a.text_color, "text_color");
        parts.push(patch.color ? `text ${patch.color}` : "the usual text colour");
      }
      if (a.fill_color !== undefined && a.fill_color !== null) {
        patch.bg = colour(a.fill_color, "fill_color");
        parts.push(patch.bg ? `fill ${patch.bg}` : "no fill");
      }
      if (a.align !== undefined) {
        const al = String(a.align);
        if (!["left", "center", "right"].includes(al)) fail(`Unknown align "${al}".`);
        patch.align = al as CellStyle["align"];
        parts.push(`align ${al}`);
      }
      if (a.vertical_align !== undefined && a.vertical_align !== null) {
        const v = String(a.vertical_align);
        if (v !== "top" && v !== "middle" && v !== "bottom") fail(`Unknown vertical_align "${v}".`);
        patch.valign = v === "bottom" ? undefined : (v as "top" | "middle");
        parts.push(`text at the ${v}`);
      }
      if (typeof a.wrap === "boolean") {
        patch.wrap = a.wrap;
        parts.push(a.wrap ? "wrap long text" : "text on one line");
      }
      if (!parts.length) fail("No formatting properties were given.");
      return { summary: `Format ${rangeToA1(target)}: ${parts.join(", ")}`, run: (store) => void store.applyStyle(patch, false, target) };
    }
    case "clear_cells": {
      const target = range(a.range);
      const where = rangeToA1(target);
      const what = String(a.what ?? "values").toLowerCase();
      if (what === "values") return { summary: `Clear the values in ${where}`, run: (store) => store.clearRange(target) };
      if (what === "formatting") return { summary: `Clear the formatting of ${where}`, run: (store) => void store.applyStyle(null, false, target) };
      if (what !== "all") fail("what must be values, formatting or all.");
      return {
        summary: `Clear the values and the formatting of ${where}`,
        run: (store) => {
          store.clearRange(target);
          store.applyStyle(null, false, target);
        },
      };
    }
    case "move_cells":
    case "copy_cells": {
      const move = call.name === "move_cells";
      const at = splitTab(a.range);
      const from = tabId(store, active, tabs, at.tab, a.sheet);
      const src = range(at.cells);
      const goal = splitTab(a.to);
      const to = goal.tab || a.to_sheet ? tabId(store, active, tabs, goal.tab, a.to_sheet) : from;
      const first = range(goal.cells);
      const h = src.r2 - src.r1 + 1;
      const w = src.c2 - src.c1 + 1;
      const single = first.r1 === first.r2 && first.c1 === first.c2;
      const target = single || move ? { r1: first.r1, c1: first.c1, r2: first.r1 + h - 1, c2: first.c1 + w - 1 } : first;
      if ((target.r2 - target.r1 + 1) % h || (target.c2 - target.c1 + 1) % w) fail(HOW_FILLED);
      if (Math.max(h * w, (target.r2 - target.r1 + 1) * (target.c2 - target.c1 + 1)) > 50_000) fail("Too many cells in one call (limit 50000).");
      if (strict && !before.moves && !before.writes.length && !isNew(from) && !store.usedRange(from)) fail(`The tab ${tabName(store, tabs, from)} is empty. Name the tab the cells are on in front of the range, such as Sales!A1:B6.`);
      const what = String(a.what ?? "all").toLowerCase();
      if (!["all", "values", "formatting"].includes(what)) fail("what must be all, values or formatting.");
      const where = label(store, active, from, rangeToA1(src), tabs);
      const there = label(store, active, to, rangeToA1(target), tabs);
      if (move) return { summary: `Move ${where} to ${there}`, run: (store, real) => store.transfer({ sheetId: real(from), range: src }, { sheetId: real(to), range: target }, "move") };
      return {
        summary: `Copy ${what === "all" ? "" : `the ${what} of `}${where} to ${there}`,
        run: (store, real) =>
          what === "formatting"
            ? store.onTab(real(to), () => store.paintFrom({ sheetId: real(from), range: src }, target))
            : store.transfer({ sheetId: real(from), range: src }, { sheetId: real(to), range: target }, what === "values" ? "values" : "copy"),
      };
    }
    case "fill_cells": {
      const src = range(a.range);
      const target = range(splitTab(a.to).cells);
      const down = target.c1 === src.c1 && target.c2 === src.c2 && target.r2 > src.r2;
      const right = target.r1 === src.r1 && target.r2 === src.r2 && target.c2 > src.c2;
      if (target.r1 !== src.r1 || target.c1 !== src.c1 || !(down || right)) fail("to must be the range with more rows below it or more columns to its right, such as C2:C40 for C2.");
      if ((target.r2 - target.r1 + 1) * (target.c2 - target.c1 + 1) > 50_000) fail("Too many cells in one call (limit 50000).");
      return { summary: `Continue ${rangeToA1(src)} over ${rangeToA1(target)}`, run: (store) => store.fillFrom(src, target) };
    }
    case "add_pivot_table": {
      const at = splitTab(a.range);
      const from = tabId(store, active, tabs, at.tab, a.sheet);
      const src = range(at.cells);
      if (src.c1 === src.c2 || src.r1 === src.r2) fail("The range needs a header row, at least two columns and one row of data.");
      const headers = Array.from({ length: src.c2 - src.c1 + 1 }, (_, i) => store.display(src.r1, src.c1 + i, from).text);
      const field = (value: unknown, name: string) => {
        const wanted = String(value ?? "").trim();
        const byName = headers.findIndex((t) => t.toLowerCase() === wanted.toLowerCase());
        if (wanted && byName >= 0) return byName;
        const col = /^[A-Za-z]{1,3}$/.test(wanted) ? nameToCol(wanted.toUpperCase()) - src.c1 : -1;
        return col >= 0 && col < headers.length ? col : fail(`${name} must be one of the columns: ${headers.map((t, i) => t || colToName(src.c1 + i)).join(", ")}.`);
      };
      const rows = field(a.rows, "rows");
      const columns = a.columns === undefined || a.columns === null || a.columns === "" ? -1 : field(a.columns, "columns");
      const values = field(a.values, "values");
      const by = String(a.summarize ?? "sum").toLowerCase() as Aggregation;
      if (!(by in AGG_LABELS)) fail(`summarize must be one of: ${Object.keys(AGG_LABELS).join(", ")}.`);
      const tab = newTab(store, tabs, a.name ?? "Pivot table", strict && !!a.name);
      return {
        summary: `Add a pivot table on a new tab named ${quote(tab.name)}: ${AGG_LABELS[by].toLowerCase()} of ${headers[values] || "the values"} by ${headers[rows] || "row"}${columns < 0 ? "" : ` and ${headers[columns]}`}, from ${label(store, active, from, rangeToA1(src), tabs)}`,
        tab,
        adds: (store) => store.addSheet(tab.name, false),
        run: (store, real) => writePivot(store, computePivot(store.onTab(real(from), () => pivotSource(store, src)), rows, columns, values, by), real(tab.id)),
      };
    }
    case "set_borders": {
      const target = range(a.range);
      const place = String(a.where ?? "all").toLowerCase() as BorderPlace;
      if (!BORDER_PLACES.includes(place)) fail(`where must be one of: ${BORDER_PLACES.join(", ")}.`);
      const style = String(a.style ?? "thin").toLowerCase();
      if (style !== "none" && !BORDER_STYLES.includes(style as BorderLine["style"])) fail(`style must be one of: ${BORDER_STYLES.join(", ")}, none.`);
      const color = a.color === undefined || a.color === null || a.color === "" ? undefined : hex(a.color, "color").toLowerCase();
      const where = rangeToA1(target);
      const words: Record<BorderPlace, string> = {
        all: `all borders of ${where}`, inner: `the lines inside ${where}`, horizontal: `the lines between the rows of ${where}`, vertical: `the lines between the columns of ${where}`,
        outer: `the outline of ${where}`, left: `the left edge of ${where}`, right: `the right edge of ${where}`, top: `the top edge of ${where}`, bottom: `the bottom edge of ${where}`, none: `all borders of ${where}`,
      };
      if (place === "none" || style === "none") return { summary: `Remove ${words[place]}`, run: (store) => void store.applyBorders(place, null, target) };
      const single = target.r1 === target.r2 && target.c1 === target.c2;
      if ((place === "inner" && single) || (place === "horizontal" && target.r1 === target.r2) || (place === "vertical" && target.c1 === target.c2)) fail(`${where} has no ${place} lines inside it. Use outer, or a larger range.`);
      const line: BorderLine = { style: style as BorderLine["style"], ...(color && color !== "#000000" ? { color } : {}) };
      return { summary: `Draw ${words[place]}: ${style}${color ? ` ${color}` : ""}`, run: (store) => void store.applyBorders(place, line, target) };
    }
    case "merge_cells": {
      const target = range(a.range);
      const where = rangeToA1(target);
      const how = String(a.how ?? "all").toLowerCase();
      if (how === "unmerge") return { summary: `Unmerge the cells in ${where}`, run: (store) => void store.unmerge(target) };
      if (!MERGE_WAYS.includes(how as MergeWay)) fail(`how must be one of: ${MERGE_WAYS.join(", ")}, unmerge.`);
      const way = how as MergeWay;
      const why = store.cannotMerge(target, way);
      if (why) fail(why);
      const lost = store.valuesLost(target, way);
      const each = way === "rows" ? "each row of " : way === "columns" ? "each column of " : "";
      return {
        summary: `Merge ${each}${where}${lost ? `. Only the first value of a merged cell is kept, so ${lines(lost, "value")} will be removed` : ""}`,
        run: (store) => void store.mergeCells(target, way),
      };
    }
    case "add_chart": {
      const type = readKind(a.type);
      const at = splitTab(a.range);
      const spot = splitTab(a.cell);
      // Other tools call the tab they work on "sheet". Here it can only be meant for the data when there is some on it.
      const said = a.sheet ? tabId(store, active, tabs, a.sheet) : null;
      const forChart = said !== null && !a.to_sheet && !spot.tab && (!!at.tab || !!a.data_sheet || !hasData(store, said, range(at.cells), before));
      const from = tabId(store, active, tabs, at.tab, a.data_sheet, forChart ? null : a.sheet);
      const target = chartRange(store, strict ? before : null, at.cells, from);
      const on = tabId(store, active, tabs, a.to_sheet, spot.tab, forChart ? a.sheet : null);
      const where = spot.cells === undefined || spot.cells === null || spot.cells === "" ? undefined : cell(spot.cells);
      const size = chartSize(a);
      const title = typeof a.title === "string" ? readTitle(a.title) : "";
      const look = withLook({}, chartLook(store, strict ? before : null, a, type, target, from));
      const words = lookWords(look);
      return {
        summary:
          `Add a ${chartWords(type)} of ${label(store, active, from, rangeToA1(target), tabs)}${title ? ` titled ${quote(title)}` : ""}` +
          (on === active ? "" : ` on the tab ${quote(tabName(store, tabs, on))}`) +
          (words.length ? `: ${words.join(", ")}` : ""),
        run: (store, real) => store.addChartFor(type, target, title, { on: real(on), from: real(from), at: where, size: { ...size, ...look } }),
      };
    }
    case "change_chart": {
      const now = tabId(store, active, tabs, a.sheet);
      const { chart, n } = chartAt(store, now, a.chart);
      const name = `chart ${n}${chart.title ? ` (${quote(chart.title)})` : ""}${now === active ? "" : ` on the tab ${quote(tabName(store, tabs, now))}`}`;
      const Name = `${name[0]!.toUpperCase()}${name.slice(1)}`;
      if (a.remove === true) return { summary: `Remove ${name}`, run: (store) => store.removeChart(chart.id) };
      const spot = splitTab(a.cell);
      const to = a.to_sheet || spot.tab ? tabId(store, active, tabs, a.to_sheet, spot.tab) : now;
      const at = spot.cells === undefined || spot.cells === null || spot.cells === "" ? undefined : cell(spot.cells);
      const copy = a.copy === true;
      const data = a.range === undefined || a.range === null || a.range === "" ? null : splitTab(a.range);
      const from = data?.tab ? tabId(store, active, tabs, data.tab) : chartSource(chart);
      const target = data && chartRange(store, strict ? before : null, data.cells, from);
      const type = a.type === undefined || a.type === null ? undefined : readKind(a.type);
      const look = chartLook(store, strict ? before : null, a, type ?? chart.type, target ?? chart.range, from);
      const patch: Partial<Pick<ChartDef, "type" | "title" | "range" | "w" | "h">> & LookPatch = {
        ...look,
        ...(type ? { type } : {}),
        ...(typeof a.title === "string" ? { title: readTitle(a.title) } : {}),
        ...(target ? { range: target } : {}),
        ...chartSize(a),
      };
      const parts = [
        to !== now || copy ? `${copy ? "copy" : "move"} to the tab ${quote(tabName(store, tabs, to))}` : "",
        at && `place at ${refToA1(at.row, at.col)}`,
        patch.type && `make it a ${chartWords(patch.type)}`,
        patch.title !== undefined && (patch.title ? `title ${quote(patch.title)}` : "remove the title"),
        target && `show ${label(store, active, from, rangeToA1(target), tabs)}`,
        ...lookWords(look),
        (patch.w || patch.h) && `make it ${patch.w ?? chart.w} × ${patch.h ?? chart.h} pixels`,
      ].filter(Boolean);
      if (!parts.length) fail(a.to_sheet ? "The chart is already on that tab." : "Nothing to change: give to_sheet, cell, type, title, range, highlight, average, target, labels, sorted, width, height or remove.");
      return {
        summary: `${Name}: ${parts.join(", ")}`,
        run: (store, real) => store.moveChart(chart.id, { sheetId: real(to), at, copy, from: real(from), patch }),
      };
    }
    case "add_drawing": {
      const made = cleanDrawing(a.svg);
      const alt = drawingWords(a.description);
      const src = source(made);
      const given = a.width === undefined || a.width === null ? null : pictureWidth(a.width);
      const high = (w: number) => Math.max(1, Math.round((w * made.height) / made.width));
      if (a.replace !== undefined && a.replace !== null && Number(a.replace) !== 0) {
        const { picture, n } = pictureAt(store, active, a.replace, "replace");
        const w = given ?? picture.w;
        return {
          summary: `Redraw picture ${n} as "${quote(alt)}"`,
          run: (store) => store.updatePicture(picture.id, { src, alt, w, h: high(w) }),
          drawing: { src, alt },
        };
      }
      const at = cell(splitTab(a.cell).cells);
      const w = given ?? 240;
      return {
        summary: `Draw "${quote(alt)}" at ${refToA1(at.row, at.col)}`,
        run: (store) => store.addPicture({ ...store.cornerOf(at.row, at.col), src, alt, w, h: high(w) }),
        drawing: { src, alt },
      };
    }
    case "change_picture": {
      const { picture, n } = pictureAt(store, active, a.picture);
      const name = `picture ${n}${picture.alt ? ` ("${quote(picture.alt)}")` : ""}`;
      if (a.remove === true) return { summary: `Remove ${name}`, run: (store) => store.removePicture(picture.id) };
      const at = typeof a.cell === "string" && a.cell.trim() ? cell(splitTab(a.cell).cells) : null;
      const w = a.width === undefined || a.width === null ? null : pictureWidth(a.width);
      const alt = typeof a.description === "string" && a.description.trim() ? drawingWords(a.description) : null;
      const parts = [at && `move to ${refToA1(at.row, at.col)}`, w && `make ${w} pixels wide`, alt && `describe as "${quote(alt)}"`].filter(Boolean);
      const to = a.to_sheet ? tabId(store, active, tabs, a.to_sheet) : active;
      if (to !== active) parts.push(`move to the tab ${quote(tabName(store, tabs, to))}`);
      if (!parts.length) fail("Nothing to change: give cell, to_sheet, width, description or remove.");
      return {
        summary: `${name[0]!.toUpperCase()}${name.slice(1)}: ${parts.join(", ")}`,
        run: (store, real) =>
          store.updatePicture(picture.id, {
            sheetId: real(to),
            ...(at ? store.cornerOf(at.row, at.col, real(to)) : {}),
            ...(w ? { w, h: Math.max(1, Math.round((w * picture.h) / picture.w)) } : {}),
            ...(alt ? { alt } : {}),
          }),
      };
    }
    case "set_column_width": {
      const first = colIndex(a.first_column);
      const last = a.last_column === undefined || a.last_column === null ? first : colIndex(a.last_column);
      if (last < first) fail("last_column is before first_column.");
      if (last - first > 200) fail("Too many columns in one call.");
      const width = Math.round(Number(a.width));
      if (!Number.isFinite(width) || width < 32 || width > 800) fail("width must be a number of pixels from 32 to 800. The default column is 104.");
      return {
        summary: `Set column${last > first ? `s ${colToName(first)}-${colToName(last)}` : ` ${colToName(first)}`} to ${width} px wide`,
        run: (store) => {
          for (let c = first; c <= last; c++) store.setColWidth(c, width);
        },
      };
    }
    case "set_row_height": {
      const first = rowIndex(a.first_row);
      const last = a.last_row === undefined || a.last_row === null ? first : rowIndex(a.last_row);
      if (last < first) fail("last_row is before first_row.");
      if (last - first >= MAX_LINES) fail(`Too many rows in one call (limit ${MAX_LINES}).`);
      const what = last > first ? `rows ${first + 1}-${last + 1}` : `row ${first + 1}`;
      if (a.fit_text === true) return { summary: `Let ${what} follow the height of the text`, run: (store) => store.setRowHeight(first, last - first + 1, null) };
      const height = Math.round(Number(a.height));
      if (a.height === undefined || a.height === null || !Number.isFinite(height) || height < MIN_ROW_H || height > MAX_ROW_H) fail(`Give height as a number of pixels from ${MIN_ROW_H} to ${MAX_ROW_H}, or fit_text. A usual row is 24.`);
      return { summary: `Make ${what} ${height} px high`, run: (store) => store.setRowHeight(first, last - first + 1, height) };
    }
    case "sort_range": {
      const full = range(a.range);
      const by = colIndex(a.by_column);
      if (by < full.c1 || by > full.c2) fail(`by_column ${colToName(by)} is outside ${rangeToA1(full)}.`);
      const header = a.has_header !== false;
      const body = header ? { ...full, r1: full.r1 + 1 } : full;
      if (body.r2 <= body.r1) fail("There are fewer than two rows to sort.");
      const ascending = a.descending !== true;
      return {
        summary: `Sort ${rangeToA1(body)} by column ${colToName(by)}, ${ascending ? "smallest first" : "largest first"}${header ? " (header row kept)" : ""}${splits(store, active, body)}`,
        run: (store) => {
          store.unmerge(body);
          store.sortRange(body, by, ascending);
        },
      };
    }
    case "add_highlight_rule": {
      const target = range(a.range);
      const ops: Record<string, "gt" | "lt" | "eq" | "neq" | "between" | "contains" | "empty" | "notEmpty"> = {
        greater_than: "gt", less_than: "lt", equal_to: "eq", not_equal_to: "neq", between: "between", contains: "contains", empty: "empty", not_empty: "notEmpty",
      };
      const op = ops[String(a.when ?? "").toLowerCase()] ?? fail(`when must be one of: ${Object.keys(ops).join(", ")}.`);
      const needsValue = op !== "empty" && op !== "notEmpty";
      const value = a.value === undefined || a.value === null ? "" : String(a.value);
      const value2 = a.value2 === undefined || a.value2 === null ? "" : String(a.value2);
      if (needsValue && !value) fail("value is needed for this condition.");
      if (op === "between" && !value2) fail("between needs value and value2.");
      const look: { bg?: string; color?: string; bold?: boolean } = {};
      if (a.fill_color !== undefined && a.fill_color !== null) look.bg = hex(a.fill_color, "fill_color");
      if (a.text_color !== undefined && a.text_color !== null) look.color = hex(a.text_color, "text_color");
      if (a.bold === true) look.bold = true;
      if (!Object.keys(look).length) fail("Give fill_color, text_color or bold so matching cells look different.");
      const words = String(a.when).toLowerCase().replace(/_/g, " ");
      return {
        summary: `Highlight cells in ${rangeToA1(target)} that are ${words}${needsValue ? ` ${value}${op === "between" ? ` and ${value2}` : ""}` : ""}`,
        run: (store) => store.addRule({ range: target, op, ...(needsValue ? { a: value } : {}), ...(op === "between" ? { b: value2 } : {}), ...look }),
      };
    }
    case "set_filter": {
      const target = range(a.range);
      if (target.c2 - target.c1 > 200) fail("The filter is too wide.");
      const hide: [number, string[]][] = [];
      for (const item of Array.isArray(a.hide) ? a.hide : []) {
        const entry = (item ?? {}) as Record<string, unknown>;
        const col = colIndex(entry.column);
        if (col < target.c1 || col > target.c2) fail(`Column ${colToName(col)} is outside ${rangeToA1(target)}.`);
        const values = Array.isArray(entry.values) ? entry.values.map(text) : fail("values must be a list of the values to hide.");
        hide.push([col, values]);
      }
      const parts = hide.map(([col, values]) => `hide ${values.map((v) => quote(v || "(blank)")).join(", ")} in column ${colToName(col)}`);
      return {
        summary: `Filter ${rangeToA1(target)} (header in row ${target.r1 + 1})${parts.length ? `: ${parts.join("; ")}` : ""}`,
        run: (store) => {
          store.setFilter(target);
          for (const [col, values] of hide) store.setFilterHide(col, values);
        },
      };
    }
    case "clear_filter":
      if (!store.filter) fail("This tab has no filter.");
      return { summary: "Remove the filter and show every row", run: (store) => store.setFilter(null) };
    case "freeze": {
      const count = (value: unknown, name: string) => {
        if (value === undefined || value === null || value === "") return undefined;
        const n = Number(value);
        if (!Number.isInteger(n) || n < 0 || n > MAX_FROZEN) fail(`${name} must be a whole number from 0 to ${MAX_FROZEN}.`);
        return n;
      };
      const rows = count(a.rows, "rows");
      const cols = count(a.columns, "columns");
      if (rows === undefined && cols === undefined) fail("Give rows, columns or both.");
      const kept = [rows ? `the top ${lines(rows, "row")}` : "", cols ? `the first ${lines(cols, "column")}` : ""].filter(Boolean);
      const freed = [rows === 0 ? "rows" : "", cols === 0 ? "columns" : ""].filter(Boolean);
      const summary = [kept.length ? `Keep ${kept.join(" and ")} in place while scrolling` : "", freed.length ? `Unfreeze the ${freed.join(" and ")}` : ""].filter(Boolean).join(". ");
      return { summary, run: (store) => store.setFrozen({ rows, cols }) };
    }
    case "set_validation": {
      const target = range(a.range);
      const kind = String(a.allow ?? "").toLowerCase();
      const strict = a.reject_other_input !== false;
      if (kind === "anything") return { summary: `Remove the input rule from ${rangeToA1(target)}`, run: (store) => store.setValidation(target, null) };
      if (kind === "list") {
        const values = Array.isArray(a.values) ? [...new Set(a.values.map(text).map((v) => v.trim()).filter(Boolean))] : [];
        if (!values.length) fail("values must list the choices.");
        if (values.length > 500) fail("Too many choices (limit 500).");
        const rule = { kind: "list" as const, values, strict };
        return { summary: `Make ${rangeToA1(target)} a dropdown: ${describeRule(rule)}`, run: (store) => store.setValidation(target, rule) };
      }
      if (kind === "number") {
        const limit = (v: unknown, what: string) => (v === undefined || v === null || v === "" ? undefined : Number.isFinite(Number(v)) ? Number(v) : fail(`${what} must be a number.`));
        const min = limit(a.min, "min");
        const max = limit(a.max, "max");
        if (min !== undefined && max !== undefined && min > max) fail("min is larger than max.");
        const rule = { kind: "number" as const, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), strict };
        return { summary: `Allow only ${describeRule(rule)} in ${rangeToA1(target)}`, run: (store) => store.setValidation(target, rule) };
      }
      return fail("allow must be list, number or anything.");
    }
    case "set_spreadsheet_formats": {
      const next: { currency?: string; dateFormat?: string; numbers?: "comma" | "point" } = {};
      const parts: string[] = [];
      if (a.currency !== undefined && a.currency !== null) {
        const code = String(a.currency).trim().toUpperCase();
        if (!isCurrency(code)) fail(`currency must be one of: ${CURRENCY_CODES.join(", ")}.`);
        next.currency = code;
        parts.push(`currency ${code}`);
      }
      if (a.date_format !== undefined && a.date_format !== null) {
        const id = String(a.date_format);
        if (!isDateFormat(id)) fail(`date_format must be one of: ${DATE_FORMAT_IDS.join(", ")}.`);
        next.dateFormat = id;
        parts.push(`dates as ${DATE_FORMATS.find((f) => f.id === id)!.label}`);
      }
      if (a.numbers !== undefined && a.numbers !== null) {
        if (a.numbers !== "comma" && a.numbers !== "point") fail('numbers must be "comma" or "point".');
        next.numbers = a.numbers as "comma" | "point";
        parts.push(a.numbers === "comma" ? "numbers as 1.234,50" : "numbers as 1,234.50");
      }
      if (!parts.length) fail("Pass currency, date_format or numbers.");
      return { summary: `For the whole spreadsheet: ${parts.join(", ")}`, run: (store) => store.setDefaults(next) };
    }
    case "set_page_setup": {
      const now = store.pageSetup();
      const size = a.paper_size === undefined ? now.paper.size : String(a.paper_size).toLowerCase();
      const turn = a.orientation === undefined ? (now.paper.landscape ? "landscape" : "portrait") : String(a.orientation).toLowerCase();
      const margin = a.margins === undefined ? now.paper.margin : String(a.margins).toLowerCase();
      if (!PAPER_SIZES.some((s) => s.id === size)) fail("paper_size must be letter, a4, legal or a5.");
      if (turn !== "portrait" && turn !== "landscape") fail("orientation must be portrait or landscape.");
      if (!PAPER_MARGINS.some((m) => m.id === margin)) fail("margins must be normal, narrow or wide.");
      const patch: Partial<SheetPage> = {};
      const parts: string[] = [];
      if (a.paper_size !== undefined || a.orientation !== undefined || a.margins !== undefined) {
        patch.paper = cleanPaper({ size, landscape: turn === "landscape", margin });
        parts.push(describePaper(patch.paper));
      }
      if (typeof a.fit_to_width === "boolean") {
        patch.fit = a.fit_to_width;
        parts.push(a.fit_to_width ? "fit all columns on one page across" : "print at full size");
      }
      if (typeof a.print_headings === "boolean") {
        patch.headings = a.print_headings;
        parts.push(a.print_headings ? "with column letters and row numbers" : "without column letters and row numbers");
      }
      if (typeof a.print_gridlines === "boolean") {
        patch.gridlines = a.print_gridlines;
        parts.push(a.print_gridlines ? "with grid lines" : "without grid lines");
      }
      if (!parts.length) fail("Pass paper_size, orientation, margins, fit_to_width, print_headings or print_gridlines.");
      return { summary: `Page setup for printing: ${parts.join(", ")}`, run: (s) => s.setPageSetup(patch) };
    }
    case "clean_data": {
      const target = range(a.range);
      const action = String(a.action ?? "");
      const where = rangeToA1(target);
      if (action === "remove_duplicates") return { summary: `Remove repeated rows in ${where}${splits(store, active, target)}`, run: (store) => { store.unmerge(target); store.removeDuplicates(target); } };
      if (action === "trim_whitespace") return { summary: `Trim extra spaces in ${where}`, run: (store) => void store.trimWhitespace(target) };
      if (action === "split_to_columns") return { summary: `Split the text in column ${colToName(target.c1)} of ${where} into columns`, run: (store) => void store.splitToColumns(target) };
      return fail("action must be remove_duplicates, trim_whitespace or split_to_columns.");
    }
    case "remove_highlight_rules": {
      const target = a.range === undefined || a.range === null || a.range === "" ? null : range(a.range);
      const inside = (r: CellRange) => !target || (r.r1 >= target.r1 && r.r2 <= target.r2 && r.c1 >= target.c1 && r.c2 <= target.c2);
      const doomed = store.rules.filter((r) => inside(r.range));
      if (!doomed.length) fail(target ? `No highlight rule lies inside ${rangeToA1(target)}.` : "This tab has no highlight rules.");
      return {
        summary: `Remove ${lines(doomed.length, "highlight rule")}${target ? ` in ${rangeToA1(target)}` : " from this tab"}`,
        run: (store) => doomed.forEach((r) => store.removeRule(r.id)),
      };
    }
    case "delete_sheet": {
      const id = tabId(store, active, tabs, a.name ?? fail("name is missing."));
      if (store.sheets.length < 2) fail("The only tab of a workbook cannot be deleted.");
      if (isNew(id)) fail("That tab is only proposed in this request, so there is nothing to delete.");
      const used = store.usedRange(id);
      const charts = store.chartsReading(id).length;
      return {
        summary: `Delete the tab ${quote(store.sheetName(id))}${used ? ` and everything on it (${rangeToA1(used)})` : ""}${charts ? `, and ${lines(charts, "chart")} on other tabs that ${charts === 1 ? "shows" : "show"} its cells` : ""}`,
        run: (store) => store.deleteSheet(id),
      };
    }
    case "rename_sheet": {
      const name = typeof a.name === "string" && a.name.trim() ? a.name.trim().slice(0, 60) : fail("name is empty.");
      if (strict && [...store.sheets, ...tabs].some((t) => t.id !== active && t.name.toLowerCase() === name.toLowerCase())) fail(`There is already a tab named "${name}". Give this one another name.`);
      return { summary: `Rename this tab to ${quote(name)}`, run: (store) => store.renameSheet(store.activeSheet, name), ...(namedTab(store.sheets, name) ? {} : { tab: { id: active, name } }) };
    }
    case "hide_rows": {
      const at = rowIndex(a.first_row);
      const n = a.count === undefined || a.count === null ? 1 : count(a.count);
      const show = a.show === true;
      const what = n === 1 ? `row ${at + 1}` : `rows ${at + 1}-${at + n}`;
      return { summary: `${show ? "Show" : "Hide"} ${what}`, run: (store) => store.setHidden("row", at, n, !show) };
    }
    case "hide_columns": {
      const at = colIndex(a.first_column);
      const n = a.count === undefined || a.count === null ? 1 : count(a.count);
      const show = a.show === true;
      if (!show && n >= store.colCount) fail("At least one column must stay visible.");
      const what = n === 1 ? `column ${colToName(at)}` : `columns ${colToName(at)}-${colToName(at + n - 1)}`;
      return { summary: `${show ? "Show" : "Hide"} ${what}`, run: (store) => store.setHidden("col", at, n, !show) };
    }
    case "find_and_replace": {
      const find = typeof a.find === "string" && a.find ? a.find : fail("find is empty.");
      const replacement = a.replace === undefined || a.replace === null ? fail("replace is missing; use an empty text to remove what is found.") : String(a.replace);
      const target = a.range === undefined || a.range === null || a.range === "" ? undefined : range(a.range);
      const opts = { matchCase: a.match_case === true, formulas: a.include_formulas === true, range: target };
      const n = store.replaceAll(find, replacement, { ...opts, dryRun: true });
      if (!n) fail(`No cell${target ? ` in ${rangeToA1(target)}` : ""} contains ${quote(find)}${opts.formulas ? "" : " outside formulas"}.`);
      return {
        summary: `Replace ${quote(find)} with ${replacement ? quote(replacement) : "nothing"} in ${lines(n, "cell")}${target ? ` of ${rangeToA1(target)}` : ""}`,
        run: (store) => void store.replaceAll(find, replacement, opts),
      };
    }
    case "duplicate_sheet": {
      const name = typeof a.name === "string" ? a.name.trim().slice(0, 60) : "";
      const source = store.sheets.find((t) => t.id === store.activeSheet);
      return {
        summary: `Copy the tab ${quote(source?.name ?? "")}${name ? ` as ${quote(name)}` : ""}`,
        // The user stays on the tab they were working in.
        run: (store) => void store.duplicateSheet(store.activeSheet, name || undefined, false),
      };
    }
    case "set_sheet_color": {
      const raw = String(a.color ?? "").trim();
      const color = raw.toLowerCase() === "none" ? null : hex(raw, "color");
      return { summary: color ? `Colour this tab ${color}` : "Remove this tab's colour", run: (store) => store.setSheetColor(store.activeSheet, color) };
    }
    case "add_sheet": {
      const tab = newTab(store, tabs, a.name, strict);
      return {
        summary: `Add a new empty tab named ${quote(tab.name)}`,
        tab,
        // The user stays on the tab they were working in.
        adds: (store) => store.addSheet(tab.name, false),
        run: () => {},
      };
    }
    default:
      return fail(`Unknown tool "${call.name}".`);
  }
}

/** Sorted numbers as short runs: 2, 5-9, 12. */
function spans(list: number[], name: (n: number) => string): string {
  const out: string[] = [];
  for (let i = 0; i < list.length; ) {
    let j = i;
    while (j + 1 < list.length && list[j + 1] === list[j]! + 1) j++;
    out.push(j > i ? `${name(list[i]!)}-${name(list[j]!)}` : name(list[i]!));
    i = j + 1;
  }
  return out.slice(0, 20).join(", ") + (out.length > 20 ? ", …" : "");
}

/** The rows with a height set by hand, those of one height together. */
function heightNote(store: SheetStore, sheetId: string): string {
  const byHeight = new Map<number, number[]>();
  for (const [row, height] of store.setHeights(sheetId)) byHeight.set(height, [...(byHeight.get(height) ?? []), row + 1]);
  const parts = [...byHeight].slice(0, 6).map(([height, rows]) => `${spans(rows.sort((a, b) => a - b), String)} at ${height} px`);
  return parts.length ? `row heights set by hand: ${parts.join("; ")}` : "";
}

/** One cell as the model reads it: what was typed, what it shows, and what a broken formula used to say. */
function cellLine(store: SheetStore, active: string, sheetId: string, row: number, col: number): string {
  const at = label(store, active, sheetId, refToA1(row, col));
  const data = store.getCell(row, col, sheetId);
  const raw = data?.v ?? "";
  if (!raw) return `${at}: (empty)`;
  const shown = store.display(row, col, sheetId).text;
  if (!isFormula(raw)) return `${at}: ${shown}`;
  return `${at}: ${raw}  (shows ${shown})${data?.was ? `  [before a cell it used was deleted it read: ${data.was}]` : ""}`;
}

function readRange(store: SheetStore, active: string, call: AIToolCall): string {
  const at = splitTab(call.arguments.range);
  const sheetId = tabId(store, active, [], at.tab, call.arguments.sheet);
  const r = range(at.cells);
  const used = store.usedRange(sheetId);
  const where = sheetId === active ? "The sheet" : `The tab ${store.sheetName(sheetId)}`;
  if (!used) return `${where} is empty.`;
  const clip = { r1: r.r1, c1: r.c1, r2: Math.min(r.r2, used.r2), c2: Math.min(r.c2, used.c2) };
  if (clip.r2 < clip.r1 || clip.c2 < clip.c1) return `${rangeToA1(r)} is empty. Data on this tab ends at ${refToA1(used.r2, used.c2)}.`;
  if ((clip.r2 - clip.r1 + 1) * (clip.c2 - clip.c1 + 1) > MAX_READ_CELLS) fail(`That range is too large. Read at most ${MAX_READ_CELLS} cells at a time.`);
  const out: string[] = [];
  for (let row = clip.r1; row <= clip.r2; row++) {
    for (let col = clip.c1; col <= clip.c2; col++) {
      if (store.getRaw(row, col, sheetId)) out.push(cellLine(store, active, sheetId, row, col));
    }
  }
  return out.length ? out.join("\n") : `${rangeToA1(r)} is empty.`;
}

const MAX_ERROR_CELLS = 150;

/** The merged cells of a tab: their value is in the first cell, and the others under them are empty. */
function mergeNote(store: SheetStore, sheetId: string): string {
  const { list } = store.mergesOf(sheetId);
  return list.length ? `merged cells ${list.slice(0, 30).map(rangeToA1).join(" ")}${list.length > 30 ? ` and ${list.length - 30} more` : ""}` : "";
}

/**
 * Every tab with its size and headers, and the formulas that show an error, on any tab. This is what lets the
 * assistant find and repair broken formulas without being told where they are.
 */
export function workbookMap(store: SheetStore, active: string, maxErrors = MAX_ERROR_CELLS): string {
  const formulas = new Map<string, number>();
  const errors: { sheetId: string; row: number; col: number; own: boolean }[] = [];
  store.cells.forEach((data, key) => {
    if (!data?.v || !isFormula(data.v)) return;
    const pos = parseCellKey(key);
    if (!pos) return;
    formulas.set(pos.sheetId, (formulas.get(pos.sheetId) ?? 0) + 1);
    if (isError(store.getValue(pos.row, pos.col, pos.sheetId))) errors.push({ ...pos, own: hasBrokenRef(data.v) });
  });
  const order = new Map(store.sheets.map((t, i) => [t.id, i]));
  errors.sort((x, y) => Number(y.own) - Number(x.own) || order.get(x.sheetId)! - order.get(y.sheetId)! || x.row - y.row || x.col - y.col);
  const tabs = store.sheets.map((t) => {
    const used = store.usedRange(t.id);
    const mark = t.id === active ? " (the tab the user is on)" : "";
    const pictures = store.picturesOn(t.id).map((p, i) => {
      const at = t.id === store.activeSheet ? store.cellAt(p.x, p.y) : null;
      return `picture ${i + 1}${p.alt ? ` ${quote(p.alt)}` : ""}${at ? ` at ${refToA1(at.row, at.col)}` : ""}, ${p.w}×${p.h} pixels`;
    });
    const charts = store.chartsOn(t.id).map((c, i) => {
      const at = t.id === store.activeSheet ? store.cellAt(c.x, c.y) : null;
      const look = lookWords(lookOfChart(c));
      return `chart ${i + 1}, ${c.type}${c.title ? ` ${quote(c.title)}` : ""}${look.length ? ` (${look.join(", ")})` : ""}, of ${label(store, t.id, chartSource(c), rangeToA1(c.range))}${at ? ` at ${refToA1(at.row, at.col)}` : ""}, ${c.w}×${c.h} pixels`;
    });
    const shown = `${charts.length ? `. Charts: ${charts.join("; ")}` : ""}${pictures.length ? `. Pictures: ${pictures.join("; ")}` : ""}`;
    if (!used) return `- ${t.name}${mark}: ${shown ? "no cells filled" : "empty"}${shown}`;
    const headers: string[] = [];
    for (let c = used.c1; c <= Math.min(used.c2, used.c1 + 14); c++) {
      const h = store.display(used.r1, c, t.id).text;
      if (h) headers.push(`${colToName(c)}=${quote(h)}`);
    }
    const bad = errors.filter((e) => e.sheetId === t.id).length;
    const notes = [
      t.frozen ? `top ${lines(t.frozen, "row")} frozen` : "",
      t.frozenCols ? `first ${lines(t.frozenCols, "column")} frozen` : "",
      t.hiddenRows?.length ? `hidden rows ${spans(t.hiddenRows.map((r) => r + 1), String)}` : "",
      t.hiddenCols?.length ? `hidden columns ${spans(t.hiddenCols, colToName)}` : "",
      heightNote(store, t.id),
      mergeNote(store, t.id),
      t.color ? `tab colour ${t.color}` : "",
      t.filter ? `filter on ${rangeToA1(t.filter.range)}${Object.keys(t.filter.hide).length ? ` hiding ${Object.entries(t.filter.hide).map(([c, v]) => `${v.map((x) => quote(x || "(blank)")).join(", ")} in ${colToName(Number(c))}`).join("; ")}` : ""}` : "",
    ].filter(Boolean);
    return `- ${t.name}${mark}: cells ${rangeToA1(used)}, ${lines(formulas.get(t.id) ?? 0, "formula")}${bad ? `, ${bad} showing an error` : ""}${notes.length ? `, ${notes.join(", ")}` : ""}. Row ${used.r1 + 1}: ${headers.join(", ") || "(empty)"}${shown}`;
  });
  const out = [`Tabs in this file:\n${tabs.join("\n")}`];
  if (store.defaults.currency || store.defaults.dateFormat || store.defaults.numbers)
    out.push(
      `Spreadsheet formats: currency ${store.defaults.currency ?? "USD"}, dates shown as ${DATE_FORMATS.find((f) => f.id === (store.defaults.dateFormat ?? "iso"))!.label}${
        store.defaults.numbers === "comma" ? ", numbers shown with a decimal comma (1.234,50); you still write them with a decimal point" : ""
      }.`,
    );
  if (errors.length) {
    const own = errors.filter((e) => e.own).length;
    out.push(
      `Formulas showing an error (${errors.length}; ${own} have a broken reference in their own text, the rest may only be reading a broken cell):\n` +
        errors.slice(0, maxErrors).map((e) => cellLine(store, "", e.sheetId, e.row, e.col)).join("\n") +
        (errors.length > maxErrors ? `\n…and ${errors.length - maxErrors} more. Read the tabs with read_range to see them.` : ""),
    );
  } else out.push("No formula shows an error.");
  return out.join("\n\n");
}

/** The cell a trace_cell or test_formula call is about. */
function target(store: SheetStore, active: string, call: AIToolCall) {
  const at = splitTab(call.arguments.cell);
  const sheetId = tabId(store, active, [], at.tab, call.arguments.sheet);
  return { sheetId, ...cell(at.cells) };
}

async function traceCell(store: SheetStore, active: string, call: AIToolCall): Promise<string> {
  const at = target(store, active, call);
  const [reads, readBy] = await Promise.all([store.ask({ kind: "precedents", ...at }), store.ask({ kind: "dependents", ...at })]);
  const out = [cellLine(store, active, at.sheetId, at.row, at.col)];
  if (reads.ranges.length) {
    out.push("It reads:");
    for (const r of reads.ranges.slice(0, 40)) {
      if (r.r1 === r.r2 && r.c1 === r.c2) {
        out.push(`- ${cellLine(store, active, r.sheetId, r.r1, r.c1)}`);
        continue;
      }
      const values: string[] = [];
      let total = 0;
      for (let row = r.r1; row <= r.r2 && total < 5000; row++) {
        for (let col = r.c1; col <= r.c2; col++) {
          total++;
          if (values.length < 12) values.push(store.display(row, col, r.sheetId).text || "(empty)");
        }
      }
      out.push(`- ${label(store, active, r.sheetId, rangeToA1(r))} (${lines(total, "cell")}): ${values.join(", ")}${total > values.length ? ", …" : ""}`);
    }
  } else out.push(isFormula(store.getRaw(at.row, at.col, at.sheetId)) ? "It reads no cells." : "It is not a formula.");
  if (readBy.cells.length) {
    out.push(`It is read by ${lines(readBy.cells.length, "formula")}:`);
    for (const c of readBy.cells.slice(0, 40)) out.push(`- ${cellLine(store, active, c.sheetId, c.row, c.col)}`);
    if (readBy.cells.length > 40) out.push(`- …and ${readBy.cells.length - 40} more`);
  } else out.push("No formula reads it.");
  return out.join("\n");
}

async function testFormula(store: SheetStore, active: string, call: AIToolCall): Promise<string> {
  const at = target(store, active, call);
  const formula = text(call.arguments.formula).trim();
  if (!isFormula(formula)) fail('formula must start with "=".');
  const result = await store.ask({ kind: "try", ...at, raw: formula });
  const where = label(store, active, at.sheetId, refToA1(at.row, at.col));
  const shows = valueText(result.value) || "(empty)";
  return [
    `In ${where}, ${formula} would show ${shows}.${isError(result.value) ? " That is an error, so this formula is not right yet." : ""}`,
    `It shows ${store.display(at.row, at.col, at.sheetId).text || "(empty)"} now.`,
    result.changed ? `${lines(result.changed, "other cell")} would change with it${result.errors ? `, ${result.errors} of them showing an error` : ", none showing an error"}.` : "No other cell would change.",
    "Nothing was changed: this was only a test. Propose the formula with set_cells if it is right.",
  ].join(" ");
}

/** What the assistant's tools for a spreadsheet work with. */
export interface SheetAgentHost {
  fileId: string;
  store: SheetStore;
  getInput: AgentTools["getInput"];
  drawings: DrawingStore;
}

/** A cell the proposed edits would write. */
export interface CellChange {
  cell: string;
  before: string;
  after: string;
  /** What a formula that is there now shows. */
  showed?: string;
  /** What the new formula would show. */
  shows?: string;
}

/** The changes as a person is shown them: the cells with what they show, and what cannot be shown as values. */
export interface SheetChanges {
  cells: CellChange[];
  /** How many more cells there are than are listed. */
  more: number;
  other: string[];
  drawings: { src: string; alt: string }[];
}

export interface SheetTools extends AgentTools {
  preview: (calls: AIToolCall[]) => { text: string; changes: SheetChanges };
}

/** The assistant's tools for a spreadsheet. Edits run against the tab that was active when the run started. */
export function sheetTools({ fileId, store, getInput, drawings }: SheetAgentHost): SheetTools {
  let sheetId = store.activeSheet;
  /** What a proposed formula would show, by tab, cell and formula. Filled in as formulas are proposed. */
  const trials = new Map<string, string>();
  return {
    changes: () => ({ fileId, kind: "sheet", doc: store.doc, here: { tab: store.activeSheet } }),
    getInput: () => {
      sheetId = store.activeSheet;
      const input = getInput();
      // The whole file in outline, so a request about "the errors" or another tab needs no pointing.
      return { ...input, context: [input.context, workbookMap(store, sheetId, 40)].filter(Boolean).join("\n\n") };
    },
    read: (call) => {
      switch (call.name) {
        case "read_workbook":
          return workbookMap(store, sheetId);
        case "read_drawing":
          return readDrawing(drawings, pictureAt(store, sheetId, call.arguments.picture).picture.src);
        case "trace_cell":
          return traceCell(store, sheetId, call);
        case "test_formula":
          return testFormula(store, sheetId, call);
        default:
          return readRange(store, sheetId, call);
      }
    },
    describe: (call, earlier = []) => {
      const { before } = planAll(earlier, store, sheetId, unsaved, true);
      const step = plan(call, store, sheetId, before, unsaved, true);
      // Work out what proposed formulas would show, ready for the preview.
      for (const w of step.writes ?? []) {
        const key = `${w.sheetId}!${w.row},${w.col}=${w.value}`;
        if (!isFormula(w.value) || trials.has(key) || trials.size > 2000) continue;
        trials.set(key, "");
        void store.ask({ kind: "try", sheetId: w.sheetId, row: w.row, col: w.col, raw: w.value, extra: before.tabs }).then((r) => trials.set(key, valueText(r.value)), () => {});
      }
      return step.summary;
    },
    check: async (calls) => {
      // Every proposed write at once, the last one to a cell winning: a total over new cells then shows what it will.
      const last = new Map<string, { sheetId: string; row: number; col: number; raw: string }>();
      const { steps, before } = planAll(calls, store, sheetId, unsaved, true);
      for (const step of steps) {
        for (const w of step.writes ?? []) last.set(`${w.sheetId}!${w.row},${w.col}`, { sheetId: w.sheetId, row: w.row, col: w.col, raw: w.value });
      }
      const cells = [...last.values()];
      const formulas = cells.map((c, i) => ({ c, i })).filter(({ c }) => isFormula(c.raw));
      if (!formulas.length) return null;
      const { values } = await store.ask({ kind: "tryCells", cells, extra: before.tabs });
      const lines = formulas.slice(0, 200).map(({ c, i }) => {
        const shows = valueText(values[i] ?? null) || "(empty)";
        return `${label(store, sheetId, c.sheetId, refToA1(c.row, c.col), before.tabs)}: ${c.raw} shows ${shows}${isError(values[i] ?? null) ? "  <- error" : ""}`;
      });
      const errors = formulas.filter(({ i }) => isError(values[i] ?? null)).length;
      return [
        `With all your proposed changes applied, the new formulas would show:`,
        lines.join("\n"),
        formulas.length > 200 ? `…and ${formulas.length - 200} more formulas.` : "",
        errors ? `${errors} of them show an error.` : "None shows an error.",
      ]
        .filter(Boolean)
        .join("\n");
    },
    preview: (calls) => {
      const { steps, before: first } = planAll(calls, store, sheetId);
      // Later writes to a cell win. Rows or columns being inserted or deleted are not simulated: they are listed.
      const cells = new Map<string, CellChange>();
      const other: string[] = [];
      for (const step of steps) {
        if (!step.writes) {
          other.push(step.summary);
          continue;
        }
        for (const w of step.writes) {
          const ref = label(store, sheetId, w.sheetId, refToA1(w.row, w.col), first.tabs);
          const before = cells.get(ref)?.before ?? store.getRaw(w.row, w.col, w.sheetId);
          const formula = isFormula(before);
          cells.set(ref, {
            cell: ref,
            before,
            after: w.value,
            showed: cells.get(ref)?.showed ?? (formula ? store.display(w.row, w.col, w.sheetId).text : undefined),
            shows: trials.get(`${w.sheetId}!${w.row},${w.col}=${w.value}`) || undefined,
          });
        }
      }
      const changed = [...cells.values()].filter((c) => c.before !== c.after);
      const side = (raw: string, shown?: string) => `${raw || "(empty)"}${shown ? ` (shows ${shown})` : ""}`;
      const lines = changed.slice(0, 400).map((c) => `${c.cell}: ${side(c.before, c.showed)} -> ${side(c.after, c.shows)}`);
      const text = [
        changed.length ? `Cells that would change (${changed.length}):\n${lines.join("\n")}` : "No cell values would change.",
        other.length ? `Also proposed, not reflected in the values above:\n${other.map((o) => `- ${o}`).join("\n")}` : "",
        other.length ? "Cell addresses above do not account for inserted or deleted rows and columns." : "",
      ]
        .filter(Boolean)
        .join("\n\n");
      return {
        text,
        changes: { cells: changed.slice(0, 200), more: Math.max(0, changed.length - 200), other, drawings: steps.flatMap((s) => (s.drawing ? [s.drawing] : [])) },
      };
    },
    apply: async (calls) => {
      const source = hasDrawing(calls) ? await saveDrawings(drawings, calls) : unsaved;
      // Back to the tab the request was made on first: some steps read that tab's rules and filter as they are planned.
      if (store.activeSheet !== sheetId) store.setActiveSheet(sheetId);
      const { steps } = planAll(calls, store, sheetId, source);
      const added = new Map<string, string>();
      store.batch(() => {
        for (const step of steps) {
          const id = step.adds?.(store);
          if (id) added.set(step.tab!.id, id);
          step.run(store, (sheetId) => added.get(sheetId) ?? sheetId);
        }
      });
      store.focusGrid();
    },
  };
}
