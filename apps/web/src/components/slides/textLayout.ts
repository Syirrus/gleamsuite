import { listDepth, listMarks, parasOf, type MasterSlide, type SlideElement } from "@gleamsuite/core";
import { BULLET_FONT, lineSize, linkColor, listStep, lookOf, markLook } from "./RichText";
import { LINE_HEIGHT, resolveText, textPads, type ResolvedText } from "./model";

// Breaks a box's text into lines outside the page, for the picture the assistant gets and to tell whether text fits.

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

let canvas: CanvasRenderingContext2D | null = null;

/** The lines the text of a box breaks into, and the height they take. */
export function layoutText(el: SlideElement, master: MasterSlide): { lines: TextLine[]; height: number; step: number } {
  canvas ??= document.createElement("canvas").getContext("2d")!;
  const ctx = canvas;
  const box = resolveText(el, master);
  const accent = linkColor(el, master);
  const paras = parasOf(el);
  const marks = listMarks(paras);
  const step = listStep(box);
  const pads = textPads(el);
  const inner = el.w - pads.l - pads.r;
  const measure = (text: string, look: ResolvedText): Piece => {
    ctx.font = fontOf(look);
    return { text, look, w: ctx.measureText(text).width };
  };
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
