import { chartNumbers, chartTitle, chartWords, type AIReferenceInfo, type AIToolCall, type ChartData, type ChartKind, type ChartLook, type ChartSource } from "../index";
import type { NumbersAsk, SheetNumbers } from "../sheets/numbers";
import { askAgain } from "../slides/chart";

/* What the assistant's tools for charts in documents and in presentations have in common. */

const fail = (message: string): never => {
  throw new Error(message);
};
const quote = (s: string, n = 44) => {
  const flat = s.replace(/\s+/g, " ").trim();
  return `"${flat.length > n ? `${flat.slice(0, n)}…` : flat}"`;
};
const wordOf = (value: unknown): string => String(value ?? "").trim().toLowerCase();

/** Reads the numbers for a chart out of a spreadsheet that the person may open. */
export type ReadNumbers = (fileId: string, ask: NumbersAsk) => Promise<SheetNumbers>;

/** What the app put into a call that names a spreadsheet, see `takeNumbers`. */
export interface TakenNumbers {
  data: ChartData;
  source: ChartSource;
}
export interface GivenNumbers {
  data: ChartData;
  source?: ChartSource;
  /** Where they come from, in words; empty when they were typed out. */
  from: string;
}

/** The numbers that the app put into a call; null when it put in none. */
export function takenNumbers(a: Record<string, unknown>): GivenNumbers | null {
  const taken = a.numbers as TakenNumbers | undefined;
  return taken ? { ...taken, from: `${quote(taken.source.name)} (${taken.source.tab}, ${taken.source.range})` } : null;
}

/**
 * Fetches the numbers for a call that names an attached spreadsheet, or that asks for those of now (`own` is then where
 * the chart got them), and puts them in. Only the app fills these in, never the model.
 */
export async function takeNumbers(call: AIToolCall, files: readonly AIReferenceInfo[], own: () => ChartSource | undefined, read: ReadNumbers | undefined): Promise<AIToolCall> {
  const { numbers: _, ...a } = call.arguments;
  const from = call.name === "change_chart" && a.renew === true ? own() : undefined;
  if (a.renew === true && !from) fail("The numbers of this chart do not come from a spreadsheet, so there is nothing to renew. Give the new ones in rows, or name an attached spreadsheet in file.");
  if (!from && (a.file == null || a.file === "")) return { ...call, arguments: a };
  const sheets = files.filter((f) => f.kind === "sheet");
  const said = wordOf(a.file).replace(/\.(?:xlsx|csv)$/, "");
  const file = from ? sheets.find((f) => f.id === from.fileId) : (sheets.find((f) => f.name.trim().toLowerCase() === said) ?? (sheets.length === 1 && sheets[0]!.name.toLowerCase().includes(said) ? sheets[0] : undefined));
  if (!file) {
    return fail(
      from ? `The spreadsheet ${quote(from.name)} is not attached to this conversation, so its numbers cannot be read here. Say that the user can press Update on the chart, or add the spreadsheet with @ and ask again.`
      : sheets.length ? `file must be one of the attached spreadsheets: ${sheets.map((f) => quote(f.name)).join(", ")}.`
      : "No spreadsheet is attached to this conversation. Say that the user can add one with @ and its name. Do not type its numbers yourself.",
    );
  }
  if (file.held) fail(`The anonymizer keeps ${quote(file.name)} back, so its numbers cannot be used yet. Say that the user can look it through first.`);
  if (!read) return fail("Spreadsheets cannot be read here.");
  const text = (v: unknown) => (v == null || v === "" ? undefined : String(v).slice(0, 200));
  const range = text(a.range);
  const inTab = range && /^'?(.+?)'?!/.exec(range)?.[1];
  const { name, found } = await read(file.id, from ? askAgain(from) : { sheet: text(a.sheet) ?? inTab ?? undefined, range });
  if (!found) return fail(`${quote(file.name)} has no table with a heading row, labels and numbers. Give the sheet and range of one.`);
  const { data, ...where } = found;
  const taken: TakenNumbers = { data, source: { fileId: file.id, name, ...where, at: Date.now() } };
  return { ...call, arguments: { ...a, numbers: taken } };
}

/** Whether a kind of chart can show these numbers. */
export function checkKind(data: ChartData, type: ChartKind): void {
  if (type === "scatter" && !data.xs) fail("A chart of points needs numbers in its first column as well. Give such rows, or take another type.");
  if ((type === "pie" || type === "ring") && data.series[0]!.values.some((v) => v !== null && v < 0)) fail(`A ${chartWords(type)} cannot show negative numbers. Take another type.`);
}

/** The title with its numbers filled in, as a person reads it. */
export const saidTitle = (title: string, data: ChartData, type: ChartKind, look: ChartLook): string => quote(chartTitle(title, data, type, look, chartNumbers(data.unit)), 80);

/** Where the numbers come from, for the card that asks: " of 5 rows". */
export const ofWhat = (given: GivenNumbers): string => (given.from ? ` of ${given.from}` : ` of ${given.data.categories.length} ${given.data.categories.length === 1 ? "row" : "rows"}`);

/** Rows of cells as text. Models also send numbers, and now and then the whole list as text. */
export function cellRows(value: unknown, name: string): string[][] {
  let rows = value;
  if (typeof rows === "string") {
    try {
      rows = JSON.parse(rows);
    } catch {
      /* said below */
    }
  }
  if (!Array.isArray(rows) || !rows.length || !rows.every(Array.isArray)) fail(`${name} must be a list of lists of text, for example [["Region","Q1"],["North","1,200"]].`);
  return (rows as unknown[][]).map((row) => row.map((cell) => {
    if (cell !== null && typeof cell === "object") fail(`Every cell in ${name} must be text.`);
    return cell === null || cell === undefined ? "" : String(cell);
  }));
}
