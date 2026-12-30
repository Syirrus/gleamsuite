import type JSZip from "jszip";
import {
  MAX_SERIES, OFFICE_NS, escapeXml, lookOfChart, officeChartXml, unitOf, type CellRange, type ChartColors, type ChartDef, type ChartKind, type ChartLook, type OfficeChart,
} from "@gleamsuite/core";
import { colToName, parseRangeA1, quoteSheetName } from "@gleamsuite/core/formula";
import { readOfficeChart, type ReadSeries } from "@/components/chart/readOffice";

/**
 * Charts in Excel files. The library that writes the rest of the workbook does not know charts, so their parts of the
 * file are written and read here.
 */

/** The light theme's colours, as in chart.css: a file has no dark mode. */
const COLORS: ChartColors = {
  ink: "1f2328", muted: "59636e", line: "e3e5e8", quiet: "b9bfc6", ground: "ffffff",
  series: ["257DE0", "F47230", "00B894", "F2A600", "EE7FAC", "008A17", "6A4CE2", "EC4647"],
};

const { chart: NS_CHART, rel: NS_REL } = OFFICE_NS;
const CHART_MIME = "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";

/* --------------------------------- Writing --------------------------------- */

/** Reads a chart's cells the way the editor draws it: names in the first row, labels in the first column. `sheet` is the name in the file of their tab. */
export function chartContent(
  def: ChartDef,
  sheet: string,
  text: (row: number, col: number) => string,
  /** A value of undefined is not known here, such as a formula in a file that is not open. */
  value: (row: number, col: number) => number | null | undefined,
): OfficeChart | null {
  const { r1, c1, r2, c2 } = def.range;
  const single = c1 === c2;
  const cols: number[] = [];
  for (let c = single ? c1 : c1 + 1; c <= c2 && cols.length < MAX_SERIES; c++) cols.push(c);
  // Whole-column selections bring empty rows along.
  let to = r2;
  while (to > r1 && cols.every((c) => value(to, c) === null)) to--;
  if (to <= r1) return null;
  const rows = Array.from({ length: to - r1 }, (_, i) => r1 + 1 + i);
  const at = (col: number, from: number, till = from) => `${quoteSheetName(sheet)}!$${colToName(col)}$${from + 1}${till === from ? "" : `:$${colToName(col)}$${till + 1}`}`;
  const series = cols
    .map((col) => ({ col, name: text(r1, col) || colToName(col), nameRef: at(col, r1), ref: at(col, r1 + 1, to), values: rows.map((r) => value(r, col)) }))
    .filter((s) => s.values.some((v) => v !== null));
  if (!series.length) return null;
  const first = series[0]!;
  const seen = first.values.findIndex((v) => typeof v === "number" && v !== 0);
  let last = first.values.length - 1;
  while (last > 0 && first.values[last] === null) last--;
  return {
    type: def.type,
    look: lookOfChart(def),
    title: def.title,
    // A round one has room for one.
    series: def.type === "pie" || def.type === "ring" ? [first] : series,
    labels: single ? null : { texts: rows.map((r) => text(r, c1)), ref: at(c1, r1 + 1, to) },
    ...(def.type === "scatter" ? { xs: { values: rows.map((r, i) => (single ? i + 1 : (value(r, c1) ?? null))), ...(single ? {} : { ref: at(c1, r1 + 1, to) }) }, xName: single ? "" : text(r1, c1) } : {}),
    unit: seen < 0 ? undefined : unitOf(text(r1 + 1 + seen, first.col), first.values[seen]!),
    numberRef: at(first.col, r1 + 1 + last),
    style: { colors: COLORS, size: 10, titleSize: 14 },
  };
}

/** A one-pixel picture that holds a chart's place while the workbook is written. */
export const PLACEHOLDER = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** Puts the charts where their placeholders are. `media` names each placeholder's picture in the file ("image3.png"). */
export async function placeCharts(zip: JSZip, charts: { media: string; name: string; content: OfficeChart }[]): Promise<void> {
  if (!charts.length) return;
  const drawings = Object.keys(zip.files).filter((path) => /^xl\/drawings\/drawing\d+\.xml$/.test(path));
  let types = await zip.file("[Content_Types].xml")!.async("string");
  let number = 0;
  for (const path of drawings) {
    const relsPath = path.replace("drawings/", "drawings/_rels/") + ".rels";
    let xml = await zip.file(path)!.async("string");
    let rels = (await zip.file(relsPath)?.async("string")) ?? "";
    let changed = false;
    for (const chart of charts) {
      const rel = (rels.match(/<Relationship\b[^>]*>/g) ?? []).find((r) => r.includes(`/${chart.media}"`));
      const id = rel && /\bId="([^"]+)"/.exec(rel)?.[1];
      if (!rel || !id) continue;
      const pictures = xml.match(/<xdr:pic>[\s\S]*?<\/xdr:pic>/g) ?? [];
      const picture = pictures.find((p) => p.includes(`"${id}"`));
      if (!picture) continue;
      number++;
      const shape = /<xdr:cNvPr id="(\d+)"/.exec(picture)?.[1] ?? String(1000 + number);
      xml = xml.replace(
        picture,
        () =>
          `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${shape}" name="${escapeXml(chart.name)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${NS_CHART}"><c:chart xmlns:c="${NS_CHART}" xmlns:r="${NS_REL}" r:id="${id}"/></a:graphicData></a:graphic></xdr:graphicFrame>`,
      );
      rels = rels.replace(rel, `<Relationship Id="${id}" Type="${NS_REL}/chart" Target="../charts/chart${number}.xml"/>`);
      zip.file(`xl/charts/chart${number}.xml`, officeChartXml(chart.content));
      zip.remove(`xl/media/${chart.media}`);
      types = types.replace("</Types>", `<Override PartName="/xl/charts/chart${number}.xml" ContentType="${CHART_MIME}"/></Types>`);
      changed = true;
    }
    if (!changed) continue;
    zip.file(path, xml);
    zip.file(relsPath, rels);
  }
  zip.file("[Content_Types].xml", types);
}

/* --------------------------------- Reading --------------------------------- */

interface Corner {
  col: number;
  /** How far into the cell, in pixels. */
  dx: number;
  row: number;
  dy: number;
}

export interface FileChart {
  type: ChartKind;
  look: ChartLook;
  title: string;
  range: CellRange;
  /** The name of the tab the range is on. */
  sheet: string;
  from: Corner;
  /** The other corner, or the size in pixels. */
  to: Corner | { w: number; h: number };
}

export interface SheetCharts {
  charts: FileChart[];
  /** Charts of a kind, or over cells laid out in a way, that GleamSuite cannot show. */
  skipped: number;
  /** Charts shown plainer than they were, such as 3D ones. */
  simplified: number;
}

const EMU = 9525;
const all = (node: Document | Element, name: string) => Array.from(node.getElementsByTagNameNS("*", name)) as Element[];
const child = (node: Element | undefined, name: string) =>
  node ? (Array.from(node.childNodes) as Element[]).find((n) => n.nodeType === 1 && n.localName === name) : undefined;
const childText = (node: Element | undefined, name: string) => child(node, name)?.textContent ?? "";

/** "../charts/chart1.xml" seen from "xl/drawings/drawing1.xml". */
function resolve(from: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = from.split("/").slice(0, -1);
  for (const step of target.split("/")) {
    if (step === "..") parts.pop();
    else if (step !== ".") parts.push(step);
  }
  return parts.join("/");
}

/** "'My tab'!$B$2:$B$9" as a tab name and a range. */
function readRef(ref: string | undefined): { sheet: string; range: CellRange } | null {
  const hit = /^(?:'((?:[^']|'')+)'|([^'!(),]+))!(\$?[A-Z]+\$?\d+(?::\$?[A-Z]+\$?\d+)?)$/i.exec((ref ?? "").trim());
  const range = hit && parseRangeA1(hit[3]!.replace(/\$/g, ""));
  return range ? { sheet: hit[1]?.replace(/''/g, "'") ?? hit[2]!, range } : null;
}

/** The block of cells a chart covers, when its data is laid out as GleamSuite reads it: columns side by side, names above, labels left. */
function dataBlock(series: ReadSeries[]): { sheet: string; range: CellRange } | null {
  const values = series.map((s) => readRef(s.ref));
  // All of it on one tab, the chart's own or another.
  const sheet = values[0]?.sheet;
  if (sheet === undefined) return null;
  const here = (r: { sheet: string; range: CellRange } | null | undefined): r is { sheet: string; range: CellRange } =>
    !!r && r.sheet.toLowerCase() === sheet.toLowerCase() && r.range.c1 === r.range.c2;
  if (!values.every(here)) return null;
  const { r1, r2 } = values[0]!.range;
  const cols = values.map((v) => v!.range.c1).sort((a, b) => a - b);
  if (r1 < 1 || !values.every((v) => v!.range.r1 === r1 && v!.range.r2 === r2) || cols.some((c, i) => c !== cols[0]! + i)) return null;
  // The row above has to hold the names, or it would be read as names while it is something else.
  for (const s of series) {
    const name = s.nameRef ? readRef(s.nameRef) : undefined;
    if (name !== undefined && !(here(name) && name.range.r1 === r1 - 1 && name.range.r2 === r1 - 1)) return null;
  }
  const labels = series[0]!.labelsRef ? readRef(series[0]!.labelsRef) : undefined;
  if (labels === undefined) return cols.length === 1 ? { sheet, range: { r1: r1 - 1, c1: cols[0]!, r2, c2: cols[0]! } } : null;
  if (!here(labels) || labels.range.c1 !== cols[0]! - 1 || labels.range.r1 !== r1) return null;
  return { sheet, range: { r1: r1 - 1, c1: labels.range.c1, r2, c2: cols[cols.length - 1]! } };
}

const corner = (node: Element | undefined): Corner => ({
  col: Number(childText(node, "col")) || 0,
  dx: (Number(childText(node, "colOff")) || 0) / EMU,
  row: Number(childText(node, "row")) || 0,
  dy: (Number(childText(node, "rowOff")) || 0) / EMU,
});

async function loadXml(zip: JSZip, path: string): Promise<Document | null> {
  const text = await zip.file(path)?.async("string");
  return text ? new DOMParser().parseFromString(text, "application/xml") : null;
}

/** What a part of the file points at, by the name it uses for it. */
async function relationsOf(zip: JSZip, path: string) {
  const at = path.lastIndexOf("/");
  const doc = await loadXml(zip, `${path.slice(0, at)}/_rels${path.slice(at)}.rels`);
  return new Map((doc ? all(doc, "Relationship") : []).map((r) => [r.getAttribute("Id") ?? "", { type: r.getAttribute("Type") ?? "", path: resolve(path, r.getAttribute("Target") ?? "") }]));
}

/** Where in the file each worksheet is, by its name. */
export async function sheetPaths(zip: JSZip): Promise<Map<string, string>> {
  const book = await loadXml(zip, "xl/workbook.xml");
  const rels = await relationsOf(zip, "xl/workbook.xml");
  const out = new Map<string, string>();
  for (const tab of book ? all(book, "sheet") : []) {
    const path = rels.get(tab.getAttributeNS(NS_REL, "id") || tab.getAttribute("r:id") || "")?.path;
    if (path) out.set(tab.getAttribute("name") ?? "", path);
  }
  return out;
}

/** The charts of a workbook, by tab name. */
export async function readCharts(zip: JSZip): Promise<Map<string, SheetCharts>> {
  const out = new Map<string, SheetCharts>();
  const load = (path: string) => loadXml(zip, path);
  const relations = (path: string) => relationsOf(zip, path);
  if (!Object.keys(zip.files).some((path) => path.startsWith("xl/charts/"))) return out;
  for (const [name, sheetPath] of await sheetPaths(zip)) {
    const found: SheetCharts = { charts: [], skipped: 0, simplified: 0 };
    for (const drawing of [...(await relations(sheetPath)).values()].filter((r) => r.type.endsWith("/drawing"))) {
      const doc = await load(drawing.path);
      if (!doc) continue;
      const rels = await relations(drawing.path);
      for (const anchor of [...all(doc, "twoCellAnchor"), ...all(doc, "oneCellAnchor"), ...all(doc, "absoluteAnchor")]) {
        for (const frame of all(anchor, "graphicFrame")) {
          const link = all(frame, "chart")[0];
          const path = link && rels.get(link.getAttributeNS(NS_REL, "id") || link.getAttribute("r:id") || "")?.path;
          const xml = path ? await load(path) : null;
          const read = xml && readOfficeChart(xml);
          const data = read && dataBlock(read.series);
          if (!read || !data || anchor.localName === "absoluteAnchor") {
            found.skipped++;
            continue;
          }
          if (!read.plain) found.simplified++;
          const ext = child(anchor, "ext");
          found.charts.push({
            type: read.type,
            look: read.look,
            title: read.title,
            ...data,
            from: corner(child(anchor, "from")),
            to: ext ? { w: Number(ext.getAttribute("cx")) / EMU, h: Number(ext.getAttribute("cy")) / EMU } : corner(child(anchor, "to")),
          });
        }
      }
    }
    if (found.charts.length || found.skipped) out.set(name, found);
  }
  return out;
}
