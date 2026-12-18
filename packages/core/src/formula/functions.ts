import {
  ERR, compareValues, isError, numberToText, parseNumeric, toBool, toNumber, toText,
  type CellError, type Scalar,
} from "./values";

/** A function argument: a single value or a rectangular block of cells (rows of columns). */
export type Arg = Scalar | Scalar[][];
export type FormulaFunction = (args: Arg[]) => Scalar;

const isMatrix = (a: Arg): a is Scalar[][] => Array.isArray(a);

function scalar(a: Arg): Scalar {
  if (!isMatrix(a)) return a;
  if (a.length === 1 && a[0]!.length === 1) return a[0]![0]!;
  return ERR.VALUE;
}

const matrix = (a: Arg): Scalar[][] => (isMatrix(a) ? a : [[a]]);

const finite = (n: number): Scalar => (Number.isFinite(n) ? n : ERR.NUM);

function eachValue(args: Arg[], visit: (v: Scalar, fromRange: boolean) => CellError | void): CellError | null {
  for (const a of args) {
    if (isMatrix(a)) {
      for (const row of a) {
        for (const v of row) {
          const e = visit(v, true);
          if (e) return e;
        }
      }
    } else {
      const e = visit(a, false);
      if (e) return e;
    }
  }
  return null;
}

/** Numbers of an aggregate call: text and booleans inside ranges are skipped, direct arguments are coerced. */
function numbers(args: Arg[]): number[] | CellError {
  const out: number[] = [];
  const e = eachValue(args, (v, fromRange) => {
    if (isError(v)) return v;
    if (typeof v === "number") out.push(v);
    else if (!fromRange && v !== null) {
      const n = toNumber(v);
      if (isError(n)) return n;
      out.push(n);
    }
  });
  return e ?? out;
}

function aggregate(f: (ns: number[]) => Scalar): FormulaFunction {
  return (args) => {
    const ns = numbers(args);
    return isError(ns) ? ns : f(ns);
  };
}

function numeric(min: number, max: number, f: (...n: number[]) => Scalar): FormulaFunction {
  return (args) => {
    if (args.length < min || args.length > max) return ERR.NA;
    const ns: number[] = [];
    for (const a of args) {
      const n = toNumber(scalar(a));
      if (isError(n)) return n;
      ns.push(n);
    }
    const out = f(...ns);
    return typeof out === "number" ? finite(out) : out;
  };
}

function textual(min: number, max: number, f: (s: string, ...n: number[]) => Scalar): FormulaFunction {
  return (args) => {
    if (args.length < min || args.length > max) return ERR.NA;
    const s = toText(scalar(args[0]!));
    if (isError(s)) return s;
    const ns: number[] = [];
    for (const a of args.slice(1)) {
      const n = toNumber(scalar(a));
      if (isError(n)) return n;
      ns.push(n);
    }
    return f(s, ...ns);
  };
}

function roundTo(x: number, digits: number, mode: "half" | "up" | "down"): number {
  const d = Math.trunc(digits);
  const f = 10 ** Math.abs(d);
  const abs = Math.abs(x);
  let scaled = d >= 0 ? abs * f : abs / f;
  // Undo binary noise such as 1.005 * 100 = 100.49999999999999 before deciding the direction.
  const snapped = Math.round(scaled * 2) / 2;
  if (Math.abs(scaled - snapped) < 1e-9 * Math.max(1, scaled)) scaled = snapped;
  const r = mode === "half" ? Math.floor(scaled + 0.5) : mode === "up" ? Math.ceil(scaled) : Math.floor(scaled);
  return Math.sign(x) * (d >= 0 ? r / f : r * f);
}

function wildcard(pattern: string): RegExp {
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === "~" && i + 1 < pattern.length) re += pattern[++i]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    else if (ch === "*") re += "[\\s\\S]*";
    else if (ch === "?") re += "[\\s\\S]";
    else re += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`, "i");
}

/** Builds the test for SUMIF-style criteria: ">10", "<>x", "app*", 5, TRUE. */
export function criterion(c: Scalar): (v: Scalar) => boolean {
  if (isError(c)) return () => false;
  if (c === null) return (v) => v === null || v === "";
  if (typeof c !== "string") return (v) => v === c;
  const m = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(c)!;
  const op = m[1] ?? "=";
  const operand = m[2]!;
  const n = parseNumeric(operand);
  const upper = operand.trim().toUpperCase();
  if (n !== null) {
    switch (op) {
      case "=": return (v) => v === n;
      case "<>": return (v) => v !== n;
      case "<": return (v) => typeof v === "number" && v < n;
      case ">": return (v) => typeof v === "number" && v > n;
      case "<=": return (v) => typeof v === "number" && v <= n;
      default: return (v) => typeof v === "number" && v >= n;
    }
  }
  if (upper === "TRUE" || upper === "FALSE") {
    const b = upper === "TRUE";
    return op === "<>" ? (v) => v !== b : (v) => v === b;
  }
  if (op === "=" || op === "<>") {
    if (operand === "") return op === "=" ? (v) => v === null || v === "" : (v) => v !== null && v !== "";
    const re = wildcard(operand);
    const hit = (v: Scalar) => typeof v === "string" && re.test(v);
    return op === "=" ? hit : (v) => !hit(v);
  }
  const low = operand.toLowerCase();
  return (v) => {
    if (typeof v !== "string") return false;
    const s = v.toLowerCase();
    return op === "<" ? s < low : op === ">" ? s > low : op === "<=" ? s <= low : s >= low;
  };
}

function conditional(kind: "sum" | "count" | "average"): FormulaFunction {
  return (args) => {
    const max = kind === "count" ? 2 : 3;
    if (args.length < 2 || args.length > max) return ERR.NA;
    const range = matrix(args[0]!);
    const crit = scalar(args[1]!);
    if (isError(crit)) return crit;
    const test = criterion(crit);
    const values = args.length === 3 ? matrix(args[2]!) : range;
    let sum = 0;
    let count = 0;
    for (let r = 0; r < range.length; r++) {
      const row = range[r]!;
      for (let c = 0; c < row.length; c++) {
        if (!test(row[c]!)) continue;
        if (kind === "count") {
          count++;
          continue;
        }
        const v = values[r]?.[c] ?? null;
        if (isError(v)) return v;
        if (typeof v === "number") {
          sum += v;
          count++;
        }
      }
    }
    if (kind === "count") return count;
    if (kind === "sum") return sum;
    return count === 0 ? ERR.DIV0 : sum / count;
  };
}

const sameType = (a: Scalar, b: Scalar) => typeof a === typeof b && a !== null && b !== null;

function looseEqual(a: Scalar, b: Scalar): boolean {
  if (isError(a) || isError(b)) return false;
  return sameType(a, b) && compareValues(a, b) === 0;
}

/** Position (0-based) of `key` in `list`; mode 0 exact, 1 largest value <= key, -1 smallest value >= key. */
function findIndex(key: Scalar, list: Scalar[], mode: number): number {
  if (isError(key)) return -1;
  if (mode === 0) {
    const pattern = typeof key === "string" && /[*?]/.test(key) ? wildcard(key) : null;
    for (let i = 0; i < list.length; i++) {
      const v = list[i]!;
      if (pattern ? typeof v === "string" && pattern.test(v) : looseEqual(v, key)) return i;
    }
    return -1;
  }
  let best = -1;
  for (let i = 0; i < list.length; i++) {
    const v = list[i]!;
    if (isError(v) || !sameType(v, key)) continue;
    const c = compareValues(v, key);
    if (c === 0) return i;
    if (mode > 0 ? c < 0 : c > 0) best = i;
    else break;
  }
  return best;
}

function lookupMode(arg: Arg | undefined): number | CellError {
  if (arg === undefined || arg === null) return 1;
  const b = toBool(scalar(arg));
  return isError(b) ? b : b ? 1 : 0;
}

function lookup(vertical: boolean): FormulaFunction {
  return (args) => {
    if (args.length < 3 || args.length > 4) return ERR.NA;
    const key = scalar(args[0]!);
    if (isError(key)) return key;
    const table = matrix(args[1]!);
    const index = toNumber(scalar(args[2]!));
    if (isError(index)) return index;
    const mode = lookupMode(args[3]);
    if (isError(mode)) return mode;
    const n = Math.trunc(index);
    const size = vertical ? table[0]!.length : table.length;
    if (n < 1) return ERR.VALUE;
    if (n > size) return ERR.REF;
    const keys = vertical ? table.map((row) => row[0]!) : table[0]!;
    const at = findIndex(key, keys, mode);
    if (at < 0) return ERR.NA;
    return vertical ? table[at]![n - 1]! : table[n - 1]![at]!;
  };
}

const pad = (n: number) => String(n).padStart(2, "0");
const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const variance = (ns: number[]): number => {
  const mean = ns.reduce((a, b) => a + b, 0) / ns.length;
  return ns.reduce((a, b) => a + (b - mean) ** 2, 0) / (ns.length - 1);
};

export const FUNCTIONS: Record<string, FormulaFunction> = {
  SUM: aggregate((ns) => ns.reduce((a, b) => a + b, 0)),
  AVERAGE: aggregate((ns) => (ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : ERR.DIV0)),
  MIN: aggregate((ns) => ns.reduce((a, b) => (b < a ? b : a), ns.length ? Infinity : 0)),
  MAX: aggregate((ns) => ns.reduce((a, b) => (b > a ? b : a), ns.length ? -Infinity : 0)),
  PRODUCT: aggregate((ns) => (ns.length ? finite(ns.reduce((a, b) => a * b, 1)) : 0)),
  MEDIAN: aggregate((ns) => {
    if (!ns.length) return ERR.NUM;
    const s = [...ns].sort((a, b) => a - b);
    const mid = s.length >> 1;
    return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
  }),
  STDEV: aggregate((ns) => (ns.length < 2 ? ERR.DIV0 : Math.sqrt(variance(ns)))),
  COUNT: (args) => {
    let n = 0;
    eachValue(args, (v, fromRange) => {
      if (typeof v === "number" || (!fromRange && typeof v === "string" && parseNumeric(v) !== null)) n++;
    });
    return n;
  },
  COUNTA: (args) => {
    let n = 0;
    eachValue(args, (v) => {
      if (v !== null) n++;
    });
    return n;
  },
  COUNTBLANK: (args) => {
    let n = 0;
    eachValue(args, (v) => {
      if (v === null || v === "") n++;
    });
    return n;
  },

  IF: (args) => {
    if (args.length < 2 || args.length > 3) return ERR.NA;
    const cond = toBool(scalar(args[0]!));
    if (isError(cond)) return cond;
    if (cond) return scalar(args[1]!);
    return args.length === 3 ? scalar(args[2]!) : false;
  },
  IFERROR: (args) => {
    if (args.length < 1 || args.length > 2) return ERR.NA;
    const v = scalar(args[0]!);
    if (!isError(v)) return v;
    return args.length === 2 ? scalar(args[1]!) : null;
  },
  AND: (args) => {
    let out = true;
    let seen = false;
    const e = eachValue(args, (v, fromRange) => {
      if (isError(v)) return v;
      if (v === null || (fromRange && typeof v === "string")) return;
      const b = toBool(v);
      if (isError(b)) return b;
      seen = true;
      if (!b) out = false;
    });
    return e ?? (seen ? out : ERR.VALUE);
  },
  OR: (args) => {
    let out = false;
    let seen = false;
    const e = eachValue(args, (v, fromRange) => {
      if (isError(v)) return v;
      if (v === null || (fromRange && typeof v === "string")) return;
      const b = toBool(v);
      if (isError(b)) return b;
      seen = true;
      if (b) out = true;
    });
    return e ?? (seen ? out : ERR.VALUE);
  },
  NOT: (args) => {
    if (args.length !== 1) return ERR.NA;
    const b = toBool(scalar(args[0]!));
    return isError(b) ? b : !b;
  },
  ISBLANK: (args) => (args.length === 1 ? scalar(args[0]!) === null : ERR.NA),
  ISNUMBER: (args) => (args.length === 1 ? typeof scalar(args[0]!) === "number" : ERR.NA),
  ISTEXT: (args) => (args.length === 1 ? typeof scalar(args[0]!) === "string" : ERR.NA),
  ISERROR: (args) => (args.length === 1 ? isError(scalar(args[0]!)) : ERR.NA),

  VLOOKUP: lookup(true),
  HLOOKUP: lookup(false),
  MATCH: (args) => {
    if (args.length < 2 || args.length > 3) return ERR.NA;
    const key = scalar(args[0]!);
    if (isError(key)) return key;
    const m = matrix(args[1]!);
    if (m.length > 1 && m[0]!.length > 1) return ERR.NA;
    const list = m.length > 1 ? m.map((row) => row[0]!) : m[0]!;
    let mode = 1;
    if (args.length === 3) {
      const n = toNumber(scalar(args[2]!));
      if (isError(n)) return n;
      mode = Math.sign(n);
    }
    const at = findIndex(key, list, mode);
    return at < 0 ? ERR.NA : at + 1;
  },
  INDEX: (args) => {
    if (args.length < 2 || args.length > 3) return ERR.NA;
    const m = matrix(args[0]!);
    const a = toNumber(scalar(args[1]!));
    if (isError(a)) return a;
    let row = Math.trunc(a);
    let col = 1;
    if (args.length === 3) {
      const b = toNumber(scalar(args[2]!));
      if (isError(b)) return b;
      col = Math.trunc(b);
    } else if (m.length === 1) {
      col = row;
      row = 1;
    }
    if (row === 0 && m.length === 1) row = 1;
    if (col === 0 && m[0]!.length === 1) col = 1;
    if (row < 1 || col < 1) return ERR.VALUE;
    if (row > m.length || col > m[0]!.length) return ERR.REF;
    return m[row - 1]![col - 1]!;
  },

  SUMIF: conditional("sum"),
  COUNTIF: conditional("count"),
  AVERAGEIF: conditional("average"),

  ROUND: numeric(1, 2, (x, d = 0) => roundTo(x, d, "half")),
  ROUNDUP: numeric(1, 2, (x, d = 0) => roundTo(x, d, "up")),
  ROUNDDOWN: numeric(1, 2, (x, d = 0) => roundTo(x, d, "down")),
  ABS: numeric(1, 1, (x) => Math.abs(x)),
  SQRT: numeric(1, 1, (x) => (x < 0 ? ERR.NUM : Math.sqrt(x))),
  POWER: numeric(2, 2, (x, y) => x ** y),
  MOD: numeric(2, 2, (x, y) => (y === 0 ? ERR.DIV0 : x - y * Math.floor(x / y))),
  INT: numeric(1, 1, (x) => Math.floor(x)),
  FLOOR: numeric(1, 2, (x, step = 1) => (step === 0 ? ERR.DIV0 : Math.floor(x / step) * step)),
  CEILING: numeric(1, 2, (x, step = 1) => (step === 0 ? 0 : Math.ceil(x / step) * step)),
  EXP: numeric(1, 1, (x) => Math.exp(x)),
  LN: numeric(1, 1, (x) => (x <= 0 ? ERR.NUM : Math.log(x))),
  PI: numeric(0, 0, () => Math.PI),

  CONCAT: concat,
  CONCATENATE: concat,
  LEN: textual(1, 1, (s) => s.length),
  UPPER: textual(1, 1, (s) => s.toUpperCase()),
  LOWER: textual(1, 1, (s) => s.toLowerCase()),
  TRIM: textual(1, 1, (s) => s.replace(/ +/g, " ").replace(/^ | $/g, "")),
  LEFT: textual(1, 2, (s, n = 1) => (n < 0 ? ERR.VALUE : s.slice(0, Math.trunc(n)))),
  RIGHT: textual(1, 2, (s, n = 1) => (n < 0 ? ERR.VALUE : n < 1 ? "" : s.slice(-Math.trunc(n)))),
  MID: textual(3, 3, (s, start, len) => {
    if (start < 1 || len < 0) return ERR.VALUE;
    const from = Math.trunc(start) - 1;
    return s.slice(from, from + Math.trunc(len));
  }),

  TODAY: (args) => (args.length ? ERR.NA : isoDate(new Date())),
  NOW: (args) => {
    if (args.length) return ERR.NA;
    const d = new Date();
    return `${isoDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  },
};

function concat(args: Arg[]): Scalar {
  let out = "";
  const e = eachValue(args, (v) => {
    if (isError(v)) return v;
    out += typeof v === "number" ? numberToText(v) : (toText(v) as string);
  });
  return e ?? out;
}

export const FUNCTION_NAMES = Object.keys(FUNCTIONS);
