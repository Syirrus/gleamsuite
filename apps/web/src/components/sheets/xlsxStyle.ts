import type { Border, Borders, Color, Fill, Font } from "exceljs";
import { BORDER_SIDES, type BorderLine, type CellBorder, type CellStyle, type ConditionalFormat } from "@gleamsuite/core";
import { DATE_FORMATS, FUNCTION_NAMES, colToName, isFormula, parseNumeric } from "@gleamsuite/core/formula";
import { typedCurrency, type FormatDefaults } from "@gleamsuite/core/sheets";

/** How looks, number formats, highlight rules and function names translate between GleamSuite and Excel files. */

/* --------------------------------- Colours --------------------------------- */

export function toArgb(color: string | undefined): string | null {
  if (!color) return null;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return null;
  const hex = m[1]!.length === 3 ? m[1]!.replace(/./g, "$&$&") : m[1]!;
  return `FF${hex.toUpperCase()}`;
}

/** The order Excel numbers a theme's colours in, which is not the order the theme file lists them. */
const THEME_ORDER = ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];

/** The colours of a workbook's theme, as six hex digits, in Excel's order. */
export function readTheme(xml: string | undefined): string[] {
  if (!xml) return [];
  return THEME_ORDER.map((name) => {
    const block = new RegExp(`<a:${name}>([\\s\\S]*?)</a:${name}>`).exec(xml)?.[1] ?? "";
    return (/srgbClr val="([0-9a-f]{6})"/i.exec(block)?.[1] ?? /lastClr="([0-9a-f]{6})"/i.exec(block)?.[1] ?? "").toLowerCase();
  });
}

/** Lightens (tint above 0) or darkens a colour the way Excel does: by its lightness, keeping hue and saturation. */
function tinted(hex: string, tint: number): string {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const [r2, g2, b2] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  const m = l - c / 2;
  return [r2, g2, b2].map((v) => Math.round(Math.min(1, Math.max(0, v + m)) * 255).toString(16).padStart(2, "0")).join("");
}

/** A colour from an Excel file, named outright or as a shade of the workbook's theme. */
export function readColor(color: Partial<Color> | undefined, theme: string[]): string | undefined {
  const c = color as { argb?: string; theme?: number; tint?: number } | undefined;
  if (c?.argb) return /^[0-9a-f]{8}$/i.test(c.argb) ? `#${c.argb.slice(2).toLowerCase()}` : undefined;
  const base = c?.theme === undefined ? undefined : theme[c.theme];
  return base ? `#${c!.tint ? tinted(base, c!.tint) : base}` : undefined;
}

/** The colour of a solid fill. A highlight rule keeps it in the background colour, a cell in the foreground one. */
export function readFill(fill: Fill | undefined, theme: string[], rule = false): string | undefined {
  if (!fill || fill.type !== "pattern" || (fill.pattern !== "solid" && !(rule && !fill.pattern))) return undefined;
  return rule ? (readColor(fill.bgColor, theme) ?? readColor(fill.fgColor, theme)) : readColor(fill.fgColor, theme);
}

/* ---------------------------------- Fonts ---------------------------------- */

/** What Excel gives a cell that names no font. */
const EXCEL_FONT = { name: "Calibri", size: 11 };

export interface FileFont {
  name?: string;
  size?: number;
}

/** The first font in a workbook's styles is the one its plain cells use. */
export function readDefaultFont(stylesXml: string | undefined): FileFont {
  const font = /<fonts\b[^>]*>\s*<font\b[^>]*>([\s\S]*?)<\/font>/.exec(stylesXml ?? "")?.[1] ?? "";
  const size = Number(/<sz val="([\d.]+)"/.exec(font)?.[1]);
  return { name: /<name val="([^"]+)"/.exec(font)?.[1], size: size > 0 ? size : undefined };
}

export function toExcelFont(s: CellStyle): Partial<Font> | undefined {
  const color = toArgb(s.color);
  if (!s.bold && !s.italic && !s.underline && !s.strike && !s.font && !s.size && !color) return undefined;
  return {
    // A font with some of its parts missing falls back to an old default in Excel, not to the font around it.
    name: s.font?.split(",")[0]!.trim().replace(/^["']|["']$/g, "") || EXCEL_FONT.name,
    size: s.size ?? EXCEL_FONT.size,
    ...(s.bold ? { bold: true } : {}),
    ...(s.italic ? { italic: true } : {}),
    ...(s.underline ? { underline: true } : {}),
    ...(s.strike ? { strike: true } : {}),
    ...(color ? { color: { argb: color } } : {}),
  };
}

/** `families` are the fonts GleamSuite offers, so an imported one is stored the way its own menu stores it. */
export function readFont(font: Partial<Font> | undefined, usual: FileFont, theme: string[], families: { name: string; family: string }[]): CellStyle {
  const style: CellStyle = {};
  if (!font) return style;
  if (font.bold) style.bold = true;
  if (font.italic) style.italic = true;
  if (font.underline && font.underline !== "none") style.underline = true;
  if (font.strike) style.strike = true;
  if (font.name && font.name !== usual.name) {
    const known = families.find((f) => f.name.toLowerCase() === font.name!.toLowerCase());
    style.font = known?.family ?? `"${font.name.replace(/["\\]/g, "")}", sans-serif`;
  }
  if (font.size && font.size !== usual.size) style.size = Math.min(72, Math.max(6, Math.round(font.size)));
  // Black is what a cell has anyway, and a stored black would be unreadable in the dark theme.
  const color = readColor(font.color, theme);
  if (color && color !== "#000000") style.color = color;
  return style;
}

/* --------------------------------- Borders ---------------------------------- */

export function toExcelBorder(border: CellBorder): Partial<Borders> {
  const out: Partial<Borders> = {};
  for (const side of BORDER_SIDES) {
    const line = border[side];
    if (line) out[side] = { style: line.style, color: { argb: toArgb(line.color) ?? "FF000000" } };
  }
  return out;
}

/** Our line for each of Excel's that is not one of ours. */
const LINE_LIKE: Record<string, BorderLine["style"]> = {
  hair: "dotted", dashDot: "dashed", dashDotDot: "dashed", slantDashDot: "dashed", mediumDashed: "dashed", mediumDashDot: "dashed", mediumDashDotDot: "dashed",
};

export function readBorder(border: Partial<Borders> | undefined, theme: string[]): CellBorder | undefined {
  const out: CellBorder = {};
  for (const side of BORDER_SIDES) {
    const line = border?.[side] as Partial<Border> | undefined;
    if (!line?.style) continue;
    const color = readColor(line.color, theme);
    // Black is the usual colour, which follows the light and dark theme.
    out[side] = { style: LINE_LIKE[line.style] ?? (line.style as BorderLine["style"]), ...(color && color !== "#000000" ? { color } : {}) };
  }
  return Object.keys(out).length ? out : undefined;
}

/** Lines across a cell, which GleamSuite does not have. */
export const hasDiagonal = (border: Partial<Borders> | undefined) => !!border?.diagonal?.style && !!(border.diagonal.up || border.diagonal.down);

/* ------------------------------ Number formats ------------------------------ */

const MONEY_SYMBOL: Record<string, string> = { USD: "$", EUR: "€", GBP: "£", JPY: "¥", CNY: "¥", INR: "₹", KRW: "₩" };
const NO_CENTS = new Set(["JPY", "KRW"]);
const zeros = (n: number) => (n > 0 ? `.${"0".repeat(n)}` : "");

/** Excel's pattern for a number as GleamSuite shows it. Undefined leaves it General. */
export function toNumFmt(style: CellStyle | undefined, raw: string | undefined, value: unknown, defaults?: FormatDefaults): string | undefined {
  const format = style?.format ?? "auto";
  if (format === "text") return "@";
  const typed = typeof value === "number" && raw && format === "auto" && !isFormula(raw) ? raw.trim() : "";
  const decimals = style?.decimals === undefined ? undefined : Math.min(10, Math.max(0, style.decimals));
  if (format === "percent" || typed.endsWith("%")) {
    // Without a set number of decimals a typed 12.5% shows as many as it has, up to two; a formula's may change.
    const shown = typeof value === "number" && !isFormula(raw ?? "") ? String(Math.round(value * 10_000) / 100).split(".")[1]?.length ?? 0 : 2;
    return `0${zeros(decimals ?? shown)}%`;
  }
  const code = format === "currency" ? (style?.currency ?? defaults?.currency ?? "USD") : typed ? typedCurrency(typed) && (style?.currency ?? typedCurrency(typed)) : undefined;
  if (code) return `"${MONEY_SYMBOL[code] ?? `${code} `}"#,##0${zeros(decimals ?? (NO_CENTS.has(code) ? 0 : 2))}`;
  if (format === "number") return `#,##0${zeros(decimals ?? 2)}`;
  return decimals === undefined ? undefined : `0${zeros(decimals)}`;
}

/** Excel's pattern for one of our date formats. */
export const toDateFmt = (id: string | undefined) => DATE_FORMATS.find((f) => f.id === id)?.excel ?? "yyyy-mm-dd";

/** Which of our date formats an Excel date pattern is closest to. */
function dateFormatOf(numFmt: string): string | undefined {
  const p = numFmt.replace(/\[[^\]]*\]|"[^"]*"|\\/g, "").toLowerCase().split(/[ ;]h/)[0]!;
  const [y, m, d] = [p.indexOf("y"), p.indexOf("m"), p.indexOf("d")];
  if (y < 0 || m < 0 || d < 0) return undefined;
  if (p.includes("mmm")) return m < d ? "month-d-y" : p.includes("mmmm") ? "d-month-y" : "d-mon-y";
  if (y < m) return p.includes("/") ? "ymd-slash" : "iso";
  if (m < d) return "mdy";
  return p.includes(".") ? "dmy-dot" : p.includes("-") ? "dmy-dash" : "dmy";
}

const CODES = /\b(EUR|GBP|JPY|CHF|SEK|NOK|DKK|PLN|CZK|CAD|MXN|BRL|AUD|NZD|CNY|KRW|INR|SGD|HKD|AED|TRY|ZAR|USD)\b/;
const SYMBOLS: Record<string, string> = { $: "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "₹": "INR", "₩": "KRW" };

export function readNumFmt(numFmt: string | undefined, isFormulaCell: boolean): CellStyle {
  if (!numFmt || /^general$/i.test(numFmt)) return {};
  if (numFmt === "@") return { format: "text" };
  // The part for positive numbers, without colours, conditions and language marks.
  const main = numFmt.split(";")[0]!.replace(/\[(?!\$)[^\]]*\]|\[\$-[^\]]*\]/g, "");
  const digits = main.replace(/\[[^\]]*\]|"[^"]*"|\\.|_.|\*./g, "");
  if (/[ymdh]/i.test(digits)) {
    const dateFormat = dateFormatOf(numFmt);
    return {
      // A formula that gives a date keeps looking like one; typed dates are recognised as they are.
      ...(isFormulaCell ? { format: /h/i.test(digits) ? ("datetime" as const) : ("date" as const) } : {}),
      ...(dateFormat && dateFormat !== "iso" ? { dateFormat } : {}),
    };
  }
  if (/E[+-]|\//i.test(digits) || !/[0#]/.test(digits)) return {};
  const decimals = /\.([0#?]+)/.exec(digits)?.[1]?.length ?? 0;
  if (digits.includes("%")) return { format: "percent", decimals };
  const symbol = /[$€£¥₹₩]/.exec(main.replace(/\[\$/g, "["))?.[0];
  const code = CODES.exec(main)?.[1] ?? (symbol && SYMBOLS[symbol]);
  if (code) return { format: "currency", currency: code, ...(decimals === (NO_CENTS.has(code) ? 0 : 2) ? {} : { decimals }) };
  if (digits.includes(",")) return { format: "number", ...(decimals === 2 ? {} : { decimals }) };
  return { decimals };
}

/* ------------------------------ Highlight rules ------------------------------ */

const quoted = (text: string) => `"${text.replace(/"/g, '""')}"`;
const unquoted = (text: string) => /^"((?:[^"]|"")*)"$/.exec(text.trim())?.[1]?.replace(/""/g, '"');

type RuleTest = Pick<ConditionalFormat, "op" | "a" | "b">;
interface ExcelRule {
  type: string;
  operator?: string;
  formulae?: unknown[];
}

/**
 * The same test in Excel. Numbers are compared through a formula: Excel's own "less than" also picks up empty cells,
 * and its "greater than" text, which GleamSuite's do not. Null for a rule that never applies.
 */
export function toExcelRule(rule: ConditionalFormat): ExcelRule | null {
  const at = `${colToName(rule.range.c1)}${rule.range.r1 + 1}`;
  const a = parseNumeric(rule.a ?? "");
  const b = parseNumeric(rule.b ?? "");
  const expression = (formula: string) => ({ type: "expression", formulae: [formula] });
  switch (rule.op) {
    case "empty":
      return { type: "containsText", operator: "containsBlanks" };
    case "notEmpty":
      return { type: "containsText", operator: "notContainsBlanks" };
    case "contains":
      // ~ marks the characters Excel would otherwise read as "anything".
      return rule.a ? expression(`NOT(ISERROR(SEARCH(${quoted(rule.a.replace(/[~*?]/g, "~$&"))},${at})))`) : null;
    case "eq":
    case "neq": {
      const same = a !== null ? `AND(ISNUMBER(${at}),${at}=${a})` : `${at}&""=${quoted((rule.a ?? "").trim())}`;
      return expression(rule.op === "eq" ? same : `NOT(${same})`);
    }
    case "gt":
    case "lt":
      return a === null ? null : expression(`AND(ISNUMBER(${at}),${at}${rule.op === "gt" ? ">" : "<"}${a})`);
    case "between":
      return a === null || b === null ? null : expression(`AND(ISNUMBER(${at}),${at}>=${Math.min(a, b)},${at}<=${Math.max(a, b)})`);
  }
}

const NATIVE: Record<string, RuleTest["op"]> = { greaterThan: "gt", lessThan: "lt", equal: "eq", notEqual: "neq", between: "between" };

/** One of our tests for an Excel rule, or null when there is none like it (colour scales, icons, other formulas). */
export function readExcelRule(rule: ExcelRule): RuleTest | null {
  const formulas = (rule.formulae ?? []).map(String);
  if (rule.type === "containsText" && rule.operator === "containsBlanks") return { op: "empty" };
  if (rule.type === "containsText" && rule.operator === "notContainsBlanks") return { op: "notEmpty" };
  if (rule.type === "expression" || (rule.type === "containsText" && rule.operator === "containsText")) {
    const text = /^NOT\(ISERROR\(SEARCH\(("(?:[^"]|"")*"),\$?[A-Z]+\$?\d+\)\)\)$/i.exec(formulas[0] ?? "")?.[1];
    if (text) return { op: "contains", a: unquoted(text)!.replace(/~([~*?])/g, "$1") };
  }
  if (rule.type === "cellIs") {
    const op = NATIVE[rule.operator ?? ""];
    const literal = (f: string | undefined) => (f === undefined ? undefined : unquoted(f) ?? (parseNumeric(f) !== null ? f : undefined));
    const a = literal(formulas[0]);
    const b = literal(formulas[1]);
    return !op || a === undefined || (op === "between" && b === undefined) ? null : { op, a, ...(op === "between" ? { b } : {}) };
  }
  if (rule.type !== "expression") return null;
  // The formulas written above, read back.
  const f = formulas[0] ?? "";
  const n = "(-?[\\d.]+(?:e[+-]?\\d+)?)";
  const number = new RegExp(`^(NOT\\()?AND\\(ISNUMBER\\((\\$?[A-Z]+\\$?\\d+)\\),\\2(=|>=|>|<)${n}(?:,\\2<=${n})?\\)\\)?$`, "i").exec(f);
  if (number) {
    const [, not, , sign, a, b] = number;
    if (sign === ">=") return b === undefined ? null : { op: "between", a, b };
    if (b !== undefined) return null;
    return { op: sign === "=" ? (not ? "neq" : "eq") : sign === ">" ? "gt" : "lt", a };
  }
  const text = /^(NOT\()?\$?[A-Z]+\$?\d+&""=("(?:[^"]|"")*")\)?$/i.exec(f);
  return text ? { op: text[1] ? "neq" : "eq", a: unquoted(text[2]!) } : null;
}

/* --------------------------------- Functions --------------------------------- */

/** Functions Excel added after 2007. In a file they carry a prefix, without which Excel shows #NAME?. */
const NEWER = new Set(["XLOOKUP", "MAXIFS", "MINIFS", "IFS", "SWITCH", "IFNA", "CONCAT", "TEXTJOIN", "DAYS"]);
const OURS = new Set<string>(FUNCTION_NAMES);

/** Runs over the function names of a formula, leaving text in quotes and tab names alone. */
const mapFunctions = (formula: string, change: (name: string) => string) =>
  formula.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'|([A-Za-z_][A-Za-z0-9_.]*)(?=\s*\()/g, (all, name: string | undefined) => (name ? change(name) : all));

export const toExcelFormula = (formula: string) => mapFunctions(formula, (name) => (NEWER.has(name.toUpperCase()) ? `_xlfn.${name}` : name));

/** Takes the prefixes off, and adds functions GleamSuite does not have to `missing`. */
export const readExcelFormula = (formula: string, missing: Set<string>) =>
  mapFunctions(formula, (name) => {
    const plain = name.replace(/^(_xlfn\.|_xlws\.)+/i, "");
    if (!OURS.has(plain.toUpperCase())) missing.add(plain.toUpperCase());
    return plain;
  });

/** Functions in a formula that Excel does not have. */
export const notInExcel = (formula: string) => /\bCOUNTUNIQUE\s*\(/i.test(formula);
