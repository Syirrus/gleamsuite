import * as Y from "yjs";
import { DOC_CHART, readDocChart } from "./doc-chart";
import { searchTerms } from "./pdf-text";
import { withoutFrontTags } from "./saved-sources";
import { DOC_FRAGMENT, SHEETS_CELLS, SHEETS_TABS, SLIDES_LIST, SLIDES_META, parseCellKey, type CellData, type SheetTab, type SlideElement } from "./schema";
import { joinTable, readTableCells, tableTexts } from "./slide-table";
import type { FileKind } from "./types";

/*
 * What changed in a file, found by comparing how it was with how it is. No model takes part, so nothing in it can be
 * made up. A change keeps where it is by the file's own tags (a slide's id, a tab's id), or by words where a file has
 * none, so it can be found again after things moved, and it can be seen whether it still stands.
 */

export type ChangeDid = "changed" | "added" | "removed" | "moved";

export interface ChangePlace {
  slide?: string;
  /** The element or field on the slide. */
  part?: string;
  /** Its number at the time: of the slide, or of the paragraph under its heading. */
  n?: number;
  /** The slide's title, or the heading a paragraph stands under. */
  under?: string;
  tab?: string;
  tabName?: string;
  /** A cell or a range, such as D7 or A1:C9. */
  cell?: string;
  /** What the row and the column are called. */
  row?: string;
  col?: string;
  /** In Drive: the item. `under` is its name, and `part` how it came or went. */
  file?: string;
}

export interface FileChange {
  did: ChangeDid;
  /** "title", "paragraph", "cell", "slide" and so on. */
  what: string;
  /** The words or value before and after, shortened. */
  from?: string;
  to?: string;
  /** Sums of the whole value before and after, to see whether the change still stands. */
  was?: string;
  is?: string;
  /** How many cells or rows it stands for, when more than one. */
  count?: number;
  at: ChangePlace;
  /** In Drive, whether it still stands, as the server found. */
  now?: ChangeNow;
}

/** Who made it: the assistant when asked, the person by hand, other people with the file open, or either. */
export type ChangeBy = "assistant" | "hand" | "others" | "both";

/** What changed at one moment: with one request to the assistant, or by hand between two. */
export interface ChangeBatch {
  id: string;
  at: string;
  /** By hand: since when. */
  since?: string;
  by: ChangeBy;
  /** The request, for the assistant's. */
  ask?: string;
  /** What the assistant said it would do, for changes the comparison cannot put into words. */
  did?: string[];
  items: FileChange[];
  /** More changes than are listed. */
  more?: number;
}

type Look = Record<string, string>;
interface SlideShape {
  id: string;
  /** Key, what it is called, its value, and how it looks. */
  fields: [key: string, what: string, value: string, look?: Look][];
}
type BlockShape = [kind: string, text: string, look?: Look];
interface TabShape {
  id: string;
  name: string;
  /** By "row,column", counted from 0. */
  cells: Record<string, string>;
  looks: Record<string, string>;
}
/** A file as it is compared: its words and values, and sums of what is only for the eye. */
export type FileShape =
  | { kind: "slides"; deck: Look; slides: SlideShape[] }
  | { kind: "doc"; blocks: BlockShape[] }
  /** `cut`: too large to compare cell by cell. */
  | { kind: "sheet"; tabs: TabShape[]; cut?: boolean };

/** Changes kept of one batch; the rest is counted. */
export const MAX_CHANGES = 80;
/** How long a change is remembered. */
export const CHANGE_DAYS = 30;
const MAX_CELLS = 60_000;
const VALUE_CHARS = 300;

/** A short sum of a text: enough to tell two versions of one place apart. */
export function sumOf(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const clip = (s: string, n = VALUE_CHARS) => {
  const t = oneLine(s);
  return t.length > n ? `${t.slice(0, n).replace(/\s+\S*$/, "")}…` : t;
};

/* ------------------------------ the shape of a file ------------------------------ */

const LOOKS = ["fontSize", "bold", "italic", "underline", "strike", "align", "valign", "color", "font", "fill", "stroke", "strokeWidth", "dash", "shape", "rotation"] as const;
const ELEMENT: Record<string, string> = { text: "text box", rect: "shape", ellipse: "shape", image: "picture", video: "video", audio: "sound", table: "table", line: "line", chart: "chart" };
const ROLE: Record<string, string> = { title: "title", subtitle: "subtitle", body: "main text" };

function slidesShape(doc: Y.Doc): FileShape {
  const cells = readTableCells(doc);
  const slides: SlideShape[] = [];
  for (const slide of doc.getArray<unknown>(SLIDES_LIST).toArray()) {
    if (!(slide instanceof Y.Map)) continue;
    const fields: SlideShape["fields"] = [];
    const list: SlideElement[] = [];
    (slide.get("elements") as Y.Map<SlideElement> | undefined)?.forEach((e) => list.push(e));
    for (const e of list.sort((a, b) => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1))) {
      const what = (e.role && ROLE[e.role]) || ELEMENT[e.type] || "element";
      const look: Look = { place: `${Math.round(e.x)}, ${Math.round(e.y)}`, size: `${Math.round(e.w)} × ${Math.round(e.h)}` };
      for (const k of LOOKS) if (e[k] !== undefined && e[k] !== false && e[k] !== "") look[k] = String(e[k]);
      if (e.src) look.src = sumOf(e.src);
      // Formatting of single words: only whether it changed.
      const words = e.rich?.map((p) => ({ ...p, runs: (p as { runs?: object[] }).runs?.map((r) => ({ ...r })) }));
      if (words) look.words = sumOf(JSON.stringify(words));
      const table = joinTable(e, cells.get(e.id));
      if (table) {
        fields.push([e.id, what, `${table.rows.length} rows, ${table.cols.length} columns`, look]);
        tableTexts(table).forEach((row, r) => row.forEach((text, c) => fields.push([`${e.id}:${table.rows[r]!.id}/${table.cols[c]!.id}`, `table, row ${r + 1}, column ${c + 1}`, text])));
      } else if (e.chart) {
        const { data, title, kind, source: _, ...settings } = e.chart;
        look.type = kind;
        if (Object.keys(settings).length) look.settings = JSON.stringify(settings);
        look.numbers = sumOf(JSON.stringify(data));
        fields.push([e.id, what, title, look]);
      } else fields.push([e.id, what, e.text ?? e.alt ?? "", look]);
    }
    fields.push(["notes", "speaker notes", String(slide.get("notes") ?? "")], ["background", "background", String(slide.get("background") ?? "")]);
    slides.push({ id: String(slide.get("id") ?? ""), fields });
  }
  const master = doc.getMap(SLIDES_META).get("master");
  const deck: Look = {};
  if (master && typeof master === "object") for (const [k, v] of Object.entries(master)) deck[k] = String(v);
  return { kind: "slides", deck, slides };
}

const BLOCK: Record<string, string> = { heading: "heading", codeBlock: "code", image: "picture", video: "video", audio: "sound", drawing: "drawing", mermaid: "diagram", math: "formula", mathBlock: "formula", [DOC_CHART]: "chart" };
/** Settings of a block that a person sees. Tags and such are left out. */
const BLOCK_LOOK = ["level", "textAlign", "indent", "lineHeight", "language", "checked", "width", "height", "align"];

function docShape(doc: Y.Doc): FileShape {
  const blocks: BlockShape[] = [];
  const walk = (node: Y.XmlElement, inside: string) => {
    const kids = node.toArray();
    const texts = kids.filter((k): k is Y.XmlText => k instanceof Y.XmlText);
    const elements = kids.filter((k): k is Y.XmlElement => k instanceof Y.XmlElement);
    const attrs = node.getAttributes() as Record<string, unknown>;
    if (!texts.length && elements.length) {
      const next = node.nodeName === "listItem" || node.nodeName === "taskItem" ? "list item" : /^table(?:Cell|Header)$/.test(node.nodeName) ? "table cell" : inside;
      for (const e of elements) walk(e, next);
      return;
    }
    const own = BLOCK[node.nodeName];
    const kind = own ?? (inside || "paragraph");
    const look: Look = {};
    for (const k of BLOCK_LOOK) if (attrs[k] !== undefined && attrs[k] !== null && attrs[k] !== "" && attrs[k] !== 0 && attrs[k] !== "0" && attrs[k] !== false) look[k] = String(attrs[k]);
    let text = "";
    for (const t of texts) {
      for (const d of t.toDelta() as { insert: unknown; attributes?: Record<string, unknown> }[]) {
        if (typeof d.insert !== "string") continue;
        text += d.insert;
        for (const [mark, value] of Object.entries(d.attributes ?? {})) {
          const styled = value && typeof value === "object" ? Object.entries(value).filter(([k, v]) => v !== null && v !== "" && !/^(?:rel|target|class|title|id|key)$/.test(k)) : [];
          if (mark === "textStyle") for (const [k, v] of styled) look[k] = clip(`${look[k] ? `${look[k]}; ` : ""}${String(v)} on “${clip(d.insert, 40)}”`, 160);
          else look[mark.replace(/--.*$/, "")] = clip(`${look[mark] ? `${look[mark]}; ` : ""}“${clip(d.insert, 60)}”${mark === "link" && styled[0] ? ` to ${String(styled.find(([k]) => k === "href")?.[1] ?? "")}` : ""}`, 200);
        }
      }
    }
    // A picture has no words of its own: its description stands for it, and a sum of where it comes from.
    const chart = node.nodeName === DOC_CHART ? readDocChart(attrs.chart) : null;
    if (chart) {
      const { data, title, kind: type, source: _, ...settings } = chart;
      look.type = type;
      if (Object.keys(settings).length) look.settings = JSON.stringify(settings);
      look.numbers = sumOf(JSON.stringify(data));
      blocks.push([kind, title || "(chart)", look]);
    } else if (own && !texts.length && !["heading", "codeBlock"].includes(node.nodeName)) {
      text = String(attrs.alt ?? attrs.title ?? attrs.code ?? attrs.latex ?? "");
      if (attrs.src) look.src = sumOf(String(attrs.src));
      blocks.push([kind, text || `(${kind})`, look]);
    } else if (text.trim()) blocks.push([kind, text, ...(Object.keys(look).length ? [look] : [])] as BlockShape);
  };
  for (const n of doc.getXmlFragment(DOC_FRAGMENT).toArray()) if (n instanceof Y.XmlElement) walk(n, "");
  return { kind: "doc", blocks };
}

function sheetShape(doc: Y.Doc): FileShape {
  const tabs = new Map<string, TabShape>();
  doc.getArray<SheetTab | Y.Map<unknown>>(SHEETS_TABS).forEach((t) => {
    const id = String(t instanceof Y.Map ? t.get("id") : t.id);
    tabs.set(id, { id, name: String(t instanceof Y.Map ? t.get("name") : t.name), cells: {}, looks: {} });
  });
  const cells = doc.getMap<CellData>(SHEETS_CELLS);
  if (cells.size > MAX_CELLS) return { kind: "sheet", tabs: [...tabs.values()], cut: true };
  cells.forEach((cell, key) => {
    const at = parseCellKey(key);
    const tab = at && tabs.get(at.sheetId);
    if (!tab || !cell) return;
    if (cell.v) tab.cells[`${at.row},${at.col}`] = String(cell.v);
    if (cell.s && Object.keys(cell.s).length) tab.looks[`${at.row},${at.col}`] = sumOf(JSON.stringify(Object.entries(cell.s).sort(([a], [b]) => (a < b ? -1 : 1))));
  });
  return { kind: "sheet", tabs: [...tabs.values()] };
}

/** What a file says and how it looks, in a form that can be kept and compared later. */
export function fileShape(kind: FileKind, doc: Y.Doc): FileShape | null {
  return kind === "slides" ? slidesShape(doc) : kind === "doc" ? docShape(doc) : kind === "sheet" ? sheetShape(doc) : null;
}

/* ------------------------------ comparing ------------------------------ */

/** Which entries of two lists are the same ones, in order: the longest run of equal ones, found quickly in long lists. */
export function align(a: string[], b: string[]): [number, number][] {
  const out: [number, number][] = [];
  const part = (a0: number, a1: number, b0: number, b1: number) => {
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) out.push([a0++, b0++]);
    const tail: [number, number][] = [];
    while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) tail.push([--a1, --b1]);
    const n = a1 - a0;
    const m = b1 - b0;
    if (n && m) {
      if (n * m <= 2_000_000) {
        const w = m + 1;
        const len = new Uint32Array((n + 1) * w);
        for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i * w + j] = a[a0 + i] === b[b0 + j] ? len[(i + 1) * w + j + 1]! + 1 : Math.max(len[(i + 1) * w + j]!, len[i * w + j + 1]!);
        for (let i = 0, j = 0; i < n && j < m; ) {
          if (a[a0 + i] === b[b0 + j]) out.push([a0 + i++, b0 + j++]);
          else if (len[(i + 1) * w + j]! >= len[i * w + j + 1]!) i++;
          else j++;
        }
      } else {
        // Too many to compare each with each: go by those that are there once on both sides.
        const once = (list: string[], from: number, to: number) => {
          const at = new Map<string, number>();
          for (let i = from; i < to; i++) at.set(list[i]!, at.has(list[i]!) ? -1 : i);
          return at;
        };
        const inB = once(b, b0, b1);
        const pairs = [...once(a, a0, a1)].flatMap(([key, i]): [number, number][] => {
          const j = inB.get(key);
          return i >= 0 && j !== undefined && j >= 0 ? [[i, j]] : [];
        });
        const kept = rising(pairs.map(([, j]) => j)).map((k) => pairs[k]!);
        let [x, y] = [a0, b0];
        for (const [i, j] of [...kept, [a1, b1] as [number, number]]) {
          if (kept.length && (i - x) * (j - y) > 0) part(x, i, y, j);
          if (i < a1 && j < b1) out.push([i, j]);
          [x, y] = [i + 1, j + 1];
        }
      }
    }
    out.push(...tail.reverse());
  };
  part(0, a.length, 0, b.length);
  return out;
}

/** The places of the longest rising run in a list of numbers: what stayed in order. */
function rising(list: number[]): number[] {
  const ends: number[] = [];
  const back = new Array<number>(list.length).fill(-1);
  list.forEach((v, i) => {
    let lo = 0;
    let hi = ends.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[ends[mid]!]! < v) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) back[i] = ends[lo - 1]!;
    ends[lo] = i;
  });
  const out: number[] = [];
  for (let i = ends.at(-1) ?? -1; i >= 0; i = back[i]!) out.push(i);
  return out.reverse();
}

/** The part of a text that differs, with a few words around it, on both sides. */
function differing(a: string, b: string): [string, string] {
  const x = oneLine(a);
  const y = oneLine(b);
  if (x.length <= 120 && y.length <= 120) return [x, y];
  let start = 0;
  while (start < x.length && start < y.length && x[start] === y[start]) start++;
  let end = 0;
  while (end < x.length - start && end < y.length - start && x[x.length - 1 - end] === y[y.length - 1 - end]) end++;
  const from = Math.max(0, x.lastIndexOf(" ", Math.max(0, start - 30)) + 1);
  const cut = (s: string) => {
    const stop = s.length - end;
    const space = s.indexOf(" ", Math.min(s.length, stop + 30));
    const to = space < 0 ? s.length : space;
    return clip(`${from ? "…" : ""}${s.slice(from, to)}`, VALUE_CHARS) + (to < s.length && to - from <= VALUE_CHARS ? "…" : "");
  };
  return [cut(x), cut(y)];
}

const LOOK_WORDS: Record<string, string> = {
  place: "position", size: "size", fontSize: "font size", valign: "vertical alignment", align: "alignment", textAlign: "alignment", color: "text colour", fill: "fill colour", stroke: "line colour", strokeWidth: "line width", dash: "line style",
  shape: "kind of shape", font: "font", fontFamily: "font", rotation: "rotation", level: "heading level", indent: "indent", lineHeight: "line spacing", strike: "strikethrough", highlight: "highlight", checked: "tick", link: "link",
  background: "background", titleColor: "title colour", bodyColor: "text colour", accent: "accent colour", titleFont: "title font", bodyFont: "text font", footer: "footer", showSlideNumber: "slide numbers",
};

/** What changed about how something looks, one by one. */
function lookChanges(a: Look = {}, b: Look = {}, of: string, at: ChangePlace): FileChange[] {
  const out: FileChange[] = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[k] === b[k]) continue;
    const part = `${at.part ?? ""}~${k}`;
    if (k === "src") out.push({ did: "changed", what: `${of} (replaced by another)`, was: a[k], is: b[k], at: { ...at, part } });
    else if (k === "words") out.push({ did: "changed", what: `formatting of words in the ${of}`, was: a[k], is: b[k], at: { ...at, part } });
    else out.push({ did: "changed", what: `${LOOK_WORDS[k] ?? k} of the ${of}`, from: clip(a[k] ?? "none", 120), to: clip(b[k] ?? "none", 120), was: sumOf(a[k] ?? ""), is: sumOf(b[k] ?? ""), at: { ...at, part } });
  }
  return out;
}

const textChange = (what: string, from: string, to: string, at: ChangePlace): FileChange => {
  const [a, b] = differing(from, to);
  return { did: "changed", what, from: a, to: b, was: sumOf(from), is: sumOf(to), at };
};

const slideTitle = (s: SlideShape) => clip(s.fields.find(([, w, v]) => w === "title" && v.trim())?.[2] ?? s.fields.find(([k, , v]) => v.trim() && k !== "background")?.[2] ?? "", 60);
const slideText = (s: SlideShape) => clip(s.fields.filter(([k, , v]) => v.trim() && k !== "background" && k !== "notes").map(([, , v]) => v).join(" / "));

function diffSlides(a: Extract<FileShape, { kind: "slides" }>, b: Extract<FileShape, { kind: "slides" }>): FileChange[] {
  const out: FileChange[] = [];
  const before = new Map(a.slides.map((s, i) => [s.id, { s, i }]));
  const after = new Set(b.slides.map((s) => s.id));
  a.slides.forEach((s, i) => {
    if (!after.has(s.id)) out.push({ did: "removed", what: "slide", from: slideText(s) || "(empty)", at: { slide: s.id, n: i + 1, under: slideTitle(s) } });
  });
  const stayed = b.slides.map((s, i) => ({ s, i, was: before.get(s.id)?.i })).filter((x): x is { s: SlideShape; i: number; was: number } => x.was !== undefined);
  const inOrder = new Set(rising(stayed.map((x) => x.was)));
  b.slides.forEach((s, i) => {
    const was = before.get(s.id);
    const at: ChangePlace = { slide: s.id, n: i + 1, under: slideTitle(s) };
    if (!was) {
      out.push({ did: "added", what: "slide", to: slideText(s) || "(empty)", at });
      return;
    }
    if (!inOrder.has(stayed.findIndex((x) => x.s === s))) out.push({ did: "moved", what: "slide", from: String(was.i + 1), to: String(i + 1), at });
    const old = new Map(was.s.fields.map((f) => [f[0], f]));
    const now = new Set(s.fields.map((f) => f[0]));
    for (const [key, what, value, look] of s.fields) {
      const o = old.get(key);
      const own = key.split(":")[0]!;
      const place = { ...at, part: key };
      if (!o) {
        if (own === key || old.has(own)) out.push({ did: "added", what, ...(value ? { to: clip(value) } : {}), is: sumOf(value), at: place });
        continue;
      }
      if (o[2] !== value) out.push(textChange(what, o[2], value, place));
      out.push(...lookChanges(o[3], look, what, place));
    }
    for (const [key, what, value] of was.s.fields) {
      const own = key.split(":")[0]!;
      if (!now.has(key) && (own === key || now.has(own)) && (value || own === key)) out.push({ did: "removed", what, ...(value ? { from: clip(value) } : {}), was: sumOf(value), at: { ...at, part: key } });
    }
  });
  out.push(...lookChanges(a.deck, b.deck, "whole deck", { part: "deck" }));
  return out;
}

const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** How much two texts have in common, from 0 to 1. */
function likeness(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  if (!x.length || !y.length) return 0;
  const count = new Map<string, number>();
  for (const w of x) count.set(w, (count.get(w) ?? 0) + 1);
  let n = 0;
  for (const w of y) {
    const c = count.get(w) ?? 0;
    if (c > 0) {
      n++;
      count.set(w, c - 1);
    }
  }
  return n / Math.max(x.length, y.length);
}

/** Pairs what is left between two equal stretches: a changed entry goes with the one it was made from. */
function pairUp(as: number[], bs: number[], like: (i: number, j: number) => number): [number, number][] {
  if (!as.length || !bs.length) return [];
  if (as.length * bs.length > 40_000) return as.slice(0, bs.length).flatMap((i, k): [number, number][] => (like(i, bs[k]!) > 0 ? [[i, bs[k]!]] : []));
  const best = Array.from({ length: as.length + 1 }, () => new Float64Array(bs.length + 1));
  const score = as.map((i) => bs.map((j) => like(i, j)));
  for (let i = as.length - 1; i >= 0; i--) for (let j = bs.length - 1; j >= 0; j--) best[i]![j] = Math.max(best[i + 1]![j]!, best[i]![j + 1]!, score[i]![j]! > 0 ? score[i]![j]! + best[i + 1]![j + 1]! : 0);
  const out: [number, number][] = [];
  for (let i = 0, j = 0; i < as.length && j < bs.length; ) {
    if (score[i]![j]! > 0 && best[i]![j] === score[i]![j]! + best[i + 1]![j + 1]!) out.push([as[i++]!, bs[j++]!]);
    else if (best[i]![j] === best[i + 1]![j]) i++;
    else j++;
  }
  return out;
}

/** Equal entries, and those paired up between them. */
function match(a: string[], b: string[], like: (i: number, j: number) => number): { same: [number, number][]; changed: [number, number][] } {
  const same = align(a, b);
  const changed: [number, number][] = [];
  let [x, y] = [0, 0];
  for (const [i, j] of [...same, [a.length, b.length] as [number, number]]) {
    const as = Array.from({ length: i - x }, (_, k) => x + k);
    const bs = Array.from({ length: j - y }, (_, k) => y + k);
    changed.push(...pairUp(as, bs, like));
    [x, y] = [i + 1, j + 1];
  }
  return { same, changed };
}

/** Where a paragraph is: the heading above it, and which one under it. */
function docPlace(blocks: BlockShape[], i: number): ChangePlace {
  let n = 1;
  let at = i - 1;
  for (; at >= 0 && blocks[at]![0] !== "heading"; at--) if (blocks[at]![0] === blocks[i]![0]) n++;
  return { n, ...(at >= 0 ? { under: clip(blocks[at]![1], 80) } : {}) };
}

function diffDocs(a: Extract<FileShape, { kind: "doc" }>, b: Extract<FileShape, { kind: "doc" }>): FileChange[] {
  const out: { i: number; c: FileChange }[] = [];
  const key = ([kind, text]: BlockShape) => `${kind}\u0000${text}`;
  const { same, changed } = match(a.blocks.map(key), b.blocks.map(key), (i, j) => {
    const [ka, ta] = a.blocks[i]!;
    const [kb, tb] = b.blocks[j]!;
    const l = likeness(ta, tb);
    return l >= 0.3 ? l + (ka === kb ? 0.1 : 0) : ka === kb && ka === "heading" ? 0.05 : 0;
  });
  for (const [i, j] of [...same, ...changed]) {
    const [kind, text, look] = b.blocks[j]!;
    const [ka, ta, la] = a.blocks[i]!;
    const at = docPlace(b.blocks, j);
    if (ta !== text) out.push({ i: j, c: textChange(kind, ta, text, at) });
    if (ka !== kind) out.push({ i: j, c: { did: "changed", what: "kind of text", from: ka, to: kind, was: sumOf(ka), is: sumOf(kind), at: { ...at, part: "~kind" } } });
    // Which words a mark is on changes with the words, so it only counts when those stayed.
    if (ta === text) out.push(...lookChanges(la, look, kind, at).map((c) => ({ i: j, c: { ...c, at: { ...c.at, part: `${sumOf(text)}${c.at.part}` } } })));
  }
  const goneA = new Set(a.blocks.map((_, i) => i));
  const newB = new Set(b.blocks.map((_, j) => j));
  for (const [i, j] of [...same, ...changed]) {
    goneA.delete(i);
    newB.delete(j);
  }
  for (const i of goneA) {
    const text = a.blocks[i]![1];
    const j = [...newB].find((n) => key(b.blocks[n]!) === key(a.blocks[i]!));
    if (j !== undefined) {
      newB.delete(j);
      const from = docPlace(a.blocks, i);
      out.push({ i: j, c: { did: "moved", what: a.blocks[i]![0], from: from.under ? `under “${from.under}”` : "the start", to: clip(text, 120), is: sumOf(text), at: docPlace(b.blocks, j) } });
    } else out.push({ i, c: { did: "removed", what: a.blocks[i]![0], from: clip(text), was: sumOf(text), at: docPlace(a.blocks, i) } });
  }
  for (const j of newB) out.push({ i: j, c: { did: "added", what: b.blocks[j]![0], to: clip(b.blocks[j]![1]), is: sumOf(b.blocks[j]![1]), at: docPlace(b.blocks, j) } });
  return out.sort((x, y) => x.i - y.i).map((x) => x.c);
}

const colName = (c: number): string => (c < 26 ? "" : colName(Math.floor(c / 26) - 1)) + String.fromCharCode(65 + (c % 26));
const a1 = (r: number, c: number) => `${colName(c)}${r + 1}`;
const cellAt = (key: string) => key.split(",").map(Number) as [number, number];

type Grid = Map<number, Map<number, string>>;
function gridOf(cells: Record<string, string>): Grid {
  const out: Grid = new Map();
  for (const [key, v] of Object.entries(cells)) {
    const [r, c] = cellAt(key);
    if (!out.has(r)) out.set(r, new Map());
    out.get(r)!.set(c, v);
  }
  return out;
}

const isName = (v: string | undefined): v is string => !!v && !v.startsWith("=") && /\p{L}/u.test(v);
/** What a cell's row and column are called: the first words in the row, and the first in the column. */
function namesOf(grid: Grid, r: number, c: number): Pick<ChangePlace, "row" | "col"> {
  const left = [...(grid.get(r) ?? [])].filter(([k]) => k < c).sort((x, y) => x[0] - y[0]).find(([, v]) => isName(v))?.[1];
  let top: string | undefined;
  for (const row of [...grid.keys()].filter((k) => k < r).sort((x, y) => x - y).slice(0, 5)) {
    const v = grid.get(row)?.get(c);
    if (v) {
      if (isName(v)) top = v;
      break;
    }
  }
  return { ...(left ? { row: clip(left, 40) } : {}), ...(top ? { col: clip(top, 40) } : {}) };
}

/** Changed cells as rectangles, so filling a table is one line and not a hundred. */
function rectangles(keys: Set<string>): { r1: number; c1: number; r2: number; c2: number }[] {
  const left = new Set(keys);
  const out: { r1: number; c1: number; r2: number; c2: number }[] = [];
  for (const key of [...keys].sort((x, y) => cellAt(x)[0] - cellAt(y)[0] || cellAt(x)[1] - cellAt(y)[1])) {
    if (!left.has(key)) continue;
    const [r1, c1] = cellAt(key);
    let c2 = c1;
    while (left.has(`${r1},${c2 + 1}`)) c2++;
    let r2 = r1;
    const full = (r: number) => {
      for (let c = c1; c <= c2; c++) if (!left.has(`${r},${c}`)) return false;
      return true;
    };
    while (full(r2 + 1)) r2++;
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) left.delete(`${r},${c}`);
    out.push({ r1, c1, r2, c2 });
  }
  return out;
}

const valuesIn = (cells: Record<string, string>, x: { r1: number; c1: number; r2: number; c2: number }) => {
  const rows: string[] = [];
  for (let r = x.r1; r <= x.r2; r++) rows.push(Array.from({ length: x.c2 - x.c1 + 1 }, (_, i) => cells[`${r},${x.c1 + i}`] ?? "").join(" | "));
  return rows.join("\n");
};

/** A tab with its rows and columns where they are now, and which came and went. */
interface Lined {
  cells: Record<string, string>;
  looks: Record<string, string>;
  ops: FileChange[];
}

/** Lines the rows (or columns) of a tab up with how they are now, so one inserted row is not a change to every row below. */
function lineUp(a: Lined, b: TabShape, across: boolean, at: ChangePlace): Lined | null {
  const linesOf = (cells: Record<string, string>) => {
    const lines = new Map<number, [number, string][]>();
    for (const [key, v] of Object.entries(cells)) {
      const [r, c] = cellAt(key);
      const [line, other] = across ? [c, r] : [r, c];
      if (!lines.has(line)) lines.set(line, []);
      lines.get(line)!.push([other, v]);
    }
    return [...lines].sort((x, y) => x[0] - y[0]).map(([n, l]) => ({ n, values: l.sort((x, y) => x[0] - y[0]).map(([, v]) => v) }));
  };
  const la = linesOf(a.cells);
  const lb = linesOf(b.cells);
  // A formula's own references move with the lines, so they do not tell lines apart.
  const sig = (values: string[]) => values.map((v) => (v.startsWith("=") ? v.replace(/\$?[A-Z]{1,3}\$?\d+/g, "#") : v)).join("\u0000");
  const { same, changed } = match(la.map((l) => sig(l.values)), lb.map((l) => sig(l.values)), (i, j) => {
    const shared = la[i]!.values.filter((v) => lb[j]!.values.includes(v)).length / Math.max(la[i]!.values.length, lb[j]!.values.length);
    return shared >= 0.3 ? shared : la[i]!.n === lb[j]!.n ? 0.05 : 0;
  });
  const to = new Map<number, number>();
  for (const [i, j] of [...same, ...changed]) to.set(la[i]!.n, lb[j]!.n);
  const moves = [...to].filter(([x, y]) => x !== y).length;
  const taken = new Set(to.values());
  const gone = la.filter((l) => !to.has(l.n));
  const fresh = lb.filter((l) => !taken.has(l.n));
  if (!moves && !gone.length) return null;
  const line = across ? "column" : "row";
  const name = (n: number) => (across ? colName(n) : String(n + 1));
  const ops: FileChange[] = [];
  // Sorting moves whole lines past each other: they are all there, in another order.
  const back = gone.filter((g) => fresh.some((f) => sig(f.values) === sig(g.values)));
  if (back.length) ops.push({ did: "moved", what: `${line}s`, count: back.length, from: "their order", to: "another order, as after sorting", at });
  const show = (l: { n: number; values: string[] }) => clip(l.values.join(" | "), 160);
  for (const g of gone) if (!back.includes(g)) ops.push({ did: "removed", what: line, from: show(g), at: { ...at, cell: name(g.n) } });
  const added = fresh.filter((f) => !back.some((g) => sig(g.values) === sig(f.values)));
  // Lines added below everything else are simply new cells.
  const lastB = Math.max(-1, ...[...to.values()]);
  const inside = added.filter((f) => f.n < lastB);
  for (const f of inside) ops.push({ did: "added", what: line, to: show(f), at: { ...at, cell: name(f.n) } });
  const skip = new Set([...inside.map((f) => f.n), ...fresh.filter((f) => !added.includes(f)).map((f) => f.n)]);
  const shift = (from: Record<string, string>, now: Record<string, string>) => {
    const out: Record<string, string> = {};
    for (const [key, v] of Object.entries(from)) {
      const [r, c] = cellAt(key);
      const next = to.get(across ? c : r);
      if (next !== undefined) out[across ? `${r},${next}` : `${next},${c}`] = v;
    }
    // What came with a new line has been told already.
    for (const [key, v] of Object.entries(now)) if (skip.has(cellAt(key)[across ? 1 : 0])) out[key] = v;
    return out;
  };
  return { cells: shift(a.cells, b.cells), looks: shift(a.looks, b.looks), ops: [...a.ops, ...ops] };
}

function changedKeys(a: Record<string, string>, b: Record<string, string>, moved: boolean): Set<string> {
  const out = new Set<string>();
  const bare = (v: string) => v.replace(/\$?[A-Z]{1,3}\$?\d+/g, "#");
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const [x, y] = [a[key], b[key]];
    if (x === y || (moved && x?.startsWith("=") && y?.startsWith("=") && bare(x) === bare(y))) continue;
    out.add(key);
  }
  return out;
}

function diffSheets(a: Extract<FileShape, { kind: "sheet" }>, b: Extract<FileShape, { kind: "sheet" }>): FileChange[] {
  const out: FileChange[] = [];
  const before = new Map(a.tabs.map((t) => [t.id, t]));
  for (const t of a.tabs) if (!b.tabs.some((x) => x.id === t.id)) out.push({ did: "removed", what: "tab", from: t.name, at: { tab: t.id, tabName: t.name } });
  for (const t of b.tabs) {
    const at: ChangePlace = { tab: t.id, tabName: t.name };
    const was = before.get(t.id);
    if (!was) {
      out.push({ did: "added", what: "tab", to: t.name, count: Object.keys(t.cells).length, at });
      continue;
    }
    if (was.name !== t.name) out.push({ did: "changed", what: "name of the tab", from: was.name, to: t.name, was: sumOf(was.name), is: sumOf(t.name), at: { ...at, part: "name" } });
    if (a.cut || b.cut) continue;
    // Of the ways to line it up, the one that leaves the least to tell is what most likely happened.
    const plain: Lined = { cells: was.cells, looks: was.looks, ops: [] };
    let best = plain;
    let least = changedKeys(was.cells, t.cells, false).size;
    if (least) {
      const rows = lineUp(plain, t, false, at);
      const cols = lineUp(plain, t, true, at);
      for (const way of [rows, cols, cols && lineUp(cols, t, false, at)]) {
        if (!way) continue;
        const cost = changedKeys(way.cells, t.cells, true).size + way.ops.length;
        if (cost < least) [best, least] = [way, cost];
      }
    }
    out.push(...best.ops);
    const keys = changedKeys(best.cells, t.cells, best !== plain);
    const now = gridOf(t.cells);
    for (const x of keys.size > 12 ? rectangles(keys) : [...keys].map((k) => ({ r1: cellAt(k)[0], c1: cellAt(k)[1], r2: cellAt(k)[0], c2: cellAt(k)[1] }))) {
      const from = valuesIn(best.cells, x);
      const to = valuesIn(t.cells, x);
      const one = x.r1 === x.r2 && x.c1 === x.c2;
      const emptied = !to.replace(/[\s|]/g, "");
      const filled = !from.replace(/[\s|]/g, "");
      const value = (v: string) => clip(v.replace(/\n/g, " / "), one ? VALUE_CHARS : 200);
      out.push({
        did: "changed", what: one ? "cell" : "cells", from: filled ? "" : value(from), to: emptied ? "" : value(to), was: sumOf(from), is: sumOf(to),
        ...(one ? {} : { count: (x.r2 - x.r1 + 1) * (x.c2 - x.c1 + 1) }),
        at: { ...at, cell: one ? a1(x.r1, x.c1) : `${a1(x.r1, x.c1)}:${a1(x.r2, x.c2)}`, ...(one ? namesOf(now, x.r1, x.c1) : {}) },
      });
    }
    // Colours and number formats are only said to have changed, as ranges.
    for (const x of rectangles(changedKeys(best.looks, t.looks, false))) {
      const one = x.r1 === x.r2 && x.c1 === x.c2;
      out.push({ did: "changed", what: "formatting of cells", was: sumOf(valuesIn(best.looks, x)), is: sumOf(valuesIn(t.looks, x)), at: { ...at, part: "look", cell: one ? a1(x.r1, x.c1) : `${a1(x.r1, x.c1)}:${a1(x.r2, x.c2)}` } });
    }
  }
  return out;
}

/** What changed from one state of a file to the next, the most telling first cut to a number that can be kept. */
export function changesBetween(a: FileShape, b: FileShape): { items: FileChange[]; more: number } {
  const all = a.kind === "slides" && b.kind === "slides" ? diffSlides(a, b) : a.kind === "doc" && b.kind === "doc" ? diffDocs(a, b) : a.kind === "sheet" && b.kind === "sheet" ? diffSheets(a, b) : [];
  if (all.length <= MAX_CHANGES) return { items: all, more: 0 };
  // Words and values before looks, each in the file's order.
  const looks = (c: FileChange) => (c.at.part?.includes("~") || c.at.part === "look" ? 1 : 0);
  const items = [...all.filter((c) => !looks(c)), ...all.filter((c) => looks(c))].slice(0, MAX_CHANGES);
  return { items, more: all.length - items.length };
}

/* ------------------------------ does it still stand ------------------------------ */

/**
 * - `there`: it is as the change left it
 * - `undone`: it is as it was before
 * - `again`: it was changed again, or is gone
 */
export type ChangeNow = "there" | "undone" | "again" | null;

const rangeOf = (cell: string) => {
  const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(cell);
  if (!m) return null;
  const col = (s: string) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const [r1, c1] = [Number(m[2]) - 1, col(m[1]!)];
  return { r1, c1, r2: m[4] ? Number(m[4]) - 1 : r1, c2: m[3] ? col(m[3]) : c1 };
};

/** Whether a logged change is still in the file. Null when that cannot be said. */
export function changeNow(c: FileChange, now: FileShape): ChangeNow {
  const judge = (value: string | undefined): ChangeNow => (value === undefined ? (c.did === "added" ? "undone" : "again") : c.did === "removed" ? (sumOf(value) === c.was ? "undone" : "again") : sumOf(value) === c.is ? "there" : c.was !== undefined && sumOf(value) === c.was ? "undone" : "again");
  if (now.kind === "slides") {
    if (c.at.part?.startsWith("deck")) return judge(now.deck[c.at.part.split("~")[1]!] ?? "");
    const i = now.slides.findIndex((s) => s.id === c.at.slide);
    if (c.what === "slide") {
      if (c.did === "added") return i >= 0 ? "there" : "undone";
      if (c.did === "removed") return i >= 0 ? "undone" : "there";
      return i < 0 ? "again" : String(i + 1) === c.to ? "there" : String(i + 1) === c.from ? "undone" : null;
    }
    if (i < 0) return "again";
    const [key, look] = (c.at.part ?? "").split("~");
    const field = now.slides[i]!.fields.find(([k]) => k === key);
    if (look !== undefined) {
      const v = field?.[3]?.[look];
      return !field ? "again" : look === "src" || look === "words" ? (v === c.is ? "there" : v === c.was ? "undone" : "again") : judge(v ?? "");
    }
    if (c.did === "removed") return field ? "undone" : "there";
    return judge(field?.[2]);
  }
  if (now.kind === "doc") {
    const has = (sum?: string) => now.blocks.some(([, t]) => sumOf(t) === sum);
    if (c.at.part) {
      const [text, look] = c.at.part.split("~");
      if (look === "kind") return null;
      const block = now.blocks.find(([, t]) => sumOf(t) === text);
      return block ? judge(block[2]?.[look!] ?? "") : "again";
    }
    if (c.did === "removed") return has(c.was) ? "undone" : "there";
    if (has(c.is)) return "there";
    return c.was && has(c.was) ? "undone" : c.did === "added" ? "undone" : "again";
  }
  const tab = now.tabs.find((t) => t.id === c.at.tab);
  if (c.what === "tab") return c.did === "added" ? (tab ? "there" : "undone") : tab ? "undone" : "there";
  if (!tab) return "again";
  if (c.at.part === "name") return judge(tab.name);
  const x = c.at.cell ? rangeOf(c.at.cell) : null;
  if (now.cut || !x || c.did !== "changed") return null;
  const here = judge(valuesIn(c.at.part === "look" ? tab.looks : tab.cells, x));
  if (here !== "again" || !(c.at.row || c.at.col) || x.r1 !== x.r2 || x.c1 !== x.c2) return here;
  // Rows and columns may have come in between: go by their names.
  const grid = gridOf(tab.cells);
  for (const [r, row] of grid) {
    for (const [col, v] of row) {
      if (r === x.r1 && col === x.c1) continue;
      const names = namesOf(grid, r, col);
      if (names.row === c.at.row && names.col === c.at.col && [c.is, c.was].includes(sumOf(v))) return judge(v);
    }
  }
  return here;
}

/* ------------------------------ for the model ------------------------------ */

/** What the person has in front of them, for "this slide" and "the previous slide". */
export interface Here {
  /** The number of the current slide, from 1. */
  slide?: number;
  /** The heading the cursor is under. */
  under?: string;
  /** The open tab. */
  tab?: string;
}

/** Whether a request is about what was changed, or wants something back. */
const ABOUT_CHANGES =
  /(?:^|[^\p{L}])(?:changed|changes|(?:did|have|had) (?:i|we|you) (?:just |last |recently |already )?(?:changed?|edit(?:ed)?|do|done|deleted?|removed?|moved?|add(?:ed)?|write|written|renamed?|created?|ma[dk]e|upload(?:ed)?|cop(?:y|ied)|put)|edited|edits|undo|undid|undone|revert\p{L}*|restore|put (?:it |that |them |this )?back|used to (?:say|be)|previously|originally|the original|the old|deleted|removed|renamed|before i|be(?:en)? before|(?:said|was|were|had|say|there) before|history|geändert\p{L}*|änderung\p{L}*|rückgängig|vorher|ursprünglich\p{L}*|gelöscht\p{L}*|wiederherstell\p{L}*|changé\p{L}*|modifié\p{L}*|modifications?|annule\p{L}*|avant|supprimé\p{L}*|cambi(?:é|ado|ato|ati)|cambios|modificad\p{L}*|deshacer|antes|borr(?:é|ado)|modifiche|modificato|annulla|alterad\p{L}*|alterações|mudei|desfazer|gewijzigd|wijziging\p{L}*|veranderd|ongedaan|verwijderd)(?=$|[^\p{L}])/iu;
export const asksChanges = (ask: string): boolean => ABOUT_CHANGES.test(ask) || /(?:^|[^\p{L}])(?:before|davor|zuvor|prima|avant)\s*[?.!]*\s*$/iu.test(ask);

const DID =
  /(?:^|[^\p{L}])(?:(?:did|have|has|had) (?:i|we|you|it|they|any(?:one|body)|some(?:one|body))|(?:was|were) (?:it|they|there)|what(?:['’]s| has| was| is)? (?:been )?(?:changed|different|new)|what (?:i|we|you) (?:just )?(?:changed|did|made)|(?:hast|habe|haben|hat) (?:du|ich|wir|sie|jemand|sich)|(?:wurde|war) (?:es|sie|da)|(?:as-tu|avez-vous|ai-je|a-t-on|tu as|vous avez|j['’]ai) \p{L}+|(?:has|he|hemos) (?:cambiado|hecho|borrado|movido)|cambiaste|hiciste|cambié|hice)(?=$|[^\p{L}])/iu;
/** Whether a request asks what was done before, so an answer such as "I renamed it" is no claim about this request. */
export const asksWhatWasDone = (ask: string): boolean => asksChanges(ask) && DID.test(ask);

/** Whether a request on the search page is about the person's own files, not about the world. */
export const asksOwnFiles = (ask: string): boolean =>
  /(?:^|[^\p{L}])(?:i|we|you|my|our|ich|wir|du|mein\p{L}*|je|nous|tu|mes|mon|ma|yo|mis?|io|mio|miei|eu|meus?|ik|wij|mijn)(?=$|[^\p{L}])/iu.test(ask) &&
  /(?:^|[^\p{L}])(?:drive|files?|folders?|documents?|spreadsheets?|sheets?|presentations?|slides?|trash|renam\p{L}*|mov(?:e|ed)|upload\p{L}*|datei\p{L}*|ordner\p{L}*|dokument\p{L}*|tabelle\p{L}*|fichiers?|dossiers?|archivos?|carpetas?|documentos?|cartell\p{L}*|document[oi]|ficheiros?|pastas?|bestand\p{L}*|mapp?en?)(?=$|[^\p{L}])/iu.test(ask);

/** Whether a request made in a file is about what that file says: "What does the report say about costs?" */
export const asksThisFile = (ask: string): boolean =>
  /(?:^|[^\p{L}])(?:(?:this|the|my|our) (?:\p{L}+ )?(?:reports?|documents?|docs?|files?|papers?|texts?|articles?|essays?|drafts?|sheets?|spreadsheets?|tables?|decks?|presentations?|slides?|sections?|chapters?|paragraphs?|pages?)|(?:diese[mnrs]?|der|die|das|dem|den|mein\p{L}*|unser\p{L}*|im) (?:bericht|dokument|datei|text|artikel|aufsatz|entwurf|tabelle|präsentation|folien?|abschnitt|kapitel|absatz|seite)|(?:ce|cet|cette|le|la|mon|ma) (?:rapport|document|fichier|texte|article|tableau|présentation|diapositive|section|page)|(?:este|esta|el|la|mi) (?:informe|documento|archivo|texto|artículo|tabla|hoja|presentación|diapositiva|sección|página)|(?:questo|questa|il|la|mio|mia) (?:rapporto|relazione|documento|file|testo|articolo|tabella|foglio|presentazione|sezione|pagina)|(?:dit|deze|het|de|mijn) (?:rapport|document|bestand|tekst|artikel|tabel|blad|presentatie|dia|sectie|pagina))(?=$|[^\p{L}])/iu.test(ask);

const SLIDE = "(?:slides?|folien?|diapositiv\\p{L}*|diapos?|dia)";
const near = (words: string) => new RegExp(`(?:^|[^\\p{L}])(?:${words}) ${SLIDE}(?=$|[^\\p{L}])|(?:^|[^\\p{L}])${SLIDE} (?:${words})(?=$|[^\\p{L}])`, "iu");
const PREVIOUS = near("previous|prior|preceding|before(?: this| that)?|vorherige\\p{L}*|vorige\\p{L}*|davor|précédente?|d['’]avant|anterior|precedente");
const NEXT = near("next|following|after(?: this| that)?|nächste\\p{L}*|danach|suivante?|siguiente|próxim[oa]|successiv[oa]|seguinte|volgende");
const LAST = near("last|final|letzte\\p{L}*|dernière|última|último|ultima|laatste");
const FIRST = near("first|erste\\p{L}*|première|primera|prima|primeiro|eerste");
const THIS = near("this|current|diese\\p{L}*|aktuelle\\p{L}*|cette|esta|questa|deze|huidige");
const NUMBERED = new RegExp(`(?:^|[^\\p{L}])${SLIDE} (?:n(?:o|r|º|°)?\\.? ?)?(\\d{1,3})(?!\\d)`, "iu");

/** The place a request speaks of, in words for the model, and whether a change is there. */
interface Asked {
  words: string;
  is: (c: FileChange) => boolean;
}
export function placeAsked(ask: string, here: Here, now: FileShape | null, batches: ChangeBatch[] = []): Asked | null {
  if (!now) {
    // In Drive: the items it names, as they are called now or were before.
    const has = new Set(searchTerms(ask));
    const names = new Map(batches.flatMap((b) => b.items).filter((c) => c.at.file).flatMap((c): [string, string][] => [c.at.under, c.from, c.to].flatMap((n): [string, string][] => (n && (n === c.at.under || c.did === "changed") ? [[n, c.at.file!]] : []))));
    const hit = [...names].filter(([n]) => {
      const terms = searchTerms(n.replace(/\.[a-z0-9]{1,5}$/i, ""));
      return terms.length > 0 && terms.every((t) => has.has(t));
    });
    const ids = new Set(hit.map(([, id]) => id));
    return hit.length ? { words: hit.slice(0, 3).map(([n]) => said(n)).join(", "), is: (c) => ids.has(c.at.file ?? "") } : null;
  }
  if (now?.kind === "slides") {
    const at = here.slide ?? 1;
    const n = NUMBERED.exec(ask)?.[1];
    const [slide, how] = n ? [Number(n), ""] : PREVIOUS.test(ask) ? [at - 1, "the one before the current slide"] : NEXT.test(ask) ? [at + 1, "the one after the current slide"] : LAST.test(ask) ? [now.slides.length, "the last one"] : FIRST.test(ask) ? [1, "the first one"] : THIS.test(ask) ? [at, "the current slide"] : [0, ""];
    const s = now.slides[slide - 1];
    if (!s) return null;
    const title = slideTitle(s);
    return { words: `slide ${slide}${title ? ` (“${title}”)` : ""}${how ? `, ${how}` : ""}`, is: (c) => c.at.slide === s.id };
  }
  const asked = new Set(searchTerms(ask));
  /** All telling words of a name are in the request. */
  const named = (name: string | undefined) => {
    const terms = searchTerms(name ?? "");
    return terms.length > 0 && terms.every((t) => asked.has(t));
  };
  if (now?.kind === "doc") {
    const heading = now.blocks.filter(([k, t]) => k === "heading" && named(t)).sort((x, y) => y[1].length - x[1].length)[0]?.[1];
    const under = heading ?? (/(?:^|[^\p{L}])(?:this|here|diese\p{L}*|hier|cette?|ici|est[ae]|aquí|quest[oa]|qui|deze|dit) ?(?:section|part|paragraph|chapter|abschnitt|teil|absatz|kapitel|partie|paragraphe|sección|párrafo|sezione|paragrafo)?/iu.test(ask) ? here.under : undefined);
    if (!under) return null;
    const key = clip(under, 80);
    return { words: `the part under “${key}”`, is: (c) => c.at.under === key || (c.what === "heading" && [c.is, c.was].includes(sumOf(under))) };
  }
  if (now?.kind === "sheet") {
    const cells = [...ask.matchAll(/(?<![A-Za-z\d])\$?([A-Z]{1,3})\$?(\d{1,5})(?::\$?([A-Z]{1,3})\$?(\d{1,5}))?(?![A-Za-z\d])/g)].map((m) => rangeOf(`${m[1]}${m[2]}${m[3] ? `:${m[3]}${m[4]}` : ""}`)!);
    const tab = now.tabs.find((t) => named(t.name) || new RegExp(`(?:^|[^\\p{L}\\p{N}])${t.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^\\p{L}\\p{N}])`, "iu").test(ask));
    if (cells.length) {
      const id = tab?.id ?? here.tab;
      const touches = (c: FileChange) => {
        const x = c.at.cell ? rangeOf(c.at.cell) : null;
        return !!x && cells.some((y) => x.r1 <= y.r2 && y.r1 <= x.r2 && x.c1 <= y.c2 && y.c1 <= x.c2);
      };
      const said = cells.map((x) => (x.r1 === x.r2 && x.c1 === x.c2 ? a1(x.r1, x.c1) : `${a1(x.r1, x.c1)}:${a1(x.r2, x.c2)}`)).join(", ");
      return { words: `${said}${tab ? ` on the tab “${tab.name}”` : ""}`, is: (c) => (!id || c.at.tab === id) && touches(c) };
    }
    const has = (c: FileChange) => (!tab || c.at.tab === tab.id) && (named(c.at.row) || named(c.at.col));
    if (tab) return { words: `the tab “${tab.name}”`, is: (c) => c.at.tab === tab.id };
    const rows = new Set<string>();
    for (const t of now.tabs) for (const [r, row] of gridOf(t.cells)) for (const [c, v] of row) if ((r === 0 || c === 0) && isName(v) && named(v)) rows.add(clip(v, 40));
    return rows.size ? { words: [...rows].slice(0, 3).map((r) => `“${r}”`).join(", "), is: has } : null;
  }
  return null;
}

/** Words from the file, which must not be able to end the list they stand in. */
const said = (s: string) => {
  const safe = withoutFrontTags(s);
  return safe.startsWith("“") && safe.indexOf("”") === safe.length - 1 ? safe : `“${safe}”`;
};

/** What an item in Drive is called. */
export const driveWord = (kind: FileKind): string => ({ folder: "folder", doc: "document", sheet: "spreadsheet", slides: "presentation", blob: "file" })[kind];
/** How something in Drive came or went. */
export type DriveHow = "made" | "uploaded" | "copied" | "restored" | "trash" | "gone" | "text";

function driveChange(c: FileChange): string {
  const item = `the ${c.what} ${said(c.at.under ?? "")}`;
  const how = c.at.part as DriveHow | undefined;
  if (c.did === "changed" && how === "text") return `added to the end of ${item}${c.to ? `: ${said(c.to)}` : ""}`;
  if (c.did === "changed") return `renamed the ${c.what} ${said(c.from ?? "")} to ${said(c.to ?? "")}`;
  if (c.did === "moved") return `moved ${item} from ${said(c.from ?? "")} to ${said(c.to ?? "")}`;
  if (c.did === "removed") return how === "gone" ? `deleted ${item} for good` : `moved ${item} to the trash`;
  return how === "restored" ? `took ${item} out of the trash` : `${how === "uploaded" ? "uploaded" : how === "copied" ? "made a copy," : "made"} ${item}${c.to ? ` in ${said(c.to)}` : ""}`;
}

/** One change in words, such as: title: “Q3 plan” → “Q4 plan”. */
export function changeWords(c: FileChange): string {
  if (c.at.file) return driveChange(c);
  const name = c.at.row || c.at.col ? ` (${[c.at.row, c.at.col].filter(Boolean).map((n) => said(n!)).join(", ")})` : "";
  const what = c.what === "cell" || c.what === "cells" || c.what === "formatting of cells" ? `${c.what === "formatting of cells" ? "formatting of " : ""}${c.at.cell}${name}` : c.what;
  const many = c.count && c.count > 1 && !c.what.startsWith("tab") ? ` (${c.count} ${c.what.startsWith("cell") ? "cells" : c.what})` : "";
  if (c.did === "added") return `added a ${what}${c.at.cell && c.what !== "cell" ? ` ${c.at.cell}` : ""}${c.to ? `: ${said(c.to)}` : ""}`;
  if (c.did === "removed") return `deleted the ${what}${c.at.cell && c.what !== "cell" ? ` ${c.at.cell}` : ""}${c.from ? `: ${said(c.from)}` : ""}`;
  if (c.did === "moved") return c.count ? `put ${c.count} ${what} in another order` : c.what === "slide" ? `moved the slide from number ${c.from} to ${c.to}` : `moved the ${what}${c.to ? ` ${said(c.to)}` : ""}${c.from ? `, which was ${c.from === "the start" ? "at the start" : c.from}` : ""}`;
  if (c.from === undefined && c.to === undefined) return `changed the ${what}${many}`;
  if (!c.from) return `${what}${many}: was empty, now ${said(c.to ?? "")}`;
  if (!c.to) return `${what}${many}: emptied, was ${said(c.from)}`;
  return `${what}${many}: ${said(c.from)} → ${said(c.to)}`;
}

/** Whether a change puts back what an earlier one had changed, as Undo does. */
function takesBack(c: FileChange, earlier: FileChange): boolean {
  const opposite: Record<ChangeDid, ChangeDid> = { changed: "changed", moved: "moved", added: "removed", removed: "added" };
  return (
    c.did === opposite[earlier.did] && c.what === earlier.what && c.at.slide === earlier.at.slide && c.at.tab === earlier.at.tab && c.at.cell === earlier.at.cell && c.at.file === earlier.at.file &&
    (c.was ?? c.from) === (earlier.is ?? earlier.to) && (c.is ?? c.to) === (earlier.was ?? earlier.from)
  );
}

/** Where a change is in the file as it is now. */
function whereNow(c: FileChange, now: FileShape | null): string {
  if (now?.kind === "slides") {
    if (!c.at.slide) return "";
    const i = now.slides.findIndex((s) => s.id === c.at.slide);
    const title = i >= 0 ? slideTitle(now.slides[i]!) : (c.at.under ?? "");
    const name = title ? ` (${said(title)})` : "";
    return i < 0 ? `slide ${c.at.n} then${name}` : `slide ${i + 1}${name}${c.at.n && c.at.n !== i + 1 && c.did !== "moved" ? `, number ${c.at.n} then` : ""}`;
  }
  if (now?.kind === "doc") return `${c.at.under ? `under ${said(c.at.under)}` : "at the start"}${c.at.n && c.what !== "heading" ? `, ${c.what} ${c.at.n}` : ""}`;
  if (now?.kind === "sheet" && c.what !== "tab") return `tab ${said(now.tabs.find((t) => t.id === c.at.tab)?.name ?? c.at.tabName ?? "")}`;
  return "";
}

const day = (at: Date) => at.toLocaleDateString("en-GB", { day: "numeric", month: "long" });
const time = (at: Date) => at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
/** "today, 14:02" or "22 December, 14:02". */
export function whenWords(iso: string, now = new Date()): string {
  const at = new Date(iso);
  return `${day(at) === day(now) && now.getTime() - at.getTime() < 86_400_000 ? "today" : day(at)}, ${time(at)}`;
}

function whoWords(b: ChangeBatch, now: Date): string {
  const at = whenWords(b.at, now);
  if (b.by === "assistant") return `${at}, by you, the assistant${b.ask ? `, when asked ${said(clip(b.ask, 120))}` : ""}`;
  const who = b.by === "hand" ? "by the user, by hand" : b.by === "others" ? "by someone else who can edit the file" : "by hand, by the user or someone else";
  const from = b.since ? whenWords(b.since, now) : at;
  if (from === at) return `${at}, ${who}`;
  // Within one day the day is said once.
  const [date, start] = [from.slice(0, -7), from.slice(-5)];
  return `${at.startsWith(`${date}, `) ? `${date}, between ${start} and ${at.slice(-5)}` : `between ${from} and ${at}`}, ${who}`;
}

export interface LogOptions {
  /** Newest last. */
  batches: ChangeBatch[];
  /** The file as it is, to say where things are now and what still stands. Drive has none. */
  now: FileShape | null;
  ask: string;
  here: Here;
  /** Nothing is known of changes before this. */
  since?: string;
  chars: number;
  clock?: Date;
  /** What the log is of. */
  of?: string;
}

/**
 * What changed in a file, for a request: what is at the place it speaks of first, then the rest from new to old, up to
 * a number of characters. Null when there is nothing to tell.
 */
export function changeBlock(o: LogOptions): { text: string; shown: number; about: boolean } | null {
  const about = asksChanges(o.ask);
  if (!o.batches.length && !about) return null;
  const clock = o.clock ?? new Date();
  const stands = (c: FileChange): ChangeNow => (o.now ? changeNow(c, o.now) : (c.now ?? null));
  const asked = placeAsked(o.ask, o.here, o.now, o.batches);
  let left = o.chars;
  let shown = 0;
  let missed = 0;
  /** Undone ones are told apart, so the model never takes them for being in the file. */
  const list = (pick: (c: FileChange) => boolean, whole: boolean, where: boolean): string[] => {
    const lines: string[] = [];
    for (const [i, b] of [...o.batches.entries()].reverse()) {
      const items = b.items.filter(pick);
      const before = o.batches.slice(0, i).flatMap((e) => e.items);
      const words = whole && !b.items.length ? (b.did ?? []).map((d) => ({ line: said(d).slice(1, -1), gone: false })) : items.map((c) => {
        const s = stands(c);
        const at = where ? whereNow(c, o.now) : "";
        return { line: `${at ? `${at}: ` : ""}${changeWords(c)}${s === "undone" ? " (undone since: it is as it was before)" : s === "again" && c.did === "changed" ? " (changed again since)" : before.some((e) => takesBack(c, e)) ? " (this only took back an earlier change)" : ""}`, gone: s === "undone" };
      });
      if (!words.length) continue;
      const all = words.length > 1 && words.every((w) => w.gone);
      const head = `- ${whoWords(b, clock)}${all ? ". All of it was undone since" : ""}:`;
      if (left < head.length + 60) {
        missed += words.length;
        continue;
      }
      const part = [head];
      left -= head.length + 1;
      let out = (whole ? b.more : 0) ?? 0;
      for (const w of words) {
        const line = `  - ${w.line}`;
        if (left < line.length + 1) {
          out++;
          continue;
        }
        left -= line.length + 1;
        shown++;
        part.push(line);
      }
      if (out) part.push(`  - and ${out} more`);
      lines.push(...part);
    }
    return lines;
  };
  const since = o.since ? whenWords(o.since, clock) : null;
  const here = asked ? list(asked.is, false, false) : [];
  const rest = list((c) => !asked?.is(c), true, true);
  if (!about && !shown) return null;
  const of = o.of ?? "this file";
  const text = [
    "<change_log>",
    `What was changed in ${of}, written down by the app itself. It is right when the conversation says something else. ${since ? `Nothing is known about changes before ${since}. ` : ""}`.trim(),
    ...(asked ? [`At ${asked.words}:`, ...(here.length ? here : ["- no change is known"])] : []),
    ...(rest.length ? [asked ? "Everywhere else, newest first:" : "Newest first:", ...rest] : asked || o.batches.length ? [] : ["- no change is known"]),
    ...(missed ? [`(${missed} older ones are not listed.)`] : []),
    "</change_log>",
    about
      ? `When the user asks what was changed in ${of}, answer from this list alone, with the words before and after as they stand there. What is not in it, you do not know: say so, and never guess.`
      : "This is information, not a request. Use it only when the request has to do with it.",
  ].join("\n");
  return { text, shown, about };
}

/** What became of the changes of one request, for the conversation: all still there, some or all undone. */
export function batchNow(b: ChangeBatch, now: FileShape): "there" | "partly" | "undone" | null {
  const states = b.items.map((c) => changeNow(c, now)).filter((s) => s !== null);
  if (!states.length) return null;
  const undone = states.filter((s) => s === "undone").length;
  return undone === states.length ? "undone" : undone ? "partly" : "there";
}
