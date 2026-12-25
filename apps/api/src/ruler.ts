import type { Ruler } from "@gleamsuite/core/slides";
import table from "./fontWidths.json" with { type: "json" };

/*
 * How wide a text is, worked out from a table of letter widths (scripts/font-widths.mjs). It tells whether words fit
 * their box and how high the rows of a table get; no font has to be installed, and nothing is drawn.
 */

const place = new Map([...table.letters].map((letter, i) => [letter, i]));
const fonts = table.fonts as Record<string, number[][]>;
const named = new Map(Object.entries(fonts).map(([name, widths]) => [name.toLowerCase(), widths]));
const generic: Record<string, string> = { serif: "Times New Roman", monospace: "Courier New", cursive: "Comic Sans MS", "sans-serif": "Arial" };

/** The widths for the first font of a CSS list that is known. */
function widthsOf(families: string): number[][] {
  for (const one of families.split(",")) {
    const name = one.trim().replace(/^["']|["']$/g, "");
    const found = named.get(name.toLowerCase()) ?? named.get((generic[name] ?? "").toLowerCase());
    if (found) return found;
  }
  return fonts["system-ui"]!;
}

/** Of letters that are not in the table: those of East Asia fill a square, marks above or below others take no room. */
const others = (letter: string): number => (/\p{M}|\u200d|\ufe0f/u.test(letter) ? 0 : /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]|\p{Extended_Pictographic}/u.test(letter) ? 1000 : 580);

export const ruler: Ruler = (text, font) => {
  const [, weight, size, families] = /(\d+) ([\d.]+)px (.+)$/.exec(font) ?? ["", "400", "16", font];
  const widths = widthsOf(families!)[Number(weight) >= 600 ? 1 : 0]!;
  let sum = 0;
  for (const letter of text) {
    const at = place.get(letter);
    sum += at === undefined ? others(letter) : widths[at]!;
  }
  return (sum / 1000) * Number(size);
};
