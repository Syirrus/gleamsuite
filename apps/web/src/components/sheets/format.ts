import type { CellStyle, ConditionalFormat } from "@gleamsuite/core";
import { DATE_FUNCTIONS, formatDate, isError, numberToText, parseDate, parseNumeric, type Scalar } from "@gleamsuite/core/formula";

const grouped = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 2 });
const currency = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" });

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

function formatNumber(n: number, format: CellStyle["format"], raw: string | undefined, decimals?: number): string {
  if (decimals !== undefined && format !== "text") {
    const d = Math.min(10, Math.max(0, decimals));
    const fixed = { minimumFractionDigits: d, maximumFractionDigits: d };
    const t = raw && raw.charCodeAt(0) !== 61 ? raw.trim() : "";
    if (format === "percent" || (!format || format === "auto") && t.endsWith("%"))
      return new Intl.NumberFormat(undefined, { style: "percent", ...fixed }).format(n);
    if (format === "currency" || (!format || format === "auto") && /^[+-]?\$/.test(t))
      return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", ...fixed }).format(n);
    return new Intl.NumberFormat(undefined, { useGrouping: format === "number", ...fixed }).format(n);
  }
  switch (format) {
    case "number":
      return grouped.format(n);
    case "percent":
      return percent.format(n);
    case "currency":
      return currency.format(n);
    case "text":
      return numberToText(n);
    default: {
      // Keep the look of what was typed: "12%" stays a percentage, "$5" a currency amount.
      if (raw && raw.charCodeAt(0) !== 61) {
        const t = raw.trim();
        if (t.endsWith("%")) return percent.format(n);
        if (/^[+-]?\$/.test(t)) return currency.format(n);
      }
      const abs = Math.abs(n);
      if (abs !== 0 && (abs >= 1e15 || abs < 1e-7)) return n.toExponential(6).replace(/\.?0+e/, "e");
      return String(Number(n.toPrecision(12)));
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

export function formatValue(value: Scalar, style: CellStyle | undefined, raw?: string): Display {
  let text: string;
  let align: Display["align"] = "left";
  let error = false;
  if (value === null) text = "";
  else if (typeof value === "number") {
    const kind = dateKind(style, raw);
    text = kind ? formatDate(value, kind === "datetime") : formatNumber(value, style?.format, raw, style?.decimals);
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
