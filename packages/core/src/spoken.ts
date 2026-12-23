/**
 * Fits spoken words into a text in place of what is selected there: with a space where they would otherwise stick to a
 * neighbouring word, and none before punctuation or at the start of a line.
 */
export function spokenPiece(text: string, from: number, to: number, said: string): string {
  const words = said.trim();
  if (!words) return "";
  const before = text.slice(0, from);
  const after = text.slice(to);
  const lead = before && !/[\s([{"“‘«/-]$/.test(before) ? " " : "";
  const tail = /^[\p{L}\p{N}([{"“‘«]/u.test(after) ? " " : "";
  return lead + words + tail;
}

const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean);
/** A word without its case and punctuation, which change as more is heard. */
const bare = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** The newest words are still guesses: the next sound may change them. */
const UNSURE = 3;

/**
 * How much of an unfinished sentence can be written down already. Speech is read again and again while it goes on, and
 * the end of each reading may still change. A word is sure once two readings in a row agree on everything up to it, or
 * once several more have followed. `shown` is how many words were written so far: those stay.
 */
export function sureWords(before: string, now: string, shown = 0): string {
  const [was, words] = [wordsOf(before), wordsOf(now)];
  let agreed = 0;
  while (agreed < Math.min(was.length, words.length) && bare(was[agreed]!) === bare(words[agreed]!)) agreed++;
  const sure = words.slice(0, Math.max(agreed, words.length - UNSURE, Math.min(shown, words.length), 0));
  // A reading ends every sentence where the sound ends, so what stands after the last word means nothing yet.
  return sure.join(" ").replace(/[\s.,;:!?…-]+$/u, "");
}

/**
 * Puts what was said after a pause behind what was said before it. Every pause gets a full stop, also one in the middle
 * of a sentence; when the next words then begin in lower case, it goes on, and the full stop was not meant.
 */
export function joinSpoken(before: string, next: string): string {
  const [was, more] = [before.trim(), next.trim()];
  const goesOn = /^\p{Ll}/u.test(more) && /[^.\s]\.$/.test(was);
  return [goesOn ? was.slice(0, -1) : was, more].filter(Boolean).join(" ");
}

/** What has to change at the end of a text to turn it into another: letters to take back, then letters to add. */
export function endChange(from: string, to: string): { cut: number; add: string } {
  let same = 0;
  while (same < Math.min(from.length, to.length) && from[same] === to[same]) same++;
  // Never between the two halves of an emoji.
  if (same && /[\uD800-\uDBFF]/.test(to[same - 1]!)) same--;
  return { cut: from.length - same, add: to.slice(same) };
}
