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

/** Types a raw, non-formula input: number, boolean or text. A leading apostrophe forces text. */
export function parseLiteral(raw: string): Scalar {
  if (raw === "") return null;
  if (raw.charCodeAt(0) === 39) return raw.slice(1);
  const n = parseNumeric(raw);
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
  if (typeof v === "string") return parseNumeric(v) ?? ERR.VALUE;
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
