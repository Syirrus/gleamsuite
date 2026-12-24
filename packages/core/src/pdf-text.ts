/*
 * The text of a PDF. A PDF does not hold sentences, only pieces of text at places on a page; this puts them together:
 * lines into paragraphs, words split at a line's end, columns in reading order, table rows with their cells apart, and
 * without the headers, footers and page numbers that come back on every page. Used by the server (for the assistant and
 * for searches) and by the browser ("Open as document").
 */

/** One piece of text and where it is, in points from the bottom left of the page. */
export interface PdfPiece {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Text that runs up or down the side of the page, such as a stamp in the margin. */
  turned?: boolean;
}

export interface PdfText {
  /** The paragraphs of each page read; a table row is a paragraph with " | " between its cells. */
  pages: string[][];
  /** How many pages the file has; more than were read when it is very long. */
  total: number;
}

interface Cell {
  x: number;
  endX: number;
  text: string;
}
interface Line {
  y: number;
  height: number;
  /** What stands clearly apart on the line; more than one for a row of a table. */
  cells: Cell[];
  /** The same text in finer parts, to find a table's columns with. */
  bits: Cell[];
}

const CELLS = " | ";
/** Whether an address says that it is a PDF, as in /report.pdf or arxiv.org/pdf/1706.03762. */
export function looksLikePdf(url: string): boolean {
  try {
    const { pathname } = new URL(url);
    return /\.pdf$/i.test(pathname) || /\/e?pdf\/./i.test(pathname);
  } catch {
    return false;
  }
}

/** For the model, with a text that has table rows in it. */
export const PDF_CELLS = "table cells are set apart by |, and a cell with nothing in it is empty in the file";
/** A bullet or number that starts a list item: what follows is its text and not another cell. */
const BULLET = /^(?:[•◦▪●■○‣·*–—-]|\(?[\p{L}\p{N}]{1,3}[.)])$/u;
const PAGE_NUMBER = /^page\s*\d{1,4}(?:\s*(?:of|\/)\s*\d{1,4})?$/i;
const UNFINISHED = /[^.!?:;…"”)\]]$/u;

const RAISED: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "-": "⁻", "−": "⁻", "–": "⁻", "+": "⁺" };
/** Small raised numbers stay raised: without that, 10²⁰ would read as 1020. */
const raised = (s: string) => (/^[-−–+]?\d{1,4}$/.test(s.trim()) ? s.trim().replace(/./g, (c) => RAISED[c] ?? c) : s);

const lineText = (l: Line) => l.cells.map((c) => c.text.trim()).filter(Boolean).join(CELLS);
const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;

/** A piece as the PDF library gives it: its text, and the matrix that places it. */
export function pdfPiece(text: string, transform: ArrayLike<number>, width: number, height: number): PdfPiece {
  const [a = 0, b = 0, , d = 0, x = 0, y = 0] = Array.from(transform);
  return { text, x, y, width, height: height || Math.abs(d) || 10, ...(Math.abs(b) > Math.abs(a) ? { turned: true } : {}) };
}

function linesOf(pieces: PdfPiece[]): Line[] {
  // A stamp in the margin is left out; on a page that lies on its side everything is turned, and it is read as it comes.
  const inked = pieces.filter((p) => p.text.trim());
  const upright = inked.filter((p) => !p.turned);
  const sideways = upright.length < inked.length / 2;
  const lines: Line[] = [];
  let line: Line | null = null;
  let space = false;
  for (const p of pieces) {
    if (p.turned && !sideways) continue;
    if (!p.text.trim()) {
      space = true;
      continue;
    }
    // Lying on its side, a page's lines run along the other axis.
    const x = p.turned ? p.y : p.x;
    const y = p.turned ? -p.x : p.y;
    const cell: Cell | undefined = line?.cells.at(-1);
    const gap = cell ? x - cell.endX : 0;
    if (!line || !cell || Math.abs(y - line.y) > Math.max(line.height, p.height) * 0.5 || gap < -p.height) {
      const part = { x, endX: x + p.width, text: p.text };
      line = { y, height: p.height, cells: [part], bits: [{ ...part }] };
      lines.push(line);
    } else {
      const text = p.height < line.height * 0.85 && y - line.y > line.height * 0.12 ? raised(p.text) : p.text;
      const part = { x, endX: x + p.width, text };
      const apart = (space || gap > p.height * 0.2) && text === p.text && !/\s$/.test(cell.text) && !/^\s/.test(text);
      const add = (c: Cell) => {
        c.text += (apart ? " " : "") + text;
        c.endX = Math.max(c.endX, part.endX);
      };
      const tall = Math.max(line.height, p.height);
      const listed = BULLET.test(cell.text.trim());
      if (gap > tall * 0.7 && !listed) line.bits.push({ ...part });
      else add(line.bits.at(-1)!);
      if (gap > tall * 1.8 && !listed) line.cells.push(part);
      else add(cell);
      line.height = tall;
    }
    space = false;
  }
  return lines;
}

/**
 * Some programs write a page of two columns row by row, across both. Such rows look like a table of two long cells
 * that all begin at the same place; they are put back as one column after the other.
 */
function columnsApart(lines: Line[]): Line[] {
  const pair = (l: Line) => l.cells.length === 2 && l.cells.every((c) => c.text.trim().length >= 18);
  const pairs = lines.filter(pair);
  if (pairs.length < 8 || pairs.length < lines.length * 0.4) return lines;
  const at = median(pairs.map((l) => l.cells[1]!.x));
  if (pairs.filter((l) => Math.abs(l.cells[1]!.x - at) < l.height * 2).length < pairs.length * 0.7) return lines;
  const out: Line[] = [];
  let left: Line[] = [];
  let right: Line[] = [];
  const flush = () => {
    out.push(...left, ...right);
    left = [];
    right = [];
  };
  for (const l of lines) {
    const [a, b] = l.cells;
    if (l.cells.length === 2 && Math.abs(b!.x - at) < l.height * 3) {
      left.push({ ...l, cells: [a!], bits: [a!] });
      right.push({ ...l, cells: [b!], bits: [b!] });
    } else if (l.cells.length === 1 && a!.endX < at) left.push(l);
    else if (l.cells.length === 1 && a!.x > at - l.height * 3) right.push(l);
    else {
      flush();
      out.push(l);
    }
  }
  flush();
  return out;
}

/**
 * Takes off what comes back at the top or bottom of the pages: titles, notices and page numbers. Only lines that are
 * the same on several pages, apart from a number that counts along with them, so no row of figures is ever lost.
 */
function withoutEdges(pages: Line[][]): Line[][] {
  if (pages.length < 2) return pages;
  const keys = (l: Line, page: number): string[] => {
    const text = lineText(l).toLowerCase().replace(/\s+/g, " ");
    const counted = [...text.matchAll(/(?<![\d.,])\d{1,4}(?![\d.,]\d)/g)].slice(0, 4).map((m) => `${text.slice(0, m.index)}<${Number(m[0]) - page}>${text.slice(m.index + m[0].length)}`);
    return [text, ...counted];
  };
  const edges = pages.map((lines) => {
    const heights = [...new Set(lines.map((l) => Math.round(l.y)))].sort((a, b) => a - b);
    const outer = new Set([...heights.slice(0, 2), ...heights.slice(-2)]);
    return lines.filter((l) => outer.has(Math.round(l.y)));
  });
  const seen = new Map<string, number>();
  edges.forEach((lines, page) => {
    for (const k of new Set(lines.flatMap((l) => keys(l, page)))) seen.set(k, (seen.get(k) ?? 0) + 1);
  });
  const often = Math.max(3, pages.length * 0.2);
  return pages.map((lines, page) => {
    const drop = new Set(edges[page]!.filter((l) => PAGE_NUMBER.test(lineText(l)) || keys(l, page).some((k) => (seen.get(k) ?? 0) >= often || (/^\W*<-?\d+>\W*$/.test(k) && seen.get(k)! > 1))));
    return drop.size ? lines.filter((l) => !drop.has(l)) : lines;
  });
}

/**
 * The rows of a table with every cell in its column, so a cell that is empty stays empty and a number is not taken for
 * the one beside it. A column is where most rows have something; a heading over several columns goes to the nearest.
 */
function tableRows(lines: Line[]): string[] {
  const plain = lines.map(lineText);
  if (lines.length < 3) return plain;
  const bits = lines.flatMap((l) => l.bits);
  const edges = [...new Set(bits.flatMap((b) => [b.x, b.endX]))].sort((a, b) => a - b);
  const columns: { x: number; endX: number }[] = [];
  const grow = (x: number, endX: number) => {
    const last = columns.at(-1);
    if (last && x - last.endX < 1) last.endX = Math.max(last.endX, endX);
    else columns.push({ x, endX });
  };
  for (let i = 0; i + 1 < edges.length; i++) {
    const at = (edges[i]! + edges[i + 1]!) / 2;
    if (bits.filter((b) => b.x < at && b.endX > at).length > lines.length * 0.25) grow(edges[i]!, edges[i + 1]!);
  }
  const over = (b: Cell, c: { x: number; endX: number }) => Math.min(b.endX, c.endX) - Math.max(b.x, c.x);
  // A column that only a few rows fill.
  for (const b of bits) if (!columns.some((c) => over(b, c) > 0)) columns.push({ x: b.x, endX: b.endX });
  columns.sort((a, b) => a.x - b.x);
  if (columns.length < 2 || columns.length > 30) return plain;
  return lines.map((l) => {
    const row = columns.map(() => "");
    for (const b of l.bits) {
      const middle = (b.x + b.endX) / 2;
      const away = (c: { x: number; endX: number }) => Math.abs((c.x + c.endX) / 2 - middle) - Math.max(0, over(b, c)) * 2;
      const at = columns.reduce((best, c, i) => (away(c) < away(columns[best]!) ? i : best), 0);
      row[at] += (row[at] ? " " : "") + b.text.trim();
    }
    return row.join(CELLS);
  });
}

/** What is not text: control characters, and letters a PDF gives without saying which they are. */
// eslint-disable-next-line no-control-regex -- control characters are what this takes out
const NOT_TEXT = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u200b\ufeff\ufffd\ue000-\uf8ff]/g;
const clean = (s: string) => s.replace(NOT_TEXT, "").replace(/(?:\s*[.·_]){5,}/g, " … ").replace(/\s+/g, " ").trim();

/** The paragraphs of each page. */
export function pdfParagraphs(pages: PdfPiece[][]): string[][] {
  const laid = withoutEdges(pages.map((p) => columnsApart(linesOf(p))));
  // Words the file itself writes with a hyphen in the middle of a line keep it when they are split at a line's end.
  const hyphened = new Set<string>();
  for (const lines of laid) for (const l of lines) for (const m of lineText(l).matchAll(/\p{L}+-\p{L}+/gu)) hyphened.add(m[0].toLowerCase());
  const join = (a: string, b: string): string => {
    const end = /(\p{L}+)[-\u2010\u00ad]$/u.exec(a);
    const start = /^[\p{L}\p{N}]+/u.exec(b);
    if (!end || !start) return `${a} ${b}`;
    const whole = /^\p{Ll}/u.test(b) && !hyphened.has(`${end[1]}-${start[0]}`.toLowerCase());
    return whole ? a.slice(0, -1) + b : a + b;
  };

  const out: string[][] = [];
  /** The paragraph being put together, and the page it began on: one that runs on over the page stays whole. */
  let open: { text: string; page: number } | null = null;
  let prev: Line | null = null;
  const close = () => {
    const text = open && clean(open.text);
    if (open && text) out[open.page]!.push(text);
    open = null;
  };
  laid.forEach((lines, page) => {
    out.push([]);
    let first = true;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]!;
      const text = lineText(l);
      if (!text) continue;
      if (l.cells.length > 1) {
        // The rows of a table stand by themselves.
        close();
        let end = i + 1;
        while (end < lines.length && lines[end]!.cells.length > 1) end++;
        out[page]!.push(...tableRows(lines.slice(i, end)).map((row) => clean(row).replace(/^\| /, " | ")));
        i = end - 1;
        prev = null;
        first = false;
        continue;
      }
      if (open && prev) {
        const current = open as { text: string; page: number };
        const down = prev.y - l.y;
        // At the top of the next column or page a sentence may go on; anything else begins anew.
        const jump = first || down < -l.height * 0.5 || down > Math.max(prev.height, l.height) * 1.7;
        const goesOn = UNFINISHED.test(current.text) && !BULLET.test(text.split(" ")[0]!) && (/^[\p{Ll}\p{N}(]/u.test(text) || (current.text.length > 60 && /[\p{Ll},]$/u.test(current.text)));
        const size = Math.max(prev.height, l.height) / Math.min(prev.height, l.height);
        const indented = !UNFINISHED.test(current.text) && l.cells[0]!.x - prev.cells[0]!.x > l.height * 0.8;
        if (jump ? !(goesOn && size < 1.15 && (first || down < 0)) : size > 1.2 || indented || BULLET.test(text.split(" ")[0]!)) close();
      }
      open = open ? { page: (open as { page: number }).page, text: join((open as { text: string }).text, text) } : { page, text };
      prev = l;
      first = false;
    }
  });
  close();
  return out;
}

const letters = (s: string) => s.match(/[\p{L}\p{N}]/gu)?.length ?? 0;

/** Whether there is text to read: a scan is pictures of pages, with at most a stamp or a stray word on them. */
export function pdfHasText(text: Pick<PdfText, "pages">): boolean {
  const n = text.pages.reduce((sum, p) => sum + letters(p.join(" ")), 0);
  return n >= 40 && n >= text.pages.length * 12;
}

const COMMON = new Set(
  "the and for are was were with that this these those from into have has had not but what which when where who how why can could would should does did about your you his her its our their than then there here also more most some any all each per such via use used using tell give show find make say says according file document pdf paper report page pages der die das und ist mit les des une est pour que del los las por para con het een van voor dat".split(" "),
);
/** The words that say what is looked for, without their endings, so "costs" finds "cost". Chinese and Japanese go by pairs of characters. */
export function searchTerms(text: string): string[] {
  const out: string[] = [];
  for (const [w] of text.toLowerCase().matchAll(/[\p{L}\p{N}]+(?:[.,]\p{N}+)*/gu)) {
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(w)) {
      for (let i = 0; i + 1 < w.length || i === 0; i++) out.push(w.slice(i, i + 2));
    } else if ((w.length >= 3 || /\d/.test(w)) && !COMMON.has(w)) out.push(w.length > 5 ? w.replace(/(?:ations?|ings?|ed|es|en|s|e)$/, "") : w.length > 3 ? w.replace(/s$/, "") : w);
  }
  return out;
}

const PASSAGE = 700;

/** Paragraphs put together, or a long one cut at its sentences, into parts of about the same size. */
export function passages(pages: string[][]): { page: number; text: string }[] {
  const out: { page: number; text: string }[] = [];
  pages.forEach((paragraphs, i) => {
    let part = "";
    const push = () => {
      if (part) out.push({ page: i + 1, text: part });
      part = "";
    };
    for (const p of paragraphs) {
      const pieces = p.length <= PASSAGE * 1.4 ? [p] : (p.match(new RegExp(`[\\s\\S]{1,${PASSAGE}}(?:[.!?。]\\s|$)|[\\s\\S]{1,${PASSAGE}}(?:\\s|$)|[\\s\\S]{1,${PASSAGE}}`, "g")) ?? [p]);
      for (const piece of pieces) {
        if (part && part.length + piece.length > PASSAGE * 1.2) push();
        part += (part ? "\n" : "") + piece.trim();
      }
    }
    push();
  });
  return out;
}

/**
 * How well each passage fits the words looked for, each with a weight. How telling a word is depends on how few
 * passages have it; saying it again adds less each time. `counts` says how often each passage has each word.
 */
export function passageScores(texts: string[], wanted: Map<string, number>): { scores: number[]; counts: Map<string, number>[]; rare: Map<string, number> } {
  const words = [...wanted.keys()];
  const counts = texts.map((text) => {
    const n = new Map<string, number>();
    // A term is always a piece of its word, so most passages of a long file need no closer look.
    const lower = text.toLowerCase();
    if (!words.some((w) => lower.includes(w))) return n;
    for (const t of searchTerms(text)) if (wanted.has(t)) n.set(t, (n.get(t) ?? 0) + 1);
    return n;
  });
  const having = new Map<string, number>();
  for (const c of counts) for (const t of c.keys()) having.set(t, (having.get(t) ?? 0) + 1);
  const rare = new Map([...wanted.keys()].map((t) => [t, Math.log(1 + texts.length / (1 + (having.get(t) ?? 0)))]));
  // The numbers and labels of a chart are many short lines that say little by themselves.
  const prose = (text: string) => Math.min(1, Math.max(0.3, text.length / text.split("\n").length / 45));
  const scores = texts.map((text, i) => {
    let sum = 0;
    for (const [t, n] of counts[i]!) sum += (wanted.get(t)! * rare.get(t)! * n * 2.2) / (n + 1.2 * (0.4 + (0.6 * text.length) / PASSAGE));
    return prose(text) * sum;
  });
  return { scores, counts, rare };
}

export interface PdfExcerpt {
  /** Marked with [page 3] where a page begins. */
  text: string;
  /** Not everything in the file is in it. */
  cut: boolean;
}

/**
 * The text of a PDF in at most `cap` characters. When it does not fit, its opening comes first, which says what the
 * file is, and then the parts that have the most to do with `about`, in the order of the file.
 */
export function pdfExcerpt(pdf: PdfText, cap: number, about = ""): PdfExcerpt {
  const all = passages(pdf.pages);
  const mark = (page: number) => `[page ${page}]\n`;
  const write = (chosen: number[]): string => {
    let text = "";
    let page = 0;
    let last = -1;
    for (const i of chosen) {
      const p = all[i]!;
      if (last >= 0) text += i === last + 1 ? "\n" : "\n…\n";
      if (p.page !== page) text += mark(p.page);
      text += p.text;
      page = p.page;
      last = i;
    }
    return text;
  };
  const cost = (i: number) => all[i]!.text.length + 14;
  const size = all.reduce((n, _p, i) => n + cost(i), 0);
  if (size <= cap) return { text: write(all.map((_p, i) => i)), cut: pdf.total > pdf.pages.length };

  const chosen = new Set<number>();
  let room = cap;
  const take = (i: number) => {
    if (chosen.has(i) || cost(i) > room) return false;
    chosen.add(i);
    room -= cost(i);
    return true;
  };
  const wanted = [...new Set(searchTerms(about))].slice(0, 60);
  const opening = wanted.length ? Math.max(cap * 0.2, Math.min(cap, 900)) : cap;
  for (let i = 0; i < all.length && cap - room + cost(i) <= opening; i++) take(i);
  if (wanted.length) {
    const own = passageScores(
      all.map((p) => p.text),
      new Map(wanted.map((w) => [w, 1])),
    ).scores;
    // What stands beside a good part on the same page often holds the answer: the heading has the words, the line under it the number.
    const beside = (i: number, j: number) => (all[j]?.page === all[i]!.page ? own[j]! : 0);
    const scored = own
      .map((score, i) => ({ i, score: score + 0.4 * (beside(i, i - 1) + beside(i, i + 1)) }))
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score || a.i - b.i);
    for (const s of scored) if (room < 200) break; else take(s.i);
  }
  // Nothing in it matches, or there is room left: it goes on from the beginning.
  for (let i = 0; i < all.length && room > 200; i++) if (!take(i) && !chosen.has(i)) break;
  if (!chosen.size && all.length) return { text: (mark(all[0]!.page) + all[0]!.text).slice(0, cap), cut: true };
  return { text: write([...chosen].sort((a, b) => a - b)), cut: true };
}
