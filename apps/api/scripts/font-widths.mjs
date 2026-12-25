/* global process */
// Writes src/fontWidths.json: how wide the letters of the fonts in the toolbars are, in thousandths of the font size.
// Run it again when a font is added: node apps/api/scripts/font-widths.mjs <folder with the stand-in fonts>
// Fonts that come with computers and not with GleamSuite are measured in free ones made to the same widths, or close to
// them; the Liberation and DejaVu fonts have to be installed, the others come from Fontsource.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const { GlobalFonts, createCanvas } = createRequire(import.meta.url)("@napi-rs/canvas");
const own = join(import.meta.dirname, "../../../node_modules/@fontsource");
const other = join(process.argv[2] ?? ".", "node_modules/@fontsource");

const BUNDLED = ["Amatic SC", "Caveat", "Comfortaa", "EB Garamond", "Lexend", "Lobster", "Lora", "Merriweather", "Montserrat", "Nunito", "Oswald", "Pacifico", "Playfair Display", "Roboto", "Roboto Mono"];
const STAND_INS = { Georgia: "gelasio", Impact: "anton", "Comic Sans MS": "comic-neue", "Trebuchet MS": "fira-sans" };
const INSTALLED = { Arial: "Liberation Sans", "Times New Roman": "Liberation Serif", "Courier New": "Liberation Mono", Verdana: "DejaVu Sans", "system-ui": "Inter" };

const LETTERS = Array.from({ length: 0x17f - 0x20 + 1 }, (_, i) => String.fromCharCode(0x20 + i)).filter((c) => c < "\x7f" || c > "\xa0").join("");
const EXTRA = "–—‘’“”„•…€™";
const pen = createCanvas(10, 10).getContext("2d");
const widths = (font) => {
  pen.font = font;
  return [...LETTERS, ...EXTRA].map((c) => Math.round(pen.measureText(c).width));
};

const out = {};
const add = (name, dir, slug) => {
  out[name] = [400, 700].map((weight) => {
    const file = ["latin", "latin-ext"].map((part) => join(dir, slug, "files", `${slug}-${part}-${weight}-normal.woff2`)).filter(existsSync).map((path) => readFileSync(path));
    if (!file.length) return null;
    // Each file under a name of its own, so that no other font steps in for it.
    const names = file.map((bytes, i) => (GlobalFonts.register(bytes, `${slug} ${weight} ${i}`), `"${slug} ${weight} ${i}"`));
    return widths(`1000px ${names.join(", ")}`);
  });
  out[name][1] ??= out[name][0];
};
for (const name of BUNDLED) add(name, own, name.toLowerCase().replaceAll(" ", "-"));
for (const [name, slug] of Object.entries(STAND_INS)) add(name, other, slug);
for (const [name, family] of Object.entries(INSTALLED)) {
  if (!GlobalFonts.has(family)) throw new Error(`${family} is not installed`);
  out[name] = [widths(`400 1000px "${family}"`), widths(`700 1000px "${family}"`)];
}
writeFileSync(join(import.meta.dirname, "../src/fontWidths.json"), `${JSON.stringify({ letters: LETTERS + EXTRA, fonts: out })}\n`);
