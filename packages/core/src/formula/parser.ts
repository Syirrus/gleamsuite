import { colToName, nameToCol, MAX_COLS, MAX_ROWS } from "./refs";
import { errorFromCode, isFormula, type CellError } from "./values";

export type BinaryOp = "+" | "-" | "*" | "/" | "^" | "&" | "=" | "<>" | "<" | ">" | "<=" | ">=";

export type Node =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "bool"; v: boolean }
  | { t: "err"; v: CellError }
  | { t: "empty" }
  // `sheet` is the tab name as written ("Sales!A1"); `si` is filled in by the engine once the name is resolved.
  | { t: "ref"; row: number; col: number; sheet?: string; si?: number }
  | { t: "range"; r1: number; c1: number; r2: number; c2: number; sheet?: string; si?: number }
  | { t: "unary"; op: "-" | "+"; arg: Node }
  | { t: "pct"; arg: Node }
  | { t: "binary"; op: BinaryOp; l: Node; r: Node }
  | { t: "call"; name: string; args: Node[] };

interface RefParts {
  row: number;
  col: number;
  absRow: boolean;
  absCol: boolean;
}

/** `pos` is where the cell part starts; a tab name in front of it ("Sales!") starts at `sheetPos`. */
type Token = { pos: number; end: number; sheet?: string; sheetPos?: number } & (
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "err"; v: CellError }
  | ({ t: "ref" } & RefParts)
  | { t: "cols"; c1: number; abs1: boolean; c2: number; abs2: boolean }
  | { t: "id"; v: string }
  | { t: "op"; v: string }
);

export class FormulaSyntaxError extends Error {}

const RE_NUM = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const RE_REF = /(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?![A-Za-z0-9_(])/y;
const RE_COLS = /(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![A-Za-z0-9_($])/y;
const RE_ID = /[A-Za-z_][A-Za-z0-9_.]*/y;
const RE_ERR = /#(?:DIV\/0!|NAME\?|VALUE!|REF!|N\/A|CYCLE!|ERROR!|NUM!)/iy;
const RE_SHEET = /(?:'((?:[^']|'')+)'|([A-Za-z_][A-Za-z0-9_.]*))!/y;
const RE_OP = /<=|>=|<>|[-+*/^&=<>%(),:]/y;

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  const match = (re: RegExp) => {
    re.lastIndex = i;
    return re.exec(src);
  };
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i++;
      continue;
    }
    const pos = i;
    let m: RegExpExecArray | null;
    if (ch === '"') {
      let j = i + 1;
      let s = "";
      for (;;) {
        if (j >= src.length) throw new FormulaSyntaxError("Unterminated string");
        if (src[j] === '"') {
          if (src[j + 1] === '"') {
            s += '"';
            j += 2;
            continue;
          }
          break;
        }
        s += src[j];
        j++;
      }
      i = j + 1;
      out.push({ t: "str", v: s, pos, end: i });
    } else if ((m = match(RE_SHEET))) {
      const sheet = m[1] !== undefined ? m[1].replace(/''/g, "'") : m[2]!;
      i += m[0].length;
      const at = i;
      let r: RegExpExecArray | null;
      if ((r = match(RE_COLS))) {
        i += r[0].length;
        out.push({ t: "cols", abs1: r[1] === "$", c1: nameToCol(r[2]!), abs2: r[3] === "$", c2: nameToCol(r[4]!), pos: at, end: i, sheet, sheetPos: pos });
      } else if ((r = match(RE_REF))) {
        i += r[0].length;
        out.push({ t: "ref", absCol: r[1] === "$", col: nameToCol(r[2]!), absRow: r[3] === "$", row: Number(r[4]) - 1, pos: at, end: i, sheet, sheetPos: pos });
      } else if ((r = match(RE_ERR))) {
        // What is left of "Sales!B2" after B2 was deleted.
        i += r[0].length;
        out.push({ t: "err", v: errorFromCode(r[0])!, pos: at, end: i, sheet, sheetPos: pos });
      } else {
        throw new FormulaSyntaxError("Expected a cell after the sheet name");
      }
    } else if ((m = match(RE_NUM))) {
      i += m[0].length;
      out.push({ t: "num", v: Number(m[0]), pos, end: i });
    } else if ((m = match(RE_ERR))) {
      i += m[0].length;
      out.push({ t: "err", v: errorFromCode(m[0])!, pos, end: i });
    } else if ((m = match(RE_COLS))) {
      i += m[0].length;
      out.push({ t: "cols", abs1: m[1] === "$", c1: nameToCol(m[2]!), abs2: m[3] === "$", c2: nameToCol(m[4]!), pos, end: i });
    } else if ((m = match(RE_REF))) {
      i += m[0].length;
      out.push({ t: "ref", absCol: m[1] === "$", col: nameToCol(m[2]!), absRow: m[3] === "$", row: Number(m[4]) - 1, pos, end: i });
    } else if ((m = match(RE_ID))) {
      i += m[0].length;
      out.push({ t: "id", v: m[0].toUpperCase(), pos, end: i });
    } else if ((m = match(RE_OP))) {
      i += m[0].length;
      out.push({ t: "op", v: m[0], pos, end: i });
    } else {
      throw new FormulaSyntaxError(`Unexpected character ${ch}`);
    }
  }
  return out;
}

const COMPARE = new Set(["=", "<>", "<", ">", "<=", ">="]);

class Parser {
  private i = 0;
  constructor(private readonly tokens: Token[]) {}

  parse(): Node {
    const node = this.comparison();
    if (this.i < this.tokens.length) throw new FormulaSyntaxError("Unexpected token");
    return node;
  }

  private peekOp(): string | null {
    const tk = this.tokens[this.i];
    return tk && tk.t === "op" ? tk.v : null;
  }

  private eat(op: string): boolean {
    if (this.peekOp() === op) {
      this.i++;
      return true;
    }
    return false;
  }

  private binary(next: () => Node, accepts: (op: string) => boolean): Node {
    let left = next();
    for (;;) {
      const op = this.peekOp();
      if (op === null || !accepts(op)) return left;
      this.i++;
      left = { t: "binary", op: op as BinaryOp, l: left, r: next() };
    }
  }

  private comparison = (): Node => this.binary(this.concat, (op) => COMPARE.has(op));
  private concat = (): Node => this.binary(this.additive, (op) => op === "&");
  private additive = (): Node => this.binary(this.term, (op) => op === "+" || op === "-");
  private term = (): Node => this.binary(this.power, (op) => op === "*" || op === "/");
  private power = (): Node => this.binary(this.unary, (op) => op === "^");

  private unary = (): Node => {
    const op = this.peekOp();
    if (op === "-" || op === "+") {
      this.i++;
      return { t: "unary", op, arg: this.unary() };
    }
    let node = this.primary();
    while (this.eat("%")) node = { t: "pct", arg: node };
    return node;
  };

  private primary(): Node {
    const tk = this.tokens[this.i];
    if (!tk) throw new FormulaSyntaxError("Unexpected end of formula");
    this.i++;
    switch (tk.t) {
      case "num":
        return { t: "num", v: tk.v };
      case "str":
        return { t: "str", v: tk.v };
      case "err": {
        // "#REF!:B4" is what is left of a range that lost an end: the whole of it is the error.
        const other = this.tokens[this.i + 1];
        if (this.peekOp() === ":" && other && (other.t === "ref" || other.t === "err")) this.i += 2;
        return { t: "err", v: tk.v };
      }
      case "cols":
        return { t: "range", r1: 0, r2: MAX_ROWS - 1, c1: Math.min(tk.c1, tk.c2), c2: Math.max(tk.c1, tk.c2), sheet: tk.sheet };
      case "ref": {
        if (this.peekOp() === ":") {
          const other = this.tokens[this.i + 1];
          if (other?.t === "err") {
            this.i += 2;
            return { t: "err", v: other.v };
          }
          if (!other || other.t !== "ref") throw new FormulaSyntaxError("Invalid range");
          this.i += 2;
          return {
            t: "range",
            r1: Math.min(tk.row, other.row),
            c1: Math.min(tk.col, other.col),
            r2: Math.max(tk.row, other.row),
            c2: Math.max(tk.col, other.col),
            sheet: tk.sheet,
          };
        }
        return { t: "ref", row: tk.row, col: tk.col, sheet: tk.sheet };
      }
      case "id": {
        if (this.eat("(")) {
          const args: Node[] = [];
          if (!this.eat(")")) {
            for (;;) {
              const op = this.peekOp();
              args.push(op === "," || op === ")" ? { t: "empty" } : this.comparison());
              if (this.eat(")")) break;
              if (!this.eat(",")) throw new FormulaSyntaxError("Expected , or )");
            }
          }
          return { t: "call", name: tk.v, args };
        }
        if (tk.v === "TRUE") return { t: "bool", v: true };
        if (tk.v === "FALSE") return { t: "bool", v: false };
        return { t: "call", name: `\u0000${tk.v}`, args: [] };
      }
      default: {
        if (tk.v === "(") {
          const inner = this.comparison();
          if (!this.eat(")")) throw new FormulaSyntaxError("Expected )");
          return inner;
        }
        throw new FormulaSyntaxError(`Unexpected ${tk.v}`);
      }
    }
  }
}

/** Parses the text after the leading "=". Throws FormulaSyntaxError. */
export function parseFormula(src: string): Node {
  const tokens = tokenize(src);
  if (tokens.some((tk) => (tk.t === "ref" && (tk.row < 0 || tk.row >= MAX_ROWS || tk.col >= MAX_COLS)))) {
    return { t: "err", v: errorFromCode("#REF!")! };
  }
  return new Parser(tokens).parse();
}

/**
 * Moves the relative references of a formula by (dRow, dCol), as copy/paste and fill do.
 * Parts anchored with `$` stay put; references pushed off the sheet become #REF!.
 */
export function shiftFormula(raw: string, dRow: number, dCol: number): string {
  if (!isFormula(raw) || (dRow === 0 && dCol === 0)) return raw;
  const src = raw.slice(1);
  let tokens: Token[];
  try {
    tokens = tokenize(src);
  } catch {
    return raw;
  }
  let out = "=";
  let last = 0;
  for (const tk of tokens) {
    if (tk.t !== "ref" && tk.t !== "cols") continue;
    out += src.slice(last, tk.pos);
    last = tk.end;
    if (tk.t === "ref") {
      const row = tk.absRow ? tk.row : tk.row + dRow;
      const col = tk.absCol ? tk.col : tk.col + dCol;
      out +=
        row < 0 || col < 0 || row >= MAX_ROWS || col >= MAX_COLS
          ? "#REF!"
          : `${tk.absCol ? "$" : ""}${colToName(col)}${tk.absRow ? "$" : ""}${row + 1}`;
    } else {
      const c1 = tk.abs1 ? tk.c1 : tk.c1 + dCol;
      const c2 = tk.abs2 ? tk.c2 : tk.c2 + dCol;
      out +=
        c1 < 0 || c2 < 0 || c1 >= MAX_COLS || c2 >= MAX_COLS
          ? "#REF!"
          : `${tk.abs1 ? "$" : ""}${colToName(c1)}:${tk.abs2 ? "$" : ""}${colToName(c2)}`;
    }
  }
  return out + src.slice(last);
}

/**
 * Rewrites the references of a formula after rows or columns were inserted
 * (delta > 0) or deleted (delta < 0) at `index`. Unlike shiftFormula this moves
 * absolute references too. References to deleted cells become #REF!; a range
 * that only loses part of itself shrinks.
 */
export function restructureFormula(raw: string, axis: "row" | "col", index: number, delta: number, applies: SheetTest = OWN_SHEET): string {
  if (!isFormula(raw) || delta === 0) return raw;
  const src = raw.slice(1);
  let tokens: Token[];
  try {
    tokens = tokenize(src);
  } catch {
    return raw;
  }
  const removed = delta < 0 ? -delta : 0;
  const gone = (n: number) => removed > 0 && n >= index && n < index + removed;
  /** New coordinate; `edge` says which way a deleted range endpoint collapses. */
  const map = (n: number, edge: "start" | "end" | null): number | null => {
    if (delta > 0) return n >= index ? n + delta : n;
    if (gone(n)) return edge === "start" ? index : edge === "end" ? index - 1 : null;
    return n >= index + removed ? n - removed : n;
  };
  const coord = (tk: Token & { t: "ref" }) => (axis === "row" ? tk.row : tk.col);
  const refs = refTokens(tokens, src).filter((tk) => applies(tk.sheet));
  let out = "=";
  let last = 0;
  for (let i = 0; i < refs.length; i++) {
    const tk = refs[i]!;
    out += src.slice(last, tk.pos);
    last = tk.end;
    if (tk.t === "cols") {
      if (axis === "row") {
        out += src.slice(tk.pos, tk.end);
        continue;
      }
      const c1 = map(tk.c1, "start")!;
      const c2 = map(tk.c2, "end")!;
      out += c2 < c1 || c1 >= MAX_COLS || c2 >= MAX_COLS ? "#REF!" : `${tk.abs1 ? "$" : ""}${colToName(c1)}:${tk.abs2 ? "$" : ""}${colToName(c2)}`;
      continue;
    }
    if (tk.t !== "ref") continue;
    const next = refs[i + 1];
    const prev = refs[i - 1];
    const startsRange = next?.t === "ref" && src.slice(tk.end, next.pos).trim() === ":";
    const endsRange = prev?.t === "ref" && src.slice(prev.end, tk.pos).trim() === ":";
    if (startsRange && next.t === "ref") {
      const a = map(coord(tk), "start")!;
      const b = map(coord(next), "end")!;
      if (b < a) {
        // The whole range was deleted.
        out += "#REF!";
        last = next.end;
        i++;
        continue;
      }
    }
    const n = map(coord(tk), startsRange ? "start" : endsRange ? "end" : null);
    const row = axis === "row" ? n : tk.row;
    const col = axis === "col" ? n : tk.col;
    out +=
      row === null || col === null || row >= MAX_ROWS || col >= MAX_COLS
        ? "#REF!"
        : `${tk.absCol ? "$" : ""}${colToName(col)}${tk.absRow ? "$" : ""}${row + 1}`;
  }
  return out + src.slice(last);
}

/** Says whether a reference is to the tab being changed, given the tab name written in front of it (if any). */
export type SheetTest = (sheet: string | undefined) => boolean;
const OWN_SHEET: SheetTest = (sheet) => sheet === undefined;

/** The cell references of a formula in order; the second half of "Sales!A1:B2" is given the tab of the first. */
function refTokens(tokens: Token[], src: string): Token[] {
  const refs = tokens.filter((tk) => tk.t === "ref" || tk.t === "cols");
  for (let i = 1; i < refs.length; i++) {
    const prev = refs[i - 1]!;
    const tk = refs[i]!;
    if (tk.t === "ref" && prev.t === "ref" && tk.sheet === undefined && src.slice(prev.end, tk.pos).trim() === ":") tk.sheet = prev.sheet;
  }
  return refs;
}

/** A tab name as it is written in a formula: quoted unless it is a plain word. */
export function quoteSheetName(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
}

const sameSheet = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Rewrites "Old!A1" to "New!A1" throughout a formula after a tab was renamed. */
export function renameSheetInFormula(raw: string, oldName: string, newName: string): string {
  if (!isFormula(raw)) return raw;
  const src = raw.slice(1);
  let tokens: Token[];
  try {
    tokens = tokenize(src);
  } catch {
    return raw;
  }
  let out = "=";
  let last = 0;
  for (const tk of tokens) {
    if (tk.sheet === undefined || tk.sheetPos === undefined || !sameSheet(tk.sheet, oldName)) continue;
    out += src.slice(last, tk.sheetPos) + quoteSheetName(newName) + "!";
    last = tk.pos;
  }
  return last === 0 ? raw : out + src.slice(last);
}

/**
 * Rewrites a formula after the cells of `from` were moved by (dRow, dCol), as cut and paste does: a reference to a
 * moved cell follows it, `$` or not, and a range follows only if all of it moved. `to` names the tab the cells
 * landed on when that is a different tab from the one the formula is on. `stay` is for a formula that itself moved
 * to another tab: the name of the tab it left, put in front of its plain references to cells that stayed behind.
 */
export function moveFormulaRefs(
  raw: string,
  from: { r1: number; c1: number; r2: number; c2: number },
  dRow: number,
  dCol: number,
  applies: SheetTest = OWN_SHEET,
  to?: string | null,
  stay?: string,
): string {
  if (!isFormula(raw)) return raw;
  const src = raw.slice(1);
  let tokens: Token[];
  try {
    tokens = tokenize(src);
  } catch {
    return raw;
  }
  const inside = (row: number, col: number) => row >= from.r1 && row <= from.r2 && col >= from.c1 && col <= from.c2;
  const refs = refTokens(tokens, src);
  const text = (tk: Token & { t: "ref" }) => {
    const row = tk.row + dRow;
    const col = tk.col + dCol;
    return row < 0 || col < 0 || row >= MAX_ROWS || col >= MAX_COLS ? "#REF!" : `${tk.absCol ? "$" : ""}${colToName(col)}${tk.absRow ? "$" : ""}${row + 1}`;
  };
  let out = "=";
  let last = 0;
  let changed = false;
  for (let i = 0; i < refs.length; i++) {
    const tk = refs[i]!;
    if (tk.t !== "ref" || !applies(tk.sheet)) continue;
    const next = refs[i + 1];
    const isRange = next?.t === "ref" && src.slice(tk.end, next.pos).trim() === ":";
    if (isRange && next.t === "ref") i++;
    const moved = isRange && next.t === "ref" ? inside(tk.row, tk.col) && inside(next.row, next.col) : inside(tk.row, tk.col);
    if (!moved) {
      if (stay !== undefined && tk.sheet === undefined) {
        out += `${src.slice(last, tk.pos)}${quoteSheetName(stay)}!`;
        last = tk.pos;
        changed = true;
      }
      continue;
    }
    // The tab name in front is replaced when the cells changed tab: to the new name, or to nothing when they
    // landed on the formula's own tab.
    const start = to !== undefined && tk.sheetPos !== undefined ? tk.sheetPos : tk.pos;
    out += src.slice(last, start);
    if (to !== undefined && to !== null) out += `${quoteSheetName(to)}!`;
    out += text(tk);
    last = tk.end;
    if (isRange && next?.t === "ref") {
      out += src.slice(tk.end, next.pos) + text(next);
      last = next.end;
    }
    changed = true;
  }
  return changed ? out + src.slice(last) : raw;
}

/** Whether a formula's text holds a reference that was deleted. */
export const hasBrokenRef = (raw: string) => isFormula(raw) && /#REF!/i.test(raw);
