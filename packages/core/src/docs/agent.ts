import { CellSelection, TableMap, mergeCells, splitCell } from "@tiptap/pm/tables";
import { DOMParser, Fragment, Slice, type Mark, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import type * as Y from "yjs";
import {
  DOC_CHART, DOC_FONTS, PAPER_MARGINS, PAPER_SIZES, asLink, chartRows, chartWords, cleanDrawing, cleanPaper, describePaper, docChartTitle, fingerprint, isChartHeight, lookOfChart, lookWords, markdownToHtml, readDocChart, readKind, readLook, readTitle, unwrapSingleParagraph, withLook, writeDocChart,
  type AIToolCall, type DocChart,
} from "../index";
import { drawingWords, hasDrawing, readDrawing, saveDrawings, unsaved, type AgentTools, type DrawingSource, type DrawingStore } from "../agent";
import { cellRows, checkKind, ofWhat, saidTitle, takeNumbers, takenNumbers, type GivenNumbers, type ReadNumbers } from "../agent/charts";
import { withoutBreaks, type HtmlNode } from "../doc-state";
import { chartOfRows } from "../slides/chart";
import type { PageSetup } from "./page-setup";
import { addLine, cellNow, isSuggestion, notText, removeLine, restyled, settleSuggestions, tableAt, writeCell, type BlockStyle } from "./restructure";
import { LINE_SPACINGS, MAX_INDENT, isVideoHost } from "./schema";

const CONTEXT_LIMIT = 24_000;
const BLOCK_PREVIEW = 1200;
const MAX_CONTENT = 60_000;
const MAX_TABLE_LINES = 1_000;
/** Stands in for images, line breaks and other non-text inline nodes so text offsets match document positions. */
const LEAF = "\ufffc";
const leaf = (node: PMNode) => (node.type.name === "hardBreak" ? "\n" : LEAF);
/** The words of a paragraph, with its line breaks: without them, the last word of a line would run into the next. */
const wordsOf = (node: PMNode | null | undefined): string => node?.textBetween(0, node.content.size, "\n", (n) => (n.type.name === "hardBreak" ? "\n" : (n.type.spec.leafText?.(n) ?? ""))) ?? "";

const fail = (message: string): never => {
  throw new Error(message);
};

interface Block {
  /** 1-based number shown to the model. */
  n: number;
  from: number;
  to: number;
  label: string;
  text: string;
  /** What a person knows it by, when that is not its text. */
  said?: string;
  /** How many pictures the block holds. */
  pictures: number;
  /** How many charts it is or holds. */
  charts: number;
}

function label(node: PMNode): string {
  switch (node.type.name) {
    case "heading":
      return `heading ${node.attrs.level}`;
    case "bulletList":
      return "bullet list";
    case "orderedList":
      return "numbered list";
    case "taskList":
      return "checklist";
    case "codeBlock":
      return "code block";
    case "horizontalRule":
      return "line";
    case "pageBreak":
      return "page break";
    case "toc":
      return "table of contents";
    default:
      return node.type.name;
  }
}

/** So many of a document's pictures go with a request. */
export const MAX_PICTURES = 4;

/** Where each picture, or each chart, sits, in the order the model knows them by. */
function positionsOf(doc: PMNode, type: string): number[] {
  const out: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === type) out.push(pos);
  });
  return out;
}
const picturePositions = (doc: PMNode): number[] => positionsOf(doc, "image");
const chartPositions = (doc: PMNode): number[] => positionsOf(doc, DOC_CHART);

/** A chart as its settings and its numbers. */
function chartText(node: PMNode, n: number): string {
  const chart = readDocChart(node.attrs.chart);
  if (!chart) return `{chart ${n}: empty}`;
  const { source } = chart;
  const [heads, ...rows] = chartRows(chart).map((r) => JSON.stringify(r));
  const settings = [
    `type ${chart.kind}`, chart.title && `title ${JSON.stringify(chart.title)}`, ...lookWords(lookOfChart(chart)), chart.color && `color ${chart.color}`,
    node.attrs.width && `width ${node.attrs.width}%`, node.attrs.align && `placed ${node.attrs.align}`, node.attrs.height && `height ${node.attrs.height}`,
    source && `numbers from the spreadsheet ${JSON.stringify(source.name)}, tab ${JSON.stringify(source.tab)}, ${source.range}`,
  ].filter(Boolean);
  return [`{chart ${n}: ${settings.join(", ")}}`, `headings: ${heads}`, ...rows.map((r, i) => `row ${i + 1}: ${r}`)].join("\n");
}

/** A table row by row, so the model can name rows and columns: "row 1: Name | Price". Shaded and merged cells say so. */
function tableText(table: PMNode): string {
  const map = TableMap.get(table);
  const head = table.firstChild?.firstChild?.type.name === "tableHeader";
  const rows: string[] = [`${map.height} rows by ${map.width} columns${head ? ", the first row is a header" : ""}`];
  table.forEach((row, _offset, r) => {
    const cells: string[] = [];
    row.forEach((cell) => {
      const notes = [
        cell.attrs.colspan > 1 ? `spans ${cell.attrs.colspan} columns` : "",
        cell.attrs.rowspan > 1 ? `spans ${cell.attrs.rowspan} rows` : "",
        typeof cell.attrs.backgroundColor === "string" && cell.attrs.backgroundColor ? `shaded ${cell.attrs.backgroundColor}` : "",
      ].filter(Boolean);
      cells.push(`${cell.textBetween(0, cell.content.size, " ", (n) => (n.type.name === "hardBreak" ? " " : LEAF)).trim()}${notes.length ? ` {${notes.join(", ")}}` : ""}`);
    });
    rows.push(`row ${r + 1}: ${cells.join(" | ")}`);
  });
  return rows.join("\n");
}

/** The items of a checklist in reading order, those of lists inside it too. */
function checklist(list: PMNode): { pos: number; node: PMNode }[] {
  const out: { pos: number; node: PMNode }[] = [];
  list.descendants((node, pos) => {
    if (node.type.name === "taskItem") out.push({ pos, node });
  });
  return out;
}

/** What someone suggested in a block, for the model: its text holds both what would be added and what would go. */
function suggested(block: PMNode): string {
  const parts: string[] = [];
  block.descendants((node) => {
    const mark = node.marks.find(isSuggestion);
    if (node.isText && mark) parts.push(`${mark.type.name === "insertion" ? "add" : "delete"} ${quote(node.text!, 60)}`);
  });
  return parts.length ? ` {suggested, not decided yet: ${parts.slice(0, 12).join(", ")}${parts.length > 12 ? ", …" : ""}}` : "";
}

function blocksOf(doc: PMNode): Block[] {
  const out: Block[] = [];
  let pictures = 0;
  let charts = 0;
  doc.forEach((node, offset, index) => {
    let text = node.isTextblock ? wordsOf(node) : node.textBetween(0, node.content.size, "\n", (n) => (n.type.name === "hardBreak" ? "\n" : " "));
    if (node.type.name === "table") text = tableText(node);
    if (node.type.name === "taskList") text = checklist(node).map(({ node: item }) => `[${item.attrs.checked ? "x" : " "}] ${wordsOf(item.firstChild)}`).join("\n");
    if (node.type.name === "youtube") text = String(node.attrs.src ?? "");
    const mark = (n: PMNode) => {
      if (n.type.name === DOC_CHART) text += `${text ? "\n" : ""}${chartText(n, ++charts)}`;
      if (n.type.name !== "image") return;
      pictures++;
      const alt = typeof n.attrs.alt === "string" && n.attrs.alt ? `, described as "${n.attrs.alt}"` : "";
      const look = `${n.attrs.width ? `, width ${n.attrs.width}%` : ""}${n.attrs.align ? `, placed ${n.attrs.align}` : ""}`;
      text += `${text ? " " : ""}{picture ${pictures}${alt}${look}${pictures > MAX_PICTURES ? ", not attached" : ""}}`;
    };
    const before = { pictures, charts };
    mark(node);
    node.descendants(mark);
    text += suggested(node);
    const chart = node.type.name === DOC_CHART ? readDocChart(node.attrs.chart) : null;
    out.push({ ...(chart ? { said: docChartTitle(chart) || chartWords(chart.kind) } : {}), n: index + 1, from: offset, to: offset + node.nodeSize, label: label(node), text, pictures: pictures - before.pictures, charts: charts - before.charts });
  });
  return out;
}

const line = (b: Block, limit = Infinity) =>
  `[${b.n}] (${b.label}) ${b.text.length > limit ? `${b.text.slice(0, limit)}… (shortened, ${b.text.length} characters)` : b.text}`;

/** The document as numbered blocks for the model. */
function numbered(blocks: Block[]): string {
  if (!blocks.length || (blocks.length === 1 && !blocks[0]!.text)) return "(The document is empty.)";
  const out: string[] = [];
  let size = 0;
  for (const b of blocks) {
    const text = line(b, BLOCK_PREVIEW);
    if (size + text.length > CONTEXT_LIMIT) {
      out.push(`(Cut short here: the document has ${blocks.length} blocks. Call read_document to see blocks ${b.n} onwards.)`);
      break;
    }
    out.push(text);
    size += text.length + 1;
  }
  return out.join("\n");
}

const quote = (s: string, n = 48) => {
  const flat = s.replace(/\s+/g, " ").trim();
  return `"${flat.length > n ? `${flat.slice(0, n)}…` : flat}"`;
};

/** What the assistant saw when the run started; proposed edits are positioned against it. */
interface Base {
  doc: PMNode;
  blocks: Block[];
  selection: { from: number; to: number };
}

const hexColor = (value: unknown, what: string): string =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim().toLowerCase() : fail(`${what} must be a hex colour such as #b3261e, or "none".`);

/** Quotation marks, dashes and spaces as they are typed, one for one, so a place in the text stays the same place. */
const typed = (s: string) => s.replace(/[\u2018\u2019\u201b]/g, "'").replace(/[\u201c\u201d\u201f]/g, '"').replace(/[\u2010-\u2015]/g, "-").replace(/[\u00a0\u2009\u202f]/g, " ");
const lowered = (s: string) => {
  const low = typed(s).toLowerCase();
  return low.length === s.length ? low : typed(s);
};

/**
 * Every place an exact piece of text occurs, within single paragraphs. `a.block` keeps it to one block and
 * `a.occurrence` to one of the places. Written with other quotation marks, it is still found; with `loose`, also with
 * other capitals.
 */
function findText(base: Base, find: string, a: Record<string, unknown>, verb: string, loose = false): { from: number; to: number }[] {
  const within = a.block === undefined || a.block === null || Number(a.block) === 0 ? null : blockAt(base, a.block);
  let hits: { from: number; to: number }[] = [];
  for (const as of [(s: string) => s, typed, ...(loose ? [lowered] : [])]) {
    const wanted = as(find);
    base.doc.nodesBetween(within?.from ?? 0, within?.to ?? base.doc.content.size, (node, pos) => {
      if (!node.isTextblock) return true;
      const text = as(node.textBetween(0, node.content.size, undefined, leaf));
      for (let i = text.indexOf(wanted); i >= 0; i = text.indexOf(wanted, i + wanted.length)) hits.push({ from: pos + 1 + i, to: pos + 1 + i + wanted.length });
      return false;
    });
    if (hits.length) break;
  }
  const where = within ? ` in block ${within.n}` : "";
  if (!hits.length) fail(`The text ${quote(find)} was not found${where}. It must match exactly and sit inside one paragraph.`);
  if (a.occurrence !== undefined && a.occurrence !== null) {
    const n = Number(a.occurrence);
    if (!Number.isInteger(n) || n < 1 || n > hits.length) fail(`occurrence must be from 1 to ${hits.length}: that is how often ${quote(find)} occurs${where}.`);
    hits = [hits[n - 1]!];
  }
  if (hits.length > 1 && a.all !== true) {
    fail(`The text ${quote(find)} occurs ${hits.length} times${where}. ${verb === "use" ? "Say" : `Pass all: true to ${verb} every one, or say`} which one is meant with block (its block number) or occurrence (1 for the first).`);
  }
  return hits;
}

/** The text of whole blocks, paragraph by paragraph. */
function textIn(base: Base, from: number, to: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  base.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    const a = Math.max(from, pos + 1);
    const b = Math.min(to, pos + 1 + node.content.size);
    if (b > a) out.push({ from: a, to: b });
    return false;
  });
  return out;
}

/** What the assistant's tools for a document work with: an editor that is open, or a copy that nobody looks at. */
export interface DocAgentHost {
  fileId: string;
  doc: Y.Doc;
  title: () => string;
  /** The text as it is now, and what is marked in it. */
  state: () => EditorState;
  /** Makes a change to it. */
  dispatch: (tr: Transaction) => void;
  readHtml: HtmlReader;
  page: PageSetupAccess;
  drawings: DrawingStore;
  numbers?: ReadNumbers;
}

/** The tools, with the text before and after for a preview. */
export interface DocTools extends AgentTools {
  preview: (calls: AIToolCall[]) => { text: string; before: PMNode; after: PMNode };
}

/** The header, footer and page numbering, which live beside the text. */
export interface PageSetupAccess {
  get: () => PageSetup;
  set: (patch: Partial<PageSetup>) => void;
}

interface Step {
  summary: string;
  /** A change outside the text, made when the edits are applied. */
  effect?: () => void;
  /** Applies the edit to a transaction that started from the base document. */
  run: (tr: Transaction) => void;
}

function blockAt(base: Base, value: unknown, what = "block"): Block {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > base.blocks.length) {
    fail(
      value === undefined || value === null
        ? `${what} is missing. Give a block number from 1 to ${base.blocks.length}.`
        : `${what} was ${JSON.stringify(value)}, but it must be a block number from 1 to ${base.blocks.length}.`,
    );
  }
  return base.blocks[n - 1]!;
}

function blockRun(base: Base, first: unknown, last: unknown): [Block, Block] {
  const a = blockAt(base, first, "first_block");
  const b = last === undefined || last === null ? a : blockAt(base, last, "last_block");
  if (b.n < a.n) fail("last_block is before first_block.");
  return [a, b];
}

const HTML_TAG = /<\/?(?:table|thead|tbody|tr|td|th|div|span|img|p|br|hr|h[1-6]|ul|ol|li|a|b|i|u|strong|em|font|center|style|script|iframe|html|body|section|figure)\b[^>]*>/i;
const PICTURE_MARKER = /\{picture \d+/i;
const CHART_MARKER = /\{chart \d+/i;

/** Text the model wants to write into the document: Markdown only, and no stand-ins for pictures. */
function checkContent(text: string): void {
  // Longer or deeper than anyone writes in one go, it would hold up everything else while it is read.
  if (text.length > MAX_CONTENT || (text.match(/^\s*\|/gm)?.length ?? 0) > MAX_TABLE_LINES) fail(`That is too much for one step. Add it in parts of at most ${MAX_CONTENT} characters and ${MAX_TABLE_LINES} table rows.`);
  if (/^(?:[ \t]*>){40}/m.test(text)) fail("The quotes are nested too deeply.");
  if (PICTURE_MARKER.test(text)) {
    fail("{picture N} is only a label in the outline, not something that can be written into the document. To resize, place or move a picture use set_picture with its number.");
  }
  if (CHART_MARKER.test(text)) fail("{chart N} is only a label in the outline, not something that can be written into the document. Add a chart with add_chart and change one with change_chart.");
  if (HTML_TAG.test(text)) {
    fail("Raw HTML is not accepted: it would appear in the document as code. Write Markdown. To resize a picture or put it beside the text use set_picture. If the request needs something else Markdown cannot express, call cannot_do.");
  }
}

function markdown(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) fail("markdown is empty.");
  checkContent(value as string);
  return value as string;
}

/** Reads HTML as a page does. The server brings a reader of its own. */
export type HtmlReader = (html: string) => { body: unknown };

/** HTML as content for a document with these rules. */
export function contentOf(schema: Schema, html: string, readHtml: HtmlReader): Fragment {
  return DOMParser.fromSchema(schema).parseSlice(withoutBreaks(readHtml(`<!doctype html><html><body>${html}</body></html>`).body as HtmlNode) as never).content;
}

/** The font, size and colour of the text just before a position (or, at the very start, just after it). */
function styleNear(doc: PMNode, pos: number): Mark | null {
  const textStyle = doc.type.schema.marks.textStyle;
  if (!textStyle) return null;
  const at = Math.max(0, Math.min(pos, doc.content.size));
  let seen = false;
  let found: Mark | null = null;
  doc.nodesBetween(Math.max(0, at - 4000), at, (node) => {
    if (!node.isText) return;
    seen = true;
    found = node.marks.find((m) => m.type === textStyle) ?? null;
  });
  if (!seen) {
    doc.nodesBetween(at, Math.min(doc.content.size, at + 4000), (node) => {
      if (!node.isText || seen) return;
      seen = true;
      found = node.marks.find((m) => m.type === textStyle) ?? null;
    });
  }
  const mark = found as Mark | null;
  return mark && Object.values(mark.attrs).some((v) => v !== null && v !== undefined && v !== "") ? mark : null;
}

/**
 * Runs an edit that adds content between `from` and `to`, then gives the new text the font, size and colour of the
 * text at `source`, so it looks like what surrounds it. Text that brings its own style keeps it; headings keep
 * their own size, and code keeps its own font.
 */
export function matchingStyle(tr: Transaction, from: number, to: number, source: number, edit: () => void): void {
  const mark = styleNear(tr.doc, source);
  const first = tr.steps.length;
  edit();
  if (!mark) return;
  const map = tr.mapping.slice(first);
  const start = map.map(from, -1);
  const end = map.map(to, 1);
  const todo: { from: number; to: number; heading: boolean }[] = [];
  tr.doc.nodesBetween(start, end, (node, pos, parent) => {
    if (!node.isText || node.marks.some((m) => m.type === mark.type || m.type.name === "code") || parent?.type.name === "codeBlock") return;
    todo.push({ from: Math.max(pos, start), to: Math.min(pos + node.nodeSize, end), heading: parent?.type.name === "heading" });
  });
  const filled = (attrs: Record<string, unknown>) => Object.values(attrs).some((v) => v !== null && v !== undefined && v !== "");
  for (const t of todo) {
    const attrs = t.heading ? { ...mark.attrs, fontSize: null } : mark.attrs;
    if (filled(attrs)) tr.addMark(t.from, t.to, mark.type.create(attrs));
  }
}

/** Puts content in place of a range, styled like the text around it. Used when an AI answer is inserted by hand. */
export function insertMatching(tr: Transaction, from: number, to: number, content: Fragment): void {
  matchingStyle(tr, from, to, to, () => void tr.replaceRange(from, to, new Slice(content, 0, 0)));
}

const blockName = (a: Block, b: Block) => (a.n === b.n ? `block ${a.n}` : `blocks ${a.n}-${b.n}`);

/** The spot between blocks that the position and block arguments name. */
function placeFor(base: Base, a: Record<string, unknown>): { at: number; where: string } {
  let position = String(a.position ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  const folded = /^(before|after)(?:_block)?[_:]*(\d+)$/.exec(position);
  if (folded) {
    position = `${folded[1]}_block`;
    a.block ??= Number(folded[2]);
  } else if (position === "before" || position === "after") position = `${position}_block`;
  if (position === "start") return { at: 0, where: "at the start" };
  if (position === "end") return { at: base.doc.content.size, where: "at the end" };
  if (position === "before_block" || position === "after_block") {
    // Models often name this argument differently or fold the number into the position.
    const given = a.block ?? a.block_number ?? a.block_index ?? a.after_block ?? a.before_block ?? a.index ?? a.number;
    if (given === undefined || given === null) {
      fail(`block is missing. You sent ${JSON.stringify({ ...a, svg: undefined }).slice(0, 200)}. Add "block": a number from 1 to ${base.blocks.length}.`);
    }
    const b = blockAt(base, given);
    return { at: position === "before_block" ? b.from : b.to, where: `${position === "before_block" ? "before" : "after"} block ${b.n} (${quote(b.said ?? b.text, 28)})` };
  }
  return fail('position must be "start", "end", "before_block", "after_block" or "cursor".');
}

/** As `placeFor`, for something that goes between blocks at the cursor as well. */
function spotFor(base: Base, a: Record<string, unknown>): { at: number; where: string } {
  if (String(a.position ?? "").trim().toLowerCase() !== "cursor") return placeFor(base, a);
  // After the block the cursor is in, or in place of an empty line's spot.
  const b = base.blocks.find((x) => base.selection.to >= x.from && base.selection.to <= x.to);
  return { at: !b ? base.doc.content.size : b.text ? b.to : b.from, where: "at the cursor" };
}

/** The size and place that a call gives to a picture or a chart, and both in words. */
function placedArgs(a: Record<string, unknown>): { attrs: { width?: number; align?: string | null }; parts: string[] } {
  const attrs: { width?: number; align?: string | null } = {};
  const parts: string[] = [];
  if (a.width_percent !== undefined && a.width_percent !== null) {
    const w = Math.round(Number(a.width_percent));
    if (!Number.isFinite(w) || w < 5 || w > 100) fail("width_percent must be a number from 5 to 100.");
    attrs.width = w;
    parts.push(`${w}% of the page width`);
  }
  if (a.placement !== undefined && a.placement !== null) {
    const p = String(a.placement).toLowerCase().replace("centre", "center");
    if (!["left", "right", "center", "default"].includes(p)) fail("placement must be left, right, center or default.");
    attrs.align = p === "default" ? null : p;
    parts.push(p === "default" ? "default placement" : p === "center" ? "centred" : `on the ${p} with text beside it`);
  }
  return { attrs, parts };
}

/* ------------------------------- Charts ------------------------------- */

/** The texts of a table's cells, row by row; a merged cell is said in each place it covers. */
export function tableTexts(table: PMNode): string[][] {
  const map = TableMap.get(table);
  return Array.from({ length: map.height }, (_, r) => Array.from({ length: map.width }, (_, c) => {
    const cell = table.nodeAt(map.map[r * map.width + c]!)!;
    return cell.textBetween(0, cell.content.size, " ", (n) => (n.type.name === "hardBreak" ? " " : "")).trim();
  }));
}
/** The numbers a call gives or points at; null when it says nothing of them. */
function chartNumbersArg(base: Base, a: Record<string, unknown>): GivenNumbers | null {
  const taken = takenNumbers(a);
  if (taken) return taken;
  if (a.table != null) {
    const { block } = tableOf(base, a.table);
    const rows = tableTexts(base.doc.nodeAt(block.from)!);
    try {
      return { data: chartOfRows(rows), from: `the table in block ${block.n}` };
    } catch (err) {
      fail(`The table in block ${block.n} cannot be drawn as a chart. ${(err as Error).message}`);
    }
  }
  if (a.rows == null) return null;
  return { data: chartOfRows(cellRows(a.rows, "rows")), from: "" };
}
function chartAt(base: Base, value: unknown): { n: number; at: number; node: PMNode; chart: DocChart } {
  const spots = chartPositions(base.doc);
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > spots.length) fail(spots.length ? `chart must be a number from 1 to ${spots.length}. You sent ${JSON.stringify(value)}.` : "The document has no charts. Add one with add_chart.");
  const at = spots[n - 1]!;
  const node = base.doc.nodeAt(at)!;
  return { n, at, node, chart: readDocChart(node.attrs.chart) ?? fail(`Chart ${n} is empty. Delete its block and add a new one.`) };
}
/** A main colour; null for the usual one. */
const chartColor = (value: unknown): string | null => (/^(?:default|theme|none)$/i.test(String(value).trim()) ? null : hexColor(value, "color"));
/** How tall a chart is; null for the usual height. */
function heightArg(value: unknown): string | null {
  const said = String(value).trim().toLowerCase();
  if (!isChartHeight(said)) fail("height must be low, normal or tall.");
  return said === "normal" ? null : said;
}
const withColor = ({ color: _, ...chart }: DocChart, color: string | null): DocChart => (color ? { ...chart, color } : chart);

/** A table by its block number, and where its cells are: a place inside each one, which is followed through other changes. */
function tableOf(base: Base, value: unknown) {
  const block = blockAt(base, value);
  const table = base.doc.nodeAt(block.from);
  if (!table || table.type.name !== "table") return fail(`Block ${block.n} is a ${block.label}, not a table.`);
  const map = TableMap.get(table);
  return { block, map, inCell: (row: number, col: number) => block.from + 2 + map.map[row * map.width + col]! };
}
function wholeIn(value: unknown, name: string, max: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= max ? n : fail(`${name} must be a whole number from 1 to ${max}.`);
}

function plan(base: Base, call: AIToolCall, { page, readHtml }: Pick<DocAgentHost, "page" | "readHtml">, source: DrawingSource = unsaved): Step {
  const a = call.arguments;
  const read = (html: string) => contentOf(base.doc.type.schema, html, readHtml);
  switch (call.name) {
    case "add_drawing": {
      const drawing = cleanDrawing(a.svg);
      const alt = drawingWords(a.description);
      const { attrs: look } = placedArgs(a);
      if (a.replace !== undefined && a.replace !== null && Number(a.replace) !== 0) {
        const n = Number(a.replace);
        const at = picturePositions(base.doc)[n - 1];
        if (at === undefined) fail(`replace must be the number of a picture in the document. You sent ${JSON.stringify(a.replace)}.`);
        return {
          summary: `Redraw picture ${n} as ${quote(alt, 60)}`,
          run: (tr) => {
            const spot = tr.mapping.mapResult(at!, 1);
            const node = tr.doc.nodeAt(spot.pos);
            if (spot.deleted || node?.type.name !== "image") fail(`Picture ${n} is removed by another proposed edit.`);
            tr.setNodeMarkup(spot.pos, undefined, { ...node!.attrs, src: source(drawing), alt, ...look });
          },
        };
      }
      const { at, where } = spotFor(base, a);
      return {
        summary: `Draw ${quote(alt, 60)} ${where}`,
        run: (tr) => {
          const type = tr.doc.type.schema.nodes.image ?? fail("This document cannot hold pictures.");
          // Text flows beside a picture that comes before it, so one at an edge goes ahead of text added at the same spot.
          const ahead = at === 0 || look.align === "left" || look.align === "right";
          tr.insert(tr.mapping.map(at, ahead ? -1 : 1), type.create({ src: source(drawing), alt, width: 40, align: "center", ...look }));
        },
      };
    }
    case "add_chart": {
      const given = chartNumbersArg(base, a) ?? fail("Give the numbers: file with sheet and range for a spreadsheet, table for a table of this document, or rows with figures the user gave.");
      const type = readKind(a.type);
      checkKind(given.data, type);
      const look = withLook({}, readLook(a, given.data.categories));
      const title = a.title == null ? "" : readTitle(a.title);
      const color = a.color == null ? null : chartColor(a.color);
      const height = a.height == null ? null : heightArg(a.height);
      const { attrs, parts } = placedArgs(a);
      // A chart of a table goes below it when nothing else is said.
      const { at, where } = a.position == null && a.block == null && a.table != null && !a.numbers ? placeFor(base, { position: "after_block", block: a.table }) : spotFor(base, a);
      const chart = withColor({ kind: type, title, ...look, data: given.data, ...(given.source ? { source: given.source } : {}) }, color);
      return {
        summary: `Add a ${chartWords(type)}${title ? ` titled ${saidTitle(title, given.data, type, look)}` : ""}${ofWhat(given)} ${where}${[...lookWords(look), ...(color ? [`color ${color}`] : []), ...parts].map((w) => `, ${w}`).join("")}`,
        run: (tr) => {
          const node = tr.doc.type.schema.nodes[DOC_CHART] ?? fail("This document cannot hold charts.");
          tr.insert(tr.mapping.map(at, at === 0 || attrs.align === "left" || attrs.align === "right" ? -1 : 1), node.create({ chart: writeDocChart(chart), height, ...attrs }));
        },
      };
    }
    case "change_chart": {
      const { n, at, chart: was } = chartAt(base, a.chart);
      const given = chartNumbersArg(base, a);
      const type = a.type == null ? undefined : readKind(a.type);
      const data = given?.data ?? was.data;
      if (type || given) checkKind(data, type ?? was.kind);
      const look = readLook(a, data.categories);
      const title = a.title == null ? undefined : readTitle(a.title);
      const color = a.color == null ? undefined : chartColor(a.color);
      const height = a.height == null ? undefined : heightArg(a.height);
      const { attrs, parts: places } = placedArgs(a);
      const parts = [
        type && type !== was.kind && `make it a ${chartWords(type)}`,
        title !== undefined && (title ? `title it ${saidTitle(title, data, type ?? was.kind, withLook(lookOfChart(was), look))}` : "remove its title"),
        given && (a.renew === true ? `take the numbers of now from ${given.from}` : given.from ? `show ${given.from}` : `show ${given.data.categories.length} other rows`),
        ...lookWords(look),
        color !== undefined && (color ? `color ${color}` : "the usual color"),
        height !== undefined && `${height ?? "normal"} height`,
        ...places,
      ].filter((p): p is string => !!p);
      if (!parts.length) fail("Nothing to change: give type, title, highlight, average, target, labels, sorted, show, color, height, width_percent, placement, or new numbers. To move it, use move_blocks.");
      return {
        summary: `Chart ${n}: ${parts.join(", ")}`,
        run: (tr) => {
          const spot = tr.mapping.mapResult(at, 1);
          const node = tr.doc.nodeAt(spot.pos);
          const now = node?.type.name === DOC_CHART && !spot.deleted ? readDocChart(node.attrs.chart) : null;
          if (!node || !now) return fail(`Chart ${n} is removed by another proposed edit.`);
          const { source, ...rest } = withLook({ ...now, ...(type ? { kind: type } : {}), ...(title === undefined ? {} : { title }), ...(given ? { data } : {}) }, look);
          const from = given ? given.source : source;
          const next: DocChart = { ...rest, ...(from ? { source: from } : {}) };
          tr.setNodeMarkup(spot.pos, undefined, { ...node.attrs, chart: writeDocChart(color === undefined ? next : withColor(next, color)), ...(height === undefined ? {} : { height }), ...attrs });
        },
      };
    }
    case "insert_content": {
      const md = markdown(a.markdown);
      if (String(a.position ?? "").trim().toLowerCase() === "cursor") {
        const at = base.selection.to;
        return {
          summary: `Insert at the cursor: ${quote(md)}`,
          run: (tr) => {
            const pos = tr.mapping.map(at, 1);
            insertMatching(tr, pos, pos, read(unwrapSingleParagraph(markdownToHtml(md))));
          },
        };
      }
      const { at, where } = placeFor(base, a);
      return {
        summary: `Insert ${where}: ${quote(md)}`,
        run: (tr) => {
          const pos = tr.mapping.map(at, 1);
          matchingStyle(tr, pos, pos, pos, () => void tr.insert(pos, read(markdownToHtml(md))));
        },
      };
    }
    case "replace_blocks": {
      const [first, last] = blockRun(base, a.first_block, a.last_block);
      const md = markdown(a.markdown);
      const withPicture = base.blocks.slice(first.n - 1, last.n).find((b) => b.pictures > 0 || b.charts > 0);
      if (withPicture) {
        const what = withPicture.pictures ? "picture" : "chart";
        fail(`Block ${withPicture.n} holds a ${what}, and replacing the block would delete it. Leave that block alone and use insert_content before or after it, or replace_text for its text.${what === "chart" ? " The chart itself changes with change_chart." : ""} If the user asked to remove the ${what}, use delete_blocks.`);
      }
      return {
        summary: `Replace ${blockName(first, last)} (${quote(first.said ?? first.text, 28)}) with ${quote(md)}`,
        run: (tr) => {
          const from = tr.mapping.map(first.from, 1);
          const to = tr.mapping.map(last.to, -1);
          // The replaced blocks' own style is the one to keep.
          matchingStyle(tr, from, to, to, () => void tr.replaceWith(from, to, read(markdownToHtml(md))));
        },
      };
    }
    case "set_picture": {
      const spots = picturePositions(base.doc);
      const n = Number(a.picture);
      if (!Number.isInteger(n) || n < 1 || n > spots.length) {
        fail(spots.length ? `picture must be a number from 1 to ${spots.length}. You sent ${JSON.stringify(a.picture)}.` : "The document has no pictures.");
      }
      const at = spots[n - 1]!;
      const { attrs: look, parts } = placedArgs(a);
      const attrs: Record<string, unknown> = look;
      if (typeof a.description === "string" && a.description.trim()) {
        attrs.alt = a.description.trim().slice(0, 300);
        parts.push("new description");
      }
      let target: Block | null = null;
      if (a.move_before_block !== undefined && a.move_before_block !== null) {
        target = blockAt(base, a.move_before_block, "move_before_block");
        if (base.doc.resolve(at).depth !== 0) fail("This picture sits inside a table or list and cannot be moved from there.");
        if (target.from === at) target = null;
        else parts.push(`moved before block ${target.n}`);
      }
      if (!parts.length) fail("Nothing to change: give width_percent, placement, move_before_block or description.");
      return {
        summary: `Picture ${n}: ${parts.join(", ")}`,
        run: (tr) => {
          const spot = tr.mapping.mapResult(at, 1);
          const node = tr.doc.nodeAt(spot.pos);
          if (spot.deleted || node?.type.name !== "image") fail(`Picture ${n} is removed by another proposed edit.`);
          tr.setNodeMarkup(spot.pos, undefined, { ...node!.attrs, ...attrs });
          if (!target) return;
          const moved = tr.doc.nodeAt(spot.pos)!;
          const to = tr.mapping.map(target.from, -1);
          tr.delete(spot.pos, spot.pos + moved.nodeSize);
          tr.insert(tr.steps[tr.steps.length - 1]!.getMap().map(to, -1), moved);
        },
      };
    }
    case "delete_blocks": {
      const [first, last] = blockRun(base, a.first_block, a.last_block);
      return {
        summary: `Delete ${blockName(first, last)} (${quote(first.said ?? first.text, 40)})`,
        run: (tr) => {
          const from = tr.mapping.map(first.from, 1);
          const to = tr.mapping.map(last.to, -1);
          // A document needs at least one block; emptying it leaves a blank paragraph.
          if (to > from) tr.delete(from, to);
        },
      };
    }
    case "insert_text": {
      const anchor = typeof a.anchor === "string" && a.anchor ? a.anchor : fail("anchor is empty.");
      const text = typeof a.text === "string" && a.text.trim() ? a.text.trim() : fail("text is empty.");
      checkContent(text);
      const before = String(a.where ?? "after").toLowerCase() === "before";
      const [hit] = findText(base, anchor, { ...a, all: false }, "use", true);
      const at = before ? hit!.from : hit!.to;
      return {
        summary: `Insert ${quote(text)} ${before ? "before" : "after"} ${quote(anchor, 32)}`,
        run: (tr) => {
          const pos = tr.mapping.map(at, before ? -1 : 1);
          // One space separates the new words from what is already there.
          const prev = tr.doc.textBetween(Math.max(0, pos - 1), pos, "\n", " ");
          const next = tr.doc.textBetween(pos, Math.min(tr.doc.content.size, pos + 1), "\n", " ");
          const lead = prev && !/\s/.test(prev) ? " " : "";
          const trail = next && !/[\s.,;:!?)]/.test(next) ? " " : "";
          tr.insertText(`${lead}${text}${trail}`, pos);
        },
      };
    }
    case "format_text": {
      const find = typeof a.find === "string" ? a.find : "";
      let what = quote(find);
      let hits: { from: number; to: number }[];
      if (find) hits = findText(base, find, a, "format", true);
      else if (a.selection === true) {
        const { from, to } = base.selection;
        if (from === to) fail("Nothing is selected. Give the text in find, or a block number in block.");
        hits = textIn(base, from, to);
        what = "the selected text";
      } else if (a.block !== undefined && a.block !== null) {
        const [first, last] = blockRun(base, a.block, a.last_block);
        hits = textIn(base, first.from, last.to);
        what = `all text of ${blockName(first, last)} (${quote(first.said ?? first.text, 28)})`;
      } else return fail("Say which text: its exact words in find, whole blocks with block and last_block, or selection: true for what the user has selected.");
      if (!hits.length) fail("There is no text there to format.");
      const schema = base.doc.type.schema;
      const toggles: { mark: string; on: boolean }[] = [];
      const parts: string[] = [];
      for (const [arg, mark, word] of [
        ["bold", "bold", "bold"],
        ["italic", "italic", "italic"],
        ["underline", "underline", "underlined"],
        ["strikethrough", "strike", "struck through"],
        ["superscript", "superscript", "superscript"],
        ["subscript", "subscript", "subscript"],
        ["code", "code", "inline code"],
      ] as const) {
        if (typeof a[arg] !== "boolean") continue;
        if (!schema.marks[mark]) fail(`${arg} is not available in this document.`);
        toggles.push({ mark, on: a[arg] as boolean });
        parts.push(a[arg] ? word : `not ${word}`);
      }
      const style: Record<string, string | null> = {};
      if (a.color !== undefined && a.color !== null) {
        style.color = String(a.color).toLowerCase() === "none" ? null : hexColor(a.color, "color");
        parts.push(style.color ? `colour ${style.color}` : "no colour");
      }
      if (a.font_size !== undefined && a.font_size !== null) {
        const pt = Number(a.font_size);
        if (!Number.isFinite(pt) || pt < 6 || pt > 96) fail("font_size must be a number of points from 6 to 96.");
        style.fontSize = `${Math.round(pt * 2) / 2}pt`;
        parts.push(`${Math.round(pt * 2) / 2} pt`);
      }
      if (a.font !== undefined && a.font !== null) {
        const wanted = String(a.font).trim().toLowerCase();
        if (wanted === "default" || wanted === "none") style.fontFamily = null;
        else style.fontFamily = (DOC_FONTS.find((f) => f.name.toLowerCase() === wanted) ?? fail(`font must be one of: ${DOC_FONTS.map((f) => f.name).join(", ")}, or "default".`)).family;
        parts.push(style.fontFamily ? `font ${String(a.font).trim()}` : "default font");
      }
      let highlight: string | null | undefined;
      if (a.highlight !== undefined && a.highlight !== null) {
        highlight = String(a.highlight).toLowerCase() === "none" ? null : hexColor(a.highlight, "highlight");
        parts.push(highlight ? `highlight ${highlight}` : "no highlight");
      }
      if (a.superscript === true && a.subscript === true) fail("Text cannot be superscript and subscript at once.");
      // Raising text lowers it no more, and the other way round, as the toolbar does.
      if (a.superscript === true && schema.marks.subscript && typeof a.subscript !== "boolean") toggles.push({ mark: "subscript", on: false });
      if (a.subscript === true && schema.marks.superscript && typeof a.superscript !== "boolean") toggles.push({ mark: "superscript", on: false });
      let link: string | null | undefined;
      if (a.link !== undefined && a.link !== null) {
        link = String(a.link).trim().toLowerCase() === "none" ? null : (asLink(String(a.link)) ?? fail("link must be a web address such as https://example.com, an email address, or none."));
        parts.push(link ? `link to ${quote(link)}` : "no link");
      }
      if (a.clear === true) parts.unshift("clear the formatting");
      if (!parts.length) fail("Nothing to change: pass at least one of bold, italic, underline, strikethrough, superscript, subscript, code, color, highlight, font_size, font, link, clear.");
      return {
        summary: `Format ${what}: ${parts.join(", ")}${find && hits.length > 1 ? ` (${hits.length} places)` : ""}`,
        run: (tr) => {
          for (const hit of hits) {
            const from = tr.mapping.map(hit.from, 1);
            const to = tr.mapping.map(hit.to, -1);
            if (to <= from) continue;
            if (a.clear === true) for (const name of ["bold", "italic", "underline", "strike", "code", "textStyle", "highlight", "superscript", "subscript"]) if (schema.marks[name]) tr.removeMark(from, to, schema.marks[name]);
            if (link !== undefined && schema.marks.link) {
              tr.removeMark(from, to, schema.marks.link);
              if (link) tr.addMark(from, to, schema.marks.link.create({ href: link }));
            }
            for (const t of toggles) {
              const type = schema.marks[t.mark]!;
              if (t.on) tr.addMark(from, to, type.create());
              else tr.removeMark(from, to, type);
            }
            if (highlight !== undefined && schema.marks.highlight) {
              if (highlight) tr.addMark(from, to, schema.marks.highlight.create({ color: highlight }));
              else tr.removeMark(from, to, schema.marks.highlight);
            }
            const textStyle = schema.marks.textStyle;
            if (Object.keys(style).length && textStyle) {
              // Colour, size and font share one mark, so each stretch of text keeps what it already had.
              const spans: { from: number; to: number; attrs: Record<string, unknown> }[] = [];
              tr.doc.nodesBetween(from, to, (node, pos) => {
                if (!node.isText) return;
                const had = node.marks.find((m) => m.type === textStyle)?.attrs ?? {};
                spans.push({ from: Math.max(from, pos), to: Math.min(to, pos + node.nodeSize), attrs: { ...had, ...style } });
              });
              for (const s of spans) tr.addMark(s.from, s.to, textStyle.create(s.attrs));
            }
          }
        },
      };
    }
    case "format_blocks": {
      const [first, last] = blockRun(base, a.first_block, a.last_block);
      const align = a.align === undefined || a.align === null ? null : String(a.align).toLowerCase();
      if (align && !["left", "center", "right", "justify"].includes(align)) fail("align must be left, center, right or justify.");
      const styleName = a.style === undefined || a.style === null ? null : String(a.style).toLowerCase().replace(/[\s_-]/g, "");
      const STYLES: Record<string, [BlockStyle, string]> = {
        normal: ["normal", "normal text"], heading1: [1, "heading 1"], heading2: [2, "heading 2"], heading3: [3, "heading 3"], heading4: [4, "heading 4"],
        bulletlist: ["bulletList", "bullet list"], numberedlist: ["orderedList", "numbered list"], checklist: ["taskList", "checklist"], quote: ["blockquote", "quote"], codeblock: ["codeBlock", "code block"],
      };
      const style = styleName ? (STYLES[styleName] ?? fail("style must be normal, heading1, heading2, heading3, heading4, bullet_list, numbered_list, checklist, quote or code_block.")) : null;
      const spacingName = a.line_spacing === undefined || a.line_spacing === null ? null : String(a.line_spacing).toLowerCase().trim();
      const spacing = spacingName ? LINE_SPACINGS.find((l) => l.id === spacingName || (spacingName === "1" && l.id === "single") || (spacingName === "2" && l.id === "double")) : null;
      if (spacingName && !spacing) fail("line_spacing must be single, 1.15, 1.5, double or default.");
      const indent = a.indent === undefined || a.indent === null ? null : Number(a.indent);
      if (indent !== null && (!Number.isInteger(indent) || indent < 0 || indent > MAX_INDENT)) fail(`indent must be a whole number from 0 to ${MAX_INDENT}.`);
      if (!align && !styleName && !spacing && indent === null) fail("Nothing to change: pass align, style, line_spacing or indent.");
      const run = base.blocks.slice(first.n - 1, last.n);
      const kindOf = (b: Block) => base.doc.nodeAt(b.from)!;
      const odd = style && style[0] !== "blockquote" ? run.find((b) => notText(kindOf(b))) : undefined;
      if (odd) fail(`Block ${odd.n} is a ${odd.label}, which cannot become ${style![1]}. Leave it out.`);
      // Alignment and line spacing reach the paragraphs inside lists, quotes and tables too; an indent does not.
      const listed = style && !["normal", 1, 2, 3, 4].includes(style[0]);
      const wrong = indent !== null && !style ? run.find((b) => !["paragraph", "heading"].includes(kindOf(b).type.name)) : undefined;
      if (wrong || (indent !== null && listed)) fail(`${wrong ? `Block ${wrong.n} is a ${wrong.label}` : `A ${style![1]} has no indent`}; indent works on paragraphs and headings only.`);
      const parts = [
        style ? style[1] : "",
        align ? `aligned ${align}` : "",
        spacing ? `${spacing.name.toLowerCase()} line spacing` : "",
        indent === null ? "" : indent ? `indented ${indent / 2} in` : "no indent",
      ].filter(Boolean);
      return {
        summary: `Format ${blockName(first, last)} (${quote(first.said ?? first.text, 28)}): ${parts.join(", ")}`,
        run: (tr) => {
          const from = tr.mapping.map(first.from, 1);
          let to = tr.mapping.map(last.to, -1);
          if (to <= from) return;
          if (style) {
            const nodes = [...tr.doc.slice(from, to).content.content];
            const made = restyled(nodes, style[0]);
            // A paragraph that stays one keeps its place, for what others write in it meanwhile.
            if (made.length === nodes.length && nodes.every((n) => ["paragraph", "heading"].includes(n.type.name)) && made.every((n) => n.isTextblock && n.type.name !== "codeBlock")) {
              let at = from;
              made.forEach((node, i) => {
                tr.setNodeMarkup(at, node.type, { ...nodes[i]!.attrs, ...(node.attrs.level ? { level: node.attrs.level } : {}) });
                at += node.nodeSize;
              });
            } else tr.replaceWith(from, to, made);
            to = from + made.reduce((sum, n) => sum + n.nodeSize, 0);
          }
          if (!align && !spacing && indent === null) return;
          tr.doc.nodesBetween(from, to, (node, pos) => {
            if (!["paragraph", "heading"].includes(node.type.name)) return;
            tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              ...(align ? { textAlign: align === "left" ? null : align } : {}),
              ...(spacing ? { lineHeight: spacing.value } : {}),
              ...(indent !== null ? { indent } : {}),
            });
          });
        },
      };
    }
    case "move_blocks": {
      const [first, last] = blockRun(base, a.first_block, a.last_block);
      const { at, where } = placeFor(base, a);
      const copy = a.copy === true;
      if (!copy && at >= first.from && at <= last.to) fail(at > first.from && at < last.to ? "The place to move to is inside the blocks that move." : "The blocks are already there.");
      return {
        summary: `${copy ? "Copy" : "Move"} ${blockName(first, last)} (${quote(first.said ?? first.text, 28)}) ${where.replace(/^at/, "to")}`,
        run: (tr) => {
          const from = tr.mapping.map(first.from, 1);
          const to = tr.mapping.map(last.to, -1);
          if (to <= from) return;
          const { content } = tr.doc.slice(from, to);
          const steps = tr.steps.length;
          const target = tr.mapping.map(at, at === last.to ? 1 : -1);
          tr.insert(target, content);
          if (copy) return;
          const map = tr.mapping.slice(steps);
          tr.delete(map.map(from, 1), map.map(to, -1));
        },
      };
    }
    case "check_items": {
      const block = blockAt(base, a.block);
      const list = base.doc.nodeAt(block.from)!;
      if (list.type.name !== "taskList") fail(`Block ${block.n} is a ${block.label}, not a checklist. Make one of it with format_blocks, style checklist.`);
      const items = checklist(list);
      const wanted = Array.isArray(a.items) && a.items.length ? a.items.map(Number) : items.map((_, i) => i + 1);
      const wrong = wanted.find((n) => !Number.isInteger(n) || n < 1 || n > items.length);
      if (wrong !== undefined) fail(`items must be numbers from 1 to ${items.length}.`);
      const checked = a.checked !== false;
      const names = wanted.slice(0, 3).map((n) => quote(wordsOf(items[n - 1]!.node.firstChild), 32));
      return {
        summary: `${checked ? "Tick" : "Untick"} ${names.join(", ")}${wanted.length > 3 ? ` and ${wanted.length - 3} more` : ""}`,
        run: (tr) => {
          for (const n of wanted) {
            const at = cellNow(tr, block.from + 1 + items[n - 1]!.pos + 1);
            const node = at === null ? null : tr.doc.nodeAt(at - 1);
            if (node?.type.name === "taskItem") tr.setNodeMarkup(at! - 1, undefined, { ...node.attrs, checked });
          }
        },
      };
    }
    case "insert_video": {
      const src = String(a.url ?? "").trim();
      if (!isVideoHost(src) || !/youtu\.be\/[\w-]+|[?&]v=[\w-]+|\/(?:embed|shorts|live)\/[\w-]+/.test(src)) fail("url must be the https address of a YouTube video. Other videos cannot be put in a document.");
      const { at, where } = placeFor(base, a);
      return {
        summary: `Put the video ${quote(src)} ${where}`,
        run: (tr) => void tr.insert(tr.mapping.map(at, 1), (tr.doc.type.schema.nodes.youtube ?? fail("This document cannot hold videos.")).create({ src })),
      };
    }
    case "review_suggestions": {
      const action = String(a.action ?? "").toLowerCase();
      if (action !== "accept" && action !== "reject") fail("action must be accept or reject.");
      const part = a.first_block === undefined || a.first_block === null ? null : blockRun(base, a.first_block, a.last_block);
      const range = part ? { from: part[0].from, to: part[1].to } : { from: 0, to: base.doc.content.size };
      let n = 0;
      const seen = new Set<unknown>();
      base.doc.nodesBetween(range.from, range.to, (node) => {
        const mark = node.marks.find(isSuggestion);
        if (mark && !seen.has(mark.attrs.id)) n++;
        if (mark) seen.add(mark.attrs.id);
      });
      if (!n) fail(`There are no suggestions ${part ? `in ${blockName(...part)}` : "in this document"}.`);
      return {
        summary: `${action === "accept" ? "Accept" : "Reject"} ${n === 1 ? "the suggestion" : `${n} suggestions`}${part ? ` in ${blockName(...part)}` : ""}`,
        run: (tr) => void settleSuggestions(tr, action === "accept", { from: tr.mapping.map(range.from, -1), to: tr.mapping.map(range.to, 1) }),
      };
    }
    case "set_table_cells": {
      const { block, map, inCell } = tableOf(base, a.block);
      const row = wholeIn(a.row, "row", map.height);
      const col = wholeIn(a.column, "column", map.width);
      const rows = Array.isArray(a.rows) && a.rows.length ? a.rows.map((line) => (Array.isArray(line) ? line.map((v) => String(v ?? "")) : fail("Each row must be a list of texts."))) : fail("rows must be a list of rows, such as [[\"North\", \"12\"]].");
      const width = Math.max(...rows.map((line) => line.length));
      if (row + rows.length - 1 > map.height || col + width - 1 > map.width) fail(`That does not fit: the table has ${map.height} rows and ${map.width} columns. Add rows or columns with change_table.`);
      rows.flat().forEach(checkContent);
      const text = rows.flat().find(Boolean) ?? "";
      return {
        summary: `Table in block ${block.n}: write ${rows.length === 1 && width === 1 ? `${quote(text)} in` : `${rows.length} × ${width} cells from`} row ${row}, column ${col}`,
        run: (tr) => {
          rows.forEach((line, r) =>
            line.forEach((words, c) => {
              // The part of a merged cell that lies under it has nothing of its own to write.
              const rel = map.map[(row - 1 + r) * map.width + col - 1 + c]!;
              const { left, top } = map.findCell(rel);
              if (left !== col - 1 + c || top !== row - 1 + r) return;
              const at = cellNow(tr, inCell(row - 1 + r, col - 1 + c));
              if (at !== null) writeCell(tr, at - 1, words.trim() ? read(markdownToHtml(words)) : Fragment.empty);
            }),
          );
        },
      };
    }
    case "change_table": {
      const { block, map, inCell } = tableOf(base, a.block);
      const change = String(a.change ?? "");
      const axis = /rows$/.test(change) ? "row" : "column";
      const add = change.startsWith("add_");
      if (!["add_rows", "add_columns", "delete_rows", "delete_columns"].includes(change)) fail("change must be add_rows, add_columns, delete_rows or delete_columns.");
      const size = axis === "row" ? map.height : map.width;
      const cells = Array.isArray(a.cells) ? a.cells.map((line) => (Array.isArray(line) ? line.map((v) => String(v ?? "")) : [String(line ?? "")])) : [];
      cells.flat().forEach(checkContent);
      const n = a.count === undefined || a.count === null ? Math.max(1, cells.length) : Number(a.count);
      if (!Number.isInteger(n) || n < 1 || n > 100) fail("count must be from 1 to 100.");
      const at = a.at === undefined || a.at === null ? (add ? size + 1 : fail(`at is missing: the first ${axis} to delete, from 1 to ${size}.`)) : wholeIn(a.at, "at", add ? size + 1 : size);
      if (!add && at + n - 1 > size) fail(`The table has only ${size} ${axis}s.`);
      if (!add && n >= size) fail("That would leave nothing of the table. To remove it whole, use delete_blocks.");
      const lines = n === 1 ? `${axis} ${at}` : `${axis}s ${at}-${at + n - 1}`;
      const cellOf = (line: number) => (axis === "row" ? inCell(line, 0) : inCell(0, line));
      return {
        summary: `Table in block ${block.n}: ${add ? `add ${n === 1 ? `a ${axis}` : `${n} ${axis}s`} ${at > size ? "at the end" : `before ${axis} ${at}`}` : `delete ${lines}`}`,
        run: (tr) => {
          const pos = tr.mapping.map(block.from, 1);
          // Where a row or column is by now: earlier steps may have added or deleted some.
          const now = (line: number): number | null => {
            const t = tableAt(tr, pos);
            const cell = t && cellNow(tr, cellOf(line));
            if (!t || cell === null) return null;
            const rel = cell - 1 - t.start;
            const spot = t.map.map.includes(rel) ? t.map.findCell(rel) : null;
            return spot && (axis === "row" ? spot.top : spot.left);
          };
          if (!add) {
            const gone = Array.from({ length: n }, (_, i) => now(at - 1 + i)).filter((x): x is number => x !== null);
            for (const line of [...new Set(gone)].sort((x, y) => y - x)) {
              const t = tableAt(tr, pos);
              if (t) removeLine(tr, t, axis, line);
            }
            return;
          }
          const first = at > size ? null : now(at - 1);
          for (let i = 0; i < n; i++) {
            let t = tableAt(tr, pos);
            if (!t) return;
            const line = first === null ? (axis === "row" ? t.map.height : t.map.width) : first + i;
            addLine(tr, t, axis, line);
            const words = cells[i] ?? [];
            for (let k = 0; k < words.length; k++) {
              t = tableAt(tr, pos);
              if (!t || k >= (axis === "row" ? t.map.width : t.map.height) || !words[k]!.trim()) continue;
              const rel = t.map.map[axis === "row" ? line * t.map.width + k : k * t.map.width + line]!;
              writeCell(tr, t.start + rel, read(markdownToHtml(words[k]!)));
            }
          }
        },
      };
    }
    case "format_table": {
      const block = blockAt(base, a.block, "block");
      const table = base.doc.nodeAt(block.from);
      if (!table || table.type.name !== "table") return fail(`Block ${block.n} is a ${block.label}, not a table.`);
      const map = TableMap.get(table);
      const whole = (v: unknown, name: string, max: number, fallback: number): number => {
        if (v === undefined || v === null) return fallback;
        const n = Number(v);
        return Number.isInteger(n) && n >= 1 && n <= max ? n : fail(`${name} must be from 1 to ${max}: the table has ${map.height} rows and ${map.width} columns.`);
      };
      const top = whole(a.first_row, "first_row", map.height, 1) - 1;
      const bottom = whole(a.last_row, "last_row", map.height, a.first_row ? top + 1 : map.height);
      const left = whole(a.first_column, "first_column", map.width, 1) - 1;
      const right = whole(a.last_column, "last_column", map.width, a.first_column ? left + 1 : map.width);
      if (bottom <= top || right <= left) fail("The last row and column must not come before the first.");
      const rect = { left, top, right, bottom };
      const header = typeof a.header_row === "boolean" ? a.header_row : null;
      const color = a.cell_color === undefined || a.cell_color === null ? undefined : String(a.cell_color).toLowerCase() === "none" ? null : hexColor(a.cell_color, "cell_color");
      const merge = typeof a.merge === "boolean" ? a.merge : null;
      const align = a.align === undefined || a.align === null ? null : String(a.align).toLowerCase();
      if (align && !["left", "center", "right"].includes(align)) fail("align must be left, center or right.");
      const looks = (["bold", "italic"] as const).filter((key) => typeof a[key] === "boolean");
      const widths = Array.isArray(a.column_widths) ? a.column_widths.map(Number) : null;
      if (widths && (widths.length !== map.width || widths.some((w) => !(w > 0)))) fail(`column_widths needs one number above 0 for each of the ${map.width} columns.`);
      if (header === null && color === undefined && merge === null && !align && !looks.length && !widths) fail("Nothing to change: pass header_row, cell_color, align, bold, italic, column_widths or merge.");
      const cellAt = (m: TableMap, row: number, col: number) => m.map[row * m.width + col]!;
      const selectionIn = (doc: PMNode, start: number, m: TableMap) =>
        CellSelection.create(doc, start + cellAt(m, top, left), start + cellAt(m, bottom - 1, right - 1));
      if (merge) {
        if ((bottom - top) * (right - left) < 2) fail("Merging needs two or more cells: give rows or columns that cover more than one cell.");
        const state = EditorState.create({ doc: base.doc, selection: selectionIn(base.doc, block.from + 1, map) });
        if (!mergeCells(state)) fail("Those cells cannot be merged: the range cuts through cells that are already merged. Widen it to cover them.");
      }
      const where = top === 0 && bottom === map.height && left === 0 && right === map.width
        ? "every cell"
        : `rows ${top + 1}-${bottom}, columns ${left + 1}-${right}`.replace(/(\d+)-\1\b/g, "$1").replace(/^rows (\d+),/, "row $1,").replace(/columns (\d+)$/, "column $1");
      const parts = [
        header === null ? "" : header ? "first row as a header" : "first row as a normal row",
        color === undefined ? "" : color ? `${where} shaded ${color}` : `${where} without shading`,
        align ? `${where} aligned ${align}` : "",
        ...looks.map((key) => `${where} ${a[key] ? "" : "not "}${key}`),
        widths ? `columns ${widths.join(" : ")} wide` : "",
        merge === null ? "" : merge ? `${where} merged` : `merged cells in ${where} split`,
      ].filter(Boolean);
      return {
        summary: `Table in block ${block.n}: ${parts.join(", ")}`,
        run: (tr) => {
          const schema = tr.doc.type.schema;
          const tablePos = tr.mapping.map(block.from, 1);
          const current = () => {
            const node = tr.doc.nodeAt(tablePos);
            return node?.type.name === "table" ? { node, map: TableMap.get(node), start: tablePos + 1 } : null;
          };
          // Runs a table command as if those cells were selected, adding its steps to this change.
          const command = (selection: (doc: PMNode, start: number, m: TableMap) => CellSelection, cmd: typeof mergeCells) => {
            const t = current();
            if (!t) return false;
            const state = EditorState.create({ doc: tr.doc, selection: selection(tr.doc, t.start, t.map) });
            return cmd(state, (done) => done.steps.forEach((step) => tr.step(step)));
          };
          let t = current();
          if (t && widths) {
            // Shares of the width of the page's text.
            const total = widths.reduce((sum, w) => sum + w, 0);
            const px = widths.map((w) => Math.max(40, Math.round((w / total) * 624)));
            for (const rel of new Set(t.map.map)) {
              const { left: l, right: e } = t.map.findCell(rel);
              const cell = t.node.nodeAt(rel);
              if (cell && e <= px.length) tr.setNodeMarkup(t.start + rel, undefined, { ...cell.attrs, colwidth: px.slice(l, e) });
            }
          }
          t = current();
          if (t && (align || looks.length)) {
            for (const rel of t.map.cellsInRect(rect)) {
              const from = t.start + rel;
              const cell = tr.doc.nodeAt(from);
              cell?.descendants((node, at) => {
                if (align && ["paragraph", "heading"].includes(node.type.name)) tr.setNodeMarkup(from + 1 + at, undefined, { ...node.attrs, textAlign: align === "left" ? null : align });
              });
              for (const key of looks) {
                if (!cell) continue;
                if (a[key]) tr.addMark(from, from + cell.nodeSize, schema.marks[key]!.create());
                else tr.removeMark(from, from + cell.nodeSize, schema.marks[key]!);
              }
            }
          }
          t = current();
          if (t && header !== null) {
            const type = header ? schema.nodes.tableHeader : schema.nodes.tableCell;
            for (const rel of t.map.cellsInRect({ left: 0, top: 0, right: t.map.width, bottom: 1 })) {
              const cell = t.node.nodeAt(rel);
              if (type && cell && cell.type !== type) tr.setNodeMarkup(t.start + rel, type, cell.attrs);
            }
          }
          t = current();
          if (t && color !== undefined) {
            for (const rel of t.map.cellsInRect(rect)) {
              const cell = t.node.nodeAt(rel);
              if (cell) tr.setNodeMarkup(t.start + rel, undefined, { ...cell.attrs, backgroundColor: color });
            }
          }
          if (merge) command(selectionIn, mergeCells);
          else if (merge === false) {
            // Each split moves the cells after it, so look again after every one.
            for (let guard = 0; guard < 200; guard++) {
              const now = current();
              const rel = now?.map.cellsInRect(rect).find((r) => {
                const cell = now.node.nodeAt(r);
                return !!cell && (cell.attrs.colspan > 1 || cell.attrs.rowspan > 1);
              });
              if (!now || rel === undefined || !command((doc, start) => CellSelection.create(doc, start + rel), splitCell)) break;
            }
          }
        },
      };
    }
    case "insert_page_break": {
      const block = blockAt(base, a.before_block, "before_block");
      if (!base.doc.type.schema.nodes.pageBreak) fail("Page breaks are not available in this document.");
      if (block.n === 1) fail("A page break before the first block would leave an empty first page.");
      return {
        summary: `Page break before block ${block.n} (${quote(block.said ?? block.text, 28)})`,
        run: (tr) => void tr.insert(tr.mapping.map(block.from, -1), tr.doc.type.schema.nodes.pageBreak!.create()),
      };
    }
    case "insert_table_of_contents": {
      const block = blockAt(base, a.before_block, "before_block");
      const type = base.doc.type.schema.nodes.toc ?? fail("A table of contents is not available in this document.");
      if (base.blocks.some((b) => b.label === "table of contents")) fail("The document already has a table of contents; it updates itself.");
      return {
        summary: `Table of contents before block ${block.n} (${quote(block.said ?? block.text, 28)})`,
        run: (tr) => {
          // Asked for twice in one go, it is still put in once.
          let has = false;
          tr.doc.descendants((node) => !(has ||= node.type === type));
          if (!has) tr.insert(tr.mapping.map(block.from, -1), type.create());
        },
      };
    }
    case "set_page_setup": {
      const patch: Partial<PageSetup> = {};
      if (typeof a.header === "string") patch.header = a.header;
      if (typeof a.footer === "string") patch.footer = a.footer;
      if (typeof a.page_numbers === "boolean") patch.numbers = a.page_numbers;
      if (a.paper_size !== undefined || a.orientation !== undefined || a.margins !== undefined) {
        const now = page.get().paper;
        const size = a.paper_size === undefined ? now.size : String(a.paper_size).toLowerCase();
        const turn = a.orientation === undefined ? (now.landscape ? "landscape" : "portrait") : String(a.orientation).toLowerCase();
        const margin = a.margins === undefined ? now.margin : String(a.margins).toLowerCase();
        if (!PAPER_SIZES.some((s) => s.id === size)) fail("paper_size must be letter, a4, legal or a5.");
        if (turn !== "portrait" && turn !== "landscape") fail("orientation must be portrait or landscape.");
        if (!PAPER_MARGINS.some((m) => m.id === margin)) fail("margins must be normal, narrow or wide.");
        patch.paper = cleanPaper({ size, landscape: turn === "landscape", margin });
      }
      const parts = [
        patch.header !== undefined && (patch.header ? `header ${quote(patch.header)}` : "no header"),
        patch.footer !== undefined && (patch.footer ? `footer ${quote(patch.footer)}` : "no footer"),
        patch.numbers !== undefined && (patch.numbers ? "page numbers on" : "page numbers off"),
        patch.paper && describePaper(patch.paper),
      ].filter(Boolean);
      if (!parts.length) fail("Give header, footer, page_numbers, paper_size, orientation or margins.");
      return { summary: `Page setup: ${parts.join(", ")}`, run: () => {}, effect: () => page.set(patch) };
    }
    case "replace_text": {
      const find = typeof a.find === "string" && a.find ? a.find : fail("find is empty.");
      const replace = typeof a.replace === "string" ? a.replace : fail("replace must be text.");
      checkContent(replace);
      const hits = findText(base, find, a, "replace");
      return {
        summary: `${replace ? `Replace ${quote(find)} with ${quote(replace)}` : `Remove ${quote(find)}`}${hits.length > 1 ? ` (${hits.length} places)` : ""}`,
        run: (tr) => {
          for (const hit of hits) {
            const from = tr.mapping.map(hit.from, 1);
            const to = tr.mapping.map(hit.to, -1);
            if (to < from) continue;
            if (replace) tr.insertText(replace, from, to);
            else tr.delete(from, to);
          }
        },
      };
    }
    case "replace_selection": {
      const { from, to } = base.selection;
      if (from === to) fail("Nothing is selected. Use insert_content or replace_blocks instead.");
      const md = markdown(a.markdown);
      return {
        summary: `Replace the selection (${quote(base.doc.textBetween(from, to, " "), 28)}) with ${quote(md)}`,
        run: (tr) => insertMatching(tr, tr.mapping.map(from, 1), tr.mapping.map(to, -1), read(unwrapSingleParagraph(markdownToHtml(md)))),
      };
    }
    default:
      return fail(`Unknown tool "${call.name}".`);
  }
}

/** The assistant's tools for a document. */
export function docTools(host: DocAgentHost): DocTools {
  const { fileId, title, state, page, drawings } = host;
  const snapshot = (): Base => {
    const { doc, selection: { from, to } } = state();
    return { doc, blocks: blocksOf(doc), selection: { from, to } };
  };
  let base = snapshot();
  const mark = (b: Base) => fingerprint(b.blocks.map((x) => line(x)).join("\n"));

  return {
    basis: () => mark(base),
    resume: (basis) => {
      const now = snapshot();
      if (mark(now) !== basis) return false;
      base = now;
      return true;
    },
    changes: () => {
      const { doc, selection: { from } } = state();
      let under: string | undefined;
      doc.forEach((node, at) => {
        if (node.type.name === "heading" && at <= from && node.textContent.trim()) under = wordsOf(node);
      });
      return { fileId, kind: "doc", doc: host.doc, here: under ? { under } : {} };
    },
    wholeText: () => {
      const { doc } = state();
      return doc.textBetween(0, doc.content.size, "\n");
    },
    getInput: () => {
      base = snapshot();
      const { from, to } = base.selection;
      const selected = base.doc.textBetween(from, to, " ").trim();
      const meta: Record<string, string> = { title: title() };
      const setup = page.get();
      if (setup.header) meta.header = setup.header;
      if (setup.footer) meta.footer = setup.footer;
      if (setup.numbers) meta["page numbers"] = "on";
      if (selected) meta.selection = selected.slice(0, 400);
      const at = base.blocks.find((b) => base.selection.to >= b.from && base.selection.to <= b.to);
      if (at) meta.cursor = `in block ${at.n}`;
      const words = base.doc.textBetween(0, base.doc.content.size, " ", " ").split(/\s+/).filter(Boolean).length;
      if (words) meta.words = String(words);
      return { context: numbered(base.blocks), meta };
    },
    read: (call) => {
      if (call.name === "read_drawing") {
        const sources = picturePositions(base.doc).map((pos) => base.doc.nodeAt(pos)?.attrs.src as string | undefined);
        const n = Number(call.arguments.picture);
        if (!Number.isInteger(n) || n < 1 || n > sources.length) fail(sources.length ? `picture must be a number from 1 to ${sources.length}.` : "The document has no pictures.");
        return readDrawing(drawings, sources[n - 1]);
      }
      if (call.name !== "read_document") fail(`Unknown tool "${call.name}".`);
      if (!base.blocks.length) return "(The document is empty.)";
      const first = call.arguments.first_block === undefined ? base.blocks[0]! : blockAt(base, call.arguments.first_block, "first_block");
      const last =
        call.arguments.last_block === undefined
          ? base.blocks[base.blocks.length - 1]!
          : blockAt(base, call.arguments.last_block, "last_block");
      const out: string[] = [];
      let size = 0;
      for (const b of base.blocks.slice(first.n - 1, last.n)) {
        const text = line(b);
        if (size + text.length > CONTEXT_LIMIT * 2 && out.length) {
          out.push(`(Stopped before block ${b.n}. Call read_document again with first_block ${b.n}.)`);
          break;
        }
        out.push(text);
        size += text.length + 1;
      }
      return out.join("\n");
    },
    complete: async (call, files) => (call.name === "add_chart" || call.name === "change_chart" ? takeNumbers(call, files, () => chartAt(base, call.arguments.chart).chart.source, host.numbers) : call),
    describe: (call) => plan(base, call, host).summary,
    preview: (calls) => {
      const { doc, tr } = state();
      // The edits are positioned against the document the assistant read, so the preview starts from it too.
      if (doc.eq(base.doc)) for (const call of calls) plan(base, call, host).run(tr);
      else fail("The document changed after the assistant read it. Ask again so it works from the current text.");
      return { text: numbered(blocksOf(tr.doc)), before: base.doc, after: tr.doc };
    },
    apply: async (calls) => {
      const source = hasDrawing(calls) ? await saveDrawings(drawings, calls) : unsaved;
      // Positions were worked out against the document the assistant read.
      const { doc, tr } = state();
      if (!doc.eq(base.doc)) {
        fail("The document changed after the assistant read it. Ask again so it works from the current text.");
      }
      const steps = calls.map((call) => plan(base, call, host, source));
      for (const step of steps) step.run(tr);
      if (tr.docChanged) host.dispatch(tr);
      for (const step of steps) step.effect?.();
    },
  };
}
