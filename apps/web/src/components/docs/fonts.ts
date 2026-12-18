// Fonts offered in the Docs toolbar. Web fonts are bundled with the app
// (Fontsource, open licences) so a self-hosted install never calls a font CDN.
import "@fontsource/amatic-sc/latin-400.css";
import "@fontsource/amatic-sc/latin-700.css";
import "@fontsource/caveat/latin-400.css";
import "@fontsource/caveat/latin-700.css";
import "@fontsource/comfortaa/latin-400.css";
import "@fontsource/comfortaa/latin-700.css";
import "@fontsource/eb-garamond/latin-400.css";
import "@fontsource/eb-garamond/latin-700.css";
import "@fontsource/lexend/latin-400.css";
import "@fontsource/lexend/latin-700.css";
import "@fontsource/lobster/latin-400.css";
import "@fontsource/lora/latin-400.css";
import "@fontsource/lora/latin-700.css";
import "@fontsource/merriweather/latin-400.css";
import "@fontsource/merriweather/latin-700.css";
import "@fontsource/montserrat/latin-400.css";
import "@fontsource/montserrat/latin-700.css";
import "@fontsource/nunito/latin-400.css";
import "@fontsource/nunito/latin-700.css";
import "@fontsource/oswald/latin-400.css";
import "@fontsource/oswald/latin-700.css";
import "@fontsource/pacifico/latin-400.css";
import "@fontsource/playfair-display/latin-400.css";
import "@fontsource/playfair-display/latin-700.css";
import "@fontsource/roboto/latin-400.css";
import "@fontsource/roboto/latin-700.css";
import "@fontsource/roboto-mono/latin-400.css";
import "@fontsource/roboto-mono/latin-700.css";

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
