/**
 * A file as it is looked through before it goes to an AI service: every piece of text the assistant could get from it,
 * in the order a person reads it. See anonymizer.ts.
 */
import * as Y from "yjs";
import type { LookBlock } from "./anonymizer";
import { parseCsv } from "./csv";
import { DOC_CHART, docChartTitle, readDocChart, type DocChart } from "./doc-chart";
import { chartLines, DOC_FRAGMENT, DOC_PAGE, SHEETS_CELLS, SHEETS_CHARTS, SHEETS_DV, SHEETS_PICTURES, SHEETS_SETTINGS, SHEETS_TABS, SLIDES_LIST, parseCellKey, referenceText, type CellData, type SheetTab, type SlideElement } from "./schema";
import { formatDefaults, shownText } from "./sheets/format";
import { tableTexts, joinTable, readTableCells } from "./slide-table";
import type { FileKind } from "./types";

/** Longer files are not looked through as a whole by anyone, so they stay here. */
export const MAX_LOOK_CHARS = 600_000;

const tidy = (s: string) => s.replace(/\r/g, "").replace(/[ \t\u00a0]+/g, " ").trim();
const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const row = (cells: string[]): LookBlock => ({ as: "row", text: cells.join(" | "), cells });

function wordsOf(node: unknown): string {
  if (node instanceof Y.XmlText) return (node.toDelta() as { insert: unknown }[]).map((d) => (typeof d.insert === "string" ? d.insert : "")).join("");
  if (node instanceof Y.XmlElement) return node.nodeName === "hardBreak" ? "\n" : node.toArray().map(wordsOf).join("");
  return "";
}
/** Whether it holds text itself, rather than other blocks. */
const holdsText = (node: Y.XmlElement) => node.toArray().some((c) => c instanceof Y.XmlText) || !node.length;

/** The rows as rows, so that a column of names is seen as one. */
const chartBlocks = (chart: Pick<DocChart, "title" | "data" | "source">): LookBlock[] => [
  ...chartLines({ ...chart, title: "" }).map((line) => row(line.split(" | ").map(flat))),
  ...[chart.title, chart.source?.name, chart.source?.tab].flatMap((said) => (said?.trim() ? [{ as: "note" as const, text: tidy(said) }] : [])),
];

function docBlocks(doc: Y.Doc): LookBlock[] {
  const out: LookBlock[] = [];
  const walk = (node: unknown, as: LookBlock["as"] = "p") => {
    if (node instanceof Y.XmlText) return void out.push({ as, text: tidy(wordsOf(node)) });
    if (!(node instanceof Y.XmlElement)) return;
    if (node.nodeName === DOC_CHART) {
      const chart = readDocChart(node.getAttribute("chart"));
      if (chart) out.push(...chartBlocks(chart), ...(docChartTitle(chart) !== chart.title.trim() ? [{ as: "note" as const, text: tidy(docChartTitle(chart)) }] : []));
      return;
    }
    if (node.nodeName === "table") {
      for (const r of node.toArray()) if (r instanceof Y.XmlElement) out.push(row(r.toArray().map((c) => tidy(c instanceof Y.XmlElement ? c.toArray().map(wordsOf).join("\n") : wordsOf(c)))));
      return;
    }
    if (node.nodeName === "heading") as = `h${Math.min(3, Math.max(1, Number(node.getAttribute("level")) || 1))}` as LookBlock["as"];
    if (/Item$/i.test(node.nodeName)) as = "li";
    if (holdsText(node)) return void out.push({ as, text: tidy(wordsOf(node)) });
    for (const child of node.toArray()) walk(child, as);
  };
  for (const node of doc.getXmlFragment(DOC_FRAGMENT).toArray()) walk(node);
  return out;
}

/** What a formula gives, or null when that is not known. */
export type FormulaResult = (sheetId: string, row: number, col: number) => string | null;
interface SheetLook {
  /** Cells as they were typed, not as they are shown. */
  typed?: boolean;
  results?: FormulaResult;
}

function sheetBlocks(doc: Y.Doc, { typed, results }: SheetLook): LookBlock[] {
  const defaults = formatDefaults(doc.getMap<string>(SHEETS_SETTINGS));
  const sheets = new Map<string, Map<number, Map<number, string>>>();
  doc.getMap<CellData>(SHEETS_CELLS).forEach((cell, key) => {
    const at = parseCellKey(key);
    if (!at || !cell?.v) return;
    let rows = sheets.get(at.sheetId);
    if (!rows) sheets.set(at.sheetId, (rows = new Map()));
    let cells = rows.get(at.row);
    if (!cells) rows.set(at.row, (cells = new Map()));
    // The assistant gets what a cell shows: a phone number that was typed as a number has lost its zero by then.
    const text = typed ? String(cell.v) : shownText({ ...cell, v: String(cell.v) }, defaults);
    const result = results && text.startsWith("=") ? results(at.sheetId, at.row, at.col) : null;
    cells.set(at.col, result ? `${text} → ${result}` : text);
  });
  const out: LookBlock[] = [];
  const tabs = doc.getArray<SheetTab | Y.Map<unknown>>(SHEETS_TABS).toArray();
  for (const tab of tabs) {
    const id = String(tab instanceof Y.Map ? tab.get("id") : tab.id);
    out.push({ as: "part", text: String(tab instanceof Y.Map ? tab.get("name") : tab.name) });
    const rows = sheets.get(id);
    for (const r of [...(rows?.keys() ?? [])].sort((a, b) => a - b)) {
      const cells = rows!.get(r)!;
      out.push(row(Array.from({ length: Math.min(400, Math.max(...cells.keys()) + 1) }, (_, c) => flat(cells.get(c) ?? ""))));
    }
  }
  return out;
}

function slideBlocks(doc: Y.Doc): LookBlock[] {
  const out: LookBlock[] = [];
  const cells = readTableCells(doc);
  doc.getArray<unknown>(SLIDES_LIST).toArray().filter((s): s is Y.Map<unknown> => s instanceof Y.Map).forEach((slide, i) => {
    out.push({ as: "part", text: `Slide ${i + 1}` });
    const list: SlideElement[] = [];
    (slide.get("elements") as Y.Map<SlideElement> | undefined)?.forEach((e) => list.push(e));
    for (const e of list.sort((a, b) => a.y - b.y || a.x - b.x)) {
      const table = joinTable(e, cells.get(e.id));
      if (table) out.push(...tableTexts(table).map((r) => row(r.map(flat))));
      else if (e.chart) out.push(...chartBlocks(e.chart));
      else if (e.text?.trim()) for (const line of e.text.split("\n")) out.push({ as: e.role === "title" ? "h2" : "p", text: tidy(line) });
      if (e.alt?.trim()) out.push({ as: "note", text: tidy(e.alt) });
    }
    const notes = slide.get("notes");
    if (typeof notes === "string") for (const line of notes.split("\n")) out.push({ as: "note", text: tidy(line) });
  });
  return out;
}

/** Text that is kept beside the content: headers and footers, titles of charts, choices of a list in a cell. */
function beside(kind: FileKind, doc: Y.Doc): string[] {
  const out = new Set<string>();
  const walk = (value: unknown, key: string) => {
    if (typeof value === "string") {
      if (/^(?:header|footer|title|\w*Title|\w*Label|label|caption|alt|message|list|values|options|items|text|name)$/i.test(key) && /\p{L}|\d{3}/u.test(value)) for (const line of value.split("\n")) if (tidy(line)) out.add(tidy(line));
    } else if (Array.isArray(value)) value.forEach((v) => walk(v, key));
    else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) walk(v, k);
  };
  if (kind === "doc") {
    walk(doc.getMap(DOC_PAGE).toJSON(), "");
    for (const m of doc.getXmlFragment(DOC_FRAGMENT).toString().matchAll(/\b(?:alt|title|caption)="([^"]+)"|\b((?:mailto|tel):[^"'<>\s]+)/g)) out.add(tidy(m[1] ?? m[2]!));
  } else if (kind === "sheet") for (const part of [SHEETS_CHARTS, SHEETS_DV, SHEETS_PICTURES]) walk(doc.getArray(part).toJSON(), "");
  return [...out];
}

const filled = (blocks: LookBlock[]) => blocks.filter((b) => (b.cells ? b.cells.some((c) => c) : b.text));

/**
 * The pieces of a document, spreadsheet or presentation. What the assistant would get from the file and is in none of
 * them, because it is kept in a way this does not know, is added at the end: nothing goes along unseen.
 */
export function lookAtDoc(kind: FileKind, doc: Y.Doc, sheet: SheetLook = {}): LookBlock[] {
  const blocks = filled(kind === "sheet" ? sheetBlocks(doc, sheet) : kind === "slides" ? slideBlocks(doc) : docBlocks(doc));
  const known = flat(blocks.map((b) => b.text).join(" "));
  const each = new Set(blocks.map((b) => flat(b.text)));
  // A spreadsheet has nothing but its cells, and they are all there, in the way they are shown.
  const lines = kind === "sheet" ? [] : referenceText(kind, doc, MAX_LOOK_CHARS * 2).text.split("\n");
  const rest = lines.map((l) => flat(l.replace(/^\d+: /, ""))).filter((l) => l && !/^(?:Slide \d+:|Speaker notes:.*|Sheet ".*" \(\d+ rows with content\))$/.test(l) && !each.has(l) && !known.includes(l));
  return [...blocks, ...[...new Set(rest)].filter((l) => !/^<|>$/.test(l)).map((text): LookBlock => ({ as: "note", text })), ...beside(kind, doc).filter((l) => !each.has(l)).map((text): LookBlock => ({ as: "note", text }))];
}

/** The pages of a PDF: a line of a table has " | " between its cells. */
export const lookAtPages = (pages: readonly string[][]): LookBlock[] =>
  pages.flatMap((p, i) => {
    const lines = filled(p.map((l) => (l.includes(" | ") ? row(l.split(" | ").map(flat)) : { as: "p" as const, text: tidy(l) })));
    return lines.length ? [{ as: "part" as const, text: `Page ${i + 1}` }, ...lines] : [];
  });

/** A photo that a model put into words: what it shows, and then the text in it. */
export const lookAtPhoto = (text: string): LookBlock[] =>
  filled(text.split("\n").map((l, i): LookBlock => (l.includes(" | ") ? row(l.split(" | ").map(flat)) : { as: i === 0 && /^photo:/i.test(l) ? "note" : "p", text: tidy(l) })));

/** A file of plain text. */
export function lookAtText(name: string, text: string): LookBlock[] {
  if (/\.(csv|tsv)$/i.test(name)) return filled(parseCsv(text, /\.tsv$/i.test(name) ? "\t" : ",").map((r) => row(r.map(flat))));
  return filled(
    text.split("\n").map((line): LookBlock => {
      const heading = /\.(md|markdown)$/i.test(name) ? /^(#{1,6})\s+(.*)$/.exec(line) : null;
      return heading ? { as: `h${Math.min(3, heading[1]!.length)}` as LookBlock["as"], text: tidy(heading[2]!) } : { as: "p", text: tidy(line) };
    }),
  );
}

/** Whether every line of a text stands in the pieces somebody looked at. */
export function withinLook(text: string, blocks: readonly LookBlock[]): boolean {
  const known = ` ${flat(blocks.map((b) => b.text).join(" "))} `;
  const each = new Set(blocks.map((b) => flat(b.text)));
  const loose = known.replace(/[|,;\t]+/g, " ").replace(/\s+/g, " ");
  return text.split("\n").map((l) => flat(l.replace(/^\d+: /, ""))).every((l) => !l || /^(?:Slide \d+:|\[page \d+\]|Sheet ".*" \(\d+ rows with content\))$/i.test(l) || each.has(l) || known.includes(l) || loose.includes(l.replace(/^Speaker notes: /, "").replace(/[|,;\t]+/g, " ").replace(/\s+/g, " ").trim()));
}
