import type { AIToolCall, CellRange, CellStyle } from "@gleamsuite/core";
import { colToName, nameToCol, parseA1, parseRangeA1, rangeToA1, refToA1 } from "@gleamsuite/core/formula";
import type { AgentConfig } from "@/components/editor/EditorChrome";
import * as React from "react";
import { SheetAgentPreview, type CellChange } from "./AgentPreview";
import { sheetImage } from "./snapshot";
import type { SheetStore } from "./store";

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

const text = (value: unknown): string => (value === null || value === undefined ? "" : String(value));
const hex = (value: unknown, what: string): string =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : fail(`${what} must be a hex colour such as #b3261e.`);
const quote = (s: string) => (s.length > 40 ? `${s.slice(0, 40)}…` : s);
const lines = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A proposed edit, checked and ready to run. */
interface Step {
  summary: string;
  run: (store: SheetStore) => void;
  /** Raw values the step writes, when it is a plain write; lets the result be shown before it is applied. */
  writes?: { row: number; col: number; value: string }[];
}

function plan(call: AIToolCall): Step {
  const a = call.arguments;
  switch (call.name) {
    case "set_cells": {
      const list = Array.isArray(a.cells) ? a.cells : fail("cells must be a list of { cell, value }.");
      if (!list.length) fail("cells is empty.");
      if (list.length > MAX_WRITE_CELLS) fail(`Too many cells in one call (limit ${MAX_WRITE_CELLS}).`);
      const writes = list.map((item) => {
        const entry = (item ?? {}) as Record<string, unknown>;
        return { ...cell(entry.cell), value: text(entry.value) };
      });
      const first = writes[0]!;
      return {
        summary:
          writes.length === 1
            ? first.value
              ? `Set ${refToA1(first.row, first.col)} to ${quote(first.value)}`
              : `Clear ${refToA1(first.row, first.col)}`
            : `Set ${writes.length} cells: ${writes.slice(0, 4).map((w) => refToA1(w.row, w.col)).join(", ")}${writes.length > 4 ? ", …" : ""}`,
        run: (store) => writes.forEach((w) => store.setRaw(w.row, w.col, w.value)),
        writes,
      };
    }
    case "set_range": {
      const start = cell(a.start, "start cell");
      const rows = Array.isArray(a.rows) ? a.rows : fail("rows must be a list of rows.");
      if (!rows.length) fail("rows is empty.");
      const block = rows.map((row) => (Array.isArray(row) ? row.map(text) : fail("Each row must be a list of values.")));
      const width = Math.max(...block.map((r) => r.length));
      if (!width) fail("The rows have no values.");
      if (block.length * width > MAX_WRITE_CELLS) fail(`Too many cells in one call (limit ${MAX_WRITE_CELLS}).`);
      const target = { r1: start.row, c1: start.col, r2: start.row + block.length - 1, c2: start.col + width - 1 };
      return {
        summary: `Write ${lines(block.length, "row")} × ${lines(width, "column")} into ${rangeToA1(target)}`,
        run: (store) => store.writeBlock(block, start),
        writes: block.flatMap((row, r) => row.map((value, c) => ({ row: start.row + r, col: start.col + c, value }))),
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
      if (a.number_format !== undefined) {
        const f = String(a.number_format);
        if (!["auto", "number", "percent", "currency", "text", "date", "datetime"].includes(f)) fail(`Unknown number_format "${f}".`);
        patch.format = f as CellStyle["format"];
        parts.push(`${f} format`);
      }
      if (a.text_color !== undefined) {
        patch.color = hex(a.text_color, "text_color");
        parts.push(`text ${patch.color}`);
      }
      if (a.fill_color !== undefined) {
        patch.bg = hex(a.fill_color, "fill_color");
        parts.push(`fill ${patch.bg}`);
      }
      if (a.align !== undefined) {
        const al = String(a.align);
        if (!["left", "center", "right"].includes(al)) fail(`Unknown align "${al}".`);
        patch.align = al as CellStyle["align"];
        parts.push(`align ${al}`);
      }
      if (!parts.length) fail("No formatting properties were given.");
      return { summary: `Format ${rangeToA1(target)}: ${parts.join(", ")}`, run: (store) => void store.applyStyle(patch, false, target) };
    }
    case "add_chart": {
      const type = String(a.type ?? "").toLowerCase();
      if (!["bar", "line", "pie"].includes(type)) fail("type must be bar, line or pie.");
      const target = range(a.range);
      if (target.c2 === target.c1) fail("A chart needs at least two columns: labels in the first, numbers in the others.");
      if (target.r2 === target.r1) fail("A chart needs a header row and at least one row of data.");
      const title = typeof a.title === "string" ? a.title.trim() : "";
      return {
        summary: `Add a ${type} chart of ${rangeToA1(target)}${title ? ` titled ${quote(title)}` : ""}`,
        run: (store) => store.addChartFor(type as "bar" | "line" | "pie", target, title),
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
    case "sort_range": {
      const full = range(a.range);
      const by = colIndex(a.by_column);
      if (by < full.c1 || by > full.c2) fail(`by_column ${colToName(by)} is outside ${rangeToA1(full)}.`);
      const header = a.has_header !== false;
      const body = header ? { ...full, r1: full.r1 + 1 } : full;
      if (body.r2 <= body.r1) fail("There are fewer than two rows to sort.");
      const ascending = a.descending !== true;
      return {
        summary: `Sort ${rangeToA1(body)} by column ${colToName(by)}, ${ascending ? "smallest first" : "largest first"}${header ? " (header row kept)" : ""}`,
        run: (store) => store.sortRange(body, by, ascending),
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
    case "rename_sheet": {
      const name = typeof a.name === "string" && a.name.trim() ? a.name.trim().slice(0, 60) : fail("name is empty.");
      return { summary: `Rename this tab to ${quote(name)}`, run: (store) => store.renameSheet(store.activeSheet, name) };
    }
    case "add_sheet": {
      const name = typeof a.name === "string" ? a.name.trim().slice(0, 60) : "";
      return {
        summary: `Add a new empty tab${name ? ` named ${quote(name)}` : ""}`,
        // The user stays on the tab they were working in.
        run: (store) => void store.addSheet(name || undefined, false),
      };
    }
    default:
      return fail(`Unknown tool "${call.name}".`);
  }
}

function readRange(store: SheetStore, call: AIToolCall): string {
  if (call.name !== "read_range") fail(`Unknown tool "${call.name}".`);
  const r = range(call.arguments.range);
  const used = store.usedRange();
  if (!used) return "The sheet is empty.";
  const clip = { r1: r.r1, c1: r.c1, r2: Math.min(r.r2, used.r2), c2: Math.min(r.c2, used.c2) };
  if (clip.r2 < clip.r1 || clip.c2 < clip.c1) return `${rangeToA1(r)} is empty. Data on this sheet ends at ${refToA1(used.r2, used.c2)}.`;
  if ((clip.r2 - clip.r1 + 1) * (clip.c2 - clip.c1 + 1) > MAX_READ_CELLS) fail(`That range is too large. Read at most ${MAX_READ_CELLS} cells at a time.`);
  const out: string[] = [];
  for (let row = clip.r1; row <= clip.r2; row++) {
    for (let col = clip.c1; col <= clip.c2; col++) {
      const raw = store.getRaw(row, col);
      if (!raw) continue;
      const shown = store.display(row, col).text;
      out.push(raw.startsWith("=") ? `${refToA1(row, col)}: ${raw}  (shows ${shown})` : `${refToA1(row, col)}: ${shown}`);
    }
  }
  return out.length ? out.join("\n") : `${rangeToA1(r)} is empty.`;
}

/** Connects the editing assistant to a sheet. Edits run against the tab that was active when the run started. */
export function createSheetAgent(store: SheetStore, getInput: AgentConfig["getInput"]): AgentConfig {
  let sheetId = store.activeSheet;
  return {
    getInput: () => {
      sheetId = store.activeSheet;
      return getInput();
    },
    getImages: async () => {
      const image = await sheetImage(store);
      return image ? [image] : [];
    },
    imagesLabel: "Show the model a picture of the visible cells",
    read: (call) => readRange(store, call),
    describe: (call) => plan(call).summary,
    preview: (calls) => {
      const steps = calls.map(plan);
      // Later writes to a cell win. Rows or columns being inserted or deleted are not simulated: they are listed.
      const cells = new Map<string, CellChange>();
      const other: string[] = [];
      for (const step of steps) {
        if (!step.writes) {
          other.push(step.summary);
          continue;
        }
        for (const w of step.writes) {
          const ref = refToA1(w.row, w.col);
          const before = cells.get(ref)?.before ?? store.getRaw(w.row, w.col, sheetId);
          cells.set(ref, { cell: ref, before, after: w.value });
        }
      }
      const changed = [...cells.values()].filter((c) => c.before !== c.after);
      const lines = changed.slice(0, 400).map((c) => `${c.cell}: ${c.before || "(empty)"} -> ${c.after || "(empty)"}`);
      const text = [
        changed.length ? `Cells that would change (${changed.length}):\n${lines.join("\n")}` : "No cell values would change.",
        other.length ? `Also proposed, not reflected in the values above:\n${other.map((o) => `- ${o}`).join("\n")}` : "",
        other.length ? "Cell addresses above do not account for inserted or deleted rows and columns." : "",
      ]
        .filter(Boolean)
        .join("\n\n");
      return {
        text,
        view: React.createElement(SheetAgentPreview, { cells: changed.slice(0, 200), more: Math.max(0, changed.length - 200), other }),
      };
    },
    apply: (calls) => {
      const steps = calls.map(plan);
      if (store.activeSheet !== sheetId) store.setActiveSheet(sheetId);
      store.batch(() => steps.forEach((step) => step.run(store)));
      store.focusGrid();
    },
  };
}
