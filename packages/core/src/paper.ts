/** Paper for printing: its size, which way up, and the margins. Shared by Docs and Sheets. */

export type PaperSize = "letter" | "a4" | "legal" | "a5";
export type PaperMargin = "normal" | "narrow" | "wide";

export interface Paper {
  size: PaperSize;
  landscape: boolean;
  margin: PaperMargin;
}

/** Sizes in inches, upright. */
export const PAPER_SIZES: { id: PaperSize; name: string; w: number; h: number }[] = [
  { id: "letter", name: "Letter (8.5 × 11 in)", w: 8.5, h: 11 },
  { id: "a4", name: "A4 (210 × 297 mm)", w: 8.27, h: 11.69 },
  { id: "legal", name: "Legal (8.5 × 14 in)", w: 8.5, h: 14 },
  { id: "a5", name: "A5 (148 × 210 mm)", w: 5.83, h: 8.27 },
];

export const PAPER_MARGINS: { id: PaperMargin; name: string; inches: number }[] = [
  { id: "normal", name: "Normal (1 in)", inches: 1 },
  { id: "narrow", name: "Narrow (0.5 in)", inches: 0.5 },
  { id: "wide", name: "Wide (1.5 in)", inches: 1.5 },
];

export const DEFAULT_PAPER: Paper = { size: "letter", landscape: false, margin: "normal" };

/** Reads paper settings from stored values, keeping only known ones. */
export function cleanPaper(v: { size?: unknown; landscape?: unknown; margin?: unknown } | null | undefined): Paper {
  return {
    size: PAPER_SIZES.find((s) => s.id === v?.size)?.id ?? DEFAULT_PAPER.size,
    landscape: v?.landscape === true,
    margin: PAPER_MARGINS.find((m) => m.id === v?.margin)?.id ?? DEFAULT_PAPER.margin,
  };
}

/** The sheet as it lies: width, height and margin in inches. */
export function paperBox(p: Paper): { width: number; height: number; margin: number } {
  const size = PAPER_SIZES.find((s) => s.id === p.size) ?? PAPER_SIZES[0]!;
  const margin = (PAPER_MARGINS.find((m) => m.id === p.margin) ?? PAPER_MARGINS[0]!).inches;
  return p.landscape ? { width: size.h, height: size.w, margin } : { width: size.w, height: size.h, margin };
}

/** The print rule for a sheet of this paper. */
export function paperCss(p: Paper): string {
  const box = paperBox(p);
  return `@page { size: ${box.width}in ${box.height}in; margin: ${box.margin}in; }`;
}

/** In words: "A4, landscape, narrow margins". */
export function describePaper(p: Paper): string {
  const size = PAPER_SIZES.find((s) => s.id === p.size)!.name.split(" (")[0]!;
  return `${size}, ${p.landscape ? "landscape" : "portrait"}, ${p.margin} margins`;
}
