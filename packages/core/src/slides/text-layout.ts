import { LIST_INDENT, listDepth, listMarks, parasOf, safeLink, type MasterSlide, type SlideElement, type TextPara, type TextRun } from "../index";
import { LINE_HEIGHT, resolveFill, resolveText, textPads, type ResolvedText } from "./model";

// Breaks a box's text into lines outside the page, for the picture the assistant gets and to tell whether text fits.

/* ---------------- how words look ---------------- */

/** The colour of a link without one of its own: the theme's accent, or the text's own colour on a filled box, where the accent may not show. */
export const linkColor = (el: SlideElement, master: MasterSlide): string | undefined =>
  el.color ?? (resolveFill(el, master) ? undefined : master.accent);

/** How some words look, on top of the look of their box. */
export function lookOf(run: TextRun, box: ResolvedText, link?: string): ResolvedText {
  return {
    ...box,
    color: run.color ?? (safeLink(run.link) ? (link ?? box.color) : box.color),
    fontFamily: run.font ?? box.fontFamily,
    fontSize: run.fontSize ?? box.fontSize,
    bold: run.bold ?? box.bold,
    italic: run.italic ?? box.italic,
    underline: (run.underline ?? box.underline) || !!safeLink(run.link),
    strike: run.strike ?? box.strike,
  };
}

/** The size that sets a line's least height: that of its smallest words, so small text in a large box sits close together. */
export const lineSize = (p: TextPara, box: ResolvedText): number => {
  const sizes = p.runs.filter((r) => r.text).map((r) => r.fontSize ?? box.fontSize);
  return sizes.length ? Math.min(...sizes) : box.fontSize;
};

/** How far each list level is indented on the slide. */
export const listStep = (box: ResolvedText) => Math.round(box.fontSize * LIST_INDENT);

/** The look of a bullet or number: that of the first words of its line. */
export function markLook(p: TextPara, box: ResolvedText): ResolvedText {
  const first = p.runs.find((r) => r.text);
  return first ? lookOf({ ...first, link: undefined }, box) : box;
}

export const BULLET_FONT = "Arial, sans-serif";

/* ---------------- how wide they are ---------------- */

/** How wide a text is in a font, given as CSS writes it. */
export type Ruler = (text: string, font: string) => number;

interface Page {
  document?: {
    createElement(name: "canvas"): { getContext(kind: "2d"): { font: string; measureText(text: string): { width: number } } | null };
    fonts?: { addEventListener(event: "loadingdone", heard: () => void): void };
  };
}
const { document: page } = globalThis as Page;

let ruler: Ruler | null = null;
/** Counts what may change how wide texts are, for those who keep what they measured. */
let edition = 0;
export const rulerEdition = (): number => edition;
page?.fonts?.addEventListener("loadingdone", () => edition++);

/** Has texts measured in this way. A browser measures on a canvas by itself; a server has to say how. */
export function measureWith(next: Ruler): void {
  ruler = next;
  edition++;
}

export function textWidth(text: string, font: string): number {
  if (!ruler) {
    const pen = page?.createElement("canvas").getContext("2d");
    if (!pen) throw new Error("Nothing here can measure text");
    ruler = (words, face) => {
      pen.font = face;
      return pen.measureText(words).width;
    };
  }
  return ruler(text, font);
}

/* ---------------- lines ---------------- */

export interface Piece {
  text: string;
  look: ResolvedText;
  w: number;
}

export const fontOf = (t: ResolvedText) => `${t.italic ? "italic " : ""}${t.bold ? 700 : 400} ${t.fontSize}px ${t.fontFamily}`;

/** Breaks the words of a paragraph into lines no wider than `width`. */
function wrap(measure: (text: string, look: ResolvedText) => Piece, runs: { text: string; look: ResolvedText }[], width: number): Piece[][] {
  // Words, each possibly in several styles, and the spaces between them.
  const units: { space: boolean; pieces: Piece[]; w: number }[] = [];
  for (const { text, look } of runs) {
    for (const part of text.split(/(\s+)/)) {
      if (!part) continue;
      const space = !part.trim();
      const piece = measure(part, look);
      const last = units[units.length - 1];
      if (last && last.space === space) {
        last.pieces.push(piece);
        last.w += piece.w;
      } else units.push({ space, pieces: [piece], w: piece.w });
    }
  }
  const lines: Piece[][] = [[]];
  let used = 0;
  const newLine = () => {
    lines.push([]);
    used = 0;
  };
  const put = (piece: Piece) => {
    lines[lines.length - 1]!.push(piece);
    used += piece.w;
  };
  for (const unit of units) {
    if (used + unit.w > width && used > 0) {
      if (unit.space) continue;
      newLine();
    }
    if (unit.w <= width) {
      unit.pieces.forEach(put);
      continue;
    }
    // A single word wider than the box is broken across lines.
    for (const piece of unit.pieces) {
      for (const ch of piece.text) {
        const one = measure(ch, piece.look);
        if (used + one.w > width && used > 0) newLine();
        put(one);
      }
    }
  }
  return lines;
}

export interface TextLine {
  pieces: Piece[];
  indent: number;
  align: "left" | "center" | "right";
  size: number;
  mark: { text: string; look: ResolvedText } | null;
}

/** The lines the text of a box breaks into, and the height they take. */
export function layoutText(el: SlideElement, master: MasterSlide): { lines: TextLine[]; height: number; step: number } {
  const box = resolveText(el, master);
  const accent = linkColor(el, master);
  const paras = parasOf(el);
  const marks = listMarks(paras);
  const step = listStep(box);
  const pads = textPads(el);
  const inner = el.w - pads.l - pads.r;
  const measure = (text: string, look: ResolvedText): Piece => ({ text, look, w: textWidth(text, fontOf(look)) });
  const lines = paras.flatMap((p, i): TextLine[] => {
    const indent = step * listDepth(p);
    const least = lineSize(p, box);
    return wrap(measure, p.runs.map((r) => ({ text: r.text, look: lookOf(r, box, accent) })), Math.max(10, inner - indent)).map((pieces, n) => ({
      pieces,
      indent,
      align: p.align ?? box.align,
      size: Math.max(least, ...pieces.map((x) => x.look.fontSize)),
      mark: n === 0 && marks[i] ? { text: marks[i]!.text, look: { ...markLook(p, box), ...(p.list === "bullet" ? { fontFamily: BULLET_FONT } : {}) } } : null,
    }));
  });
  return { lines, height: lines.reduce((sum, l) => sum + l.size * LINE_HEIGHT, 0), step };
}

/** How tall a box has to be to show all of its text. */
export function textBoxHeight(el: SlideElement, master: MasterSlide): number {
  const { t, b } = textPads(el);
  return el.text ? Math.ceil(layoutText(el, master).height + t + b) : 0;
}

/** How wide a box has to be for its text to need no further line. */
export function textBoxWidth(el: SlideElement, master: MasterSlide): number {
  const { l, r } = textPads(el);
  const { lines } = layoutText({ ...el, w: 100_000, align: "left" }, master);
  return Math.ceil(Math.max(0, ...lines.map((line) => line.indent + line.pieces.reduce((n, p) => n + p.w, 0))) + l + r) + 1;
}
