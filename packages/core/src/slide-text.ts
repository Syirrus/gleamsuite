import type { SlideElement } from "./schema";

/**
 * Formatted text inside a slide's text box. A box keeps its words in `text`, one paragraph per line, which is all that
 * search, comments and older versions of the app read. When some words look different from the rest, or lines are list
 * items, `rich` holds the same words again with their formatting. A `rich` whose words no longer match `text` (an older
 * app changed only `text`) is ignored.
 */

export type ListKind = "bullet" | "number";

/** Formatting of some words. What is not set follows the box. */
export interface TextStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  /** Pixels on the 960 by 540 slide. */
  fontSize?: number;
  /** CSS font-family value. */
  font?: string;
}

export interface TextRun extends TextStyle {
  text: string;
  link?: string;
}

export interface TextPara {
  runs: TextRun[];
  list?: ListKind;
  /** A further line of the list item above it: indented like it, without a bullet or number. */
  more?: boolean;
  /** How deep a list item is, 0 for the outermost. */
  level?: number;
  /** The number a numbered list starts with, on its first item. */
  start?: number;
  align?: "left" | "center" | "right";
}

export const MAX_LIST_LEVEL = 8;
/** How far each list level is indented, as a multiple of the box's font size. */
export const LIST_INDENT = 1.3;

const FLAGS = ["bold", "italic", "underline", "strike"] as const;
const VALUES = ["color", "fontSize", "font"] as const;
export const STYLE_KEYS = [...FLAGS, ...VALUES] as const;

const LINK = /^(https?:\/\/|mailto:|tel:)/i;
/** A link that is safe to open, or undefined. Links come from other people's edits, so each is checked where it is used. */
export const safeLink = (href: unknown): string | undefined =>
  typeof href === "string" && LINK.test(href.trim()) ? href.trim() : undefined;

/** The address someone typed for a link, completed: `example.com` becomes a web address. Null when it is not one. */
export function asLink(typed: string): string | null {
  const s = typed.trim();
  if (!s || /\s/.test(s)) return null;
  if (LINK.test(s)) return s;
  if (/^[^@:/]+@[^@:/]+\.[^@:/]+$/.test(s)) return `mailto:${s}`;
  return /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+(:\d+)?([/?#].*)?$/u.test(s) ? `https://${s}` : null;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The text of paragraphs, one per line. */
export const textOf = (paras: TextPara[]): string => paras.map((p) => p.runs.map((r) => r.text).join("")).join("\n");

export const plainParas = (text: string): TextPara[] => text.split("\n").map((line) => ({ runs: line ? [{ text: line }] : [] }));

/** The formatted text of a box, whether or not it has any formatting. */
export function parasOf(el: Pick<SlideElement, "text" | "rich">): TextPara[] {
  const text = el.text ?? "";
  const rich = el.rich as unknown;
  if (
    Array.isArray(rich) &&
    rich.every((p) => isObject(p) && Array.isArray(p.runs) && p.runs.every((r) => isObject(r) && typeof r.text === "string")) &&
    textOf(rich as TextPara[]) === text
  ) {
    return rich as TextPara[];
  }
  return plainParas(text);
}

const levelOf = (p: TextPara) => Math.max(0, Math.min(MAX_LIST_LEVEL, Math.round(Number(p.level) || 0)));

function styleOf(run: TextRun, box: TextStyle): TextStyle {
  const out: Record<string, unknown> = {};
  for (const key of FLAGS) out[key] = !!(run[key] ?? box[key]);
  for (const key of VALUES) out[key] = run[key] ?? box[key];
  // A link without a colour of its own is in the colour of links, whatever the box's.
  if (run.link && !run.color) out.color = undefined;
  return out as TextStyle;
}

const sameRun = (a: TextRun, b: TextRun) => a.link === b.link && STYLE_KEYS.every((key) => a[key] === b[key]);

function most<T>(counts: Map<T, number>): T {
  let best: T | undefined;
  let top = -1;
  for (const [value, n] of counts) if (n > top) [best, top] = [value, n];
  return best as T;
}

/**
 * The box with new formatted text. What all its words share is kept on the box itself, so a box in one style stays a
 * plain one, and the words keep only what sets them apart.
 *
 * `absolute` is for text whose words carry their whole look, as the editor on the slide gives it: a colour or font a
 * word does not have is then the theme's, not the box's.
 */
export function withParas<E extends Partial<SlideElement>>(el: E, paras: TextPara[], absolute = false): E {
  const box: TextStyle = absolute ? { fontSize: el.fontSize } : el;
  const runs = paras.flatMap((p) => p.runs.filter((r) => r.text));
  const next: Partial<SlideElement> = { ...el, text: textOf(paras) };
  const shared: Record<string, unknown> = {};
  if (runs.length) {
    for (const key of STYLE_KEYS) {
      const counts = new Map<unknown, number>();
      for (const r of runs) {
        const value = styleOf(r, box)[key];
        // A link has a colour even when none is set, so links do not decide which colour the box gets.
        if (key === "color" && r.link) continue;
        counts.set(value, (counts.get(value) ?? 0) + r.text.length);
      }
      // A word in the theme's own colour, font or size can only say so by leaving it to a box that does not set one.
      const flag = (FLAGS as readonly string[]).includes(key);
      const value = !counts.size ? box[key] : !flag && counts.has(undefined) ? undefined : most(counts);
      shared[key] = value;
      // False says the same as nothing on a box, and is what an unformatted one has.
      (next as Record<string, unknown>)[key] = flag && !value ? undefined : value;
    }
  }
  const aligns = new Set(paras.map((p) => p.align ?? el.align));
  const align = aligns.size === 1 ? [...aligns][0] : el.align;
  next.align = align;

  const rich = paras.map((p): TextPara => {
    const out: TextPara = { runs: [] };
    for (const r of p.runs) {
      if (!r.text) continue;
      const style = styleOf(r, box) as Record<string, unknown>;
      const own: Record<string, unknown> = { text: r.text };
      for (const key of STYLE_KEYS) if (style[key] !== undefined && (style[key] !== shared[key] || (key === "color" && r.link))) own[key] = style[key];
      const link = safeLink(r.link);
      if (link) own.link = link;
      const run = own as unknown as TextRun;
      const last = out.runs[out.runs.length - 1];
      if (last && sameRun(last, run)) last.text += run.text;
      else out.runs.push(run);
    }
    if (p.list === "bullet" || p.list === "number") {
      out.list = p.list;
      if (p.more) out.more = true;
      if (levelOf(p)) out.level = levelOf(p);
      if (p.list === "number" && !p.more && Number.isInteger(p.start) && p.start! >= 0) out.start = p.start;
    }
    if (p.align && p.align !== align) out.align = p.align;
    return out;
  });
  const plain = rich.every((p) => !p.list && !p.align && p.runs.every((r) => !r.link && STYLE_KEYS.every((key) => r[key] === undefined)));
  next.rich = plain ? undefined : rich;
  return next as E;
}

/** The box with new words and no formatting of their own. */
export const withText = <E extends Partial<SlideElement>>(el: E, text: string): E => ({ ...el, text, rich: undefined });

/** Styles a whole box: every word in it, including those that had a look of their own. A key that is present but undefined goes back to the theme. */
export function styleBox<E extends Partial<SlideElement>>(el: E, patch: TextStyle & { align?: TextPara["align"] }): E {
  const next = { ...el, ...patch };
  if (!el.rich) return next;
  const paras = parasOf(el).map((p) => {
    const para: TextPara = { ...p, runs: p.runs.map((r) => {
      const run = { ...r } as Record<string, unknown>;
      for (const key of STYLE_KEYS) if (key in patch) delete run[key];
      return run as unknown as TextRun;
    }) };
    if ("align" in patch) delete para.align;
    return para;
  });
  return withParas(next, paras);
}

/* ------------------------------ Lists ------------------------------ */

const asList = (p: TextPara, list: ListKind | null): TextPara => {
  const { list: was, more, level, start: _start, ...rest } = p;
  return list ? { ...rest, list, ...(was && more ? { more } : {}), ...(level ? { level } : {}) } : rest;
};

/** Makes every line of a box a list item, or none of them. Empty lines stay as they are. */
export const listBox = <E extends Partial<SlideElement>>(el: E, list: ListKind | null): E =>
  withParas(el, parasOf(el).map((p) => (list && !textOf([p]).trim() ? p : asList(p, list))));

/** Moves every list item of a box one level in or out. */
export const indentBox = <E extends Partial<SlideElement>>(el: E, by: number): E =>
  withParas(el, parasOf(el).map((p) => (p.list ? { ...p, level: Math.max(0, Math.min(MAX_LIST_LEVEL, levelOf(p) + by)) } : p)));

const letters = (n: number): string => (n > 26 ? letters(Math.floor((n - 1) / 26)) : "") + String.fromCharCode(97 + ((n - 1) % 26));
function roman(n: number): string {
  let out = "";
  for (const [value, sign] of [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]] as const) {
    while (n >= value) {
      out += sign;
      n -= value;
    }
  }
  return out;
}

export const BULLETS = ["•", "◦", "▪"];

export interface ListMark {
  /** What is drawn in front of the line: a bullet, `2.` or `b.`. */
  text: string;
  /** For a numbered item, its number and the one its list started with. */
  n?: number;
  first?: number;
}

/** The bullet or number of each line; null for a line without one. */
export function listMarks(paras: TextPara[]): (ListMark | null)[] {
  let counts: ({ n: number; first: number } | undefined)[] = [];
  return paras.map((p) => {
    if (!p.list) {
      counts = [];
      return null;
    }
    if (p.more) return null;
    const level = levelOf(p);
    counts.length = level + 1;
    if (p.list === "bullet") {
      counts[level] = undefined;
      return { text: BULLETS[level % 3]! };
    }
    const was = counts[level];
    const first = p.start ?? was?.first ?? 1;
    const n = p.start === undefined && was ? was.n + 1 : first;
    counts[level] = { n, first };
    return { text: `${n < 1 || level % 3 === 0 ? n : level % 3 === 1 ? letters(n) : roman(n)}.`, n, first };
  });
}

/** How far a line is indented, in list levels. */
export const listDepth = (p: TextPara): number => (p.list ? levelOf(p) + 1 : 0);

/* ------------------------- Text for the assistant ------------------------- */

// Bold needs a gap on one side at least, so that x**2 + y**2 stays a formula; inside a word it cannot span spaces.
const INLINE = new RegExp(
  [
    /\\([\\*~[\]\-.])/,
    /\*\*\*(?=\S)(.+?)(?<=\S)\*\*\*/,
    /(?<!\w)\*\*(?=\S)(.+?)(?<=\S)\*\*(?!\*)/,
    /\*\*(?=\S)(.+?)(?<=\S)\*\*(?![\w*])/,
    /(?<=\w)\*\*([^\s*]+)\*\*(?=\w)/,
    /(?<![\w*])\*(?=[^\s*])([^*]*?)(?<=\S)\*(?![\w*])/,
    /~~(?=\S)(.+?)(?<=\S)~~/,
    /\[([^\]]+)\]\(((?:[^\s()]|\([^\s()]*\))+)\)/,
  ].map((r) => r.source).join("|"),
);

function inline(text: string, style: Omit<TextRun, "text">): TextRun[] {
  const runs: TextRun[] = [];
  const add = (s: string) => {
    if (!s) return;
    const last = runs[runs.length - 1];
    if (last && sameRun(last, { ...style, text: "" })) last.text += s;
    else runs.push({ text: s, ...style });
  };
  let rest = text;
  for (let m = INLINE.exec(rest); m; m = INLINE.exec(rest)) {
    add(rest.slice(0, m.index));
    const [, plain, both, bold1, bold2, bold3, italic, strike, label, address] = m;
    const bold = bold1 ?? bold2 ?? bold3;
    if (plain !== undefined) add(plain);
    else if (both !== undefined) runs.push(...inline(both, { ...style, bold: true, italic: true }));
    else if (bold !== undefined) runs.push(...inline(bold, { ...style, bold: true }));
    else if (italic !== undefined) runs.push(...inline(italic, { ...style, italic: true }));
    else if (strike !== undefined) runs.push(...inline(strike, { ...style, strike: true }));
    else {
      const link = asLink(address!);
      runs.push(...inline(label!, link ? { ...style, link } : style));
    }
    rest = rest.slice(m.index + m[0].length);
  }
  add(rest);
  return runs;
}

/**
 * Reads the light Markdown the assistant writes: `- ` and `1. ` lists with two spaces per level, `**bold**`, `*italic*`,
 * `~~struck~~` and `[words](address)`. Anything else is kept as it is. `lists: false` is for titles, where
 * "1. Introduction" is just words.
 */
export function fromMarkdown(text: string, { lists = true }: { lists?: boolean } = {}): TextPara[] {
  /** The items above that a deeper one belongs under, by how far they are indented. */
  let open: { at: number; list: ListKind }[] = [];
  let last: TextPara | null = null;
  return text.replace(/\r\n?/g, "\n").split("\n").map((line) => {
    const m = lists ? /^([ \t]*)(?:([-*•])|(\d{1,3})[.)])[ \t]+(\S.*)$/.exec(line) : null;
    const at = (m ? m[1]! : /^[ \t]*/.exec(line)![0]).replace(/\t/g, "    ").length;
    if (!m) {
      const under = open.filter((o) => o.at < at);
      if (!under.length || !line.trim()) {
        open = [];
        last = null;
        return { runs: inline(line, {}) };
      }
      // An indented line under an item is more of that item.
      open = under;
      return { list: under[under.length - 1]!.list, more: true, ...(under.length > 1 ? { level: under.length - 1 } : {}), runs: inline(line.trim(), {}) };
    }
    const n = m[3] === undefined ? null : Number(m[3]);
    const list = n === null ? "bullet" : "number";
    open = open.filter((o) => o.at < at);
    open.push({ at, list });
    const level = Math.min(MAX_LIST_LEVEL, open.length - 1);
    const para: TextPara = { list, ...(level ? { level } : {}), runs: inline(m[4]!, {}) };
    // A list that starts elsewhere than 1 says so on its first item.
    if (n !== null && n !== 1 && last?.list !== "number") para.start = n;
    last = para;
    return para;
  });
}

/** Text for the body of a slide, where every line of several is a point: lines without any marks become bullets. */
export function pointsFrom(text: string): TextPara[] {
  const paras = fromMarkdown(text.replace(/\s+$/, ""));
  if (paras.some((p) => p.list) || paras.filter((p) => p.runs.length).length < 2) return paras;
  return paras.filter((p) => textOf([p]).trim()).map((p) => asList(p, "bullet"));
}

const escaped = (s: string) => s.replace(/[\\*~[\]]/g, "\\$&");

/** The text of a box as light Markdown, the counterpart of `fromMarkdown`. */
export function toMarkdown(el: Pick<SlideElement, "text" | "rich" | "bold" | "italic" | "strike" | "role">): string {
  const paras = parasOf(el);
  const marks = listMarks(paras);
  const lists = el.role !== "title";
  return paras.map((p, i) => {
    const wrap = (s: string, r: TextRun) => {
      // Marks sit against the words, not against the spaces around them.
      const [, before, words, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(s)!;
      if (!words) return s;
      let out = words;
      if (r.strike && !el.strike) out = `~~${out}~~`;
      const stars = (r.bold && !el.bold ? "**" : "") + (r.italic && !el.italic ? "*" : "");
      out = `${stars}${out}${stars}`;
      const link = safeLink(r.link);
      if (link) out = `[${out}](${link})`;
      return before + out + after;
    };
    const lead = p.list ? "  ".repeat(levelOf(p)) + (p.more ? "  " : p.list === "bullet" ? "- " : `${marks[i]!.n}. `) : "";
    const line = p.runs.map((r) => wrap(r.text, r)).join("");
    // Only words that would read as marks need a backslash.
    const back = fromMarkdown(line, { lists: lists && !p.list })[0]!;
    if (textOf([back]) === textOf([p]) && !back.list) return lead + line;
    const marked = p.runs.map((r) => wrap(escaped(r.text), r)).join("");
    // Marks that would not be read back, such as italics inside a word, are left out rather than shown as stars.
    const safe = textOf(fromMarkdown(marked, { lists: false })) === textOf([p]) ? marked : p.runs.map((r) => escaped(r.text)).join("");
    return lead + (p.list ? safe : safe.replace(/^(\s*)([-•]|\d+(?=[.)]\s))/, (_, s: string, m: string) => (/\d/.test(m) ? `${s}${m}\\` : `${s}\\${m}`)));
  }).join("\n");
}

/** The looks Markdown cannot say, which words keep when the text around them is written anew. */
const UNSAID = ["underline", "color", "fontSize", "font"] as const;

/** The words of a box in a look Markdown cannot say, for the assistant to know about and for `rewrite` to keep. */
export function ownLooks(el: Pick<SlideElement, "text" | "rich">): { words: string; look: TextStyle }[] {
  return parasOf(el).flatMap((p) => p.runs).flatMap((r) => {
    const keys = STYLE_KEYS.filter((key) => ((UNSAID as readonly string[]).includes(key) ? r[key] !== undefined : r[key] === false));
    const look = Object.fromEntries(keys.map((key) => [key, r[key]])) as TextStyle;
    return r.text.trim() && Object.keys(look).length ? [{ words: r.text.trim(), look }] : [];
  });
}

/**
 * New text for a box, written as light Markdown. Words that are still there keep their colour, size and font, and a box
 * that was one list stays that list when the new lines do not say what they are.
 */
export function rewrite<E extends Partial<SlideElement>>(el: E, text: string): E {
  const was = parasOf(el).filter((p) => p.runs.length);
  let paras = fromMarkdown(text.replace(/\s+$/, ""), { lists: el.role !== "title" });
  const kind = was[0]?.list;
  if (kind && was.length > 1 && was.every((p) => p.list === kind) && paras.length > 1 && !paras.some((p) => p.list)) {
    paras = paras.map((p) => (p.runs.length ? asList(p, kind) : p));
  }
  const aligns = new Set(was.map((p) => p.align));
  const align = aligns.size === 1 ? [...aligns][0] : undefined;
  let next = withParas(el, align ? paras.map((p) => ({ ...p, align })) : paras);
  for (const { words, look } of ownLooks(el)) {
    // Only where it is clear which words they are.
    const found = styleWords(next, words, look);
    if (found?.count === 1) next = found.el;
  }
  return next;
}

/** Styles or links some words of a box, wherever they appear or at the nth place. Null when the box does not have them. */
export function styleWords<E extends Partial<SlideElement>>(
  el: E, words: string, patch: TextStyle & { link?: string | null }, occurrence?: number,
): { el: E; count: number } | null {
  const paras = parasOf(el);
  const find = (exact: boolean) => {
    const hits: { para: number; from: number }[] = [];
    const needle = exact ? words : words.toLowerCase();
    if (!needle) return hits;
    paras.forEach((p, para) => {
      const line = exact ? textOf([p]) : textOf([p]).toLowerCase();
      for (let at = line.indexOf(needle); at >= 0; at = line.indexOf(needle, at + needle.length)) hits.push({ para, from: at });
    });
    return hits;
  };
  const exact = find(true);
  const all = exact.length ? exact : find(false);
  const hits = occurrence === undefined ? all : all.slice(occurrence - 1, occurrence);
  if (!hits.length) return null;
  const next = paras.map((p, i) => {
    const mine = hits.filter((h) => h.para === i);
    if (!mine.length) return p;
    const cuts = mine.flatMap((h) => [h.from, h.from + words.length]);
    const runs: TextRun[] = [];
    let at = 0;
    for (const r of p.runs) {
      const inside = [at, ...cuts.filter((c) => c > at && c < at + r.text.length), at + r.text.length];
      for (let k = 0; k + 1 < inside.length; k++) {
        const [from, to] = [inside[k]!, inside[k + 1]!];
        const part: TextRun = { ...r, text: r.text.slice(from - at, to - at) };
        if (mine.some((h) => from >= h.from && to <= h.from + words.length)) {
          const { link, ...style } = patch;
          Object.assign(part, style);
          if (link !== undefined) part.link = link ?? undefined;
        }
        runs.push(part);
      }
      at += r.text.length;
    }
    return { ...p, runs };
  });
  return { el: withParas(el, next), count: hits.length };
}
