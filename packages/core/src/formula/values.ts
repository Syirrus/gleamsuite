export type ErrorCode = "#DIV/0!" | "#NAME?" | "#VALUE!" | "#REF!" | "#N/A" | "#CYCLE!" | "#ERROR!" | "#NUM!";

export interface CellError {
  readonly error: ErrorCode;
}

/** A computed cell value. `null` is an empty cell. */
export type Scalar = number | string | boolean | null | CellError;

const make = (error: ErrorCode): CellError => Object.freeze({ error });

export const ERR = {
  DIV0: make("#DIV/0!"),
  NAME: make("#NAME?"),
  VALUE: make("#VALUE!"),
  REF: make("#REF!"),
  NA: make("#N/A"),
  CYCLE: make("#CYCLE!"),
  ERROR: make("#ERROR!"),
  NUM: make("#NUM!"),
} as const;

const BY_CODE: Record<string, CellError> = Object.fromEntries(Object.values(ERR).map((e) => [e.error, e]));

export const errorFromCode = (code: string): CellError | null => BY_CODE[code.toUpperCase()] ?? null;

export const isError = (v: unknown): v is CellError =>
  typeof v === "object" && v !== null && !Array.isArray(v) && typeof (v as { error?: unknown }).error === "string";

export const isFormula = (raw: string) => raw.length > 1 && raw.charCodeAt(0) === 61;

const NUMERIC = /^[+-]?\$?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d*)?(?:[eE][+-]?\d+)?%?$/;

/** Number for numeric-looking text ("12", "1,234.5", "12%", "$5"), otherwise null. */
export function parseNumeric(text: string): number | null {
  const s = text.trim();
  if (s === "" || !/\d/.test(s) || !NUMERIC.test(s)) return null;
  const percent = s.endsWith("%");
  const n = Number(s.replace(/[,$%]/g, ""));
  if (!Number.isFinite(n)) return null;
  return percent ? n / 100 : n;
}

/*
 * Dates are numbers: whole days since 30 December 1899, as in other spreadsheets, with the time of day as the
 * fraction. That makes "date + 7", comparisons and sorting plain arithmetic. They carry no time zone.
 */
const DAY_MS = 86_400_000;
const EPOCH = Date.UTC(1899, 11, 30);
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export interface DateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 0 is Sunday. */
  weekday: number;
}

/** Day number of a calendar date. Months and days out of range roll over, so month 13 is January of the next year. */
export function dateSerial(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): number {
  const at = new Date(0);
  at.setUTCFullYear(year, month - 1, day);
  at.setUTCHours(hour, minute, second, 0);
  return (at.getTime() - EPOCH) / DAY_MS;
}

export function dateParts(serial: number): DateParts {
  const at = new Date(Math.round(serial * DAY_MS) + EPOCH);
  return {
    year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate(),
    hour: at.getUTCHours(), minute: at.getUTCMinutes(), second: at.getUTCSeconds(), weekday: at.getUTCDay(),
  };
}

const two = (n: number) => String(n).padStart(2, "0");

/** "2026-03-09", or "2026-03-09 14:30" when asked for the time (by default, when there is one). */
export function formatDate(serial: number, time: boolean = Math.abs(serial - Math.round(serial)) > 1e-9): string {
  if (!Number.isFinite(serial) || Math.abs(serial) > 3_000_000) return String(serial);
  const p = dateParts(serial);
  const day = `${String(p.year).padStart(4, "0")}-${two(p.month)}-${two(p.day)}`;
  return time ? `${day} ${two(p.hour)}:${two(p.minute)}` : day;
}

const RE_TIME = "(?:[ T](\\d{1,2}):(\\d{2})(?::(\\d{2}))?)?";
const RE_ISO = new RegExp(`^(\\d{4})-(\\d{1,2})-(\\d{1,2})${RE_TIME}$`);
const RE_US = new RegExp(`^(\\d{1,2})/(\\d{1,2})/(\\d{4})${RE_TIME}$`);
const RE_DMY = /^(\d{1,2}) ([A-Za-z]{3,9})\.? (\d{4})$/;
const RE_MDY = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/;

/**
 * Day number for text that is plainly a date: "2026-03-09", "2026-03-09 14:30", "3/9/2026" (month first),
 * "9 Mar 2026", "March 9, 2026". Anything else, including dates that do not exist, is null.
 */
export function parseDate(text: string): number | null {
  const s = text.trim();
  if (s.length < 8 || s.length > 25) return null;
  let y: number, m: number, d: number;
  let h = 0, min = 0, sec = 0;
  let hit: RegExpExecArray | null;
  if ((hit = RE_ISO.exec(s))) {
    [y, m, d] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
    [h, min, sec] = [Number(hit[4] ?? 0), Number(hit[5] ?? 0), Number(hit[6] ?? 0)];
  } else if ((hit = RE_US.exec(s))) {
    [m, d, y] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
    [h, min, sec] = [Number(hit[4] ?? 0), Number(hit[5] ?? 0), Number(hit[6] ?? 0)];
  } else if ((hit = RE_DMY.exec(s)) || (hit = RE_MDY.exec(s))) {
    const dayFirst = /^\d/.test(s);
    const name = (dayFirst ? hit[2]! : hit[1]!).toLowerCase();
    m = MONTHS.findIndex((mon) => name.startsWith(mon) && "january february march april may june july august september october november december".split(" ").some((full) => full.startsWith(name))) + 1;
    d = Number(dayFirst ? hit[1] : hit[2]);
    y = Number(hit[3]);
  } else return null;
  if (y < 1900 || y > 9999 || m < 1 || m > 12 || d < 1 || h > 23 || min > 59 || sec > 59) return null;
  const serial = dateSerial(y, m, d, h, min, sec);
  const back = dateParts(serial);
  return back.month === m && back.day === d ? serial : null;
}

/** Types a raw, non-formula input: number, date, boolean or text. A leading apostrophe forces text. */
export function parseLiteral(raw: string): Scalar {
  if (raw === "") return null;
  if (raw.charCodeAt(0) === 39) return raw.slice(1);
  const n = parseNumeric(raw) ?? parseDate(raw);
  if (n !== null) return n;
  const upper = raw.trim().toUpperCase();
  if (upper === "TRUE") return true;
  if (upper === "FALSE") return false;
  return raw;
}

export function numberToText(n: number): string {
  return String(Number(n.toPrecision(15)));
}

export function toNumber(v: Scalar): number | CellError {
  if (typeof v === "number") return v;
  if (v === null) return 0;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string") return parseNumeric(v) ?? parseDate(v) ?? ERR.VALUE;
  return v;
}

export function toText(v: Scalar): string | CellError {
  if (typeof v === "string") return v;
  if (v === null) return "";
  if (typeof v === "number") return numberToText(v);
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  return v;
}

export function toBool(v: Scalar): boolean | CellError {
  if (typeof v === "boolean") return v;
  if (v === null) return false;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") {
    const u = v.trim().toUpperCase();
    if (u === "TRUE") return true;
    if (u === "FALSE") return false;
    return ERR.VALUE;
  }
  return v;
}

const rank = (v: number | string | boolean) => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2);

/** Spreadsheet ordering: numbers < text < booleans; text compares case-insensitively. */
export function compareValues(a: Exclude<Scalar, CellError>, b: Exclude<Scalar, CellError>): number {
  let x = a;
  let y = b;
  if (x === null && y === null) return 0;
  if (x === null) x = typeof y === "number" ? 0 : typeof y === "string" ? "" : false;
  if (y === null) y = typeof x === "number" ? 0 : typeof x === "string" ? "" : false;
  if (typeof x === "number" && typeof y === "number") return x < y ? -1 : x > y ? 1 : 0;
  if (typeof x === "string" && typeof y === "string") {
    const p = x.toLowerCase();
    const q = y.toLowerCase();
    return p < q ? -1 : p > q ? 1 : 0;
  }
  if (typeof x === "boolean" && typeof y === "boolean") return Number(x) - Number(y);
  return rank(x) - rank(y);
}

export function sameValue(a: Scalar, b: Scalar): boolean {
  if (a === b) return true;
  if (isError(a) && isError(b)) return a.error === b.error;
  return typeof a === "number" && typeof b === "number" && Number.isNaN(a) && Number.isNaN(b);
}
