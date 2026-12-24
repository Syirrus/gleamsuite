import * as Y from "yjs";
import {
  SLIDES_LIST,
  SLIDES_META,
  SLIDE_H,
  SLIDE_THEMES,
  SLIDE_W,
  SLIDES_CELLS,
  copyElements,
  followLines,
  fromMarkdown,
  joinTable,
  layoutElements,
  letGo,
  newId,
  readTableCells,
  textInsets,
  withParas,
  type MasterSlide,
  type SlideElement,
  type SlideLayout,
  type TableCell,
  type TextPara,
  type VAlign,
} from "@gleamsuite/core";
import { cellId, settleTable, tableLayout, withBox } from "./tableLayout";

/** Transaction origin of this user's edits; the undo manager tracks only this. */
export const LOCAL_ORIGIN = "slides-local";

export interface SlideData {
  id: string;
  layout: SlideLayout;
  background: string;
  notes: string;
  /** How the slide comes in when presenting. Absent means it simply appears. */
  transition?: SlideTransition;
  /** Left out when presenting (Skip slide), but kept in the deck, its export and print. */
  skip?: boolean;
  /** Sorted back to front. */
  elements: SlideElement[];
}

export type SlideTransition = "fade" | "slide";
export const TRANSITIONS: { id: SlideTransition | ""; label: string }[] = [
  { id: "", label: "No transition" },
  { id: "fade", label: "Fade" },
  { id: "slide", label: "Slide in" },
];
export const isTransition = (v: unknown): v is SlideTransition => v === "fade" || v === "slide";

export const LAYOUTS: { id: SlideLayout; label: string }[] = [
  { id: "title", label: "Title" },
  { id: "title-content", label: "Title and content" },
  { id: "two-column", label: "Two columns" },
  { id: "section", label: "Section header" },
  { id: "blank", label: "Blank" },
];

const LAYOUT_IDS = new Set<string>(LAYOUTS.map((l) => l.id));
export const isLayout = (v: unknown): v is SlideLayout => typeof v === "string" && LAYOUT_IDS.has(v);

export const slidesArray = (doc: Y.Doc) => doc.getArray<Y.Map<unknown>>(SLIDES_LIST);
/** The cells of every table in the deck. */
export const cellsMap = (doc: Y.Doc) => doc.getMap<TableCell>(SLIDES_CELLS);
export const metaMap = (doc: Y.Doc) => doc.getMap<unknown>(SLIDES_META);

export const DEFAULT_MASTER: MasterSlide = SLIDE_THEMES[0]!.master;

function elementsMap(slide: Y.Map<unknown>): Y.Map<SlideElement> | null {
  const els = slide.get("elements");
  return els instanceof Y.Map ? (els as Y.Map<SlideElement>) : null;
}

interface JoinedTable {
  cells: TableCell[];
  keys: string;
  master: MasterSlide;
  el: SlideElement;
}

/** Tables as they were last put together, so a slide that did not change is not drawn again. */
const joined = new WeakMap<SlideElement, JoinedTable>();

function wholeTable(el: SlideElement, own: Record<string, TableCell>, master: MasterSlide): SlideElement | null {
  const cells = Object.values(own);
  const keys = Object.keys(own).join();
  const kept = joined.get(el);
  if (kept && kept.master === master && kept.keys === keys && kept.cells.every((c, i) => c === cells[i])) return kept.el;
  const table = joinTable(el, own);
  if (!table) return null;
  const whole = settleTable({ ...el, table }, master);
  joined.set(el, { cells, keys, master, el: whole });
  return whole;
}

function readSlideWith(slide: Y.Map<unknown>, tables: Map<string, Record<string, TableCell>>, master: MasterSlide): SlideData {
  const elements: SlideElement[] = [];
  elementsMap(slide)?.forEach((e) => {
    if (!e || typeof e !== "object" || typeof e.id !== "string") return;
    const el = e.type === "table" ? wholeTable(e, tables.get(e.id) ?? {}, master) : e;
    if (el) elements.push(el);
  });
  elements.sort((a, b) => (a.z ?? 0) - (b.z ?? 0) || (a.id < b.id ? -1 : 1));
  const layout = slide.get("layout");
  const background = slide.get("background");
  const notes = slide.get("notes");
  return {
    id: String(slide.get("id") ?? ""),
    layout: isLayout(layout) ? layout : "blank",
    background: typeof background === "string" ? background : "",
    notes: typeof notes === "string" ? notes : "",
    ...(isTransition(slide.get("transition")) ? { transition: slide.get("transition") as SlideTransition } : {}),
    ...(slide.get("skip") === true ? { skip: true } : {}),
    elements: followLines(elements),
  };
}

const reader = (doc: Y.Doc) => {
  const tables = readTableCells(doc);
  const master = readMaster(doc);
  return (slide: Y.Map<unknown>) => readSlideWith(slide, tables, master);
};

export function readSlides(doc: Y.Doc): SlideData[] {
  // Anything that is not a slide is passed over, so that one bad entry does not keep the deck from opening.
  return slidesArray(doc).toArray().filter((s) => s instanceof Y.Map).map(reader(doc)).filter((s) => s.id);
}

const masters = new WeakMap<object, MasterSlide>();

export function readMaster(doc: Y.Doc): MasterSlide {
  const stored = metaMap(doc).get("master");
  if (!stored || typeof stored !== "object") return DEFAULT_MASTER;
  let master = masters.get(stored);
  if (!master) masters.set(stored, (master = { ...DEFAULT_MASTER, ...(stored as Partial<MasterSlide>) }));
  return master;
}

export function readThemeId(doc: Y.Doc): string {
  const theme = metaMap(doc).get("theme");
  return typeof theme === "string" ? theme : SLIDE_THEMES[0]!.id;
}

function findSlide(doc: Y.Doc, id: string): { slide: Y.Map<unknown>; index: number } | null {
  const arr = slidesArray(doc);
  for (let i = 0; i < arr.length; i++) {
    const slide = arr.get(i);
    if (slide instanceof Y.Map && slide.get("id") === id) return { slide, index: i };
  }
  return null;
}

/** Writes an element. The cells of a table go into entries of their own, and only those that changed are written. */
function store(doc: Y.Doc, map: Y.Map<SlideElement>, el: SlideElement): void {
  if (el.type !== "table" || !el.table) {
    map.set(el.id, clean(el));
    return;
  }
  const { cells, ...frame } = el.table;
  const all = cellsMap(doc);
  const slots = new Set(Object.keys(cells));
  all.forEach((_, key) => {
    if (key.startsWith(`${el.id}/`) && !slots.has(key.slice(el.id.length + 1))) all.delete(key);
  });
  for (const [slot, cell] of Object.entries(cells)) {
    const key = `${el.id}/${slot}`;
    if (JSON.stringify(all.get(key)) !== JSON.stringify(cell)) all.set(key, cell);
  }
  const next = clean({ ...el, table: { ...clean(frame), cells: {} } });
  // Its size follows from its rows and columns whenever it is read. Were a taller row a change to the table, typing in a
  // cell would bring back a row that someone else is taking out.
  const known = (e: SlideElement | undefined) => JSON.stringify(e && { ...e, w: 0, h: 0 });
  // A map that is not part of a deck yet cannot be read.
  if (!map.doc || known(map.get(el.id)) !== known(next)) map.set(el.id, next);
}

/** Takes elements out together with the cells of those that are tables. */
function drop(doc: Y.Doc, map: Y.Map<SlideElement>, ids: string[]): void {
  const gone = new Set(ids.filter((id) => map.get(id)?.type === "table"));
  for (const id of ids) map.delete(id);
  if (!gone.size) return;
  const all = cellsMap(doc);
  all.forEach((_, key) => {
    if (gone.has(key.slice(0, key.indexOf("/")))) all.delete(key);
  });
}

/** A slide to put into `doc`. Call it inside the change that inserts it: cells of its tables are written right away. */
export function buildSlide(doc: Y.Doc, data: Omit<SlideData, "id"> & { id?: string }): Y.Map<unknown> {
  const slide = new Y.Map<unknown>();
  slide.set("id", data.id ?? newId());
  slide.set("layout", data.layout);
  slide.set("background", data.background);
  slide.set("notes", data.notes);
  if (data.transition) slide.set("transition", data.transition);
  if (data.skip) slide.set("skip", true);
  const elements = new Y.Map<SlideElement>();
  for (const e of data.elements) store(doc, elements, e);
  slide.set("elements", elements);
  return slide;
}

/** Drops keys whose value is undefined so they are not stored. */
export function clean<T extends object>(obj: T): T {
  const out = { ...obj } as Record<string, unknown>;
  for (const key of Object.keys(out)) if (out[key] === undefined) delete out[key];
  return out as T;
}

const tx = (doc: Y.Doc, fn: () => void) => doc.transact(fn, LOCAL_ORIGIN);

export function addSlide(doc: Y.Doc, layout: SlideLayout, at: number): string {
  const id = newId();
  tx(doc, () => {
    const arr = slidesArray(doc);
    const slide = buildSlide(doc, { id, layout, background: "", notes: "", elements: layoutElements(layout) });
    arr.insert(Math.max(0, Math.min(at, arr.length)), [slide]);
  });
  return id;
}

export function duplicateSlide(doc: Y.Doc, id: string): string | null {
  const found = findSlide(doc, id);
  if (!found) return null;
  const data = reader(doc)(found.slide);
  const copyId = newId();
  tx(doc, () => {
    const copy = buildSlide(doc, { ...data, id: copyId, elements: copyElements(data.elements, newId) });
    slidesArray(doc).insert(found.index + 1, [copy]);
  });
  return copyId;
}

export function deleteSlide(doc: Y.Doc, id: string): void {
  const found = findSlide(doc, id);
  if (!found) return;
  tx(doc, () => {
    const map = elementsMap(found.slide);
    if (map) drop(doc, map, Array.from(map.keys()));
    slidesArray(doc).delete(found.index, 1);
  });
}

export function moveSlide(doc: Y.Doc, from: number, to: number): void {
  const arr = slidesArray(doc);
  if (from === to || from < 0 || from >= arr.length) return;
  // Yjs arrays cannot move an item, so the slide is re-inserted as a copy with the same id.
  const data = reader(doc)(arr.get(from));
  tx(doc, () => {
    arr.delete(from, 1);
    arr.insert(Math.max(0, Math.min(to, arr.length)), [buildSlide(doc, data)]);
  });
}

/** Sets how slides come in when presenting: one slide, or every slide when no id is given. */
export function setTransition(doc: Y.Doc, id: string | null, transition: SlideTransition | ""): void {
  tx(doc, () => {
    slidesArray(doc).forEach((slide) => {
      if (id && slide.get("id") !== id) return;
      if (transition) slide.set("transition", transition);
      else slide.delete("transition");
    });
  });
}

/** Skips a slide when presenting, or brings it back. */
export function setSkip(doc: Y.Doc, id: string, skip: boolean): void {
  const found = findSlide(doc, id);
  if (!found || (found.slide.get("skip") === true) === skip) return;
  tx(doc, () => {
    if (skip) found.slide.set("skip", true);
    else found.slide.delete("skip");
  });
}

/** The slides a presentation shows, and where a start at `index` of the whole deck lands among them. */
export function shownSlides(slides: SlideData[], index: number): { slides: SlideData[]; start: number } {
  const shown = slides.filter((s) => !s.skip);
  if (!shown.length) return { slides, start: index };
  const start = slides.slice(0, index).filter((s) => !s.skip).length;
  return { slides: shown, start: Math.min(start, shown.length - 1) };
}

export type Arrange = "left" | "center" | "right" | "top" | "middle" | "bottom" | "spread-h" | "spread-v";

/**
 * Lines elements up, as Google Slides' Arrange > Align and Distribute. One element is aligned to the slide; several
 * to the box around them. Spreading needs three or more and evens out the gaps between them.
 */
export function arrangeElements(all: SlideElement[], how: Arrange): SlideElement[] {
  // An attached line goes where the elements it is attached to go.
  const els = all.filter((e) => !e.line?.from && !e.line?.to);
  if (!els.length) return els;
  const one = els.length === 1;
  const left = one ? 0 : Math.min(...els.map((e) => e.x));
  const top = one ? 0 : Math.min(...els.map((e) => e.y));
  const right = one ? SLIDE_W : Math.max(...els.map((e) => e.x + e.w));
  const bottom = one ? SLIDE_H : Math.max(...els.map((e) => e.y + e.h));
  const r = (n: number) => Math.round(n);
  switch (how) {
    case "left": return els.map((e) => ({ ...e, x: left }));
    case "center": return els.map((e) => ({ ...e, x: r((left + right) / 2 - e.w / 2) }));
    case "right": return els.map((e) => ({ ...e, x: r(right - e.w) }));
    case "top": return els.map((e) => ({ ...e, y: top }));
    case "middle": return els.map((e) => ({ ...e, y: r((top + bottom) / 2 - e.h / 2) }));
    case "bottom": return els.map((e) => ({ ...e, y: r(bottom - e.h) }));
    case "spread-h":
    case "spread-v": {
      if (els.length < 3) return els;
      const h = how === "spread-h";
      const sorted = [...els].sort((a, b) => (h ? a.x - b.x : a.y - b.y));
      const size = sorted.reduce((sum, e) => sum + (h ? e.w : e.h), 0);
      const span = h ? sorted[sorted.length - 1]!.x + sorted[sorted.length - 1]!.w - sorted[0]!.x : sorted[sorted.length - 1]!.y + sorted[sorted.length - 1]!.h - sorted[0]!.y;
      const gap = (span - size) / (sorted.length - 1);
      let at = h ? sorted[0]!.x : sorted[0]!.y;
      return sorted.map((e) => {
        const moved = h ? { ...e, x: r(at) } : { ...e, y: r(at) };
        at += (h ? e.w : e.h) + gap;
        return moved;
      });
    }
  }
}

export function setSlideField(doc: Y.Doc, id: string, key: "notes" | "background", value: string): void {
  const found = findSlide(doc, id);
  if (!found || found.slide.get(key) === value) return;
  tx(doc, () => found.slide.set(key, value));
}

export function putElements(doc: Y.Doc, slideId: string, elements: SlideElement[]): void {
  const els = findSlide(doc, slideId)?.slide;
  const map = els && elementsMap(els);
  if (!map || elements.length === 0) return;
  tx(doc, () => {
    for (const e of elements) store(doc, map, e);
  });
}

/** The element or table cell an id names. */
export function boxById(slide: SlideData, id: string | null, master: MasterSlide): SlideElement | undefined {
  const cell = cellId(id);
  const el = slide.elements.find((e) => e.id === (cell?.element ?? id));
  return cell && el?.table ? tableLayout(el, master).cells.find((c) => c.el.id === id)?.el : cell ? undefined : el;
}

/** Writes changed boxes, which may be cells of tables, onto the tables as they are now. */
export function putBoxes(doc: Y.Doc, slideId: string, boxes: SlideElement[]): void {
  const whole = boxes.filter((b) => !cellId(b.id));
  const cells = boxes.filter((b) => cellId(b.id));
  if (!cells.length) return putElements(doc, slideId, whole);
  const slide = readSlides(doc).find((s) => s.id === slideId);
  if (!slide) return;
  const tables = slide.elements.flatMap((el) => {
    const own = cells.filter((b) => cellId(b.id)!.element === el.id);
    return el.table && own.length ? [{ ...el, table: own.reduce(withBox, el.table) }] : [];
  });
  putElements(doc, slideId, [...whole, ...tables]);
}

/** Writes the text of one box as it is edited on the slide. Returns the box as it now is, or null when it is gone. */
export function writeText(doc: Y.Doc, slideId: string, elementId: string, paras: TextPara[]): SlideElement | null {
  if (cellId(elementId)) {
    const master = readMaster(doc);
    const now = () => {
      const slide = readSlides(doc).find((s) => s.id === slideId);
      return slide && boxById(slide, elementId, master);
    };
    const cell = now();
    if (!cell) return null;
    putBoxes(doc, slideId, [withParas(cell, paras, true)]);
    return now() ?? null;
  }
  const slide = findSlide(doc, slideId)?.slide;
  const map = slide && elementsMap(slide);
  // Only the text is written, onto the box as it is now: one that someone else deleted stays deleted.
  const live = map?.get(elementId);
  if (!map || !live) return null;
  const next = clean(withParas(live, paras, true));
  if (JSON.stringify(Object.entries(next).sort()) === JSON.stringify(Object.entries(live).sort())) return live;
  tx(doc, () => map.set(elementId, next));
  return next;
}

/** Lines attached to elements that go away stay on the slide, where they are now. */
function release(doc: Y.Doc, map: Y.Map<SlideElement>, elements: SlideElement[], ids: string[]): void {
  const gone = new Set(ids);
  for (const el of elements) {
    if (!gone.has(el.id) && [el.line?.from, el.line?.to].some((j) => j && gone.has(j.id))) store(doc, map, letGo(el, gone));
  }
}

export function removeElements(doc: Y.Doc, slideId: string, ids: string[]): void {
  const slide = findSlide(doc, slideId)?.slide;
  const map = slide && elementsMap(slide);
  if (!map || ids.length === 0) return;
  const { elements } = reader(doc)(slide);
  tx(doc, () => {
    release(doc, map, elements, ids);
    drop(doc, map, ids);
  });
}

/** Replaces the placeholders with those of `layout`, carrying over text and its formatting where roles match. */
/** The words a new slide's boxes show until someone writes in them. */
const STARTERS = new Set((["title", "title-content", "two-column", "section"] as const).flatMap((l) => layoutElements(l).map((e) => e.text ?? "")));
export const isStarter = (text: string | undefined) => !!text && STARTERS.has(text.trim());

/** What a box becomes when the new layout has none of its kind: text under a title stays text under a title. */
const STANDS_IN: Partial<Record<NonNullable<SlideElement["role"]>, SlideElement["role"]>> = { body: "subtitle", subtitle: "body" };

export function applyLayout(doc: Y.Doc, slideId: string, layout: SlideLayout): void {
  const found = findSlide(doc, slideId);
  const map = found && elementsMap(found.slide);
  if (!found || !map) return;
  const { elements } = reader(doc)(found.slide);
  const existing = elements.filter((e) => e.role);
  const used = new Set<string>();
  const places = layoutElements(layout);
  const take = (role: SlideElement["role"]) => {
    const found = existing.find((e) => e.role === role && !used.has(e.id));
    if (found) used.add(found.id);
    return found;
  };
  const same = places.map((p) => take(p.role));
  const next = places.map((placeholder, i) => {
    const match = same[i] ?? (placeholder.role ? take(STANDS_IN[placeholder.role]) : undefined);
    if (!match) return placeholder;
    if (isStarter(match.text)) return { ...placeholder, id: match.id };
    return clean({ ...placeholder, id: match.id, text: match.text ?? placeholder.text, rich: match.rich, font: match.font });
  });
  tx(doc, () => {
    release(doc, map, elements, existing.filter((e) => !used.has(e.id)).map((e) => e.id));
    for (const e of existing) map.delete(e.id);
    for (const e of next) map.set(e.id, e);
    found.slide.set("layout", layout);
  });
}

export function replaceElements(doc: Y.Doc, slideId: string, layout: SlideLayout, elements: SlideElement[]): void {
  const found = findSlide(doc, slideId);
  const map = found && elementsMap(found.slide);
  if (!found || !map) return;
  tx(doc, () => {
    drop(doc, map, Array.from(map.keys()));
    for (const e of elements) store(doc, map, e);
    found.slide.set("layout", layout);
  });
}

export interface OutlineEntry {
  title: string;
  bullets: string[];
  notes: string;
}

export function appendOutline(doc: Y.Doc, entries: OutlineEntry[]): string | null {
  let first: string | null = null;
  tx(doc, () => {
    const slides = entries.map((entry) => {
      const elements = layoutElements("title-content").map((e) =>
        e.role === "title"
          ? { ...e, text: entry.title }
          : clean(withParas(e, entry.bullets.flatMap((b) => fromMarkdown(b)).map((p): TextPara => ({ ...p, list: p.list ?? "bullet" })))),
      );
      const id = newId();
      first ??= id;
      return buildSlide(doc, { id, layout: "title-content", background: "", notes: entry.notes, elements });
    });
    slidesArray(doc).push(slides);
  });
  return first;
}

export function setMaster(doc: Y.Doc, master: MasterSlide, themeId?: string): void {
  tx(doc, () => {
    const meta = metaMap(doc);
    meta.set("master", { ...master });
    if (themeId) meta.set("theme", themeId);
  });
}

/** Moves the given elements one step forward (dir 1) or backward (dir -1) in the stacking order. */
export function reorderZ(doc: Y.Doc, slide: SlideData, ids: string[], dir: 1 | -1): void {
  const order = [...slide.elements];
  const picked = new Set(ids);
  if (dir === 1) {
    for (let i = order.length - 2; i >= 0; i--) {
      if (picked.has(order[i]!.id) && !picked.has(order[i + 1]!.id)) [order[i], order[i + 1]] = [order[i + 1]!, order[i]!];
    }
  } else {
    for (let i = 1; i < order.length; i++) {
      if (picked.has(order[i]!.id) && !picked.has(order[i - 1]!.id)) [order[i], order[i - 1]] = [order[i - 1]!, order[i]!];
    }
  }
  putElements(doc, slide.id, order.flatMap((e, i) => (e.z === i + 1 ? [] : [{ ...e, z: i + 1 }])));
}

export const nextZ = (slide: SlideData) => slide.elements.reduce((max, e) => Math.max(max, e.z ?? 0), 0) + 1;

/* ----------------------------- Styling ----------------------------- */

/** Whether a box still holds the words a new slide comes with, which typing replaces. */
export const isPlaceholder = (slide: SlideData, el: SlideElement): boolean =>
  !!el.role && layoutElements(slide.layout).some((p) => p.role === el.role && p.text === el.text);

export const isShape = (el: SlideElement) => el.type === "rect" || el.type === "ellipse";
export const hasText = (el: SlideElement) => el.type === "text" || isShape(el);
/** Where the text of a box sits from top to bottom. */
export const verticalAlign = (el: SlideElement): VAlign => el.valign ?? (isShape(el) ? "middle" : "top");
export const isMedia = (el: SlideElement) => el.type === "video" || el.type === "audio";
export const isNoColor = (c: string | undefined) => !c || c === "none" || c === "transparent";

/** Normalises a CSS hex colour to `#rrggbb`; other formats fall back. */
export function toHex6(color: string | undefined, fallback = "#000000"): string {
  if (!color) return fallback;
  const c = color.trim();
  if (/^#[0-9a-f]{6}$/i.test(c)) return c.toLowerCase();
  if (/^#[0-9a-f]{8}$/i.test(c)) return c.slice(0, 7).toLowerCase();
  if (/^#[0-9a-f]{3,4}$/i.test(c)) return `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`.toLowerCase();
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(c);
  if (rgb) return `#${[rgb[1], rgb[2], rgb[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0")).join("")}`;
  return fallback;
}

/** One colour laid over another, `amount` of it from 0 to 1. */
export function mixColors(over: string, under: string, amount: number): string {
  const [a, b] = [toHex6(over), toHex6(under, "#ffffff")];
  return `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * amount + parseInt(b.slice(i, i + 2), 16) * (1 - amount)).toString(16).padStart(2, "0")).join("")}`;
}

export function readableOn(background: string): string {
  const hex = toHex6(background, "#888888");
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return (r! * 299 + g! * 587 + b! * 114) / 1000 > 150 ? "#1a1a1a" : "#ffffff";
}

/** Fill of an element after master defaults: shapes fall back to the accent colour. */
export function resolveFill(el: SlideElement, master: MasterSlide): string | null {
  if (isShape(el)) return el.fill === undefined ? master.accent : isNoColor(el.fill) ? null : el.fill;
  return isNoColor(el.fill) ? null : el.fill!;
}

export interface ResolvedText {
  color: string;
  fontFamily: string;
  fontSize: number;
  align: "left" | "center" | "right";
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
}

export function resolveText(el: SlideElement, master: MasterSlide): ResolvedText {
  const shape = isShape(el);
  const fill = resolveFill(el, master);
  const fallback = shape && fill ? readableOn(fill) : el.role === "title" ? master.titleColor : master.bodyColor;
  return {
    color: el.color ?? fallback,
    fontFamily: el.font ?? (el.role === "title" ? master.titleFont : master.bodyFont),
    fontSize: el.fontSize ?? (shape ? 18 : 20),
    align: el.align ?? (shape ? "center" : "left"),
    bold: !!el.bold,
    italic: !!el.italic,
    underline: !!el.underline,
    strike: !!el.strike,
  };
}

/** The colour of a border or line; null for none. Lines take the text colour unless they have their own. */
export function resolveStroke(el: SlideElement, master: MasterSlide): string | null {
  return isNoColor(el.stroke) ? (el.type === "line" ? master.bodyColor : null) : el.stroke!;
}

export const TEXT_PAD_X = 8;
export const TEXT_PAD_Y = 6;
/** How far the text of a box stays from its sides. */
export function textPads(el: SlideElement): { l: number; t: number; r: number; b: number } {
  const { l, t, r, b } = textInsets(el);
  return { l: l + TEXT_PAD_X, t: t + TEXT_PAD_Y, r: r + TEXT_PAD_X, b: b + TEXT_PAD_Y };
}
export const LINE_HEIGHT = 1.25;

export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

/** Keeps a box inside the canvas with sane dimensions. */
export function clampBox(box: { x: number; y: number; w: number; h: number }) {
  const w = clamp(Math.round(box.w), 10, SLIDE_W);
  const h = clamp(Math.round(box.h), 10, SLIDE_H);
  return { x: clamp(Math.round(box.x), 0, SLIDE_W - w), y: clamp(Math.round(box.y), 0, SLIDE_H - h), w, h };
}
