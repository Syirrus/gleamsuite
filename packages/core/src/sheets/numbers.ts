import { MAX_POINTS, MAX_SERIES, chartTitle, lookOfChart, type ChartData, type ChartKind, type ChartLook } from "../chart";
import { colToName, parseRangeA1, rangeToA1 } from "../formula";
import { chartSource, type CellRange, type ChartSource } from "../schema";
import { chartDataOf } from "./chart-data";
import type { SheetStore } from "./store";

/* What a spreadsheet has for a chart in another file: its tables, its own charts, and the numbers in either. */

export interface NumbersAsk {
  /** A tab, by its id or its name. */
  sheet?: string;
  range?: string;
  /** Take the table around the range as it is now, with rows added since. */
  whole?: boolean;
  /** A chart of the spreadsheet, whose cells are taken. */
  chart?: string;
}
export interface SheetNumbers {
  /** The name of the file. */
  name: string;
  sheets: { id: string; name: string; range: string | null }[];
  /** `said` is the title with its numbers filled in. */
  charts: { id: string; title: string; said: string; kind: ChartKind; look: ChartLook; sheet: string; range: string }[];
  /** What was asked for, or the first table when nothing was. */
  found: (Pick<ChartSource, "sheet" | "tab" | "range" | "whole" | "chart"> & { data: ChartData }) | null;
}

const LAST_WORDS = /^(?:(?:grand|sub)?\s*-?\s*totals?|sum|average|mean|totaal|gemiddelde|gesamt|summe|total general|somme|moyenne)\b[^\d]*$/i;

/** The table that begins at a cell: as wide as its heading row and as long as its rows go on. A row with the total is left out. */
function tableFrom(store: SheetStore, sheet: string, r1: number, c1: number): CellRange | null {
  const has = (r: number, c: number) => store.display(r, c, sheet).text.trim() !== "";
  const end = store.extent(sheet);
  let c2 = c1;
  while (c2 < end.col && c2 - c1 < MAX_SERIES && (has(r1, c2 + 1) || has(r1 + 1, c2 + 1))) c2++;
  let r2 = r1;
  while (r2 < end.row && r2 - r1 < MAX_POINTS && Array.from({ length: c2 - c1 + 1 }, (_, i) => has(r2 + 1, c1 + i)).some(Boolean)) r2++;
  while (r2 > r1 + 1 && LAST_WORDS.test(store.display(r2, c1, sheet).text.trim())) r2--;
  return r2 > r1 && c2 > c1 ? { r1, c1, r2, c2 } : null;
}

/** The first table of a tab with numbers in it. A heading over the table is passed over. */
function firstTable(store: SheetStore, sheet: string): CellRange | null {
  const used = store.usedRange(sheet);
  if (!used) return null;
  for (let r = 0; r <= Math.min(used.r2, 40); r++) {
    for (let c = 0; c <= Math.min(used.c2, 20); c++) {
      if (!store.display(r, c, sheet).text.trim() && !store.display(r, c + 1, sheet).text.trim()) continue;
      const table = tableFrom(store, sheet, r, c);
      if (table && chartDataOf(store, { sheetId: sheet, range: table }).series.length) return table;
      break;
    }
  }
  return null;
}

/** Throws, in words for the person and the model, when a tab or range does not exist. */
export function numbersOf(store: SheetStore, ask: NumbersAsk): Omit<SheetNumbers, "name"> {
  const sheets = store.sheets.map((t) => ({ id: t.id, name: t.name, range: firstTable(store, t.id) }));
  const charts = store.sheets.flatMap((t) => store.chartsOn(t.id));
  const list = {
    sheets: sheets.map((t) => ({ ...t, range: t.range && rangeToA1(t.range) })),
    charts: charts.map((c) => ({ id: c.id, title: c.title, said: chartTitle(c.title, chartDataOf(store, c), c.type, c), kind: c.type, look: lookOfChart(c), sheet: chartSource(c), range: rangeToA1(c.range) })),
  };
  const chart = ask.chart ? charts.find((c) => c.id === ask.chart) : undefined;
  let tab = sheets.find((t) => t.id === (chart ? chartSource(chart) : ask.sheet));
  if (!tab && ask.sheet) {
    const said = ask.sheet.trim().toLowerCase();
    tab = sheets.find((t) => t.name.trim().toLowerCase() === said);
    if (!tab) throw new Error(`There is no tab “${ask.sheet}”. The tabs are: ${sheets.map((t) => t.name).join(", ")}.`);
  }
  tab ??= sheets.find((t) => t.range);
  if (!tab) return { ...list, found: null };
  let range = chart ? chart.range : null;
  let whole = false;
  if (!range && ask.range) {
    const given = parseRangeA1(ask.range.replace(/^.*!/, "").replace(/\$/g, "").trim().toUpperCase());
    if (!given) throw new Error(`“${ask.range}” is not a range of cells such as A1:B7.`);
    const table = tableFrom(store, tab.id, given.r1, given.c1);
    // Asked for by its first cell, or renewed: the table as it is now. Its columns stay the chosen ones.
    range = table && (ask.whole || (given.r1 === given.r2 && given.c1 === given.c2)) ? { ...table, c2: ask.whole ? Math.max(given.c1 + 1, given.c2) : table.c2 } : given;
    whole = !!table && table.r1 === range.r1 && table.r2 === range.r2;
    if (range.c1 === range.c2 || range.r1 === range.r2) throw new Error(`${ask.range} is too small for a chart: it needs a heading row, labels in the first column and numbers next to them.`);
  } else if (!range) {
    range = tab.range;
    whole = true;
  }
  if (!range) return { ...list, found: null };
  const data = chartDataOf(store, { sheetId: tab.id, range });
  if (!data.series.length) {
    if (ask.range || chart) throw new Error(`There are no numbers in ${rangeToA1(range)} of the tab “${tab.name}”. The columns after ${colToName(range.c1)} must have numbers.`);
    return { ...list, found: null };
  }
  return { ...list, found: { sheet: tab.id, tab: tab.name, range: rangeToA1(range), ...(whole ? { whole: true as const } : {}), ...(chart ? { chart: chart.id } : {}), data } };
}
