import { chartSource, type ChartDef } from "../schema";
import { MAX_POINTS, MAX_SERIES, unitOf, type ChartData } from "../chart";
import { colToName } from "../formula";
import type { SheetStore } from "./store";

/** The numbers of a chart: the first row holds the names of the series, the first column the labels, everything else is numbers. */
export function chartDataOf(store: SheetStore, def: Pick<ChartDef, "sheetId" | "dataSheetId" | "range">): ChartData {
  const { r1, c1 } = def.range;
  const from = chartSource(def);
  const r2 = Math.min(def.range.r2, r1 + MAX_POINTS);
  const text = (r: number, c: number) => store.display(r, c, from).text;
  const num = (r: number, c: number) => {
    const v = store.getValue(r, c, from);
    return typeof v === "number" ? v : null;
  };
  const single = def.range.c1 === def.range.c2;
  const first = single ? c1 : c1 + 1;
  const last = Math.min(def.range.c2, first + MAX_SERIES - 1);

  const categories: string[] = [];
  const xs: (number | null)[] = [];
  const all = Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => ({ col: first + i, name: text(r1, first + i) || colToName(first + i), values: [] as (number | null)[] }));
  for (let r = r1 + 1; r <= r2; r++) {
    categories.push(single ? String(r - r1) : text(r, c1) || String(r - r1));
    xs.push(single ? r - r1 : num(r, c1));
    for (const s of all) s.values.push(num(r, s.col));
  }
  // Empty rows at the end, which whole-column selections bring along.
  let end = categories.length;
  while (end > 0 && all.every((s) => s.values[end - 1] === null)) end--;
  categories.length = end;
  xs.length = end;
  for (const s of all) s.values.length = end;
  const series = all.filter((s) => s.values.some((v) => v !== null));
  const at = series[0]?.values.findIndex((v) => v !== null && v !== 0) ?? -1;
  const unit = at < 0 ? undefined : unitOf(text(r1 + 1 + at, series[0]!.col), series[0]!.values[at]!);
  return {
    categories,
    series: series.map(({ name, values }) => ({ name, values })),
    ...(xs.some((x) => x !== null) ? { xs } : {}),
    ...(single ? {} : { xName: text(r1, c1) }),
    ...(unit ? { unit } : {}),
  };
}
