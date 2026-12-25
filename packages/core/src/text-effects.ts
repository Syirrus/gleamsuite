/** How the assistant's answers come in. The first is what people get who never chose. */
export const TEXT_EFFECTS = ["soft", "slot", "fire", "rain", "assemble", "ember", "ripple", "scramble", "glitch"] as const;
export type TextEffect = (typeof TEXT_EFFECTS)[number];

/** How a voice is drawn while someone speaks. The first is what people get who never chose. */
export const VOICE_SHAPES = ["waves", "bars"] as const;
export type VoiceShape = (typeof VOICE_SHAPES)[number];

/** How a long chat is compacted before the person's eyes: its words pressed flat, or squeezed in from the side. */
export const SQUISHES = ["flat", "side"] as const;
export type Squish = (typeof SQUISHES)[number];

/** Scripts whose letters stand on their own. In the others, such as Arabic or Hindi, letters join up and moving one alone would break the word. */
const SEPARATE =
  /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Armenian}\p{Script=Georgian}\p{Script=Hebrew}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Common}\p{Script=Inherited}]+$/u;
/** Pictures made of several characters, which must not be taken apart. */
const PICTURE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u200d|\ufe0f|\u20e3/u;
/** Scripts written without spaces: every character is a stretch of its own. */
const WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]\p{M}*|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu;

export interface EffectWord {
  start: number;
  end: number;
  /** Each letter with the marks that belong to it, or null when the word has to stay in one piece. */
  letters: { start: number; end: number }[] | null;
}

/** The words of a text, each with the letters an effect may move one by one. */
export function effectWords(text: string): EffectWord[] {
  const words: EffectWord[] = [];
  for (const m of text.matchAll(WORD)) {
    const start = m.index;
    const word = m[0];
    const whole = PICTURE.test(word) || !SEPARATE.test(word);
    words.push({
      start,
      end: start + word.length,
      letters: whole ? null : Array.from(word.matchAll(/\P{M}\p{M}*|\p{M}+/gu), (l) => ({ start: start + l.index, end: start + l.index + l[0].length })),
    });
  }
  return words;
}

const IN_WORD = /[\p{L}\p{N}\p{M}'’]/u;
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const LONGEST_WORD = 32;

/**
 * How much of a text to show when `shown` characters are due, without cutting a word in two: a word that is
 * laid out whole keeps its place on the line. A text that is `finished` may end anywhere.
 */
export function wholeWords(text: string, shown: number, finished: boolean): number {
  const at = Math.min(shown, text.length);
  if (at === text.length ? finished : !IN_WORD.test(text[at]!)) return at;
  let start = at;
  while (start > 0 && IN_WORD.test(text[start - 1]!)) {
    if (at - start >= LONGEST_WORD || UNSPACED.test(text[start - 1]!)) return at;
    start--;
  }
  return start;
}

/** A line of an answer still being written: a link without its full address shows as its words alone. */
export const settleLink = (line: string) => line.replace(/(^|[^!])\[([^\]]*)(?:\](?:\([^)]*)?)?$/, "$1$2");

/** Leaves out the start of a last line that has no words yet: a list item's bullet or number, a heading's or quote's sign. */
export const dropEmptyLine = (text: string) => text.replace(/(^|\n)[ \t>]*(?:[-*+]|\d{1,3}[.)]|#{1,6})?[ \t]*$/, "$1");

/** Leaves out a table at the end of the text until its heading row and the line of dashes below it are there; before that it would show as raw bars. */
export function dropHalfTable(text: string): string {
  const lines = text.replace(/\n$/, "").split("\n");
  let first = lines.length;
  while (first > 0 && /^\s*\|/.test(lines[first - 1]!)) first--;
  const rows = lines.slice(first);
  if (!rows.length || (rows.length > 1 && /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(rows[1]!) && rows[1]!.split("|").length >= rows[0]!.split("|").length)) return text;
  return rows.length > 2 ? text : lines.slice(0, first).join("\n");
}
