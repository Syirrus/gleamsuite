import { toCsv } from "../index";
import { colToName, rangeToA1, refToA1 } from "../formula";
import type { AITaskInput } from "../index";
import type { SheetStore } from "./store";

const AI_SAMPLE_ROWS = 60;
const AI_SAMPLE_COLS = 15;

/** The used range as CSV with a header line of column letters and a leading row-number column. */
export function sampleForAI(store: SheetStore): string {
  const used = store.usedRange();
  if (!used) return "";
  const rows = Math.min(used.r2 + 1, AI_SAMPLE_ROWS);
  const cols = Math.min(used.c2 + 1, AI_SAMPLE_COLS);
  const lines: string[][] = [["", ...Array.from({ length: cols }, (_, c) => colToName(c))]];
  for (let r = 0; r < rows; r++) {
    const line = [String(r + 1)];
    for (let c = 0; c < cols; c++) line.push(store.display(r, c).text);
    lines.push(line);
  }
  let csv = toCsv(lines).replace(/\r\n/g, "\n");
  if (used.r2 + 1 > rows || used.c2 + 1 > cols) {
    csv += `\n(sample of a sheet with ${used.r2 + 1} rows and ${used.c2 + 1} columns)`;
  }
  return csv;
}

/** What the assistant is told of the spreadsheet with every request: the values, and where the person is in it. */
export const sheetInput = (store: SheetStore): Pick<AITaskInput, "context" | "meta"> => ({
  context: sampleForAI(store),
  meta: { activeCell: refToA1(store.cell.row, store.cell.col), selection: rangeToA1(store.range), sheet: store.sheetName() },
});
