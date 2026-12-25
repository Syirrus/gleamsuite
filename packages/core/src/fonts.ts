// Fonts offered in the toolbars, and how documents name them.

export interface DocFont {
  name: string;
  /** CSS font-family value stored in the document. */
  family: string;
}

const font = (name: string, fallback: string): DocFont => ({ name, family: `"${name}", ${fallback}` });

export const DOC_FONTS: DocFont[] = [
  font("Amatic SC", "cursive"),
  font("Arial", "Helvetica, sans-serif"),
  font("Caveat", "cursive"),
  font("Comfortaa", "sans-serif"),
  font("Comic Sans MS", "cursive"),
  font("Courier New", "monospace"),
  font("EB Garamond", "serif"),
  font("Georgia", "serif"),
  font("Impact", "sans-serif"),
  font("Lexend", "sans-serif"),
  font("Lobster", "cursive"),
  font("Lora", "serif"),
  font("Merriweather", "serif"),
  font("Montserrat", "sans-serif"),
  font("Nunito", "sans-serif"),
  font("Oswald", "sans-serif"),
  font("Pacifico", "cursive"),
  font("Playfair Display", "serif"),
  font("Roboto", "sans-serif"),
  font("Roboto Mono", "monospace"),
  font("Times New Roman", "serif"),
  font("Trebuchet MS", "sans-serif"),
  font("Verdana", "sans-serif"),
];

/** First family name in a CSS font-family value, without quotes. */
export function fontName(family: unknown): string | null {
  if (typeof family !== "string" || !family.trim()) return null;
  return family.split(",")[0]!.trim().replace(/^["']|["']$/g, "") || null;
}

export const DEFAULT_FONT_PT = 12;

/** Font size in points from a CSS value such as "14pt" or "16px". */
export function fontPt(size: unknown): number | null {
  if (typeof size !== "string") return null;
  const m = size.trim().match(/^([\d.]+)(pt|px)$/i);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  return m[2]!.toLowerCase() === "px" ? Math.round(n * 0.75 * 10) / 10 : n;
}
