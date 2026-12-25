import {
  ERR, compareValues, dateParts, dateSerial, isError, numberToText, parseDate, parseNumeric, toBool, toNumber, toText,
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
  const n = parseNumeric(operand) ?? parseDate(operand);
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

/** SUMIFS and its relatives: every (range, criterion) pair must hold for a cell to count. */
function conditionalMany(kind: "sum" | "count" | "average" | "max" | "min"): FormulaFunction {
  return (args) => {
    const pairs = kind === "count" ? args : args.slice(1);
    if (pairs.length < 2 || pairs.length % 2) return ERR.NA;
    const values = kind === "count" ? null : matrix(args[0]!);
    const tests: { range: Scalar[][]; test: (v: Scalar) => boolean }[] = [];
    for (let i = 0; i < pairs.length; i += 2) {
      const crit = scalar(pairs[i + 1]!);
      if (isError(crit)) return crit;
      tests.push({ range: matrix(pairs[i]!), test: criterion(crit) });
    }
    const shape = values ?? tests[0]!.range;
    let sum = 0;
    let count = 0;
    let best: number | null = null;
    for (let r = 0; r < shape.length; r++) {
      for (let c = 0; c < shape[r]!.length; c++) {
        if (!tests.every((t) => t.test(t.range[r]?.[c] ?? null))) continue;
        if (!values) {
          count++;
          continue;
        }
        const v = values[r]![c]!;
        if (isError(v)) return v;
        if (typeof v !== "number") continue;
        sum += v;
        count++;
        if (best === null || (kind === "max" ? v > best : v < best)) best = v;
      }
    }
    if (kind === "count") return count;
    if (kind === "sum") return sum;
    if (kind === "average") return count === 0 ? ERR.DIV0 : sum / count;
    return best ?? 0;
  };
}

const flat = (a: Arg): Scalar[] => matrix(a).flat();

/** The nth largest or smallest number of a range. */
function nth(largest: boolean): FormulaFunction {
  return (args) => {
    if (args.length !== 2) return ERR.NA;
    const ns = numbers([args[0]!]);
    if (isError(ns)) return ns;
    const k = toNumber(scalar(args[1]!));
    if (isError(k)) return k;
    const at = Math.trunc(k);
    if (at < 1 || at > ns.length) return ERR.NUM;
    ns.sort((a, b) => (largest ? b - a : a - b));
    return ns[at - 1]!;
  };
}

/** A function of one date and optional numbers. Text that reads as a date counts as one. */
function dated(min: number, max: number, f: (serial: number, ...n: number[]) => Scalar): FormulaFunction {
  return numeric(min, max, (serial, ...rest) => (serial < 0 ? ERR.NUM : f(serial, ...rest)));
}

const addMonths = (serial: number, months: number, endOfMonth: boolean): number => {
  const p = dateParts(serial);
  const first = dateSerial(p.year, p.month + Math.trunc(months), 1);
  const last = dateParts(dateSerial(p.year, p.month + Math.trunc(months) + 1, 0)).day;
  return endOfMonth ? first + last - 1 : first + Math.min(p.day, last) - 1;
};

const isWeekend = (serial: number) => {
  const day = dateParts(serial).weekday;
  return day === 0 || day === 6;
};

function holidays(arg: Arg | undefined): Set<number> | CellError {
  const out = new Set<number>();
  if (arg === undefined) return out;
  for (const v of flat(arg)) {
    if (isError(v)) return v;
    if (v === null) continue;
    const n = toNumber(v);
    if (isError(n)) return n;
    out.add(Math.floor(n));
  }
  return out;
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** TEXT(): the common number patterns ("0.00", "#,##0", "0%", "$#,##0.00") and date patterns ("yyyy-mm-dd", "mmm d, yyyy", "hh:mm"). */
function formatPattern(n: number, pattern: string): string {
  if (/[ymdhs]/i.test(pattern) && !/[0#]/.test(pattern)) {
    const p = dateParts(n);
    const two = (v: number) => String(v).padStart(2, "0");
    // "mm" is minutes right after hours or before seconds, months otherwise.
    return pattern.replace(/yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s|am\/pm/gi, (code, at: number) => {
      const c = code.toLowerCase();
      const minutes = (c === "mm" || c === "m") && (/h+[^a-z]*$/i.test(pattern.slice(0, at)) || /^[^a-z]*s/i.test(pattern.slice(at + code.length)));
      switch (c) {
        case "yyyy": return String(p.year);
        case "yy": return two(p.year % 100);
        case "mmmm": return MONTH_NAMES[p.month - 1]!;
        case "mmm": return MONTH_NAMES[p.month - 1]!.slice(0, 3);
        case "mm": return two(minutes ? p.minute : p.month);
        case "m": return String(minutes ? p.minute : p.month);
        case "dddd": return DAY_NAMES[p.weekday]!;
        case "ddd": return DAY_NAMES[p.weekday]!.slice(0, 3);
        case "dd": return two(p.day);
        case "d": return String(p.day);
        case "hh": return two(/am\/pm/i.test(pattern) ? p.hour % 12 || 12 : p.hour);
        case "h": return String(/am\/pm/i.test(pattern) ? p.hour % 12 || 12 : p.hour);
        case "ss": return two(p.second);
        case "s": return String(p.second);
        default: return p.hour < 12 ? "AM" : "PM";
      }
    });
  }
  const m = /^([^0#]*)([0#,]*)(?:\.(0+))?(%?)(.*)$/.exec(pattern);
  if (!m) return numberToText(n);
  const digits = m[3]?.length ?? 0;
  const value = m[4] ? n * 100 : n;
  const body = Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: m[2]!.includes(",") });
  return `${value < 0 ? "-" : ""}${m[1]}${body}${m[4]}${m[5]}`;
}

const asText = (a: Arg): string | CellError => toText(scalar(a));

const variance = (ns: number[]): number => {
  const mean = ns.reduce((a, b) => a + b, 0) / ns.length;
  return ns.reduce((a, b) => a + (b - mean) ** 2, 0) / (ns.length - 1);
};

let zone = "";

/** Works something out with today and now as they are in a time zone. Without one, they are those of this machine. */
export function inZone<T>(name: string, work: () => T): T {
  const before = zone;
  zone = name;
  try {
    return work();
  } finally {
    zone = before;
  }
}

/** Year, month, day, hour and minute. */
function clock(): [number, number, number, number, number] {
  const d = new Date();
  if (zone) {
    try {
      const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(d);
      const part = (type: string) => Number(parts.find((p) => p.type === type)!.value);
      return [part("year"), part("month"), part("day"), part("hour"), part("minute")];
    } catch {
      // Not a time zone that is known here.
    }
  }
  return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()];
}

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

  XLOOKUP: (args) => {
    if (args.length < 3 || args.length > 5) return ERR.NA;
    const key = scalar(args[0]!);
    if (isError(key)) return key;
    const keys = flat(args[1]!);
    const results = flat(args[2]!);
    if (keys.length !== results.length) return ERR.VALUE;
    let mode = 0;
    if (args.length === 5) {
      const n = toNumber(scalar(args[4]!));
      if (isError(n)) return n;
      mode = Math.sign(n);
    }
    let at = findIndex(key, keys, 0);
    if (at < 0 && mode !== 0) {
      // Next smaller (-1) or next larger (1), whatever the order of the list.
      for (let i = 0; i < keys.length; i++) {
        const v = keys[i]!;
        if (isError(v) || !sameType(v, key)) continue;
        const c = compareValues(v, key as Exclude<Scalar, CellError>);
        if (mode < 0 ? c >= 0 : c <= 0) continue;
        if (at < 0 || (mode < 0 ? compareValues(v, keys[at] as Exclude<Scalar, CellError>) > 0 : compareValues(v, keys[at] as Exclude<Scalar, CellError>) < 0)) at = i;
      }
    }
    if (at >= 0) return results[at]!;
    return args.length >= 4 && args[3] !== null ? scalar(args[3]!) : ERR.NA;
  },

  SUMIF: conditional("sum"),
  COUNTIF: conditional("count"),
  AVERAGEIF: conditional("average"),
  SUMIFS: conditionalMany("sum"),
  COUNTIFS: conditionalMany("count"),
  AVERAGEIFS: conditionalMany("average"),
  MAXIFS: conditionalMany("max"),
  MINIFS: conditionalMany("min"),
  SUMPRODUCT: (args) => {
    if (!args.length) return ERR.NA;
    // A broken argument is the error to show, not a complaint about sizes.
    for (const arg of args) if (!isMatrix(arg) && isError(arg)) return arg;
    const ms = args.map(matrix);
    let sum = 0;
    for (let r = 0; r < ms[0]!.length; r++) {
      for (let c = 0; c < ms[0]![r]!.length; c++) {
        let product = 1;
        for (const m of ms) {
          if (m.length !== ms[0]!.length || m[r]!.length !== ms[0]![r]!.length) return ERR.VALUE;
          const v = m[r]![c]!;
          if (isError(v)) return v;
          product *= typeof v === "number" ? v : typeof v === "boolean" ? Number(v) : 0;
        }
        sum += product;
      }
    }
    return sum;
  },
  LARGE: nth(true),
  SMALL: nth(false),
  RANK: (args) => {
    if (args.length < 2 || args.length > 3) return ERR.NA;
    const n = toNumber(scalar(args[0]!));
    if (isError(n)) return n;
    const ns = numbers([args[1]!]);
    if (isError(ns)) return ns;
    const ascending = args.length === 3 ? toBool(scalar(args[2]!)) : false;
    if (isError(ascending)) return ascending;
    if (!ns.includes(n)) return ERR.NA;
    return 1 + ns.filter((v) => (ascending ? v < n : v > n)).length;
  },
  VAR: aggregate((ns) => (ns.length < 2 ? ERR.DIV0 : variance(ns))),
  COUNTUNIQUE: (args) => {
    const seen = new Set<string>();
    eachValue(args, (v) => {
      if (v !== null && !isError(v)) seen.add(`${typeof v}:${typeof v === "string" ? v.toLowerCase() : String(v)}`);
    });
    return seen.size;
  },

  IFS: (args) => {
    if (args.length < 2 || args.length % 2) return ERR.NA;
    for (let i = 0; i < args.length; i += 2) {
      const cond = toBool(scalar(args[i]!));
      if (isError(cond)) return cond;
      if (cond) return scalar(args[i + 1]!);
    }
    return ERR.NA;
  },
  SWITCH: (args) => {
    if (args.length < 3) return ERR.NA;
    const key = scalar(args[0]!);
    if (isError(key)) return key;
    const rest = args.slice(1);
    for (let i = 0; i + 1 < rest.length; i += 2) {
      if (looseEqual(scalar(rest[i]!), key)) return scalar(rest[i + 1]!);
    }
    return rest.length % 2 ? scalar(rest[rest.length - 1]!) : ERR.NA;
  },
  IFNA: (args) => {
    if (args.length !== 2) return ERR.NA;
    const v = scalar(args[0]!);
    return isError(v) && v.error === "#N/A" ? scalar(args[1]!) : v;
  },
  ISNA: (args) => {
    if (args.length !== 1) return ERR.NA;
    const v = scalar(args[0]!);
    return isError(v) && v.error === "#N/A";
  },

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
  TRUNC: numeric(1, 2, (x, d = 0) => roundTo(x, d, "down")),
  SIGN: numeric(1, 1, (x) => Math.sign(x)),
  LOG: numeric(1, 2, (x, base = 10) => (x <= 0 || base <= 0 || base === 1 ? ERR.NUM : Math.log(x) / Math.log(base))),
  LOG10: numeric(1, 1, (x) => (x <= 0 ? ERR.NUM : Math.log10(x))),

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

  PROPER: textual(1, 1, (s) => s.toLowerCase().replace(/(^|[^\p{L}'’])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase())),
  REPT: textual(2, 2, (s, n) => (n < 0 || s.length * n > 32767 ? ERR.VALUE : s.repeat(Math.trunc(n)))),
  EXACT: (args) => {
    if (args.length !== 2) return ERR.NA;
    const a = asText(args[0]!);
    const b = asText(args[1]!);
    return isError(a) ? a : isError(b) ? b : a === b;
  },
  FIND: finder(true),
  SEARCH: finder(false),
  SUBSTITUTE: (args) => {
    if (args.length < 3 || args.length > 4) return ERR.NA;
    const [s, from, to] = [asText(args[0]!), asText(args[1]!), asText(args[2]!)];
    if (isError(s)) return s;
    if (isError(from)) return from;
    if (isError(to)) return to;
    if (from === "") return s;
    if (args.length === 3) return s.split(from).join(to);
    const which = toNumber(scalar(args[3]!));
    if (isError(which)) return which;
    if (which < 1) return ERR.VALUE;
    let at = -1;
    for (let i = 0; i < Math.trunc(which); i++) {
      at = s.indexOf(from, at + 1);
      if (at < 0) return s;
    }
    return s.slice(0, at) + to + s.slice(at + from.length);
  },
  REPLACE: (args) => {
    if (args.length !== 4) return ERR.NA;
    const s = asText(args[0]!);
    const start = toNumber(scalar(args[1]!));
    const len = toNumber(scalar(args[2]!));
    const to = asText(args[3]!);
    if (isError(s)) return s;
    if (isError(start)) return start;
    if (isError(len)) return len;
    if (isError(to)) return to;
    if (start < 1 || len < 0) return ERR.VALUE;
    return s.slice(0, Math.trunc(start) - 1) + to + s.slice(Math.trunc(start) - 1 + Math.trunc(len));
  },
  TEXTJOIN: (args) => {
    if (args.length < 3) return ERR.NA;
    const sep = asText(args[0]!);
    if (isError(sep)) return sep;
    const skip = toBool(scalar(args[1]!));
    if (isError(skip)) return skip;
    const parts: string[] = [];
    const e = eachValue(args.slice(2), (v) => {
      if (isError(v)) return v;
      if (skip && (v === null || v === "")) return;
      parts.push(toText(v) as string);
    });
    return e ?? parts.join(sep);
  },
  VALUE: (args) => {
    if (args.length !== 1) return ERR.NA;
    return toNumber(scalar(args[0]!));
  },
  TEXT: (args) => {
    if (args.length !== 2) return ERR.NA;
    const v = scalar(args[0]!);
    const pattern = asText(args[1]!);
    if (isError(v)) return v;
    if (isError(pattern)) return pattern;
    const n = typeof v === "string" ? parseNumeric(v) ?? parseDate(v) : toNumber(v);
    if (n === null || isError(n)) return typeof v === "string" ? v : ERR.VALUE;
    return formatPattern(n, pattern);
  },

  // Dates are day numbers (see values.ts), so these return numbers that a date format shows as dates.
  TODAY: (args) => {
    if (args.length) return ERR.NA;
    const [y, m, d] = clock();
    return dateSerial(y, m, d);
  },
  NOW: (args) => {
    if (args.length) return ERR.NA;
    return dateSerial(...clock());
  },
  DATE: numeric(3, 3, (y, m, d) => (y < 0 || y > 9999 ? ERR.NUM : dateSerial(Math.trunc(y < 1900 ? y + 1900 : y), Math.trunc(m), Math.trunc(d)))),
  TIME: numeric(3, 3, (h, m, s) => ((h * 3600 + m * 60 + s) % 86400) / 86400),
  DATEVALUE: (args) => {
    if (args.length !== 1) return ERR.NA;
    const v = scalar(args[0]!);
    if (isError(v)) return v;
    if (typeof v === "number") return Math.floor(v);
    const n = typeof v === "string" ? parseDate(v) : null;
    return n === null ? ERR.VALUE : Math.floor(n);
  },
  YEAR: dated(1, 1, (d) => dateParts(d).year),
  MONTH: dated(1, 1, (d) => dateParts(d).month),
  DAY: dated(1, 1, (d) => dateParts(d).day),
  HOUR: dated(1, 1, (d) => dateParts(d).hour),
  MINUTE: dated(1, 1, (d) => dateParts(d).minute),
  SECOND: dated(1, 1, (d) => dateParts(d).second),
  // Type 1 (the default) counts Sunday as 1; type 2 counts Monday as 1; type 3 counts Monday as 0.
  WEEKDAY: dated(1, 2, (d, type = 1) => {
    const day = dateParts(d).weekday;
    return type === 2 ? ((day + 6) % 7) + 1 : type === 3 ? (day + 6) % 7 : day + 1;
  }),
  WEEKNUM: dated(1, 2, (d, type = 1) => {
    const start = dateSerial(dateParts(d).year, 1, 1);
    const offset = (dateParts(start).weekday + (type === 2 ? 6 : 0)) % 7;
    return Math.floor((Math.floor(d) - start + offset) / 7) + 1;
  }),
  EDATE: dated(2, 2, (d, months) => addMonths(d, months, false)),
  EOMONTH: dated(2, 2, (d, months) => addMonths(d, months, true)),
  DAYS: numeric(2, 2, (end, start) => Math.floor(end) - Math.floor(start)),
  DATEDIF: (args) => {
    if (args.length !== 3) return ERR.NA;
    const a = toNumber(scalar(args[0]!));
    const b = toNumber(scalar(args[1]!));
    const unit = asText(args[2]!);
    if (isError(a)) return a;
    if (isError(b)) return b;
    if (isError(unit)) return unit;
    if (b < a) return ERR.NUM;
    const [from, to] = [dateParts(a), dateParts(b)];
    const months = (to.year - from.year) * 12 + to.month - from.month - (to.day < from.day ? 1 : 0);
    switch (unit.toUpperCase()) {
      case "D": return Math.floor(b) - Math.floor(a);
      case "M": return months;
      case "Y": return Math.floor(months / 12);
      case "YM": return months % 12;
      case "MD": return Math.floor(b) - Math.floor(addMonths(a, months, false));
      case "YD": return Math.floor(b) - Math.floor(addMonths(a, Math.floor(months / 12) * 12, false));
      default: return ERR.NUM;
    }
  },
  NETWORKDAYS: (args) => {
    if (args.length < 2 || args.length > 3) return ERR.NA;
    const a = toNumber(scalar(args[0]!));
    const b = toNumber(scalar(args[1]!));
    if (isError(a)) return a;
    if (isError(b)) return b;
    const off = holidays(args[2]);
    if (isError(off)) return off;
    const [from, to] = [Math.floor(Math.min(a, b)), Math.floor(Math.max(a, b))];
    if (to - from > 400_000) return ERR.NUM;
    let n = 0;
    for (let d = from; d <= to; d++) if (!isWeekend(d) && !off.has(d)) n++;
    return a <= b ? n : -n;
  },
  WORKDAY: (args) => {
    if (args.length < 2 || args.length > 3) return ERR.NA;
    const start = toNumber(scalar(args[0]!));
    const count = toNumber(scalar(args[1]!));
    if (isError(start)) return start;
    if (isError(count)) return count;
    const off = holidays(args[2]);
    if (isError(off)) return off;
    let left = Math.trunc(Math.abs(count));
    if (left > 400_000) return ERR.NUM;
    const step = count < 0 ? -1 : 1;
    let d = Math.floor(start);
    while (left > 0) {
      d += step;
      if (!isWeekend(d) && !off.has(d)) left--;
    }
    return d;
  },
};

/** FIND (exact case) and SEARCH (any case, with * and ? wildcards): the position of one text inside another. */
function finder(exact: boolean): FormulaFunction {
  return (args) => {
    if (args.length < 2 || args.length > 3) return ERR.NA;
    const needle = asText(args[0]!);
    const hay = asText(args[1]!);
    if (isError(needle)) return needle;
    if (isError(hay)) return hay;
    let from = 1;
    if (args.length === 3) {
      const n = toNumber(scalar(args[2]!));
      if (isError(n)) return n;
      from = Math.trunc(n);
    }
    if (from < 1 || from > hay.length + 1) return ERR.VALUE;
    let at: number;
    if (exact) at = hay.indexOf(needle, from - 1);
    else {
      const source = wildcard(needle).source.slice(1, -1);
      const hit = new RegExp(source, "i").exec(hay.slice(from - 1));
      at = hit ? hit.index + from - 1 : -1;
    }
    return at < 0 ? ERR.VALUE : at + 1;
  };
}

/** Functions whose result is a date, so a cell with no chosen format shows it as one. */
export const DATE_FUNCTIONS = ["TODAY", "NOW", "DATE", "DATEVALUE", "EDATE", "EOMONTH", "WORKDAY"];

function concat(args: Arg[]): Scalar {
  let out = "";
  const e = eachValue(args, (v) => {
    if (isError(v)) return v;
    out += typeof v === "number" ? numberToText(v) : (toText(v) as string);
  });
  return e ?? out;
}

export const FUNCTION_NAMES = Object.keys(FUNCTIONS);
