import * as Y from "yjs";
import {
  LINE_WIDTH, MAX_TABLE_COLS, MAX_TABLE_ROWS, SHAPE_CHOICES, SIDES, SLIDE_THEMES, asLink, canJoin, cellAt, choiceOf, cleanDrawing, clearSides, copyElements, deleteCols, deleteRows, facingSides, fitDrawing, fromMarkdown, insertCols, insertRows, joinPoint, layoutElements, lineEnds, listBox,
  mergeTable, newId, ownLooks, pointsFrom, rewrite, shapeFields, shapeLabel, spansIn, splitTable, styleBox, styleWords, tableOf, tableRange, tableSpans, textOf, toMarkdown, withEnds, withParas,
  type AIToolCall, type LineEnd, type LineJoin, type ListKind, type MasterSlide, type ShapeChoice, type Side, type SlideElement, type SlideLayout, type SlideLine, type SlideTable, type TableRange, type TextPara, type TextStyle, type VAlign,
  fingerprint, DOC_FONTS, fontName, tableTexts, chartNumbers, chartSteps, chartTitle, chartWords, lookOfChart, lookWords as chartLookWords, readKind, readLook, readTitle, withLook,
  type AIReferenceInfo, type ChartData, type ChartKind, type ChartLook, type ChartSource, type LookPatch, type SlideChart,
} from "../index";
import type { NumbersAsk, SheetNumbers } from "../sheets/numbers";
import type { AgentTools } from "../agent/host";
import type { Easel } from "../agent/easel";
import { drawingWords, hasDrawing, readDrawing, saveDrawings, unsaved, type DrawingSource, type DrawingStore } from "../agent/drawings";
import {
  LOCAL_ORIGIN,
  buildSlide,
  clamp,
  clampBox,
  clean,
  deleteSlide,
  duplicateSlide,
  setSkip,
  arrangeElements,
  type Arrange,
  hasText,
  isLayout,
  isNoColor,
  isShape,
  moveSlide,
  nextZ,
  boxById,
  putBoxes,
  putElements,
  readMaster,
  readSlides,
  reorderZ,
  removeElements,
  setMaster,
  setSlideField,
  slidesArray,
  type SlideData,
  isTransition, setTransition, applyLayout, isStarter,
} from "./model";
import { askAgain, chartOfRows, chartRows, isChart } from "./chart";
import { diagramElements, type Diagram } from "./diagram";
import { slideImage } from "./draw";
import { resizeTable, settleTable, tableLayout, withBox } from "./table-layout";
import { textBoxHeight } from "./text-layout";

const OUTLINE_LIMIT = 40_000;
const TEXT_PREVIEW = 300;

const fail = (message: string): never => {
  throw new Error(message);
};

/** What the editor shows right now; read whenever the assistant starts or applies. */
export interface SlideAgentState {
  slides: SlideData[];
  master: MasterSlide;
  currentId: string | null;
  selection: string[];
  /** The marked cells of the selected table. */
  range: TableRange | null;
  title: string;
}

/** A slide the proposed edits add, change or delete. */
export interface SlideChange {
  /** Position after the edits; null when the slide would be deleted. */
  number: number | null;
  before: SlideData | null;
  after: SlideData | null;
}

/** What the assistant's tools for a deck work with. */
export interface SlideAgentHost {
  fileId: string;
  doc: Y.Doc;
  /** What the editor shows at the moment it is called. */
  state: () => SlideAgentState;
  drawings: DrawingStore;
  /** Draws slides for models that accept images. Without one, there are no pictures of them. */
  easel?: Easel;
  /** Reads the numbers for a chart out of a spreadsheet that the person may open. */
  numbers?: (fileId: string, ask: NumbersAsk) => Promise<SheetNumbers>;
  onApplied: (newSlideId: string | null) => void;
}

/** The tools, with what a person is shown of the slides that would change. */
export interface SlideTools extends AgentTools {
  preview: (calls: AIToolCall[]) => { text: string; image?: () => Promise<string | null>; changes: SlideChange[]; master: MasterSlide; masterAfter: MasterSlide; moved: boolean };
}

interface Base {
  slides: SlideData[];
  master: MasterSlide;
  current: number;
}

/**
 * Slides added while applying, so several new slides after the same slide keep their order. Each is also kept by its
 * number among the new ones ("new 1"), so a drawing can go on it, and elements by the name they were given (see `nameKey`).
 */
type Inserted = Map<string, string>;

interface Step {
  summary: string;
  /** Slides and elements that must still exist when the edit is applied. */
  needs: { slide: string; element?: string }[];
  run: (doc: Y.Doc, inserted: Inserted) => string | void;
}

const quote = (s: string, n = 44) => {
  const flat = s.replace(/\s+/g, " ").trim();
  return `"${flat.length > n ? `${flat.slice(0, n)}…` : flat}"`;
};

const kind = (el: SlideElement) =>
  el.role ? `${el.role} text` : isShape(el) ? shapeLabel(choiceOf(el)).toLowerCase() : el.line && (el.line.start === "arrow" || el.line.end === "arrow") ? "arrow" : el.type;

const DASHED = { dash: "dashed", dot: "dotted" };
const ROUTES = { elbow: "angled", curved: "curved" };

/** Where a line runs, in words. */
function lineWords(el: SlideElement, elements: SlideElement[]): string {
  const { x1, y1, x2, y2 } = lineEnds(el);
  const end = (join: LineJoin | undefined, x: number, y: number) => {
    const at = join ? elements.findIndex((e) => e.id === join.id) : -1;
    return at < 0 ? `(${x}, ${y})` : `e${at + 1} (${join!.side} side)`;
  };
  const { line } = el;
  return [
    `from ${end(line?.from, x1, y1)} to ${end(line?.to, x2, y2)}`,
    line?.route ? ROUTES[line.route] : "straight",
    line?.start ? `${line.start} at its start` : "",
    line?.end ? `${line.end} at its end` : "",
  ].filter(Boolean).join(", ");
}

/** A border or line in words: its colour, how thick it is and its dashes. */
const penWords = (el: SlideElement): string[] => [
  isNoColor(el.stroke) ? "" : `${el.line ? "" : "border "}${el.stroke}`,
  el.strokeWidth && el.strokeWidth !== LINE_WIDTH ? `${el.strokeWidth} px thick` : "",
  el.dash ? DASHED[el.dash] : "",
].filter(Boolean);

/** A look in words, as the outline and the list of proposed changes give it. */
const lookWords = (look: TextStyle): string[] => [
  look.fontSize !== undefined ? `size ${look.fontSize}` : "",
  look.font ? `font ${fontName(look.font)}` : "",
  look.bold !== undefined ? (look.bold ? "bold" : "not bold") : "",
  look.italic !== undefined ? (look.italic ? "italic" : "not italic") : "",
  look.underline !== undefined ? (look.underline ? "underlined" : "not underlined") : "",
  look.strike !== undefined ? (look.strike ? "struck through" : "not struck through") : "",
  look.color ? `color ${look.color}` : "",
].filter(Boolean);

/** Cell texts are cut shorter than other text in the outline: a table has many. */
const CELL_PREVIEW = 80;
const TABLE_PREVIEW_ROWS = 30;

/** A table as rows of its cells, with what cannot be seen from the text: merged cells and cells with a look of their own. */
function tableLines(el: SlideElement, index: number, limit: number): string[] {
  const table = el.table!;
  const { owner, spans } = tableSpans(table);
  const full = limit === Infinity;
  const cut = (text: string) => (!full && text.length > CELL_PREVIEW ? `${text.slice(0, CELL_PREVIEW)}…` : text);
  const rows = full ? table.rows : table.rows.slice(0, TABLE_PREVIEW_ROWS);
  const lines = rows.map((_, r) =>
    `    row ${r + 1}: ${JSON.stringify(table.cols.map((_c, c) => (owner[r]![c]!.r === r && owner[r]![c]!.c === c ? cut(toMarkdown(cellAt(table, r, c))) : null)))}`);
  if (rows.length < table.rows.length) lines.push(`    (${table.rows.length - rows.length} more rows; call read_slide to see them)`);
  const merged = spans.filter((s) => s.across > 1 || s.down > 1).map((s) => `row ${s.r + 1} column ${s.c + 1} covers ${s.down} × ${s.across} cells (rows × columns)`);
  if (merged.length) lines.push(`    merged: ${merged.join("; ")}`);
  const looks = spans.flatMap((s) => {
    const cell = cellAt(table, s.r, s.c);
    const look = [...lookWords(cell), cell.align ? `align ${cell.align}` : "", cell.valign ? `at the ${cell.valign}` : "", cell.fill ? `fill ${cell.fill}` : ""].filter(Boolean);
    return look.length ? [`row ${s.r + 1} column ${s.c + 1}: ${look.join(" ")}`] : [];
  });
  if (looks.length) lines.push(`    looks: ${looks.slice(0, full ? 200 : 12).join("; ")}${!full && looks.length > 12 ? "; …" : ""}`);
  const widths = table.cols.map((c) => Math.round(c.w)).join(", ");
  return [
    `  e${index + 1} table, x=${el.x} y=${el.y} w=${el.w} h=${el.h}, ${table.rows.length} rows and ${table.cols.length} columns${table.header ? ", heading row" : ""}${table.banded ? ", shaded rows" : ""}, column widths ${widths}${el.stroke ? `, lines ${el.stroke}` : ""}`,
    ...lines,
  ];
}

/** A chart as its settings and its numbers. */
function chartOutline(el: SlideElement & { chart: SlideChart }, index: number, limit: number): string {
  const { chart } = el;
  const rows = chartRows(chart);
  const shown = limit === Infinity ? rows : rows.slice(0, 16);
  const look = chartLookWords(lookOfChart(chart));
  return [
    `  e${index + 1} chart, x=${el.x} y=${el.y} w=${el.w} h=${el.h}, type ${chart.kind}${chart.title ? `, title ${JSON.stringify(chart.title)}` : ""}${look.length ? `, ${look.join(", ")}` : ""}${chart.play === "steps" ? ", one part per click when presenting" : chart.play === "none" ? ", does not move" : ""}${el.color ? `, color ${el.color}` : ""}${el.fill ? `, fill ${el.fill}` : ""}${chart.source ? `, numbers from the spreadsheet ${JSON.stringify(chart.source.name)}, tab ${JSON.stringify(chart.source.tab)}, ${chart.source.range}` : ""}`,
    ...shown.map((row, r) => `    ${r ? `row ${r}` : "headings"}: ${JSON.stringify(row)}`),
    ...(shown.length < rows.length ? [`    (${rows.length - shown.length} more rows; call read_slide to see them)`] : []),
  ].join("\n");
}

function elementLine(el: SlideElement, index: number, limit: number, elements: SlideElement[]): string {
  if (isChart(el)) return chartOutline(el, index, limit);
  if (el.table) return tableLines(el, index, limit).join("\n");
  if (el.type === "line") return `  e${index + 1} ${kind(el)} ${[lineWords(el, elements), ...penWords(el)].join(", ")}`;
  const style = [
    el.fontSize ? `size ${el.fontSize}` : "",
    el.font ? `font ${fontName(el.font)}` : "",
    el.bold ? "bold" : "",
    el.italic ? "italic" : "",
    el.underline ? "underlined" : "",
    el.strike ? "struck through" : "",
    el.align ? `align ${el.align}` : "",
    el.valign ? `text at the ${el.valign}` : "",
    el.color ? `color ${el.color}` : "",
    el.fill ? `fill ${el.fill}` : "",
    ...(isNoColor(el.stroke) ? [] : penWords(el)),
    el.rotation ? `rotated ${el.rotation}°` : "",
  ].filter(Boolean);
  const text = toMarkdown(el);
  const apart = ownLooks(el).slice(0, 8).map((o) => `${quote(o.words)} ${lookWords(o.look).join(" ")}`);
  const shown = text.length > limit ? `${text.slice(0, limit)}… (shortened, ${text.length} characters)` : text;
  return `  e${index + 1} ${kind(el)}, x=${el.x} y=${el.y} w=${el.w} h=${el.h}${style.length ? `, ${style.join(" ")}` : ""}${
    hasText(el) ? `: ${JSON.stringify(shown)}${apart.length ? ` (words with their own look: ${apart.join("; ")})` : ""}` : el.alt ? `, showing ${JSON.stringify(el.alt)}` : ""
  }`;
}

function slideBlock(base: Base, index: number, limit: number): string {
  const slide = base.slides[index]!;
  const lines = [
    `Slide ${index + 1} (layout: ${slide.layout}${slide.transition ? `, ${slide.transition} transition` : ""}${slide.skip ? ", skipped when presenting" : ""})${index === base.current ? ", the slide the user is looking at" : ""}`,
    ...slide.elements.map((el, i) => elementLine(el, i, limit, slide.elements)),
  ];
  if (!slide.elements.length) lines.push("  (no elements)");
  if (slide.notes.trim()) {
    const notes = slide.notes.trim();
    lines.push(`  notes: ${JSON.stringify(notes.length > limit ? `${notes.slice(0, limit)}…` : notes)}`);
  }
  return lines.join("\n");
}

function outline(base: Base): string {
  const out: string[] = [];
  let size = 0;
  for (let i = 0; i < base.slides.length; i++) {
    const block = slideBlock(base, i, TEXT_PREVIEW);
    if (size + block.length > OUTLINE_LIMIT) {
      out.push(`(Cut short: the deck has ${base.slides.length} slides. Call read_slide for slides ${i + 1} onwards.)`);
      break;
    }
    out.push(block);
    size += block.length + 2;
  }
  return out.join("\n\n");
}

/** The tools that work on a slide added earlier in the same request. */
const ADDERS = ["add_chart", "add_diagram", "add_drawing", "add_element", "add_table", "draw_line"];
const ON_NEW_SLIDES = `${ADDERS.slice(0, -1).join(", ")} and ${ADDERS.at(-1)!}`;

function slideAt(base: Base, value: unknown, what = "slide"): { slide: SlideData; n: number } {
  const n = Number(value);
  if (Number.isInteger(n) && n > base.slides.length) {
    fail(`The deck as given has slides 1 to ${base.slides.length}. On a slide added in this run only ${ON_NEW_SLIDES} work; its text, layout and notes belong in its add_slide call. A slide that is not needed can go with delete_slide.`);
  }
  if (!Number.isInteger(n) || n < 1 || n > base.slides.length) fail(`${what} must be a slide number from 1 to ${base.slides.length}.`);
  return { slide: base.slides[n - 1]!, n };
}

function elementAt(slide: SlideData, n: number, value: unknown): { el: SlideElement; label: string } {
  const raw = String(value ?? "").trim();
  const index = /^e?(\d+)$/i.exec(raw);
  const el = index ? slide.elements[Number(index[1]) - 1] : slide.elements.find((e) => e.id === raw);
  if (!el) fail(`Slide ${n} has no element "${raw}". Its elements are e1 to e${slide.elements.length}.`);
  return { el: el!, label: `e${slide.elements.indexOf(el!) + 1}` };
}

/** A font by its name in the toolbar; null for the theme's own. */
function fontArg(value: unknown): string | null {
  const name = String(value).trim().toLowerCase();
  if (name === "theme" || name === "default" || name === "theme font") return null;
  const font = DOC_FONTS.find((f) => f.name.toLowerCase() === name);
  if (!font) fail(`font must be one of: ${DOC_FONTS.map((f) => f.name).join(", ")}, or "theme" for the theme's own font.`);
  return font!.family;
}

const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** Changes to an element. `text` is light Markdown, and a `list` of null takes bullets and numbers away. */
type Patch = Omit<Partial<SlideElement>, "rich"> & { list?: ListKind | null };

function shapeArg(value: unknown, name: string): ShapeChoice {
  const said = String(value).trim().toLowerCase().replace(/[\s_]+/g, "-");
  const choice = SHAPE_CHOICES.find((c) => c === said || shapeLabel(c).toLowerCase().replace(/\s+/g, "-") === said) ?? fail(`${name} must be one of: ${SHAPE_CHOICES.join(", ")}.`);
  return choice as ShapeChoice;
}

/** Reads the style and geometry arguments shared by add_element and update_element. */
function stylePatch(a: Record<string, unknown>): Patch {
  const patch: Patch = {};
  for (const key of ["x", "y", "w", "h"] as const) {
    if (a[key] === undefined || a[key] === null) continue;
    const v = Number(a[key]);
    if (!Number.isFinite(v)) fail(`${key} must be a number.`);
    patch[key] = Math.round(v);
  }
  if (a.text !== undefined && a.text !== null) {
    if (typeof a.text !== "string") fail("text must be text.");
    plainText(a.text as string, "text");
    patch.text = (a.text as string).slice(0, 4000);
  }
  if (a.font_size !== undefined && a.font_size !== null) {
    const v = Number(a.font_size);
    if (!Number.isFinite(v)) fail("font_size must be a number.");
    patch.fontSize = clamp(Math.round(v), 8, 120);
  }
  if (a.font !== undefined && a.font !== null) patch.font = fontArg(a.font) ?? undefined;
  if (a.list !== undefined && a.list !== null) {
    if (a.list !== "bullet" && a.list !== "number" && a.list !== "none") fail('list must be "bullet", "number" or "none".');
    patch.list = a.list === "none" ? null : (a.list as ListKind);
  }
  if (typeof a.bold === "boolean") patch.bold = a.bold;
  if (typeof a.italic === "boolean") patch.italic = a.italic;
  if (typeof a.underline === "boolean") patch.underline = a.underline || undefined;
  if (typeof a.strikethrough === "boolean") patch.strike = a.strikethrough || undefined;
  if (a.align !== undefined && a.align !== null) {
    if (a.align !== "left" && a.align !== "center" && a.align !== "right") fail('align must be "left", "center" or "right".');
    patch.align = a.align as "left" | "center" | "right";
  }
  if (a.vertical_align !== undefined && a.vertical_align !== null) {
    const v = String(a.vertical_align).toLowerCase().replace("center", "middle");
    if (v !== "top" && v !== "middle" && v !== "bottom") fail('vertical_align must be "top", "middle" or "bottom".');
    patch.valign = v as VAlign;
  }
  if (a.color !== undefined && a.color !== null) {
    if (typeof a.color !== "string" || !COLOR.test(a.color)) fail("color must be a hex colour such as #1a1a1a.");
    patch.color = a.color as string;
  }
  if (a.rotation !== undefined && a.rotation !== null) {
    const v = Number(a.rotation);
    if (!Number.isFinite(v)) fail("rotation must be a number of degrees.");
    patch.rotation = ((Math.round(v) % 360) + 360) % 360;
  }
  if (a.stroke !== undefined && a.stroke !== null) {
    if (typeof a.stroke !== "string" || (a.stroke !== "none" && !COLOR.test(a.stroke))) fail('stroke must be a hex colour or "none".');
    patch.stroke = a.stroke as string;
  }
  if (a.stroke_width !== undefined && a.stroke_width !== null) {
    const v = Number(a.stroke_width);
    if (!Number.isFinite(v)) fail("stroke_width must be a number of pixels.");
    patch.strokeWidth = clamp(Math.round(v), 1, 24);
  }
  if (a.dash !== undefined && a.dash !== null) {
    if (a.dash !== "solid" && a.dash !== "dash" && a.dash !== "dot") fail('dash must be "solid", "dash" or "dot".');
    patch.dash = a.dash === "solid" ? undefined : (a.dash as "dash" | "dot");
  }
  if (a.shape !== undefined && a.shape !== null) Object.assign(patch, shapeFields(shapeArg(a.shape, "shape")));
  if (a.fill !== undefined && a.fill !== null) {
    if (typeof a.fill !== "string" || (a.fill !== "none" && !COLOR.test(a.fill))) fail('fill must be a hex colour or "none".');
    patch.fill = a.fill as string;
  }
  return patch;
}

/** An element with changes made to it: first the look of the whole box, then the words, which may say more about some of them. */
function edited(el: SlideElement, { text, list, ...patch }: Patch): SlideElement {
  let next = styleBox(el, patch);
  if (text !== undefined) next = rewrite(next, text);
  return list === undefined ? next : listBox(next, list);
}

/** A width or dashes need a border to show on. */
const withBorder = (el: SlideElement, patch: Patch, master: MasterSlide): SlideElement =>
  (patch.strokeWidth || patch.dash) && !el.line && isNoColor(el.stroke) ? { ...el, stroke: master.bodyColor } : el;

/** What text written as Markdown says, for the list of proposed changes. */
const words = (text: string) => textOf(fromMarkdown(text));

function describePatch(patch: Patch, line = false): string {
  const edge = line ? "" : "border ";
  const parts: string[] = [];
  if (patch.type) parts.push(`turn into a ${shapeLabel(patch.type === "ellipse" ? "ellipse" : (patch.shape ?? "rect")).toLowerCase()}`);
  if (patch.text !== undefined) parts.push(`set text to ${quote(words(patch.text))}`);
  if (patch.list !== undefined) parts.push(patch.list === "bullet" ? "bulleted list" : patch.list === "number" ? "numbered list" : "no bullets or numbers");
  const box = (["x", "y", "w", "h"] as const).filter((k) => patch[k] !== undefined);
  if (box.length) parts.push(`${box.some((k) => k === "w" || k === "h") ? "move/resize" : "move"} (${box.map((k) => `${k}=${patch[k]}`).join(" ")})`);
  const style = [
    patch.fontSize !== undefined ? `size ${patch.fontSize}` : "",
    "font" in patch ? (patch.font ? `font ${fontName(patch.font)}` : "theme font") : "",
    patch.bold !== undefined ? (patch.bold ? "bold" : "not bold") : "",
    patch.italic !== undefined ? (patch.italic ? "italic" : "not italic") : "",
    "underline" in patch ? (patch.underline ? "underlined" : "not underlined") : "",
    "strike" in patch ? (patch.strike ? "struck through" : "not struck through") : "",
    patch.align ? `align ${patch.align}` : "",
    patch.valign ? `text at the ${patch.valign}` : "",
    patch.color ? `colour ${patch.color}` : "",
    patch.fill ? `fill ${patch.fill}` : "",
    patch.stroke ? `${edge || "colour "}${patch.stroke}` : "",
    patch.strokeWidth ? `${edge}${patch.strokeWidth} px thick` : "",
    "dash" in patch ? `${edge}${patch.dash ? DASHED[patch.dash] : "solid"}` : "",
    patch.rotation !== undefined ? (patch.rotation ? `rotate to ${patch.rotation}°` : "no rotation") : "",
  ].filter(Boolean);
  if (style.length) parts.push(style.join(", "));
  return parts.join("; ");
}

/** Shrinks the font until the text fits its box. */
function fitText(el: SlideElement, master: MasterSlide): SlideElement {
  let size = el.fontSize ?? 20;
  while (size > 12 && textBoxHeight({ ...el, fontSize: size }, master) > el.h) size -= 2;
  return size === (el.fontSize ?? 20) ? el : { ...el, fontSize: size };
}

const MARKUP = /<\/?(?:table|tr|td|div|span|img|p|br|h[1-6]|ul|ol|li|b|i|strong|em|font|style|script)\b[^>]*>/i;

/** HTML would show up on the slide as code. */
function plainText(text: string, name: string): void {
  if (MARKUP.test(text)) fail(`${name} contains HTML, which would appear on the slide as code. Write lists, bold, italics and links in Markdown, use the style arguments for the rest, or call cannot_do.`);
}

const optionalText = (value: unknown, name: string): string | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") fail(`${name} must be text.`);
  plainText(value as string, name);
  return (value as string).slice(0, 4000);
};

function liveSlide(doc: Y.Doc, id: string): SlideData | undefined {
  return readSlides(doc).find((s) => s.id === id);
}

/** A text box of the layout that nobody has written in. */
const isVacant = (e: SlideElement) => e.role === "body" && (!e.text?.trim() || isStarter(e.text));

/** An empty text placeholder a drawing now covers makes way for it, as it would for a picture in other editors. */
function clearCovered(doc: Y.Doc, slide: SlideData, box: { x: number; y: number; w: number; h: number }) {
  const covered = slide.elements.filter((e) => {
    if (!isVacant(e)) return false;
    const across = Math.min(e.x + e.w, box.x + box.w) - Math.max(e.x, box.x);
    const down = Math.min(e.y + e.h, box.y + box.h) - Math.max(e.y, box.y);
    return across > 0 && down > 0;
  });
  removeElements(doc, slide.id, covered.map((e) => e.id));
}

/** The text for a new slide's body. Models that miss the name of the field mean the same by these. */
const bodyOf = (a: Record<string, unknown>): unknown => {
  const given = [a.body, a.content, a.text, a.bullets, a.points].find((v) => (Array.isArray(v) ? v.length : typeof v === "string" && v.trim()));
  return Array.isArray(given) ? given.map((v) => (/^\s*(?:[-*•]|\d+[.)])\s/.test(String(v)) ? String(v) : `- ${String(v)}`)).join("\n") : (given ?? a.body);
};
const filled = (v: unknown) => typeof v === "string" && !!v.trim();

/** A slide to be added that has a place for text and is given none. */
const withoutText = (call: AIToolCall) =>
  call.name === "add_slide" && ["title-content", "two-column"].includes(String(call.arguments.layout)) && !filled(bodyOf(call.arguments)) && !filled(call.arguments.body_right);

/** Text given for a box the layout does not have would be lost without a word. */
function checkPlaces(a: Record<string, unknown>) {
  const layout = String(a.layout);
  const body = filled(bodyOf(a));
  if (filled(a.subtitle) && layout !== "title") fail(`Only the title layout has a subtitle, so this text would be lost: ${quote(String(a.subtitle))}. ${layout === "section" ? 'Use "title-content" and put it in body.' : "Put it in body."}`);
  if (body && layout === "title") fail('The title layout has only a title and a subtitle, so the text in body would be lost. Use "title-content" for a slide with points, or put one short line in subtitle.');
  if (body && layout === "section") fail('The section layout has only a title, so the text in body would be lost. Use "title-content" for a slide with text.');
  if (filled(a.body_right) && layout !== "two-column") fail('Only the two-column layout has a right column, so the text in body_right would be lost. Use "two-column", or put all of it in body.');
}

/** Which slide added in this run a drawing is for, counted from 1, or 0 when it is for a slide the deck has. */
const newSlide = (base: Base, a: Record<string, unknown>): number => {
  const n = Number(a.slide) - base.slides.length;
  return Number.isInteger(n) && n > 0 ? n : 0;
};

/* ------------------------------- Tables ------------------------------- */

/** Rows of cells as text. Models also send numbers, and now and then the whole list as text. */
function rowsArg(value: unknown, name: string): string[][] {
  let rows = value;
  if (typeof rows === "string") {
    try {
      rows = JSON.parse(rows);
    } catch {
      /* said below */
    }
  }
  if (!Array.isArray(rows) || !rows.length || !rows.every(Array.isArray)) fail(`${name} must be a list of lists of text, for example [["Region","Q1"],["North","1,200"]].`);
  return (rows as unknown[][]).map((row) => row.map((cell) => {
    if (cell !== null && typeof cell === "object") fail(`Every cell in ${name} must be text.`);
    const text = cell === null || cell === undefined ? "" : String(cell);
    plainText(text, name);
    return text.slice(0, 1000);
  }));
}

function tableAt(slide: SlideData, n: number, value: unknown): { el: SlideElement; label: string; table: SlideTable } {
  const { el, label } = elementAt(slide, n, value);
  if (!el.table) fail(`${label} on slide ${n} is not a table. Use update_element for it.`);
  return { el, label, table: el.table! };
}

/** One row or column number, counted from 1; what is left out is `or`. */
function lineArg(value: unknown, name: string, count: number, or: number): number {
  if (value === undefined || value === null) return or;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > count) fail(`${name} must be from 1 to ${count}.`);
  return n;
}

/** The chosen cells, counted from 0. */
function rangeArg(a: Record<string, unknown>, table: SlideTable): TableRange {
  const [rows, cols] = [table.rows.length, table.cols.length];
  const r1 = lineArg(a.first_row, "first_row", rows, 1);
  const c1 = lineArg(a.first_column, "first_column", cols, 1);
  const r2 = lineArg(a.last_row, "last_row", rows, a.first_row == null ? rows : r1);
  const c2 = lineArg(a.last_column, "last_column", cols, a.first_column == null ? cols : c1);
  if (r2 < r1 || c2 < c1) fail("last_row and last_column cannot come before first_row and first_column.");
  return { r1: r1 - 1, r2: r2 - 1, c1: c1 - 1, c2: c2 - 1 };
}

const rangeWords = (table: SlideTable, { r1, r2, c1, c2 }: TableRange): string => {
  const some = (from: number, to: number, count: number, one: string) => (from === 0 && to === count - 1 ? "" : from === to ? `${one} ${from + 1}` : `${one}s ${from + 1} to ${to + 1}`);
  return [some(r1, r2, table.rows.length, "row"), some(c1, c2, table.cols.length, "column")].filter(Boolean).join(", ") || "every cell";
};

/**
 * The same cells in the table as it is now, where rows and columns may have come or gone; null when none are left. All
 * rows or all columns takes in those added since.
 */
function liveRange(was: SlideTable, now: SlideTable, { r1, r2, c1, c2 }: TableRange): TableRange | null {
  const find = (old: { id: string }[], list: { id: string }[], from: number, to: number) => {
    const ids = from === 0 && to === old.length - 1 ? null : new Set(old.slice(from, to + 1).map((x) => x.id));
    return list.flatMap((x, i) => (!ids || ids.has(x.id) ? [i] : []));
  };
  const rows = find(was.rows, now.rows, r1, r2);
  const cols = find(was.cols, now.cols, c1, c2);
  return rows.length && cols.length ? tableRange(now, { r: Math.min(...rows), c: Math.min(...cols) }, { r: Math.max(...rows), c: Math.max(...cols) }) : null;
}

/** Changes the cells of a range as if they were text boxes. */
function onCells(el: SlideElement, range: TableRange, master: MasterSlide, change: (cell: SlideElement, r: number, c: number) => SlideElement): SlideTable {
  const inside = new Set(spansIn(el.table!, range).map((s) => `${s.r},${s.c}`));
  return tableLayout(el, master).cells.filter((c) => inside.has(`${c.r},${c.c}`)).reduce((table, c) => withBox(table, change(c.el, c.r, c.c)), el.table!);
}

function widthsArg(value: unknown, cols: number): number[] | null {
  if (value === undefined || value === null) return null;
  const list = Array.isArray(value) ? value.map(Number) : [];
  if (list.length !== cols || !list.every((n) => Number.isFinite(n) && n > 0)) fail(`column_widths must be ${cols} numbers above 0, one per column.`);
  return list;
}

const withWidths = (table: SlideTable, widths: number[], total: number): SlideTable => {
  const sum = widths.reduce((a, b) => a + b, 0);
  return { ...table, cols: table.cols.map((c, i) => ({ ...c, w: Math.max(24, (widths[i]! / sum) * total) })) };
};

/** Column widths that follow from the text: a column of names gets more room than one of figures. */
const naturalWidths = (rows: string[][], cols: number): number[] =>
  Array.from({ length: cols }, (_, c) => Math.max(7, Math.min(32, ...[Math.max(0, ...rows.map((r) => Math.max(0, ...words(r[c] ?? "").split("\n").map((l) => l.length))))])));

/** Makes the text of a new table smaller until it ends above the bottom margin. */
function fitTable(el: SlideElement, master: MasterSlide): SlideElement {
  let next = settleTable(el, master);
  const all: TableRange = { r1: 0, c1: 0, r2: el.table!.rows.length - 1, c2: el.table!.cols.length - 1 };
  for (let size = 15; size >= 11 && next.y + next.h > 500; size--) {
    const table = onCells(next, all, master, (cell) => styleBox(cell, { fontSize: size }));
    next = settleTable({ ...next, table: { ...table, rows: table.rows.map((r) => ({ ...r, h: Math.min(r.h, size * 2) })) } }, master);
  }
  return next;
}

type Place = "left" | "right" | "center";
const PLACES: Record<Place, string> = { left: "on the left", right: "on the right", center: "in the middle" };
function placeArg(value: unknown): Place | null {
  const said = String(value ?? "").toLowerCase().replace("centre", "center");
  if (said && !(said in PLACES)) fail("place must be left, right or center.");
  return said ? (said as Place) : null;
}

/** The space for a drawing below a slide's title: a half, the whole width, or with nothing named the empty text box. */
function spaceOn(slide: SlideData, place: Place | null) {
  const title = slide.elements.find((e) => e.role === "title");
  const empty = place ? undefined : slide.elements.find(isVacant);
  if (empty) return { x: empty.x, y: empty.y, w: empty.w, h: empty.h };
  // A title in the middle of the slide, as on a title slide, leaves more room above or below it.
  const under = title ? title.y + title.h + 20 : 40;
  const [y, bottom] = under <= 330 ? [under, 490] : [40, title!.y - 20];
  return { x: place === "right" ? 495 : 60, y, w: place === "left" || place === "right" ? 405 : 840, h: bottom - y };
}

/* ------------------------------- Charts ------------------------------- */

/**
 * Where a chart put in by hand goes: into the empty text box or the free space of the slide. A chart that fills that
 * space makes room beside it; anything else stays, and the new one goes on top in the middle. Returns its id.
 */
export function insertChart(doc: Y.Doc, slideId: string, chart: SlideChart): string | null {
  const slide = readSlides(doc).find((s) => s.id === slideId);
  if (!slide) return null;
  const space = spaceOn(slide, null);
  const there = slide.elements.filter((e) => !isVacant(e) && e.role !== "title" && e.type !== "line" && e.x < space.x + space.w && e.x + e.w > space.x && e.y < space.y + space.h && e.y + e.h > space.y);
  const wide = there.length === 1 && isChart(there[0]!) && there[0]!.w > 600 && !there[0]!.rotation ? there[0]! : null;
  const half = wide && (wide.w - 30) / 2;
  const box = wide ? { x: wide.x + half! + 30, y: wide.y, w: half!, h: wide.h } : there.length || space.h < 160 ? { x: 220, y: 130, w: 520, h: 320 } : space;
  const el: SlideElement = clean({ id: newId(), type: "chart", ...box, z: nextZ(slide), chart });
  doc.transact(() => {
    clearCovered(doc, slide, el);
    putElements(doc, slideId, [...(wide ? [{ ...wide, w: half! }] : []), el]);
  }, LOCAL_ORIGIN);
  return el.id;
}

/** What the app put into a call that names a spreadsheet, see `complete`. */
interface TakenNumbers {
  data: ChartData;
  source: ChartSource;
}
/** The numbers a call gives or points at; null when it says nothing of them. */
function chartNumbersArg(base: Base, a: Record<string, unknown>): { data: ChartData; source?: ChartSource; from: string } | null {
  const taken = a.numbers as TakenNumbers | undefined;
  if (taken) return { ...taken, from: `${quote(taken.source.name)} (${taken.source.tab}, ${taken.source.range})` };
  if (a.table != null) {
    const { slide, n } = slideAt(base, a.table_slide ?? a.slide, "table_slide");
    const { table, label } = tableAt(slide, n, a.table);
    try {
      return { data: chartOfRows(tableTexts(table)), from: `the table on slide ${n}` };
    } catch (err) {
      fail(`${label} on slide ${n} cannot be drawn as a chart. ${(err as Error).message}`);
    }
  }
  if (a.rows == null) return null;
  return { data: chartOfRows(rowsArg(a.rows, "rows")), from: "" };
}
function playArg(value: unknown): SlideChart["play"] | null {
  const said = wordOf(value);
  if (/step|click|tap/.test(said)) return "steps";
  if (/^(?:none|no|off|false)$/.test(said)) return "none";
  if (said !== "grow") fail("animation must be grow, steps or none.");
  return null;
}
function colorArg(value: unknown): string | null {
  if (wordOf(value) === "theme") return null;
  if (typeof value !== "string" || !COLOR.test(value)) fail('color must be a hex colour such as #1a7f5a, or "theme".');
  return value as string;
}
/** Leaves out the setting that says "as usual". */
const withPlay = (chart: SlideChart, play: SlideChart["play"] | null): SlideChart => {
  const { play: _, ...rest } = chart;
  return play ? { ...rest, play } : rest;
};
function checkKind(data: ChartData, type: ChartKind) {
  if (type === "scatter" && !data.xs) fail("A chart of points needs numbers in its first column as well. Give such rows, or take another type.");
  if ((type === "pie" || type === "ring") && data.series[0]!.values.some((v) => v !== null && v < 0)) fail(`A ${chartWords(type)} cannot show negative numbers. Take another type.`);
}
/** The title with its numbers filled in, as a person reads it. */
const saidTitle = (title: string, data: ChartData, type: ChartKind, look: ChartLook) => quote(chartTitle(title, data, type, look, chartNumbers(data.unit)), 80);

function chartAt(slide: SlideData, n: number, value: unknown) {
  const { el, label } = elementAt(slide, n, value);
  if (!isChart(el)) return fail(`${label} on slide ${n} is not a chart but ${el.table ? "a table: make a chart of it with add_chart and table" : `a ${kind(el)}`}.`);
  return { el, label };
}

/** The cell of a table that format_text works in, as a text box; null when the element is not a table. */
function wordsCell(el: SlideElement, label: string, a: Record<string, unknown>, master: MasterSlide): SlideElement | null {
  if (!el.table) return null;
  if (a.row == null || a.column == null) fail(`${label} is a table: also give the row and column of the cell the words are in. To style whole cells, use format_table.`);
  const r = lineArg(a.row, "row", el.table.rows.length, 1) - 1;
  const c = lineArg(a.column, "column", el.table.cols.length, 1) - 1;
  const span = tableSpans(el.table).owner[r]![c]!;
  return tableLayout(el, master).cells.find((x) => x.r === span.r && x.c === span.c)!.el;
}

/* ------------------------- Diagrams and lines ------------------------- */

const wordOf = (value: unknown): string => String(value ?? "").trim().toLowerCase();
/** An element of a slide by the name it was given in this request. */
const nameKey = (slideId: string, name: string) => `named ${slideId} ${name}`;

/** The names a call gives to the elements it adds. */
const namesIn = (call: AIToolCall): string[] =>
  call.name === "add_element" ? [wordOf(call.arguments.name)]
  : call.name === "add_diagram" && Array.isArray(call.arguments.boxes) ? call.arguments.boxes.map((b) => wordOf((b as Record<string, unknown> | null)?.name))
  : [];

const MAX_DIAGRAM = 24;

function diagramArg(a: Record<string, unknown>): Diagram & { names: string[] } {
  const list = Array.isArray(a.boxes) ? (a.boxes as Record<string, unknown>[]) : fail('boxes must be a list such as [{"name":"order","text":"Order comes in"}].');
  if (!list.length) fail("boxes is empty.");
  if (list.length > MAX_DIAGRAM) fail(`A diagram on a slide has at most ${MAX_DIAGRAM} boxes. Split it over several slides.`);
  const names: string[] = [];
  const boxes = list.map((b, i) => {
    const text = optionalText(b?.text, `The text of box ${i + 1}`)?.trim() || fail(`Box ${i + 1} has no text.`);
    const name = wordOf(b.name) || wordOf(text);
    if (names.includes(name)) fail(`Two boxes are called "${name}". Give every box a name of its own.`);
    names.push(name);
    if (b.fill != null && (typeof b.fill !== "string" || (b.fill !== "none" && !COLOR.test(b.fill)))) fail("fill must be a hex colour such as #2b6cb0.");
    return { text: text.slice(0, 200), choice: b.shape == null ? ("round" as const) : shapeArg(b.shape, "shape"), ...(b.fill ? { fill: b.fill as string } : {}) };
  });
  const joins = a.lines == null ? [] : Array.isArray(a.lines) ? (a.lines as Record<string, unknown>[]) : fail('lines must be a list such as [{"from":"order","to":"check"}].');
  const lines = joins.map((l) => {
    const [from, to] = [l?.from, l?.to].map((end) => {
      const at = names.indexOf(wordOf(end));
      return at >= 0 ? at : fail(`lines names a box "${String(end ?? "")}" that is not in boxes. The boxes are: ${names.join(", ")}.`);
    }) as [number, number];
    const label = optionalText(l.label, "label")?.trim().slice(0, 60);
    return { from, to, ...(label ? { label } : {}) };
  });
  const way = wordOf(a.direction);
  if (way && way !== "right" && way !== "down") fail('direction must be "right" or "down".');
  return { boxes, lines, down: way === "down", arrows: a.arrows !== false, names };
}

/** What draw_line says about one end of a line: an element, by its label or its name, or a point on the slide. */
interface EndArg {
  /** Null lets go of what the end is attached to. */
  on?: { id?: string; name?: string } | null;
  side?: Side;
  x?: number;
  y?: number;
}

function endArg(a: Record<string, unknown>, which: "from" | "to", at: { slide: SlideData; n: number } | null): EndArg {
  const [x, y] = (which === "from" ? ["x1", "y1"] : ["x2", "y2"]).map((key, i) => {
    if (a[key] === undefined || a[key] === null) return undefined;
    const v = Number(a[key]);
    return Number.isFinite(v) ? clamp(Math.round(v), 0, i ? 540 : 960) : fail(`${key} must be a number.`);
  });
  const side = wordOf(a[`${which}_side`]);
  if (side && !SIDES.includes(side as Side)) fail(`${which}_side must be top, right, bottom or left.`);
  const said = wordOf(a[which]);
  const label = at && /^e\d+$/.test(said) ? elementAt(at.slide, at.n, said) : null;
  if (label && !canJoin(label.el)) fail(`${label.label} is a line; a line can only be attached to other elements.`);
  return {
    ...(!said ? {} : { on: said === "none" ? null : label ? { id: label.el.id } : { name: said } }),
    ...(side ? { side: side as Side } : {}), ...(x === undefined ? {} : { x }), ...(y === undefined ? {} : { y }),
  };
}

/** A line with its ends where draw_line says; what it does not say stays as it is, or is chosen to run clear of other elements. */
function runLine(line: SlideElement, ends: { from: EndArg; to: EndArg }, slide: SlideData, inserted: Inserted): SlideElement | null {
  const find = (id: string | undefined) => slide.elements.find((e) => e.id === id && canJoin(e));
  const was = line.line ?? {};
  const joins = (["from", "to"] as const).map((which) => {
    const { on, side, x, y } = ends[which];
    if (on) {
      const el = find(on.id ?? inserted.get(nameKey(slide.id, on.name!)));
      return el ? { el, side } : null;
    }
    // A point given for an end takes it off what it was attached to.
    const el = on === null || x !== undefined || y !== undefined ? undefined : find(was[which]?.id);
    return { el, side: el ? (side ?? was[which]!.side) : undefined };
  });
  const [from, to] = joins;
  if (!from || !to || (from.el && from.el === to.el)) return null;
  const now = lineEnds(line);
  const point = { x1: ends.from.x ?? now.x1, y1: ends.from.y ?? now.y1, x2: ends.to.x ?? now.x2, y2: ends.to.y ?? now.y2 };
  const nearest = (el: SlideElement, x: number, y: number): Side =>
    SIDES.map((side) => ({ side, p: joinPoint(el, side) })).sort((a, b) => Math.hypot(a.p.x - x, a.p.y - y) - Math.hypot(b.p.x - x, b.p.y - y))[0]!.side;
  let sides: { from?: Side; to?: Side } = {};
  if (from.el && to.el) {
    sides = was.route ? clearSides(from.el, to.el, { route: was.route, others: slide.elements.filter((e) => canJoin(e) && e !== from.el && e !== to.el) }) : facingSides(from.el, to.el);
  } else if (from.el) sides = { from: nearest(from.el, point.x2, point.y2) };
  else if (to.el) sides = { to: nearest(to.el, point.x1, point.y1) };
  const a = from.el && { id: from.el.id, side: from.side ?? sides.from! };
  const b = to.el && { id: to.el.id, side: to.side ?? sides.to! };
  const { from: _from, to: _to, ...rest } = was;
  const [p, q] = [a && joinPoint(from.el!, a.side), b && joinPoint(to.el!, b.side)];
  return withEnds(
    { ...line, line: { ...rest, ...(a ? { from: a } : {}), ...(b ? { to: b } : {}) } },
    { x1: p?.x ?? point.x1, y1: p?.y ?? point.y1, x2: q?.x ?? point.x2, y2: q?.y ?? point.y2 },
  );
}

function plan(base: Base, call: AIToolCall, source: DrawingSource = unsaved): Step {
  const a = call.arguments;
  switch (call.name) {
    case "add_slide": {
      if (!isLayout(a.layout)) fail('layout must be "title", "title-content", "two-column", "section" or "blank".');
      const layout = a.layout as SlideLayout;
      const title = optionalText(a.title, "title");
      const subtitle = optionalText(a.subtitle, "subtitle");
      const bodies = [optionalText(bodyOf(a), "body"), optionalText(a.body_right, "body_right")];
      const notes = optionalText(a.notes, "notes") ?? "";
      if (layout === "blank" && (title || bodies[0])) fail('The blank layout has no text boxes. Use "title-content" for a slide with a title and text.');
      let anchor: string;
      let where: string;
      if (a.after_slide === undefined || a.after_slide === null) [anchor, where] = ["end", "at the end"];
      else if (Number(a.after_slide) === 0) [anchor, where] = ["start", "as the first slide"];
      else {
        const at = slideAt(base, a.after_slide, "after_slide");
        [anchor, where] = [at.slide.id, `after slide ${at.n}`];
      }
      return {
        summary: `Add a ${layout} slide ${where}${title ? `: ${quote(words(title))}` : ""}${withoutText(call) ? ", without text" : ""}`,
        needs: anchor === "end" || anchor === "start" ? [] : [{ slide: anchor }],
        run: (doc, inserted) => {
          let body = 0;
          const contents = (role: SlideElement["role"]): TextPara[] =>
            role === "title" || role === "subtitle" ? fromMarkdown((role === "title" ? title : subtitle) ?? "", { lists: false }) : pointsFrom(bodies[body++] ?? "");
          const elements = layoutElements(layout).map((el) =>
            fitText(withParas(el, contents(el.role)), base.master),
          );
          const id = newId();
          const arr = slidesArray(doc);
          const after = inserted.get(anchor) ?? (anchor === "end" || anchor === "start" ? null : anchor);
          let index = anchor === "end" ? arr.length : 0;
          if (after) {
            const found = arr.toArray().findIndex((s) => s.get("id") === after);
            index = found < 0 ? arr.length : found + 1;
          }
          arr.insert(index, [buildSlide(doc, { id, layout, background: "", notes, elements })]);
          inserted.set(anchor, id);
          let count = 1;
          while (inserted.has(`new ${count}`)) count++;
          inserted.set(`new ${count}`, id);
          return id;
        },
      };
    }
    case "update_element": {
      const { slide, n } = slideAt(base, a.slide);
      const { el, label } = elementAt(slide, n, a.element);
      const patch = stylePatch(a);
      if (!Object.keys(patch).length) fail("Nothing to change: pass at least one field besides slide and element.");
      if (patch.type && !isShape(el)) fail(`${label} is a ${kind(el)}; only a shape can be turned into another shape.`);
      if (el.type === "line") {
        if (Object.keys(patch).some((k) => !["x", "y", "stroke", "strokeWidth", "dash"].includes(k))) {
          fail(`${label} is a line: only its position, stroke, stroke_width and dash change here. Change its ends, its route and its arrow heads with draw_line; a line has no text, fill or rotation.`);
        }
        if (("x" in patch || "y" in patch) && (el.line?.from || el.line?.to)) fail(`${label} is attached to other elements and follows them. Move those, or change its ends with draw_line.`);
        if (isNoColor(patch.stroke)) delete patch.stroke;
      }
      if (el.table) {
        if (patch.text !== undefined || patch.list !== undefined) fail(`${label} is a table: write its cells with set_table_cells.`);
        const other = Object.keys(patch).filter((k) => !["x", "y", "w", "h", "stroke"].includes(k));
        if (other.length) fail(`${label} is a table: only x, y, w, h and stroke (the colour of its lines) change here. Use format_table for the look of its cells; a table cannot be turned.`);
        return {
          summary: `Slide ${n}, ${label} (table): ${describePatch(patch)}`,
          needs: [{ slide: slide.id, element: el.id }],
          run: (doc) => {
            const now = liveSlide(doc, slide.id)?.elements.find((e) => e.id === el.id);
            if (!now?.table) return;
            const sized = "w" in patch || "h" in patch ? resizeTable(now, clamp(patch.w ?? now.w, 40, 960), clamp(patch.h ?? now.h, 20, 540), base.master) : now;
            const moved = { ...sized, x: patch.x ?? now.x, y: patch.y ?? now.y, ...("stroke" in patch ? { stroke: patch.stroke } : {}) };
            putElements(doc, slide.id, [clean({ ...moved, ...("x" in patch || "y" in patch ? { x: clamp(moved.x, 0, Math.max(0, 960 - moved.w)), y: clamp(moved.y, 0, Math.max(0, 540 - moved.h)) } : {}) })]);
          },
        };
      }
      if (isChart(el)) {
        const other = Object.keys(patch).filter((k) => !["x", "y", "w", "h", "fill", "color", "font", "fontSize"].includes(k));
        if (other.length) fail(`${label} is a chart: only x, y, w, h, fill, color, font and font_size (of its smallest words) change here. Use change_chart for the rest.`);
      } else if (!hasText(el) && (patch.text !== undefined || patch.fontSize !== undefined || patch.color || patch.align || patch.valign || patch.bold !== undefined || patch.list !== undefined || "font" in patch || "underline" in patch || "strike" in patch)) {
        fail(`${label} is ${el.type === "image" ? "an image" : `a ${el.type} element`} and has no text; only its position and size can change.`);
      }
      return {
        summary: `Slide ${n}, ${label} (${kind(el)}): ${describePatch(patch, el.type === "line")}`,
        needs: [{ slide: slide.id, element: el.id }],
        run: (doc) => {
          const now = liveSlide(doc, slide.id)?.elements.find((e) => e.id === el.id);
          if (!now) return;
          const next = withBorder(edited(now, patch), patch, base.master);
          if (next.type === "line") {
            putElements(doc, slide.id, [clean({ ...next, x: clamp(next.x, 0, 960 - next.w), y: clamp(next.y, 0, 540 - next.h) })]);
            return;
          }
          // Only a change of place or size is fitted to the slide; a turn or a restyle leaves the box where it is.
          const boxed = ["x", "y", "w", "h"].some((k) => k in patch);
          putElements(doc, slide.id, [clean(boxed ? { ...next, ...clampBox(next) } : next)]);
        },
      };
    }
    case "format_text": {
      const { slide, n } = slideAt(base, a.slide);
      const { el, label } = elementAt(slide, n, a.element);
      if (!hasText(el) && !el.table) fail(`${label} has no text.`);
      const cell = wordsCell(el, label, a, base.master);
      const boxId = cell?.id ?? el.id;
      const said = typeof a.words === "string" ? a.words.trim() : "";
      if (!said) fail("words is required: the exact words to format, as they are on the slide.");
      const { text: _text, list: _list, align: _align, ...patch } = stylePatch({ ...a, x: undefined, y: undefined, w: undefined, h: undefined, fill: undefined, stroke: undefined, rotation: undefined });
      const look: TextStyle & { link?: string | null } = patch;
      // Taking bold and the like away has to be said on words in a box that has it.
      if (a.underline === false) look.underline = false;
      if (a.strikethrough === false) look.strike = false;
      if (a.link !== undefined && a.link !== null) {
        const link = String(a.link).trim();
        look.link = !link || link.toLowerCase() === "none" ? null : (asLink(link) ?? fail("link must be a web address, an email address, or \"none\" to remove it."));
      }
      if (!Object.keys(look).length) fail("Nothing to change: pass at least one of bold, italic, underline, strikethrough, color, font_size, font or link.");
      const nth = a.occurrence === undefined || a.occurrence === null ? undefined : Number(a.occurrence);
      if (nth !== undefined && (!Number.isInteger(nth) || nth < 1)) fail("occurrence must be 1 for the first place the words appear, 2 for the second, and so on.");
      const how = [...lookWords(look), "font" in look && !look.font ? "theme font" : "", look.link ? `link to ${look.link}` : look.link === null ? "no link" : ""].filter(Boolean);
      return {
        summary: `Slide ${n}, ${label} (${kind(el)}${cell ? `, row ${Number(a.row)} column ${Number(a.column)}` : ""}): ${quote(said)} ${how.join(", ")}`,
        needs: [{ slide: slide.id, element: el.id }],
        run: (doc) => {
          const live = liveSlide(doc, slide.id);
          const now = live && boxById(live, boxId, base.master);
          const done = now && styleWords(now, said, look, nth);
          if (done) putBoxes(doc, slide.id, [clean(done.el)]);
        },
      };
    }
    case "add_element": {
      const fresh = newSlide(base, a);
      const n = fresh ? Number(a.slide) : slideAt(base, a.slide).n;
      const slideId = (inserted: Inserted) => (fresh ? (inserted.get(`new ${fresh}`) ?? "") : base.slides[n - 1]!.id);
      const said = wordOf(a.type);
      const look: Pick<SlideElement, "type" | "shape"> = said === "text" || said === "image" ? { type: said } : shapeFields(shapeArg(a.type, "type"));
      const { type } = look;
      const patch = stylePatch({ ...a, shape: undefined });
      const name = wordOf(a.name);
      if (type === "image") {
        const src = typeof a.src === "string" ? a.src.trim() : "";
        // Only a picture this deck already uses. An address from anywhere else could carry the deck's text away in it
        // the moment the preview loads, before anyone approves.
        const known = base.slides.some((s) => s.elements.some((e) => e.type === "image" && e.src === src));
        if (!known) fail("A picture can only be one already used in this deck (copy its src). New pictures are added by the user with the toolbar.");
        patch.src = src.slice(0, 2000);
        delete patch.text;
      }
      for (const key of ["x", "y", "w", "h"] as const) if (patch[key] === undefined) fail(`${key} is required.`);
      if (type === "text" && !patch.text?.trim()) fail("A text box needs text.");
      const box = clampBox({ x: patch.x!, y: patch.y!, w: patch.w!, h: patch.h! });
      return {
        summary: `Slide ${n}: add a ${type === "text" ? "text box" : type === "image" ? `picture (${quote(patch.src ?? "", 60)})` : kind({ ...look } as SlideElement)} at x=${box.x} y=${box.y} (${box.w}×${box.h})${patch.text ? ` with ${quote(words(patch.text))}` : ""}`,
        needs: fresh ? [] : [{ slide: slideId(new Map()) }],
        run: (doc, inserted) => {
          const now = liveSlide(doc, slideId(inserted));
          if (!now) return;
          // Text put where a new slide's empty text box is takes its place.
          if (fresh && type === "text") clearCovered(doc, now, box);
          const el = edited({ ...box, id: newId(), ...look, z: nextZ(now) }, { ...patch, ...box });
          if (name) inserted.set(nameKey(now.id, name), el.id);
          putElements(doc, now.id, [clean(withBorder(el, patch, base.master))]);
        },
      };
    }
    case "add_diagram": {
      const said = diagramArg(a);
      const place = placeArg(a.place);
      const fresh = newSlide(base, a);
      const at = fresh ? null : slideAt(base, a.slide);
      const { boxes, lines, names } = said;
      return {
        summary: `Slide ${at?.n ?? Number(a.slide)}: add a diagram of ${boxes.length} ${boxes.length === 1 ? "box" : "boxes"}${place ? ` ${PLACES[place]}` : ""}: ${quote(boxes.map((b) => words(b.text)).join(lines.length ? " → " : ", "), 90)}`,
        needs: at ? [{ slide: at.slide.id }] : [],
        run: (doc, inserted) => {
          const now = liveSlide(doc, at?.slide.id ?? inserted.get(`new ${fresh}`) ?? "");
          if (!now) return;
          const space = spaceOn(now, place);
          const made = diagramElements(said, space, nextZ(now), base.master) ??
            fail(`The diagram does not fit${place && place !== "center" ? " in half a slide" : ""}: ${boxes.length} boxes would be too small to read. Use fewer boxes, at most 6 after each other, or split it over several slides.`);
          clearCovered(doc, now, space);
          names.forEach((name, i) => inserted.set(nameKey(now.id, name), made[i]!.id));
          putElements(doc, now.id, made);
        },
      };
    }
    case "draw_line": {
      const fresh = newSlide(base, a);
      const at = fresh ? null : slideAt(base, a.slide);
      const n = at?.n ?? Number(a.slide);
      const old = a.element == null || a.element === "" ? null : at ? elementAt(at.slide, n, a.element) : fail("A line on a slide added in this request cannot be changed further; draw it as it should be.");
      if (old && old.el.type !== "line") fail(`${old.label} is a ${kind(old.el)}, not a line. To draw a line from or to it, use from and to and leave element out.`);
      const ends = { from: endArg(a, "from", at), to: endArg(a, "to", at) };
      const { stroke, strokeWidth, dash: _dash } = stylePatch({ stroke: a.stroke, stroke_width: a.stroke_width, dash: a.dash });
      const look: Partial<SlideElement> = {
        ...(a.stroke == null ? {} : { stroke: isNoColor(stroke) ? undefined : stroke }), ...(strokeWidth ? { strokeWidth } : {}), ...(a.dash == null ? {} : { dash: _dash }),
      };
      const route = wordOf(a.route);
      if (route && !["straight", "angled", "curved"].includes(route)) fail('route must be "straight", "angled" or "curved".');
      const caps: Pick<SlideLine, "start" | "end"> = {};
      for (const key of ["start", "end"] as const) {
        const cap = wordOf(a[key]);
        if (cap && !["none", "arrow", "dot"].includes(cap)) fail(`${key} must be "none", "arrow" or "dot".`);
        if (cap) caps[key] = cap === "none" ? undefined : (cap as LineEnd);
      }
      if (!old) {
        for (const [which, end] of Object.entries(ends)) {
          if (!end.on && (end.x === undefined || end.y === undefined)) fail(`Say where the line ${which === "from" ? "starts: from, or x1 and y1" : "ends: to, or x2 and y2"}.`);
        }
        // A line between two things usually points at the second.
        if (!("end" in caps) && ends.from.on && ends.to.on) caps.end = "arrow";
      } else if (!Object.keys(ends.from).length && !Object.keys(ends.to).length && !Object.keys(look).length && !route && !Object.keys(caps).length) {
        fail("Nothing to change: say what should be different about the line.");
      }
      const same = (["id", "name"] as const).some((k) => ends.from.on?.[k] && ends.from.on[k] === ends.to.on?.[k]);
      if (same) fail("A line cannot start and end at the same element.");
      const change = (el: SlideElement): SlideElement => ({
        ...el, ...look, line: { ...el.line, ...(route ? { route: route === "angled" ? "elbow" : route === "curved" ? "curved" : undefined } : {}), ...caps },
      });
      const end = (e: EndArg, given: unknown) => (e.on ? (e.on.id ? wordOf(given) : quote(wordOf(given))) : e.on === null ? "nothing" : `(${e.x ?? "same"}, ${e.y ?? "same"})`);
      const how = [
        route, caps.start ? `${caps.start} at its start` : "", "start" in caps && !caps.start && old ? "nothing at its start" : "",
        caps.end === "dot" || (old && caps.end) ? `${caps.end} at its end` : "", "end" in caps && !caps.end && old ? "nothing at its end" : "",
        look.stroke ? `colour ${look.stroke}` : "", look.strokeWidth ? `${look.strokeWidth} px thick` : "", "dash" in look ? (look.dash ? DASHED[look.dash] : "solid") : "",
      ].filter(Boolean).join(", ");
      const moved = [
        !old || Object.keys(ends.from).length ? `from ${!Object.keys(ends.from).length || (!ends.from.on && ends.from.side) ? "the same place" : end(ends.from, a.from)}` : "",
        !old || Object.keys(ends.to).length ? `to ${!Object.keys(ends.to).length || (!ends.to.on && ends.to.side) ? "the same place" : end(ends.to, a.to)}` : "",
      ].filter(Boolean).join(" ");
      return {
        summary: `Slide ${n}${old ? `, ${old.label} (${kind(old.el)}): ${[moved, how].filter(Boolean).join(", ")}` : `: draw ${caps.end === "arrow" || caps.start === "arrow" ? "an arrow" : "a line"} ${moved}${how ? ` (${how})` : ""}`}`,
        needs: [...(at ? [{ slide: at.slide.id, element: old?.el.id }] : []), ...[ends.from, ends.to].flatMap((e) => (at && e.on?.id ? [{ slide: at.slide.id, element: e.on.id }] : []))],
        run: (doc, inserted) => {
          const now = liveSlide(doc, at?.slide.id ?? inserted.get(`new ${fresh}`) ?? "");
          const line = old ? now?.elements.find((e) => e.id === old.el.id) : { id: newId(), type: "line" as const, x: 0, y: 0, w: 0, h: 0, z: now ? nextZ(now) : 0 };
          const next = now && line && runLine(change(line), ends, now, inserted);
          if (next) putElements(doc, now.id, [clean({ ...next, line: clean(next.line!) })]);
        },
      };
    }
    case "add_table": {
      const rows = rowsArg(a.rows, "rows");
      const cols = Math.max(...rows.map((r) => r.length));
      if (!cols) fail("rows has no cells.");
      if (cols > MAX_TABLE_COLS || rows.length > MAX_TABLE_ROWS) fail(`A table on a slide has at most ${MAX_TABLE_COLS} columns and ${MAX_TABLE_ROWS} rows. Split it over several slides.`);
      const widths = widthsArg(a.column_widths, cols) ?? naturalWidths(rows, cols);
      const patch = stylePatch({ x: a.x, y: a.y, w: a.w });
      const fresh = newSlide(base, a);
      const at = fresh ? null : slideAt(base, a.slide);
      const n = at?.n ?? Number(a.slide);
      const first = quote(rows[0]!.map(words).filter(Boolean).join(", "));
      return {
        summary: `Slide ${n}: add a table of ${rows.length} ${rows.length === 1 ? "row" : "rows"} and ${cols} ${cols === 1 ? "column" : "columns"}${first === '""' ? "" : `: ${first}`}`,
        needs: at ? [{ slide: at.slide.id }] : [],
        run: (doc, inserted) => {
          const now = liveSlide(doc, at?.slide.id ?? inserted.get(`new ${fresh}`) ?? "");
          if (!now) return;
          const space = spaceOn(now, null);
          const w = clamp(patch.w ?? (patch.x === undefined ? space.w : 960 - 40 - patch.x), 60, 960);
          const x = clamp(patch.x ?? space.x, 0, 960 - w);
          const table = tableOf(rows.map((row) => Array.from({ length: cols }, (_, c) => fromMarkdown(row[c] ?? ""))), w, {
            ...(a.header_row === false ? {} : { header: true }), ...(a.shaded_rows === true ? { banded: true } : {}),
          });
          const el = fitTable({ id: newId(), type: "table", x, y: clamp(patch.y ?? space.y, 0, 500), w, h: 0, z: nextZ(now), table: withWidths(table, widths, w) }, base.master);
          clearCovered(doc, now, el);
          putElements(doc, now.id, [clean(el)]);
        },
      };
    }
    case "add_chart": {
      const given = chartNumbersArg(base, a) ?? fail("Give the numbers: file with sheet and range for a spreadsheet, table for a table of this deck, or rows with figures the user gave.");
      const type = readKind(a.type);
      checkKind(given.data, type);
      const look = withLook({}, readLook(a, given.data.categories));
      const title = a.title == null ? "" : readTitle(a.title);
      const play = a.animation == null ? null : playArg(a.animation);
      const color = a.color == null ? null : colorArg(a.color);
      const place = placeArg(a.place);
      const patch = stylePatch({ x: a.x, y: a.y, w: a.w, h: a.h });
      const fresh = newSlide(base, a);
      const at = fresh ? null : slideAt(base, a.slide);
      const n = at?.n ?? Number(a.slide);
      const chart = withPlay({ kind: type, title, ...look, data: given.data, ...(given.source ? { source: given.source } : {}) }, play);
      const parts = play === "steps" ? chartSteps(given.data, type, look).length : 0;
      return {
        summary: `Slide ${n}: add a ${chartWords(type)}${place ? ` ${PLACES[place]}` : ""}${title ? ` titled ${saidTitle(title, given.data, type, look)}` : ""}${given.from ? ` of ${given.from}` : ` of ${given.data.categories.length} ${given.data.categories.length === 1 ? "row" : "rows"}`}${Object.keys(look).length ? `, ${chartLookWords(look).join(", ")}` : ""}${parts > 1 ? `, in ${parts} steps when presenting` : ""}`,
        needs: at ? [{ slide: at.slide.id }] : [],
        run: (doc, inserted) => {
          const now = liveSlide(doc, at?.slide.id ?? inserted.get(`new ${fresh}`) ?? "");
          if (!now) return;
          const space = spaceOn(now, place);
          const w = clamp(patch.w ?? (patch.x === undefined ? space.w : 960 - 40 - patch.x), 120, 960);
          const h = clamp(patch.h ?? (patch.y === undefined ? space.h : 540 - 40 - patch.y), 80, 540);
          const box = clampBox({ x: patch.x ?? space.x, y: patch.y ?? space.y, w, h });
          const el: SlideElement = { id: newId(), type: "chart", ...box, z: nextZ(now), chart, ...(color ? { color } : {}) };
          const name = wordOf(a.name);
          if (name) inserted.set(nameKey(now.id, name), el.id);
          clearCovered(doc, now, el);
          putElements(doc, now.id, [clean(el)]);
        },
      };
    }
    case "change_chart": {
      const { slide, n } = slideAt(base, a.slide);
      const { el, label } = chartAt(slide, n, a.element);
      const given = chartNumbersArg(base, a);
      const type = a.type == null ? undefined : readKind(a.type);
      const data = given?.data ?? el.chart.data;
      if (type || given) checkKind(data, type ?? el.chart.kind);
      const look: LookPatch = readLook(a, data.categories);
      const title = a.title == null ? undefined : readTitle(a.title);
      const play = a.animation == null ? undefined : playArg(a.animation);
      const color = a.color == null ? undefined : colorArg(a.color);
      const next = (was: SlideChart): SlideChart => {
        const { source, ...rest } = withLook({ ...was, ...(type ? { kind: type } : {}), ...(title === undefined ? {} : { title }), data }, look);
        const from = given ? given.source : source;
        const chart: SlideChart = { ...rest, ...(from ? { source: from } : {}) };
        return play === undefined ? chart : withPlay(chart, play);
      };
      const parts = [
        type && type !== el.chart.kind && `make it a ${chartWords(type)}`,
        title !== undefined && (title ? `title it ${saidTitle(title, data, type ?? el.chart.kind, withLook(lookOfChart(el.chart), look))}` : "remove its title"),
        given && (a.renew === true ? `take the numbers of now from ${given.from}` : given.from ? `show ${given.from}` : `show ${given.data.categories.length} other rows`),
        ...chartLookWords(look),
        play !== undefined && (play === "steps" ? "one part per click when presenting" : play === "none" ? "no movement" : "let it grow when presenting"),
        color !== undefined && (color ? `color ${color}` : "the theme's color"),
      ].filter((p): p is string => !!p);
      if (!parts.length) fail("Nothing to change: give type, title, highlight, average, target, labels, sorted, show, animation, color, or new numbers. Its place and size change with update_element.");
      return {
        summary: `Slide ${n}, ${label} (chart): ${parts.join(", ")}`,
        needs: [{ slide: slide.id, element: el.id }],
        run: (doc) => {
          const now = liveSlide(doc, slide.id)?.elements.find((e) => e.id === el.id);
          if (!now || !isChart(now)) return;
          // Only what was asked for changes: the numbers may have been renewed in the meantime.
          const chart = next(now.chart);
          const { color: was, ...rest } = now;
          const paint = color === undefined ? was : (color ?? undefined);
          putElements(doc, slide.id, [clean({ ...rest, chart: given ? chart : { ...chart, data: now.chart.data }, ...(paint ? { color: paint } : {}) })]);
        },
      };
    }
    case "set_table_cells": {
      const { slide, n } = slideAt(base, a.slide);
      const { el, label, table } = tableAt(slide, n, a.element);
      const rows = rowsArg(a.rows, "rows");
      const r = lineArg(a.row, "row", table.rows.length, 1) - 1;
      const c = lineArg(a.column, "column", table.cols.length, 1) - 1;
      const wide = Math.max(...rows.map((row) => row.length));
      if (r + rows.length > table.rows.length || c + wide > table.cols.length) {
        fail(`${label} has ${table.rows.length} rows and ${table.cols.length} columns, so this text does not fit from row ${r + 1}, column ${c + 1}. Add rows or columns with change_table, which also takes their text.`);
      }
      const { owner } = tableSpans(table);
      rows.forEach((row, y) => row.forEach((text, x) => {
        const span = owner[r + y]![c + x]!;
        if (text.trim() && (span.r !== r + y || span.c !== c + x)) fail(`Row ${r + y + 1}, column ${c + x + 1} is covered by the merged cell at row ${span.r + 1}, column ${span.c + 1}. Write the text there, or split the cells with format_table.`);
      }));
      const one = rows.length === 1 && wide === 1;
      return {
        summary: `Slide ${n}, ${label} (table): ${one ? `row ${r + 1}, column ${c + 1} to ${quote(words(rows[0]![0]!))}` : `write ${rows.flat().length} cells from row ${r + 1}, column ${c + 1}: ${quote(rows.flat().map(words).filter(Boolean).join(", "))}`}`,
        needs: [{ slide: slide.id, element: el.id }],
        run: (doc) => {
          const live = liveSlide(doc, slide.id);
          if (!live) return;
          putBoxes(doc, slide.id, rows.flatMap((row, y) => row.flatMap((text, x) => {
            const cell = boxById(live, `${el.id}/${table.rows[r + y]!.id}/${table.cols[c + x]!.id}`, base.master);
            return cell ? [rewrite(cell, text)] : [];
          })));
        },
      };
    }
    case "change_table": {
      const { slide, n } = slideAt(base, a.slide);
      const { el, label, table } = tableAt(slide, n, a.element);
      const [act, line] = (["add_rows", "add_columns", "delete_rows", "delete_columns"].includes(String(a.change)) ? String(a.change) : fail("change must be add_rows, add_columns, delete_rows or delete_columns.")).split("_") as ["add" | "delete", "rows" | "columns"];
      const lines = line === "rows" ? table.rows : table.cols;
      const cells = a.cells === undefined || a.cells === null || act === "delete" ? null : rowsArg(a.cells, "cells");
      const count = a.count === undefined || a.count === null ? (cells?.length ?? 1) : Number(a.count);
      if (!Number.isInteger(count) || count < 1) fail("count must be 1 or more.");
      if (cells && cells.length > count) fail(`cells has ${cells.length} lists for ${count} new ${line}.`);
      const what = (k: number) => (k === 1 ? line.slice(0, -1) : line);
      const needs = [{ slide: slide.id, element: el.id }];
      const change = (run: (now: SlideElement) => SlideTable) => (doc: Y.Doc) => {
        const now = liveSlide(doc, slide.id)?.elements.find((e) => e.id === el.id);
        if (now?.table) putElements(doc, slide.id, [clean({ ...now, table: run(now) })]);
      };
      const index = (now: SlideTable, id: string) => (line === "rows" ? now.rows : now.cols).findIndex((x) => x.id === id);
      if (act === "delete") {
        if (a.at === undefined || a.at === null) fail(`at is required: the number of the first ${what(1)} to delete.`);
        const from = lineArg(a.at, "at", lines.length, 1) - 1;
        if (from + count > lines.length) fail(`${label} has only ${lines.length} ${line}.`);
        if (count >= lines.length) fail(`A table keeps at least one ${what(1)}. Use delete_element to remove the whole table.`);
        const ids = lines.slice(from, from + count).map((x) => x.id);
        return {
          summary: `Slide ${n}, ${label} (table): delete ${what(count)} ${from + 1}${count > 1 ? ` to ${from + count}` : ""}`,
          needs,
          run: change((now) => ids.reduce((t, id) => {
            const i = index(t, id);
            return i < 0 ? t : line === "rows" ? deleteRows(t, i, i) : deleteCols(t, i, i);
          }, now.table!)),
        };
      }
      const max = line === "rows" ? MAX_TABLE_ROWS : MAX_TABLE_COLS;
      if (lines.length + count > max) fail(`A table on a slide has at most ${max} ${line}.`);
      const across = line === "rows" ? table.cols.length : table.rows.length;
      if (cells?.some((list) => list.length > across)) fail(`Each new ${what(1)} has ${across} cells in this table; cells has more.`);
      const at = lineArg(a.at, "at", lines.length + 1, lines.length + 1) - 1;
      const before = lines[at]?.id;
      return {
        summary: `Slide ${n}, ${label} (table): add ${count} ${what(count)} ${before ? `before ${what(1)} ${at + 1}` : "at the end"}${cells ? `: ${quote(cells.flat().map(words).filter(Boolean).join(", "))}` : ""}`,
        needs,
        run: change((now) => {
          const t = now.table!;
          const size = line === "rows" ? t.rows.length : t.cols.length;
          const found = before ? index(t, before) : -1;
          const i = found < 0 ? size : found;
          // New ones look like the one before them, or like the one after when they come first or right below a heading.
          const like = i === 0 || (i === 1 && line === "rows" && t.header && size > 1) ? Math.min(i, size - 1) : i - 1;
          const longer = line === "rows" ? insertRows(t, i, count, like) : insertCols(t, i, count, like);
          if (!cells) return longer;
          const range = line === "rows" ? { r1: i, r2: i + count - 1, c1: 0, c2: t.cols.length - 1 } : { r1: 0, r2: t.rows.length - 1, c1: i, c2: i + count - 1 };
          // The text is given for the rows and columns the table had, some of which an earlier step may have taken out.
          const place = (list: { id: string }[], had: { id: string }[], k: number) => had.findIndex((x) => x.id === list[k]!.id);
          return onCells({ ...now, table: longer }, range, base.master, (cell, r, c) => {
            const text = line === "rows" ? cells[r - i]?.[place(longer.cols, table.cols, c)] : cells[c - i]?.[place(longer.rows, table.rows, r)];
            return text ? rewrite(cell, text) : cell;
          });
        }),
      };
    }
    case "format_table": {
      const { slide, n } = slideAt(base, a.slide);
      const { el, label, table } = tableAt(slide, n, a.element);
      const range = rangeArg(a, table);
      const { font_size, bold, italic, underline, strikethrough, align, vertical_align, color, font } = a;
      const patch = stylePatch({ font_size, bold, italic, underline, strikethrough, align, vertical_align, color, font, fill: a.cell_color });
      const widths = widthsArg(a.column_widths, table.cols.length);
      const header = typeof a.header_row === "boolean" ? a.header_row : undefined;
      const banded = typeof a.shaded_rows === "boolean" ? a.shaded_rows : undefined;
      const merge = typeof a.merge === "boolean" ? a.merge : undefined;
      const chosen = spansIn(table, tableRange(table, { r: range.r1, c: range.c1 }, { r: range.r2, c: range.c2 }));
      if (merge && chosen.length < 2) fail("Merging needs two or more cells: give first_row, last_row, first_column and last_column.");
      if (merge && chosen.length === tableSpans(table).spans.length) fail("That would merge the whole table into one cell. Give the rows and columns to merge.");
      const cells = [describePatch(patch), merge ? "merge into one cell" : merge === false ? "split merged cells" : ""].filter(Boolean);
      const whole = [
        header === undefined ? "" : header ? "first row as heading" : "no heading row", banded === undefined ? "" : banded ? "shaded rows" : "no shaded rows", widths ? `column widths ${widths.join(" : ")}` : "",
      ].filter(Boolean);
      if (!cells.length && !whole.length) fail("Nothing to change: pass at least one field besides slide and element.");
      return {
        summary: `Slide ${n}, ${label} (table): ${[...whole, ...(cells.length ? [`${rangeWords(table, range)}: ${cells.join(", ")}`] : [])].join("; ")}`,
        needs: [{ slide: slide.id, element: el.id }],
        run: (doc) => {
          const now = liveSlide(doc, slide.id)?.elements.find((e) => e.id === el.id);
          if (!now?.table) return;
          let next: SlideTable = { ...now.table, ...(header === undefined ? {} : { header }), ...(banded === undefined ? {} : { banded }) };
          if (widths && next.cols.length === widths.length) next = withWidths(next, widths, now.w);
          const here = liveRange(table, next, range);
          if (here && merge !== undefined) next = merge ? mergeTable(next, here) : splitTable(next, here);
          if (here && Object.keys(patch).length) next = onCells({ ...now, table: next }, here, base.master, (cell) => styleBox(cell, patch));
          putElements(doc, slide.id, [clean({ ...now, table: next })]);
        },
      };
    }
    case "add_drawing": {
      const drawing = cleanDrawing(a.svg);
      const alt = drawingWords(a.description);
      const given = (key: string) => a[key] !== undefined && a[key] !== null && a[key] !== "";
      const sides = (["x", "y", "w", "h"] as const).filter(given);
      const patch = stylePatch({ x: a.x, y: a.y, w: a.w, h: a.h });
      if ((patch.w ?? 10) < 10 || (patch.h ?? 10) < 10) fail("w and h must be at least 10.");
      const place = placeArg(a.place);
      const space = (on: SlideData, or?: SlideElement) => {
        const from = or && !place ? or : spaceOn(on, place);
        const box = sides.length === 4 || (or && !place) ? { x: patch.x ?? from.x, y: patch.y ?? from.y, w: patch.w ?? from.w, h: patch.h ?? from.h } : from;
        return fitDrawing(drawing, clampBox(box));
      };
      const where = sides.length === 4 ? "" : place ? ` ${PLACES[place]}` : "";
      const n = newSlide(base, a);
      if (n) {
        return {
          summary: `New slide${n > 1 ? ` ${n}` : ""}: draw ${quote(alt, 60)}${where}`,
          needs: [],
          run: (doc, inserted) => {
            const now = liveSlide(doc, inserted.get(`new ${n}`) ?? "");
            if (!now) return;
            const box = space(now);
            clearCovered(doc, now, box);
            putElements(doc, now.id, [clean({ ...box, id: newId(), type: "image" as const, src: source(drawing), alt, z: nextZ(now) })]);
          },
        };
      }
      const at = slideAt(base, a.slide);
      const { slide } = at;
      const old = given("replace") ? elementAt(slide, at.n, a.replace) : null;
      if (old && old.el.type !== "image") fail(`${old.label} is a ${kind(old.el)}, not a picture. Leave replace out to add a new drawing.`);
      const box = space(slide, old?.el);
      return {
        summary: old ? `Slide ${at.n}: redraw the picture as ${quote(alt, 60)}` : `Slide ${at.n}: draw ${quote(alt, 60)}${where || ` at x=${box.x} y=${box.y} (${box.w}×${box.h})`}`,
        needs: [{ slide: slide.id, element: old?.el.id }],
        run: (doc) => {
          const now = liveSlide(doc, slide.id);
          if (!now) return;
          const was = old && now.elements.find((e) => e.id === old.el.id);
          if (old && !was) return;
          if (!old) clearCovered(doc, now, box);
          putElements(doc, slide.id, [clean({ ...(was ?? { id: newId(), type: "image" as const, z: nextZ(now) }), ...box, src: source(drawing), alt })]);
        },
      };
    }
    case "delete_element": {
      const { slide, n } = slideAt(base, a.slide);
      const { el, label } = elementAt(slide, n, a.element);
      return {
        summary: `Slide ${n}: delete ${label} (${kind(el)}${el.text ? ` ${quote(el.text, 28)}` : ""})`,
        needs: [{ slide: slide.id, element: el.id }],
        run: (doc) => removeElements(doc, slide.id, [el.id]),
      };
    }
    case "set_background": {
      const { slide, n } = slideAt(base, a.slide);
      const raw = String(a.color ?? "").trim().toLowerCase();
      const color = raw === "default" || raw === "" ? "" : /^#[0-9a-f]{6}$/.test(raw) ? raw : fail('color must be a hex colour such as #1f2937, or "default" for the theme background.');
      return {
        summary: `Slide ${n}: ${color ? `background ${color}` : "theme background"}`,
        needs: [{ slide: slide.id }],
        run: (doc) => setSlideField(doc, slide.id, "background", color),
      };
    }
    case "set_layout": {
      const { slide, n } = slideAt(base, a.slide);
      const layout = isLayout(a.layout) ? a.layout : fail("layout must be title, title-content, two-column, section or blank.");
      return { summary: `Slide ${n}: ${layout} layout (placeholders this layout does not have are removed)`, needs: [{ slide: slide.id }], run: (doc) => applyLayout(doc, slide.id, layout) };
    }
    case "set_transition": {
      const raw = String(a.transition ?? "").trim().toLowerCase();
      const transition = raw === "none" || raw === "" ? "" : isTransition(raw) ? raw : fail('transition must be "none", "fade" or "slide".');
      const words = transition ? `${transition === "slide" ? "slide-in" : "fade"} transition` : "no transition";
      if (a.slide === undefined || a.slide === null || String(a.slide).toLowerCase() === "all") {
        return { summary: `Every slide: ${words}`, needs: [], run: (doc) => setTransition(doc, null, transition) };
      }
      const { slide, n } = slideAt(base, a.slide);
      return { summary: `Slide ${n}: ${words}`, needs: [{ slide: slide.id }], run: (doc) => setTransition(doc, slide.id, transition) };
    }
    case "order_element": {
      const { slide, n } = slideAt(base, a.slide);
      const { el, label } = elementAt(slide, n, a.element);
      const to = String(a.to ?? "").toLowerCase();
      if (!["front", "back", "forward", "backward"].includes(to)) fail("to must be front, back, forward or backward.");
      return {
        summary: `Slide ${n}: bring ${label} (${kind(el)}) ${to === "forward" ? "one step forward" : to === "backward" ? "one step backward" : `to the ${to}`}`,
        needs: [{ slide: slide.id, element: el.id }],
        run: (doc) => {
          const now = liveSlide(doc, slide.id);
          const live = now?.elements.find((e) => e.id === el.id);
          if (!now || !live) return;
          if (to === "forward" || to === "backward") return reorderZ(doc, now, [el.id], to === "forward" ? 1 : -1);
          const z = to === "front" ? nextZ(now) : now.elements.reduce((min, e) => Math.min(min, e.z ?? 0), 0) - 1;
          putElements(doc, slide.id, [{ ...live, z }]);
        },
      };
    }
    case "skip_slide": {
      const { slide, n } = slideAt(base, a.slide);
      const skip = a.skip !== false;
      if (skip && base.slides.filter((s) => !s.skip && s.id !== slide.id).length === 0) fail("Every other slide is already skipped; at least one slide must be shown when presenting.");
      return {
        summary: skip ? `Skip slide ${n} when presenting` : `Show slide ${n} when presenting again`,
        needs: [{ slide: slide.id }],
        run: (doc) => setSkip(doc, slide.id, skip),
      };
    }
    case "arrange_elements": {
      const { slide, n } = slideAt(base, a.slide);
      const names = Array.isArray(a.elements) ? a.elements : fail("elements must be a list of element labels.");
      if (!names.length) fail("elements is empty.");
      const picked = names.map((name) => elementAt(slide, n, name));
      const tied = picked.filter((p) => p.el.line?.from || p.el.line?.to);
      if (tied.length === picked.length) fail(`${tied.map((p) => p.label).join(" and ")} ${tied.length === 1 ? "is a line" : "are lines"} attached to other elements and will follow them; arrange those instead.`);
      const ids = [...new Set(picked.map((p) => p.el.id))];
      const how = ({ spread_horizontally: "spread-h", spread_vertically: "spread-v" } as Record<string, Arrange>)[String(a.how)] ??
        (["left", "center", "right", "top", "middle", "bottom"].includes(String(a.how)) ? (String(a.how) as Arrange) : fail("how must be left, center, right, top, middle, bottom, spread_horizontally or spread_vertically."));
      if (how.startsWith("spread") && ids.length < 3) fail("Spreading evenly needs three or more elements.");
      const words: Record<Arrange, string> = {
        left: "line up left edges", center: "line up centres", right: "line up right edges", top: "line up top edges",
        middle: "line up middles", bottom: "line up bottom edges", "spread-h": "space evenly across", "spread-v": "space evenly down",
      };
      const who = ids.length === 1 ? `${picked[0]!.label} on the slide` : picked.map((p) => p.label).join(", ");
      return {
        summary: `Slide ${n}: ${ids.length === 1 ? `${how === "center" ? "centre" : how === "middle" ? "centre vertically" : `move to the ${how} edge`}: ${who}` : `${words[how]}: ${who}`}`,
        needs: ids.map((id) => ({ slide: slide.id, element: id })),
        run: (doc) => {
          const now = liveSlide(doc, slide.id);
          const live = now?.elements.filter((e) => ids.includes(e.id)) ?? [];
          if (live.length) putElements(doc, slide.id, arrangeElements(live, how));
        },
      };
    }
    case "duplicate_slide": {
      const { slide, n } = slideAt(base, a.slide);
      return {
        summary: `Duplicate slide ${n}; the copy follows it`,
        needs: [{ slide: slide.id }],
        run: (doc) => duplicateSlide(doc, slide.id) ?? undefined,
      };
    }
    case "set_theme": {
      const id = String(a.theme ?? "").toLowerCase();
      const theme = SLIDE_THEMES.find((t) => t.id === id || t.name.toLowerCase() === id) ?? fail(`theme must be one of: ${SLIDE_THEMES.map((t) => t.id).join(", ")}.`);
      return {
        summary: `Change the theme of the whole deck to ${theme.name}`,
        needs: [],
        run: (doc) => {
          const { footer, showSlideNumber } = readMaster(doc);
          setMaster(doc, { ...theme.master, footer, showSlideNumber }, theme.id);
        },
      };
    }
    case "edit_master": {
      const patch: Partial<MasterSlide> = {};
      const parts: string[] = [];
      for (const [arg, key, word] of [
        ["background", "background", "background"], ["title_color", "titleColor", "titles"], ["text_color", "bodyColor", "text"], ["accent", "accent", "accent colour"],
      ] as const) {
        if (a[arg] === undefined || a[arg] === null) continue;
        const color = String(a[arg]).trim().toLowerCase();
        if (!/^#[0-9a-f]{6}$/.test(color)) fail(`${arg} must be a hex colour such as #1f2937.`);
        patch[key] = color;
        parts.push(`${word} ${color}`);
      }
      for (const [arg, key, word] of [["title_font", "titleFont", "titles"], ["text_font", "bodyFont", "text"]] as const) {
        if (a[arg] === undefined || a[arg] === null) continue;
        patch[key] = fontArg(a[arg]) ?? fail(`${arg} must be the name of a font.`);
        parts.push(`${word} in ${String(a[arg]).trim()}`);
      }
      const footer = optionalText(a.footer, "footer");
      if (footer !== undefined) {
        patch.footer = footer.trim().slice(0, 200);
        parts.push(patch.footer ? `footer ${quote(patch.footer)}` : "no footer");
      }
      if (typeof a.slide_numbers === "boolean") {
        patch.showSlideNumber = a.slide_numbers;
        parts.push(a.slide_numbers ? "slide numbers on" : "slide numbers off");
      }
      if (!parts.length) fail("Nothing to change: pass background, title_color, text_color, accent, title_font, text_font, footer or slide_numbers.");
      return { summary: `Every slide: ${parts.join(", ")}`, needs: [], run: (doc) => setMaster(doc, { ...readMaster(doc), ...patch }) };
    }
    case "move_elements": {
      const { slide, n } = slideAt(base, a.slide);
      const names = Array.isArray(a.elements) ? a.elements : a.elements == null ? [] : [a.elements];
      if (!names.length) fail("elements is empty: give the labels of the elements to move, such as [\"e2\"].");
      const picked = names.map((name) => elementAt(slide, n, name));
      const to = a.to_slide === undefined || a.to_slide === null ? n : Number(a.to_slide);
      const fresh = newSlide(base, { slide: to });
      const target = fresh ? null : slideAt(base, to, "to_slide").slide;
      const copy = a.copy === true;
      const { x, y } = stylePatch({ x: a.x, y: a.y });
      const same = target?.id === slide.id;
      if (same && !copy && x === undefined && y === undefined) fail("Nothing would move: give to_slide, or x and y.");
      const ids = new Set(picked.map((p) => p.el.id));
      // A line between elements that go goes with them.
      for (const e of slide.elements) if (e.line?.from && e.line.to && ids.has(e.line.from.id) && ids.has(e.line.to.id)) ids.add(e.id);
      const what = picked.map((p) => `${p.label} (${kind(p.el)}${p.el.text?.trim() ? ` ${quote(p.el.text, 28)}` : ""})`).join(", ");
      const spot = x === undefined && y === undefined ? "" : ` to ${[x === undefined ? "" : `x=${x}`, y === undefined ? "" : `y=${y}`].filter(Boolean).join(" ")}`;
      return {
        summary: same ? `Slide ${n}: ${copy ? "copy" : "move"} ${what}${spot}` : `${copy ? "Copy" : "Move"} ${what} from slide ${n} to slide ${to}${spot && `, ${spot.slice(4)}`}`,
        needs: [...[...ids].map((element) => ({ slide: slide.id, element })), ...(target && !same ? [{ slide: target.id }] : [])],
        run: (doc, inserted) => {
          const live = liveSlide(doc, slide.id)?.elements.filter((e) => ids.has(e.id)) ?? [];
          const toId = target?.id ?? inserted.get(`new ${fresh}`) ?? "";
          const there = liveSlide(doc, toId);
          if (!live.length || !there) return;
          const box = {
            x: Math.min(...live.map((e) => e.x)), y: Math.min(...live.map((e) => e.y)),
            right: Math.max(...live.map((e) => e.x + e.w)), bottom: Math.max(...live.map((e) => e.y + e.h)),
          };
          // The group keeps its shape and stays on the slide. A copy on the same slide sits a little beside its original.
          const beside = same && copy && !spot ? 16 : 0;
          const dx = clamp((x ?? box.x + beside) - box.x, -box.x, Math.max(-box.x, 960 - box.right));
          const dy = clamp((y ?? box.y + beside) - box.y, -box.y, Math.max(-box.y, 540 - box.bottom));
          const shifted = live.map((e) => (e.line?.from || e.line?.to ? e : { ...e, x: e.x + dx, y: e.y + dy }));
          if (same && !copy) return putElements(doc, toId, shifted);
          let z = nextZ(there);
          const made = copyElements(live.map((e) => ({ ...e, x: e.x + dx, y: e.y + dy })), newId).map((e) => ({ ...e, z: z++ }));
          if (!same) clearCovered(doc, there, { x: box.x + dx, y: box.y + dy, w: box.right - box.x, h: box.bottom - box.y });
          if (!copy) removeElements(doc, slide.id, live.map((e) => e.id));
          putElements(doc, toId, made);
        },
      };
    }
    case "set_notes": {
      const { slide, n } = slideAt(base, a.slide);
      const notes = optionalText(a.notes, "notes") ?? fail("notes is required.");
      return {
        summary: `Slide ${n}: ${notes.trim() ? `set speaker notes to ${quote(notes)}` : "clear the speaker notes"}`,
        needs: [{ slide: slide.id }],
        run: (doc) => setSlideField(doc, slide.id, "notes", notes),
      };
    }
    case "move_slide": {
      const { slide, n } = slideAt(base, a.slide);
      const first = Number(a.after_slide) === 0;
      const target = first ? null : slideAt(base, a.after_slide, "after_slide");
      if (target?.n === n) fail("A slide cannot be moved after itself.");
      return {
        summary: `Move slide ${n} ${target ? `after slide ${target.n}` : "to the start"}`,
        needs: [{ slide: slide.id }, ...(target ? [{ slide: target.slide.id }] : [])],
        run: (doc) => {
          const ids = slidesArray(doc).toArray().map((s) => s.get("id"));
          const from = ids.indexOf(slide.id);
          const anchor = target ? ids.indexOf(target.slide.id) : -1;
          if (from < 0 || (target && anchor < 0)) return;
          // Removing the slide first shifts everything after it one place up.
          moveSlide(doc, from, anchor < from ? anchor + 1 : anchor);
        },
      };
    }
    case "delete_slide": {
      const added = newSlide(base, a);
      if (added) {
        return {
          summary: `Delete slide ${base.slides.length + added}, added in this request`,
          needs: [],
          run: (doc, inserted) => {
            const id = inserted.get(`new ${added}`);
            if (id && slidesArray(doc).length > 1) deleteSlide(doc, id);
          },
        };
      }
      const { slide, n } = slideAt(base, a.slide);
      return {
        summary: `Delete slide ${n}`,
        needs: [{ slide: slide.id }],
        run: (doc) => {
          // A deck keeps at least one slide.
          if (slidesArray(doc).length > 1) deleteSlide(doc, slide.id);
        },
      };
    }
    default:
      return fail(`Unknown tool "${call.name}".`);
  }
}

/**
 * Slides are deleted last, so the slides that take the place of a deck's old ones, or go after one of them, are there
 * first. Elements go to another slide just before that: until then the other steps find them where the deck had them.
 */
const lateness = (call: AIToolCall): number => (call.name === "delete_slide" ? 2 : call.name === "move_elements" && call.arguments.copy !== true ? 1 : 0);
const inOrder = (calls: AIToolCall[]): AIToolCall[] => [...calls].sort((a, b) => lateness(a) - lateness(b));

/** Connects the editing assistant to a deck. */
export function slideTools({ fileId, doc, state, drawings, easel, numbers, onApplied }: SlideAgentHost): SlideTools {
  const snapshot = (): Base => {
    const s = state();
    return { slides: s.slides, master: s.master, current: Math.max(0, s.slides.findIndex((x) => x.id === s.currentId)) };
  };
  let base = snapshot();
  /** The slides as the edits would leave them. They run on a private copy of the deck; the real one is untouched. */
  const tryOut = (calls: AIToolCall[]): { before: SlideData[]; after: SlideData[]; master: MasterSlide } => {
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
    const before = readSlides(copy);
    const inserted: Inserted = new Map();
    copy.transact(() => {
      for (const call of inOrder(calls)) plan(base, call).run(copy, inserted);
    });
    const after = readSlides(copy);
    const master = readMaster(copy);
    copy.destroy();
    return { before, after, master };
  };

  const mark = (b: Base) => fingerprint(b.slides.map((_, i) => slideBlock({ ...b, current: -1 }, i, Infinity)).join("\n\n"));

  return {
    basis: () => mark(base),
    resume: (basis) => {
      const now = snapshot();
      if (mark(now) !== basis) return false;
      base = now;
      return true;
    },
    changes: () => {
      const s = state();
      return { fileId, kind: "slides", doc, here: { slide: Math.max(0, s.slides.findIndex((x) => x.id === s.currentId)) + 1 } };
    },
    getInput: () => {
      base = snapshot();
      const s = state();
      const current = base.slides[base.current];
      const meta: Record<string, string> = {
        title: s.title,
        "current slide": `${base.current + 1} of ${base.slides.length}`,
        ...(base.master.footer ? { footer: base.master.footer } : {}),
        "slide numbers": base.master.showSlideNumber ? "on" : "off",
        theme: `background ${base.master.background}, title colour ${base.master.titleColor}, text colour ${base.master.bodyColor}, accent ${base.master.accent}`,
      };
      const only = base.slides.length === 1 ? base.slides[0]! : null;
      if (only && only.elements.length && only.elements.every((e) => e.role && isStarter(e.text))) {
        meta["the deck so far"] = "new and empty. Slide 1 only has the words an empty slide starts with: write in it as your first slide, or add your slides and delete it";
      }
      const selected = current?.elements.flatMap((el, i) => (s.selection.includes(el.id) ? [`e${i + 1}`] : [])) ?? [];
      if (selected.length) meta["selected on the current slide"] = selected.join(", ");
      const marked = current?.elements.find((el) => el.table && s.selection.length === 1 && s.selection[0] === el.id)?.table;
      if (marked && s.range) meta["selected cells of that table"] = rangeWords(marked, s.range);
      return { context: outline(base), meta };
    },
    getImages: easel && (async () => {
      const current = snapshot();
      const slide = current.slides[current.current];
      const image = slide ? await slideImage(easel, slide, current.master) : null;
      return image ? [image] : [];
    }),
    validate: (calls) => {
      const added = calls.filter((c) => c.name === "add_slide").length;
      const last = calls.at(-1);
      if (last?.name === "add_slide") checkPlaces(last.arguments);
      if (last?.name === "delete_slide" && !newSlide(base, last.arguments)) {
        const gone = new Set(calls.filter((c) => c.name === "delete_slide").map((c) => Number(c.arguments.slide)));
        if (!added && base.slides.every((_, i) => gone.has(i + 1))) {
          fail(`A deck keeps at least one slide. If new slides take its place, add them with add_slide first and then delete slide ${String(last.arguments.slide)}. Otherwise clear its text instead.`);
        }
      }
      if (last && !["add_slide", "move_slide", "delete_slide"].includes(last.name) && calls.slice(0, -1).some((c) => ["set_layout", "delete_element", "delete_slide", "move_elements"].includes(c.name))) {
        // An earlier step may take away what this one works on. Applied, it would do nothing and nobody would know.
        const left = tryOut(inOrder(calls).slice(0, inOrder(calls).indexOf(last))).after;
        for (const need of plan(base, last).needs) {
          const slide = left.find((s) => s.id === need.slide);
          if (slide && (!need.element || slide.elements.some((e) => e.id === need.element))) continue;
          const at = base.slides.findIndex((s) => s.id === need.slide);
          const el = base.slides[at]?.elements.findIndex((e) => e.id === need.element) ?? -1;
          fail(`An earlier step of this request removes ${slide ? `e${el + 1} from slide ${at + 1}` : `slide ${at + 1}`}, so this step would do nothing. ${slide ? "Put its text on the slide with add_element, or in another element." : "Work on another slide, or add a new one."}`);
        }
      }
      if (last?.name === "move_elements" && newSlide(base, { slide: last.arguments.to_slide }) > added) {
        fail(`There is no slide ${String(last.arguments.to_slide)}. The deck has slides 1 to ${base.slides.length}; call add_slide first to move something to a new one.`);
      }
      if (last?.name === "format_text") {
        // The words may be ones an earlier step of this request writes, so the element is looked up as that leaves it.
        const { slide, n } = slideAt(base, last.arguments.slide);
        const { el, label } = elementAt(slide, n, last.arguments.element);
        const then = tryOut(calls.slice(0, -1)).after.find((s) => s.id === slide.id);
        const cell = wordsCell(el, label, last.arguments, base.master);
        const now = then && boxById(then, cell?.id ?? el.id, base.master);
        if (cell && !now) fail(`An earlier step merges or deletes row ${Number(last.arguments.row)}, column ${Number(last.arguments.column)} of ${label}. Format the words before that step, or leave it out.`);
        const said = String(last.arguments.words ?? "").trim();
        const nth = last.arguments.occurrence == null ? undefined : Number(last.arguments.occurrence);
        if (now && said && !styleWords(now, said, {}, nth)) {
          fail(`${label} on slide ${n} does not have ${quote(said, 80)}${nth ? ` ${nth} times` : " on one line"}. It says: ${JSON.stringify((now.text ?? "").slice(0, 1500))}. Give the words as they are there.`);
        }
        return;
      }
      if (last && ["add_table", "change_table", "set_table_cells"].includes(last.name) && newSlide(base, last.arguments) <= added) {
        // Rows grow with their text, so only trying it tells whether the table still fits.
        const before = tryOut(calls.slice(0, -1)).after.flatMap((s) => s.elements);
        const low = tryOut(calls).after.flatMap((s) => s.elements).find((e) => e.table && e.y + e.h > 540 && !before.some((b) => b.id === e.id && b.y + b.h >= e.y + e.h));
        if (low) fail(`The table would be ${low.h} pixels high and run off the bottom of the slide, which is 540 high. Use fewer rows or shorter text, move the table up first, or split it over several slides.`);
        return;
      }
      if (last?.name === "draw_line" && newSlide(base, last.arguments) <= added) {
        const slide = Number(last.arguments.slide);
        const names = calls.slice(0, -1).filter((c) => Number(c.arguments.slide) === slide).flatMap(namesIn).filter(Boolean);
        for (const which of ["from", "to"]) {
          const said = wordOf(last.arguments[which]);
          if (!said || said === "none" || names.includes(said) || (slide <= base.slides.length && /^e\d+$/.test(said))) continue;
          fail(`Slide ${slide} has nothing called "${said}". Use ${slide <= base.slides.length ? "an element label such as e2, or " : ""}${names.length ? `one of the names given in this request: ${names.join(", ")}` : "a name you gave to an element with add_element or add_diagram before this call"}.`);
        }
        return;
      }
      if (last?.name === "add_chart" && newSlide(base, last.arguments) <= added) {
        const before = tryOut(calls.slice(0, -1)).after;
        for (const slide of tryOut(calls).after) {
          const was = before.find((s) => s.id === slide.id)?.elements ?? [];
          const made = slide.elements.find((e) => isChart(e) && !was.some((b) => b.id === e.id));
          const under = made && slide.elements.find((e) => was.some((b) => b.id === e.id) && ((e.type === "text" && e.text?.trim()) || e.table || e.type === "image" || e.type === "chart") &&
            Math.min(e.x + e.w, made.x + made.w) - Math.max(e.x, made.x) > 10 && Math.min(e.y + e.h, made.y + made.h) - Math.max(e.y, made.y) > 10);
          if (under) fail(`The chart would cover the ${kind(under)}${under.text ? ` ${quote(under.text)}` : ""}. First narrow or move that to one half of the slide with update_element and give the other half as place, or put the chart on a slide of its own.`);
        }
        return;
      }
      if (last?.name === "add_diagram" && newSlide(base, last.arguments) <= added) {
        const before = tryOut(calls.slice(0, -1)).after;
        for (const slide of tryOut(calls).after) {
          const was = before.find((s) => s.id === slide.id)?.elements ?? [];
          const made = slide.elements.filter((e) => canJoin(e) && !was.some((b) => b.id === e.id));
          const under = slide.elements.find((e) => was.some((b) => b.id === e.id) && ((e.type === "text" && e.text?.trim()) || e.table || e.type === "image") &&
            made.some((m) => Math.min(e.x + e.w, m.x + m.w) - Math.max(e.x, m.x) > 10 && Math.min(e.y + e.h, m.y + m.h) - Math.max(e.y, m.y) > 10));
          if (under) fail(`The diagram would cover the ${kind(under)}${under.text ? ` ${quote(under.text)}` : ""}. Put it on a slide of its own, or first move or narrow that to one half of the slide with update_element and give the other half as place.`);
        }
        return;
      }
      if (!last || !(ADDERS.includes(last.name) || last.name === "delete_slide") || newSlide(base, last.arguments) <= added) return;
      const count = base.slides.length;
      fail(`There is no slide ${String(last.arguments.slide)}. The deck has slides 1 to ${count}${added ? `, and the ${added === 1 ? "slide" : "slides"} you added ${added === 1 ? "is" : "are"} ${Array.from({ length: added }, (_, i) => count + i + 1).join(", ")}` : "; call add_slide first to draw on a new one"}.`);
    },
    recorded: (calls) => {
      const last = calls.at(-1);
      if (last?.name !== "add_slide") return "";
      const n = base.slides.length + calls.filter((c) => c.name === "add_slide").length;
      return `This new slide is slide ${n} for ${ON_NEW_SLIDES}.${withoutText(last) ? " It has no text yet, as body was empty. Unless a chart, drawing, table or diagram goes on it, call add_slide again with the same title and its points in body: that fills this slide." : ""}`;
    },
    replaces: (calls) => {
      const last = calls.at(-1);
      if (last?.name !== "add_slide" || withoutText(last)) return -1;
      const title = (c: AIToolCall) => words(String(c.arguments.title ?? "")).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
      const gone = calls.filter((c) => c.name === "delete_slide").map((c) => newSlide(base, c.arguments));
      let nth = 0;
      return title(last) ? calls.slice(0, -1).findIndex((c) => c.name === "add_slide" && ++nth && !gone.includes(nth) && withoutText(c) && title(c) === title(last)) : -1;
    },
    gaps: (calls) => {
      const { before, after } = tryOut(calls);
      const bare: string[] = [];
      const starters: string[] = [];
      let added = 0;
      // Asked only for another layout, an empty slide may stay empty.
      const writes = calls.some((c) => c.name === "add_slide" || (c.name === "update_element" && filled(c.arguments.text)));
      after.forEach((slide, i) => {
        const was = before.find((s) => s.id === slide.id);
        if (!was) added++;
        const title = slide.elements.find((e) => e.role === "title")?.text?.trim();
        const name = `slide ${i + 1}${title ? ` (${quote(title)})` : ""}`;
        if (!was && (slide.layout === "title-content" || slide.layout === "two-column") && slide.elements.every((e) => e.role && (e.role === "title" || !e.text?.trim()))) bare.push(name);
        // A box the changes brought in and left as it comes.
        if (writes && was && slide.elements.some((e) => e.role && isStarter(e.text) && JSON.stringify(was.elements.find((w) => w.id === e.id)?.text) !== JSON.stringify(e.text))) starters.push(name);
      });
      // A new deck's own first slide, forgotten while others were added.
      const first = after.find((s) => s.id === before[0]?.id);
      if (before.length === 1 && added > 1 && first?.elements.length && first.elements.every((e) => e.role && isStarter(e.text))) starters.push(`slide ${after.indexOf(first) + 1}`);
      if (!bare.length && !starters.length) return null;
      const many = (list: string[], one: string, more: string) => `${list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)!}` : list[0]!} ${list.length === 1 ? one : more}`;
      const start = (s: string) => s[0]!.toUpperCase() + s.slice(1);
      const what = [
        ...(bare.length ? [start(many(bare, "has only a title", "have only a title each"))] : []),
        ...(starters.length ? [start(many(starters, "still shows the words an empty slide starts with", "still show the words an empty slide starts with"))] : []),
      ].join(". ");
      return {
        model: `Your proposed changes are not finished. ${what}.${
          bare.length ? " Text only in the speaker notes is not on the slide. Call add_slide again for each of these, with the same title and layout and its points in body: that fills the slide you already proposed and adds no other." : ""
        }${starters.length ? " Write the text of its boxes with update_element, or delete the slide if it is not needed and others are there." : ""} Do all of it now, in one turn.`,
        user: `${what}.`,
        did: "Found slides without text and went on",
      };
    },
    read: (call) => {
      if (call.name === "read_drawing") {
        const { slide, n } = slideAt(base, call.arguments.slide);
        return readDrawing(drawings, elementAt(slide, n, call.arguments.element).el.src);
      }
      if (call.name !== "read_slide") fail(`Unknown tool "${call.name}".`);
      const { n } = slideAt(base, call.arguments.slide);
      return slideBlock(base, n - 1, Infinity);
    },
    complete: async (call, files) => {
      if (call.name !== "add_chart" && call.name !== "change_chart") return call;
      // Only the app fills these in.
      const { numbers: _, ...a } = call.arguments;
      const own = call.name === "change_chart" && a.renew === true ? chartAt(slideAt(base, a.slide).slide, Number(a.slide), a.element).el.chart.source : undefined;
      if (a.renew === true && !own) fail("The numbers of this chart do not come from a spreadsheet, so there is nothing to renew. Give the new ones in rows, or name an attached spreadsheet in file.");
      if (!own && (a.file == null || a.file === "")) return { ...call, arguments: a };
      const sheets = files.filter((f) => f.kind === "sheet");
      const said = wordOf(a.file).replace(/\.(?:xlsx|csv)$/, "");
      const file: AIReferenceInfo | undefined = own ? sheets.find((f) => f.id === own.fileId) : (sheets.find((f) => f.name.trim().toLowerCase() === said) ?? (sheets.length === 1 && sheets[0]!.name.toLowerCase().includes(said) ? sheets[0] : undefined));
      if (!file) {
        return fail(
          own ? `The spreadsheet ${quote(own.name)} is not attached to this conversation, so its numbers cannot be read here. Say that the user can press Update on the chart, or add the spreadsheet with @ and ask again.`
          : sheets.length ? `file must be one of the attached spreadsheets: ${sheets.map((f) => quote(f.name)).join(", ")}.`
          : "No spreadsheet is attached to this conversation. Say that the user can add one with @ and its name. Do not type its numbers yourself.",
        );
      }
      if (file.held) fail(`The anonymizer keeps ${quote(file.name)} back, so its numbers cannot be used yet. Say that the user can look it through first.`);
      if (!numbers) return fail("Spreadsheets cannot be read here.");
      const text = (v: unknown) => (v == null || v === "" ? undefined : String(v).slice(0, 200));
      const range = text(a.range);
      const inTab = range && /^'?(.+?)'?!/.exec(range)?.[1];
      const { name, found } = await numbers(file.id, own ? askAgain(own) : { sheet: text(a.sheet) ?? inTab ?? undefined, range });
      if (!found) return fail(`${quote(file.name)} has no table with a heading row, labels and numbers. Give the sheet and range of one.`);
      const { data, ...where } = found;
      const taken: TakenNumbers = { data, source: { fileId: file.id, name, ...where, at: Date.now() } };
      return { ...call, arguments: { ...a, numbers: taken } };
    },
    describe: (call) => plan(base, call).summary,
    preview: (calls) => {
      const { before, after, master } = tryOut(calls);
      const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
      // Another look for the whole deck: the slide on screen and those around it show what it does.
      const relooked = !same(master, base.master);
      const near = Math.max(0, Math.min(base.current - 1, after.length - 3));
      const changes: SlideChange[] = [];
      after.forEach((slide, i) => {
        const was = before.find((s) => s.id === slide.id) ?? null;
        if (!was || !same(was, slide) || (relooked && i >= near && i < near + 3)) changes.push({ number: i + 1, before: was, after: slide });
      });
      for (const was of before) if (!after.some((s) => s.id === was.id)) changes.push({ number: null, before: was, after: null });
      const kept = (list: SlideData[], other: SlideData[]) => list.filter((s) => other.some((o) => o.id === s.id)).map((s) => s.id).join();
      const currentId = base.slides[base.current]?.id;
      const shown = after.find((s) => s.id === currentId) ?? changes.find((c) => c.after)?.after ?? after[0];
      const result: Base = { slides: after, master, current: Math.max(0, after.findIndex((s) => s.id === shown?.id)) };
      return {
        text: outline(result),
        changes, master: base.master, masterAfter: master, moved: kept(before, after) !== kept(after, before),
        image: easel && shown ? () => slideImage(easel, shown, master) : undefined,
      };
    },
    apply: async (calls) => {
      const source = hasDrawing(calls) ? await saveDrawings(drawings, calls) : unsaved;
      const steps = inOrder(calls).map((call) => plan(base, call, source));
      const now = readSlides(doc);
      for (const step of steps) {
        for (const need of step.needs) {
          const slide = now.find((s) => s.id === need.slide);
          if (!slide || (need.element && !slide.elements.some((e) => e.id === need.element))) {
            fail("A slide or element the assistant wanted to change is gone. Ask again so it works from the current deck.");
          }
        }
      }
      const inserted: Inserted = new Map();
      let firstNew: string | null = null;
      doc.transact(() => {
        for (const step of steps) {
          // Every step runs; the first new slide is the one to show.
          const made = step.run(doc, inserted);
          if (made && !firstNew) firstNew = made;
        }
      }, LOCAL_ORIGIN);
      onApplied(firstNew);
    },
  };
}
