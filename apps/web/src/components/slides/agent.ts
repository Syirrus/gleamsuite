import * as React from "react";
import * as Y from "yjs";
import { SLIDE_THEMES, cleanDrawing, fitDrawing, layoutElements, newId, type AIToolCall, type MasterSlide, type SlideElement, type SlideLayout } from "@gleamsuite/core";
import type { AgentConfig } from "@/components/editor/EditorChrome";
import { drawingWords, hasDrawing, readDrawing, saveDrawings, unsaved, type DrawingSource } from "@/lib/drawings";
import {
  LINE_HEIGHT,
  LOCAL_ORIGIN,
  TEXT_PAD_X,
  TEXT_PAD_Y,
  buildSlide,
  clamp,
  clampBox,
  clean,
  duplicateSlide,
  setSkip,
  arrangeElements,
  type Arrange,
  hasText,
  isLayout,
  moveSlide,
  nextZ,
  putElements,
  readSlides,
  removeElements,
  setMaster,
  setSlideField,
  slidesArray,
  type SlideData,
  isTransition, setTransition, applyLayout,
} from "./model";
import { SlideAgentPreview, type SlideChange } from "./AgentPreview";
import { slideImage } from "./snapshot";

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
  title: string;
}

interface Base {
  slides: SlideData[];
  master: MasterSlide;
  current: number;
}

/**
 * Slides added while applying, so several new slides after the same slide keep their order. Each is also kept by its
 * number among the new ones ("new 1"), so a drawing can go on it.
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

const kind = (el: SlideElement) => (el.role ? `${el.role} text` : el.type === "rect" ? "rectangle" : el.type);

function elementLine(el: SlideElement, index: number, limit: number): string {
  const style = [
    el.fontSize ? `size ${el.fontSize}` : "",
    el.bold ? "bold" : "",
    el.italic ? "italic" : "",
    el.underline ? "underlined" : "",
    el.strike ? "struck through" : "",
    el.align ? `align ${el.align}` : "",
    el.color ? `color ${el.color}` : "",
    el.fill ? `fill ${el.fill}` : "",
    el.rotation ? `rotated ${el.rotation}°` : "",
  ].filter(Boolean);
  const text = el.text ?? "";
  const shown = text.length > limit ? `${text.slice(0, limit)}… (shortened, ${text.length} characters)` : text;
  return `  e${index + 1} ${kind(el)}, x=${el.x} y=${el.y} w=${el.w} h=${el.h}${style.length ? `, ${style.join(" ")}` : ""}${
    hasText(el) ? `: ${JSON.stringify(shown)}` : el.alt ? `, showing ${JSON.stringify(el.alt)}` : ""
  }`;
}

function slideBlock(base: Base, index: number, limit: number): string {
  const slide = base.slides[index]!;
  const lines = [
    `Slide ${index + 1} (layout: ${slide.layout}${slide.transition ? `, ${slide.transition} transition` : ""}${slide.skip ? ", skipped when presenting" : ""})${index === base.current ? ", the slide the user is looking at" : ""}`,
    ...slide.elements.map((el, i) => elementLine(el, i, limit)),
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

function slideAt(base: Base, value: unknown, what = "slide"): { slide: SlideData; n: number } {
  const n = Number(value);
  if (Number.isInteger(n) && n > base.slides.length) {
    fail(`The deck as given has slides 1 to ${base.slides.length}. On a slide added in this run only add_drawing and add_element work; its text, layout and notes belong in its add_slide call.`);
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

const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** Reads the style and geometry arguments shared by add_element and update_element. */
function stylePatch(a: Record<string, unknown>): Partial<SlideElement> {
  const patch: Partial<SlideElement> = {};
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
  if (typeof a.bold === "boolean") patch.bold = a.bold;
  if (typeof a.italic === "boolean") patch.italic = a.italic;
  if (typeof a.underline === "boolean") patch.underline = a.underline || undefined;
  if (typeof a.strikethrough === "boolean") patch.strike = a.strikethrough || undefined;
  if (a.align !== undefined && a.align !== null) {
    if (a.align !== "left" && a.align !== "center" && a.align !== "right") fail('align must be "left", "center" or "right".');
    patch.align = a.align as "left" | "center" | "right";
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
  if (a.fill !== undefined && a.fill !== null) {
    if (typeof a.fill !== "string" || (a.fill !== "none" && !COLOR.test(a.fill))) fail('fill must be a hex colour or "none".');
    patch.fill = a.fill as string;
  }
  return patch;
}

function describePatch(patch: Partial<SlideElement>): string {
  const parts: string[] = [];
  if (patch.text !== undefined) parts.push(`set text to ${quote(patch.text)}`);
  const box = (["x", "y", "w", "h"] as const).filter((k) => patch[k] !== undefined);
  if (box.length) parts.push(`${box.some((k) => k === "w" || k === "h") ? "move/resize" : "move"} (${box.map((k) => `${k}=${patch[k]}`).join(" ")})`);
  const style = [
    patch.fontSize !== undefined ? `size ${patch.fontSize}` : "",
    patch.bold !== undefined ? (patch.bold ? "bold" : "not bold") : "",
    patch.italic !== undefined ? (patch.italic ? "italic" : "not italic") : "",
    "underline" in patch ? (patch.underline ? "underlined" : "not underlined") : "",
    "strike" in patch ? (patch.strike ? "struck through" : "not struck through") : "",
    patch.align ? `align ${patch.align}` : "",
    patch.color ? `colour ${patch.color}` : "",
    patch.fill ? `fill ${patch.fill}` : "",
    patch.stroke ? `border ${patch.stroke}` : "",
    patch.rotation !== undefined ? (patch.rotation ? `rotate to ${patch.rotation}°` : "no rotation") : "",
  ].filter(Boolean);
  if (style.length) parts.push(style.join(", "));
  return parts.join("; ");
}

/** Shrinks the font until the text is likely to fit its box. An estimate: exact widths depend on the font. */
function fitText(el: SlideElement): SlideElement {
  if (!el.text) return el;
  let size = el.fontSize ?? 20;
  const width = el.w - TEXT_PAD_X * 2;
  const height = el.h - TEXT_PAD_Y * 2;
  const lines = (s: number) => el.text!.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil((line.length * s * 0.52) / width)), 0);
  while (size > 12 && lines(size) * size * LINE_HEIGHT > height) size -= 2;
  return size === (el.fontSize ?? 20) ? el : { ...el, fontSize: size };
}

const MARKUP = /<\/?(?:table|tr|td|div|span|img|p|br|h[1-6]|ul|ol|li|b|i|strong|em|font|style|script)\b[^>]*>/i;

/** Slide text is plain: markup would show up on the slide as code. */
function plainText(text: string, name: string): void {
  if (MARKUP.test(text)) fail(`${name} contains HTML, which would appear on the slide as code. Send plain text with line breaks; use the style arguments for formatting, or call cannot_do.`);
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

/** An empty text placeholder a drawing now covers makes way for it, as it would for a picture in other editors. */
function clearCovered(doc: Y.Doc, slide: SlideData, box: { x: number; y: number; w: number; h: number }) {
  const covered = slide.elements.filter((e) => {
    if (e.role !== "body" || e.text?.trim()) return false;
    const across = Math.min(e.x + e.w, box.x + box.w) - Math.max(e.x, box.x);
    const down = Math.min(e.y + e.h, box.y + box.h) - Math.max(e.y, box.y);
    return across > 0 && down > 0;
  });
  removeElements(doc, slide.id, covered.map((e) => e.id));
}

/** Which slide added in this run a drawing is for, counted from 1, or 0 when it is for a slide the deck has. */
const newSlide = (base: Base, a: Record<string, unknown>): number => {
  const n = Number(a.slide) - base.slides.length;
  return Number.isInteger(n) && n > 0 ? n : 0;
};

type Place = "left" | "right" | "center";
const PLACES: Record<Place, string> = { left: "on the left", right: "on the right", center: "in the middle" };

/** The space for a drawing below a slide's title: a half, the whole width, or with nothing named the empty text box. */
function spaceOn(slide: SlideData, place: Place | null) {
  const title = slide.elements.find((e) => e.role === "title");
  const empty = place ? undefined : slide.elements.find((e) => e.role === "body" && !e.text?.trim());
  if (empty) return { x: empty.x, y: empty.y, w: empty.w, h: empty.h };
  // A title in the middle of the slide, as on a title slide, leaves more room above or below it.
  const under = title ? title.y + title.h + 20 : 40;
  const [y, bottom] = under <= 330 ? [under, 490] : [40, title!.y - 20];
  return { x: place === "right" ? 495 : 60, y, w: place === "left" || place === "right" ? 405 : 840, h: bottom - y };
}

function plan(base: Base, call: AIToolCall, source: DrawingSource = unsaved): Step {
  const a = call.arguments;
  switch (call.name) {
    case "add_slide": {
      if (!isLayout(a.layout)) fail('layout must be "title", "title-content", "two-column", "section" or "blank".');
      const layout = a.layout as SlideLayout;
      const title = optionalText(a.title, "title");
      const subtitle = optionalText(a.subtitle, "subtitle");
      const bodies = [optionalText(a.body, "body"), optionalText(a.body_right, "body_right")];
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
        summary: `Add a ${layout} slide ${where}${title ? `: ${quote(title)}` : ""}`,
        needs: anchor === "end" || anchor === "start" ? [] : [{ slide: anchor }],
        run: (doc, inserted) => {
          let body = 0;
          const elements = layoutElements(layout).map((el) =>
            fitText({
              ...el,
              text: (el.role === "title" ? title : el.role === "subtitle" ? subtitle : bodies[body++]) ?? "",
            }),
          );
          const id = newId();
          const arr = slidesArray(doc);
          const after = inserted.get(anchor) ?? (anchor === "end" || anchor === "start" ? null : anchor);
          let index = anchor === "end" ? arr.length : 0;
          if (after) {
            const found = arr.toArray().findIndex((s) => s.get("id") === after);
            index = found < 0 ? arr.length : found + 1;
          }
          arr.insert(index, [buildSlide({ id, layout, background: "", notes, elements })]);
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
      if (!hasText(el) && (patch.text !== undefined || patch.fontSize !== undefined || patch.color || patch.align || patch.bold !== undefined || "underline" in patch || "strike" in patch)) {
        fail(`${label} is ${el.type === "image" ? "an image" : `a ${el.type} element`} and has no text; only its position and size can change.`);
      }
      return {
        summary: `Slide ${n}, ${label} (${kind(el)}): ${describePatch(patch)}`,
        needs: [{ slide: slide.id, element: el.id }],
        run: (doc) => {
          const now = liveSlide(doc, slide.id)?.elements.find((e) => e.id === el.id);
          if (!now) return;
          const next = { ...now, ...patch };
          // Only a change of place or size is fitted to the slide; a turn or a restyle leaves the box where it is.
          const boxed = ["x", "y", "w", "h"].some((k) => k in patch);
          putElements(doc, slide.id, [clean(boxed ? { ...next, ...clampBox(next) } : next)]);
        },
      };
    }
    case "add_element": {
      const fresh = newSlide(base, a);
      const n = fresh ? Number(a.slide) : slideAt(base, a.slide).n;
      const slideId = (inserted: Inserted) => (fresh ? (inserted.get(`new ${fresh}`) ?? "") : base.slides[n - 1]!.id);
      const type = a.type === "text" || a.type === "rect" || a.type === "ellipse" || a.type === "image" ? a.type : fail('type must be "text", "rect", "ellipse" or "image".');
      const patch = stylePatch(a);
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
        summary: `Slide ${n}: add a ${type === "rect" ? "rectangle" : type === "text" ? "text box" : type === "image" ? `picture (${quote(patch.src ?? "", 60)})` : "ellipse"} at x=${box.x} y=${box.y} (${box.w}×${box.h})${patch.text ? ` with ${quote(patch.text)}` : ""}`,
        needs: fresh ? [] : [{ slide: slideId(new Map()) }],
        run: (doc, inserted) => {
          const now = liveSlide(doc, slideId(inserted));
          if (!now) return;
          // Text put where a new slide's empty text box is takes its place.
          if (fresh && type === "text") clearCovered(doc, now, box);
          putElements(doc, now.id, [clean({ ...patch, ...box, id: newId(), type, z: nextZ(now) })]);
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
      const said = String(a.place ?? "").toLowerCase().replace("centre", "center");
      if (said && !(said in PLACES)) fail("place must be left, right or center.");
      const place = said ? (said as Place) : null;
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
      if (to !== "front" && to !== "back") fail("to must be front or back.");
      return {
        summary: `Slide ${n}: bring ${label} (${kind(el)}) to the ${to}`,
        needs: [{ slide: slide.id, element: el.id }],
        run: (doc) => {
          const now = liveSlide(doc, slide.id);
          const live = now?.elements.find((e) => e.id === el.id);
          if (!now || !live) return;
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
        run: (doc) => setMaster(doc, theme.master, theme.id),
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
      const { slide, n } = slideAt(base, a.slide);
      if (base.slides.length <= 1) fail("A deck keeps at least one slide, so the only slide cannot be deleted. Clear its content instead.");
      return {
        summary: `Delete slide ${n}`,
        needs: [{ slide: slide.id }],
        run: (doc) => {
          const arr = slidesArray(doc);
          const index = arr.toArray().findIndex((s) => s.get("id") === slide.id);
          // A deck keeps at least one slide.
          if (index >= 0 && arr.length > 1) arr.delete(index, 1);
        },
      };
    }
    default:
      return fail(`Unknown tool "${call.name}".`);
  }
}

/** Connects the editing assistant to a deck. `state` returns what the editor shows at the moment it is called. */
export function createSlideAgent(fileId: string, doc: Y.Doc, state: () => SlideAgentState, onApplied: (newSlideId: string | null) => void): AgentConfig {
  const snapshot = (): Base => {
    const s = state();
    return { slides: s.slides, master: s.master, current: Math.max(0, s.slides.findIndex((x) => x.id === s.currentId)) };
  };
  let base = snapshot();

  return {
    getInput: () => {
      base = snapshot();
      const s = state();
      const current = base.slides[base.current];
      const meta: Record<string, string> = {
        title: s.title,
        "current slide": `${base.current + 1} of ${base.slides.length}`,
        theme: `background ${base.master.background}, title colour ${base.master.titleColor}, text colour ${base.master.bodyColor}, accent ${base.master.accent}`,
      };
      const selected = current?.elements.flatMap((el, i) => (s.selection.includes(el.id) ? [`e${i + 1}`] : [])) ?? [];
      if (selected.length) meta["selected on the current slide"] = selected.join(", ");
      return { context: outline(base), meta };
    },
    getImages: async () => {
      const current = snapshot();
      const slide = current.slides[current.current];
      const image = slide ? await slideImage(slide, current.master) : null;
      return image ? [image] : [];
    },
    imagesLabel: "Show the model a picture of this slide",
    validate: (calls) => {
      const added = calls.filter((c) => c.name === "add_slide").length;
      const last = calls.at(-1);
      if ((last?.name !== "add_drawing" && last?.name !== "add_element") || newSlide(base, last.arguments) <= added) return;
      const count = base.slides.length;
      fail(`There is no slide ${String(last.arguments.slide)}. The deck has slides 1 to ${count}${added ? `, and the ${added === 1 ? "slide" : "slides"} you added ${added === 1 ? "is" : "are"} ${Array.from({ length: added }, (_, i) => count + i + 1).join(", ")}` : "; call add_slide first to draw on a new one"}.`);
    },
    recorded: (calls) => {
      if (calls.at(-1)?.name !== "add_slide") return "";
      const n = base.slides.length + calls.filter((c) => c.name === "add_slide").length;
      return `This new slide is slide ${n} for add_drawing and add_element.`;
    },
    read: (call) => {
      if (call.name === "read_drawing") {
        const { slide, n } = slideAt(base, call.arguments.slide);
        return readDrawing(elementAt(slide, n, call.arguments.element).el.src);
      }
      if (call.name !== "read_slide") fail(`Unknown tool "${call.name}".`);
      const { n } = slideAt(base, call.arguments.slide);
      return slideBlock(base, n - 1, Infinity);
    },
    describe: (call) => plan(base, call).summary,
    preview: (calls) => {
      // The edits run on a private copy of the deck; the real one is untouched.
      const copy = new Y.Doc();
      Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
      const before = readSlides(copy);
      const inserted: Inserted = new Map();
      copy.transact(() => {
        for (const call of calls) plan(base, call).run(copy, inserted);
      });
      const after = readSlides(copy);
      copy.destroy();
      const same = (a: SlideData, b: SlideData) => JSON.stringify(a) === JSON.stringify(b);
      const changes: SlideChange[] = [];
      after.forEach((slide, i) => {
        const was = before.find((s) => s.id === slide.id) ?? null;
        if (!was || !same(was, slide)) changes.push({ number: i + 1, before: was, after: slide });
      });
      for (const was of before) if (!after.some((s) => s.id === was.id)) changes.push({ number: null, before: was, after: null });
      const kept = (list: SlideData[], other: SlideData[]) => list.filter((s) => other.some((o) => o.id === s.id)).map((s) => s.id).join();
      const currentId = base.slides[base.current]?.id;
      const shown = after.find((s) => s.id === currentId) ?? changes.find((c) => c.after)?.after ?? after[0];
      const result: Base = { slides: after, master: base.master, current: Math.max(0, after.findIndex((s) => s.id === shown?.id)) };
      return {
        text: outline(result),
        view: React.createElement(SlideAgentPreview, { changes, master: base.master, moved: kept(before, after) !== kept(after, before) }),
        image: shown ? () => slideImage(shown, base.master) : undefined,
      };
    },
    apply: async (calls) => {
      const source = hasDrawing(calls) ? await saveDrawings(fileId, calls) : unsaved;
      const steps = calls.map((call) => plan(base, call, source));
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
