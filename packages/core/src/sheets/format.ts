import { contrastRatio, type CellStyle, type ConditionalFormat } from "../index";
import { DATE_FUNCTIONS, formatDateAs, isCurrency, isDateFormat, isError, isFormula, numberToText, parseDate, parseLiteral, parseNumeric, type Scalar } from "../formula";

/** What cells fall back to when they name no currency or date format of their own, and how numbers are written. */
export interface FormatDefaults {
  currency?: string;
  dateFormat?: string;
  /** "comma" writes 1.234,50 and reads a typed 12,50 as a number; "point" writes 1,234.50. Unset follows each reader's browser. */
  numbers?: "comma" | "point";
}

/** What a spreadsheet says about them in its settings. */
export function formatDefaults(settings: { get: (key: string) => unknown }): FormatDefaults {
  const [currency, dateFormat, numbers] = ["currency", "dateFormat", "numbers"].map((k) => settings.get(k));
  return {
    ...(isCurrency(currency) ? { currency } : {}),
    ...(isDateFormat(dateFormat) ? { dateFormat } : {}),
    ...(numbers === "comma" || numbers === "point" ? { numbers } : {}),
  };
}

/** What a cell shows, as far as that is known without working out formulas: "0012" typed as a number shows 12. */
export const shownText = (cell: { v: string; s?: CellStyle }, defaults?: FormatDefaults): string => (isFormula(cell.v) ? cell.v : formatValue(parseLiteral(cell.v), cell.s, cell.v, defaults).text);

/** The language whose number style a spreadsheet asks for; undefined is the reader's own. */
const localeOf = (numbers: FormatDefaults["numbers"]) => (numbers === "comma" ? "de-DE" : numbers === "point" ? "en-US" : undefined);

const cache = new Map<string, Intl.NumberFormat>();
function numberFormat(numbers: FormatDefaults["numbers"], options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${numbers ?? ""}${JSON.stringify(options)}`;
  let hit = cache.get(key);
  if (!hit) cache.set(key, (hit = new Intl.NumberFormat(localeOf(numbers), options)));
  return hit;
}

const SYMBOL_CODE: Record<string, string> = { $: "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "₹": "INR" };
const TYPED_SYMBOL = /^[+-]?([$€£¥₹])/;

/** Dark text for a cell with a light fill and no text colour of its own, which the dark theme's light text would vanish on. */
export const inkOn = (bg: string | undefined): string | undefined =>
  bg && /^#[0-9a-f]{6}$/i.test(bg) && contrastRatio(bg, "#ebe8e1") < 3 ? "#1d1c19" : undefined;

/** The currency of an amount typed with its symbol, such as "€5". */
export const typedCurrency = (raw: string): string | undefined => SYMBOL_CODE[TYPED_SYMBOL.exec(raw.trim())?.[1] ?? ""];

/** A money formatter in the spreadsheet's number style, or the reader's own: €1,234.50 for some, 1.234,50 € for others. */
export function money(code: string | undefined, decimals?: number, numbers?: FormatDefaults["numbers"]): Intl.NumberFormat {
  const fixed = decimals === undefined ? {} : { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  try {
    return numberFormat(numbers, { style: "currency", currency: code ?? "USD", ...fixed });
  } catch {
    return numberFormat(numbers, { style: "currency", currency: "USD", ...fixed });
  }
}

export interface Display {
  text: string;
  align: "left" | "center" | "right";
  error: boolean;
}

/** Plain text of a computed value, without number formatting. */
export function valueText(value: Scalar): string {
  if (value === null) return "";
  if (typeof value === "number") return numberToText(value);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (isError(value)) return value.error;
  return value;
}

function formatNumber(n: number, style: CellStyle | undefined, raw: string | undefined, defaults?: FormatDefaults): string {
  const format = style?.format;
  const decimals = style?.decimals;
  const chosen = style?.currency ?? defaults?.currency;
  const numbers = defaults?.numbers;
  const percent = numberFormat(numbers, { style: "percent", maximumFractionDigits: 2 });
  // A typed "€5" keeps its own currency while the cell has no format.
  const typed = raw && raw.charCodeAt(0) !== 61 && (!format || format === "auto") ? typedCurrency(raw) : undefined;
  if (decimals !== undefined && format !== "text") {
    const d = Math.min(10, Math.max(0, decimals));
    const fixed = { minimumFractionDigits: d, maximumFractionDigits: d };
    const t = raw && raw.charCodeAt(0) !== 61 ? raw.trim() : "";
    if (format === "percent" || (!format || format === "auto") && t.endsWith("%"))
      return numberFormat(numbers, { style: "percent", ...fixed }).format(n);
    if (format === "currency") return money(chosen, d, numbers).format(n);
    if (typed) return money(style?.currency ?? typed, d, numbers).format(n);
    return numberFormat(numbers, { useGrouping: format === "number", ...fixed }).format(n);
  }
  switch (format) {
    case "number":
      return numberFormat(numbers, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
    case "percent":
      return percent.format(n);
    case "currency":
      return money(chosen, undefined, numbers).format(n);
    case "text":
      return numberToText(n);
    default: {
      // Keep the look of what was typed: "12%" stays a percentage, "$5" or "€5" a currency amount.
      if (raw && raw.charCodeAt(0) !== 61 && raw.trim().endsWith("%")) return percent.format(n);
      if (typed) return money(style?.currency ?? typed, undefined, numbers).format(n);
      const abs = Math.abs(n);
      const plain = abs !== 0 && (abs >= 1e15 || abs < 1e-7) ? n.toExponential(6).replace(/\.?0+e/, "e") : String(Number(n.toPrecision(12)));
      return numbers === "comma" ? plain.replace(".", ",") : plain;
    }
  }
}

const DATE_CALL = new RegExp(`^=\\s*(${DATE_FUNCTIONS.join("|")})\\s*\\(`, "i");

/**
 * Whether a cell's number is shown as a date: when the cell was given a date format, or, with no format chosen,
 * when a date was typed or the formula is a date function on its own ("=TODAY()", "=EDATE(A1,1)", "=TODAY()+7").
 */
export function dateKind(style: CellStyle | undefined, raw: string | undefined): "date" | "datetime" | null {
  const format = style?.format;
  if (format === "date" || format === "datetime") return format;
  if ((format && format !== "auto") || !raw) return null;
  if (raw.charCodeAt(0) !== 61) {
    const n = parseDate(raw);
    return n === null ? null : Number.isInteger(n) ? "date" : "datetime";
  }
  const call = DATE_CALL.exec(raw);
  if (!call) return null;
  let depth = 0;
  let end = -1;
  for (let i = call[0].length - 1; i < raw.length && end < 0; i++) {
    if (raw[i] === "(") depth++;
    else if (raw[i] === ")" && --depth === 0) end = i;
  }
  if (end < 0 || !/^\s*([+-]\s*[\d.]+\s*)?$/.test(raw.slice(end + 1))) return null;
  return call[1]!.toUpperCase() === "NOW" ? "datetime" : "date";
}

export function formatValue(value: Scalar, style: CellStyle | undefined, raw?: string, defaults?: FormatDefaults): Display {
  let text: string;
  let align: Display["align"] = "left";
  let error = false;
  if (value === null) text = "";
  else if (typeof value === "number") {
    const kind = dateKind(style, raw);
    text = kind ? formatDateAs(value, style?.dateFormat ?? defaults?.dateFormat, kind === "datetime") : formatNumber(value, style, raw, defaults);
    if (style?.format !== "text") align = "right";
  } else if (typeof value === "boolean") {
    text = value ? "TRUE" : "FALSE";
    align = "center";
  } else if (isError(value)) {
    text = value.error;
    align = "center";
    error = true;
  } else text = value;
  return { text, align: style?.align ?? align, error };
}

const asNumber = (v: Scalar | string | undefined): number | null => {
  if (typeof v === "number") return v;
  if (typeof v === "string") return parseNumeric(v);
  return null;
};

export function matchesRule(rule: ConditionalFormat, value: Scalar): boolean {
  const empty = value === null || value === "";
  switch (rule.op) {
    case "empty":
      return empty;
    case "notEmpty":
      return !empty;
    case "contains":
      return !empty && !!rule.a && valueText(value).toLowerCase().includes(rule.a.toLowerCase());
    case "eq":
    case "neq": {
      const n = asNumber(value);
      const a = asNumber(rule.a);
      const equal =
        n !== null && a !== null ? n === a : valueText(value).toLowerCase() === (rule.a ?? "").trim().toLowerCase();
      return rule.op === "eq" ? equal : !equal;
    }
    default: {
      if (typeof value !== "number") return false;
      const a = asNumber(rule.a);
      if (a === null) return false;
      if (rule.op === "gt") return value > a;
      if (rule.op === "lt") return value < a;
      const b = asNumber(rule.b);
      if (b === null) return false;
      return value >= Math.min(a, b) && value <= Math.max(a, b);
    }
  }
}

export const RULE_LABELS: Record<ConditionalFormat["op"], string> = {
  gt: "Greater than",
  lt: "Less than",
  eq: "Equal to",
  neq: "Not equal to",
  between: "Between",
  contains: "Text contains",
  empty: "Is empty",
  notEmpty: "Is not empty",
};
