import * as Y from "yjs";
import {
  SHEETS_CELLS, SHEETS_CHARTS, SHEETS_COLS, SHEETS_DV, SHEETS_TABS, SLIDE_THEMES, cellKey, fromMarkdown, layoutElements, newId, withParas,
  type CellData, type CellStyle, type ChartDef, type DataValidation, type PlacedChart, type SheetTab, type SlideElement, type Template, type TemplateSheet, type TemplateSlide,
} from "./index";
import { DEFAULT_MASTER, buildSlide, chartOfRows, clean, setMaster, slidesArray } from "./slides";

/* A new spreadsheet or presentation made from a template, as the saved state of the file. */

const ROW = 24;
const COLUMN = 100;

function sheetInto(doc: Y.Doc, name: string, t: TemplateSheet): void {
  const cells = doc.getMap<CellData>(SHEETS_CELLS);
  const heads = new Set([0, ...(t.headers ?? [])]);
  const percent = new Set((t.percent ?? []).map(([r, c]) => `${r},${c}`));
  const tab: SheetTab = { id: "s1", name: name.slice(0, 31), frozen: 1 };
  t.rows.forEach((row, r) => row.forEach((v, c) => {
    const money = !!t.currency?.includes(c);
    const s: CellStyle = heads.has(r)
      ? { bold: true, ...(money ? { align: "right" } : {}) }
      : percent.has(`${r},${c}`) ? { format: "percent" } : money ? { format: "currency" } : {};
    // An empty cell keeps its format for the number that is typed into it.
    if (v || (money && !heads.has(r) && row[0])) cells.set(cellKey(tab.id, r, c), { ...(v ? { v } : {}), ...(Object.keys(s).length ? { s } : {}) });
  }));
  const wide = t.rows[0]!.map((_, c) => t.widths?.[c] ?? COLUMN);
  wide.forEach((w, c) => doc.getMap<number>(SHEETS_COLS).set(`${tab.id}!${c}`, w));
  if (t.dropdown) {
    const rule: DataValidation = { id: newId(), sheetId: tab.id, range: { r1: 1, c1: t.dropdown.col, r2: 200, c2: t.dropdown.col }, kind: "list", values: t.dropdown.values, strict: true };
    doc.getArray<DataValidation>(SHEETS_DV).push([rule]);
  }
  const x = wide.reduce((n, w) => n + w, 0) + 32;
  const h = 12 * ROW;
  doc.getArray<ChartDef>(SHEETS_CHARTS).push(
    (t.charts ?? []).map(({ kind, play: _, ...chart }, i) => ({ ...chart, id: newId(), sheetId: tab.id, type: kind, x, y: ROW + i * (h + ROW), w: 520, h })),
  );
  doc.getArray<SheetTab>(SHEETS_TABS).push([tab]);
}

const BODY = { x: 60, y: 130, w: 840, h: 350 };
const HALF = 405;

function elementsOf(slide: TemplateSlide): SlideElement[] {
  const charts = slide.charts ?? [];
  const bullets = slide.bullets ?? [];
  const halves = slide.layout === "two-column";
  const places = layoutElements(slide.layout ?? "title-content");
  let bodies = 0;
  const out = places.flatMap((e): SlideElement[] => {
    if (e.role === "title") return [{ ...e, text: slide.title }];
    const mine = halves ? bullets.slice(bodies, ++bodies) : bullets;
    if (!mine.length) return [];
    const box = charts.length ? { ...e, w: HALF, fontSize: 20 } : e;
    return [clean(withParas(box, mine.flatMap((b) => fromMarkdown(b)).map((p) => ({ ...p, ...(halves ? {} : { list: p.list ?? ("bullet" as const) }) }))))];
  });
  const narrow = bullets.length > 0 || charts.length > 1;
  charts.forEach(({ rows, ...chart }, i) => {
    out.push({ id: newId(), type: "chart", ...BODY, ...(narrow ? { x: bullets.length || i ? BODY.x + BODY.w - HALF : BODY.x, w: HALF } : {}), z: out.length + 1, chart: { ...chart, data: chartOfRows(rows) } });
  });
  return out;
}

function slidesInto(doc: Y.Doc, t: NonNullable<Template["slides"]>): void {
  const theme = SLIDE_THEMES.find((x) => x.id === t.theme);
  setMaster(doc, theme?.master ?? DEFAULT_MASTER, theme?.id);
  const first = layoutElements("title").map((e) => ({ ...e, text: e.role === "title" ? t.title : t.subtitle }));
  const more = t.fade ? { transition: "fade" as const } : {};
  slidesArray(doc).push([
    buildSlide(doc, { layout: "title", background: "", notes: "", elements: first }),
    ...t.outline.map((s) => buildSlide(doc, { layout: s.layout ?? "title-content", background: "", notes: s.notes ?? "", elements: elementsOf(s), ...more })),
  ]);
}

/** What a document of a template is made of, for doc-state.ts. */
export const templateDoc = (t: Template): { markdown: string; charts: PlacedChart[] } => ({
  markdown: t.doc ?? "",
  charts: (t.charts ?? []).map(({ rows, width, height, align, play: _, ...chart }) => ({ chart: { ...chart, data: chartOfRows(rows) }, ...(width ? { width } : {}), ...(height ? { height } : {}), ...(align ? { align } : {}) })),
});

/** Null for a document: its text is Markdown, and doc-state.ts makes the file of it. */
export function templateState(t: Template): Uint8Array | null {
  if (!t.sheet && !t.slides) return null;
  const doc = new Y.Doc();
  try {
    doc.transact(() => (t.sheet ? sheetInto(doc, t.name, t.sheet) : slidesInto(doc, t.slides!)));
    return Y.encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}
