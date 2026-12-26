import type JSZip from "jszip";
import type { CellRange, ChartDef } from "@gleamsuite/core";
import { colToName, parseRangeA1, quoteSheetName } from "@gleamsuite/core/formula";

/**
 * Charts in Excel files. The library that writes the rest of the workbook does not know charts, so their parts of the
 * file are written and read here.
 */

/** The light theme's series colours, as in sheets.css: a file has no dark mode. */
const SERIES = ["257DE0", "F47230", "00B894", "F2A600", "EE7FAC", "008A17", "6A4CE2", "EC4647"];

const NS_CHART = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const NS_DRAW = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const CHART_MIME = "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";

const esc = (s: string) =>
  // Control characters may not appear in XML at all.
  // eslint-disable-next-line no-control-regex
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/* --------------------------------- Writing --------------------------------- */

/** What a chart shows, as the file needs it: where each part is, and the values as they are now. */
export interface ChartContent {
  type: ChartDef["type"];
  title: string;
  /** The name in the file of the tab the numbers are on. */
  sheet: string;
  /** Rows of the data, below the header. */
  from: number;
  to: number;
  header: number;
  /** Column of the labels, or null when the chart has only values. */
  labels: { col: number; texts: string[] } | null;
  /** A value of undefined is not known here, such as a formula in a file that is not open. */
  series: { col: number; name: string; values: (number | null | undefined)[] }[];
}

/** Reads a chart's cells the way the editor draws it: names in the first row, labels in the first column. */
export function chartContent(
  def: ChartDef,
  sheet: string,
  text: (row: number, col: number) => string,
  value: (row: number, col: number) => number | null | undefined,
): ChartContent | null {
  const { r1, c1, r2, c2 } = def.range;
  const single = c1 === c2;
  const cols: number[] = [];
  for (let c = single ? c1 : c1 + 1; c <= c2 && cols.length < SERIES.length; c++) cols.push(c);
  // Whole-column selections bring empty rows along.
  let to = r2;
  while (to > r1 && cols.every((c) => value(to, c) === null)) to--;
  if (to <= r1) return null;
  const rows = Array.from({ length: to - r1 }, (_, i) => r1 + 1 + i);
  const series = cols
    .map((col) => ({ col, name: text(r1, col) || colToName(col), values: rows.map((r) => value(r, col)) }))
    .filter((s) => s.values.some((v) => v !== null));
  if (!series.length) return null;
  return {
    type: def.type,
    title: def.title,
    sheet,
    header: r1,
    from: r1 + 1,
    to,
    labels: single ? null : { col: c1, texts: rows.map((r) => text(r, c1)) },
    // A pie has room for one.
    series: def.type === "pie" ? series.slice(0, 1) : series,
  };
}

function chartXml(chart: ChartContent): string {
  const cells = (col: number, from: number, to = from) =>
    esc(`${quoteSheetName(chart.sheet)}!$${colToName(col)}$${from + 1}${to === from ? "" : `:$${colToName(col)}$${to + 1}`}`);
  const texts = (ref: string, list: string[]) =>
    `<c:strRef><c:f>${ref}</c:f><c:strCache><c:ptCount val="${list.length}"/>${list.map((t, i) => (t ? `<c:pt idx="${i}"><c:v>${esc(t)}</c:v></c:pt>` : "")).join("")}</c:strCache></c:strRef>`;
  const fill = (i: number) => `<a:solidFill><a:srgbClr val="${SERIES[i % SERIES.length]}"/></a:solidFill>`;
  const series = chart.series
    .map((s, i) => {
      const look =
        chart.type === "bar"
          ? `<c:spPr>${fill(i)}</c:spPr><c:invertIfNegative val="0"/>`
          : chart.type === "line"
            ? `<c:spPr><a:ln w="28575" cap="rnd">${fill(i)}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr>${fill(i)}</c:spPr></c:marker>`
            : s.values.map((_, n) => `<c:dPt><c:idx val="${n}"/><c:bubble3D val="0"/><c:spPr>${fill(n)}</c:spPr></c:dPt>`).join("");
      const known = !s.values.includes(undefined);
      return (
        `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx>${texts(cells(s.col, chart.header), [s.name])}</c:tx>${look}` +
        (chart.labels ? `<c:cat>${texts(cells(chart.labels.col, chart.from, chart.to), chart.labels.texts)}</c:cat>` : "") +
        `<c:val><c:numRef><c:f>${cells(s.col, chart.from, chart.to)}</c:f>` +
        // Without all its values the file leaves them out, and Excel reads the cells when it opens.
        (known
          ? `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${s.values.length}"/>${s.values.map((v, n) => (v === null ? "" : `<c:pt idx="${n}"><c:v>${v}</c:v></c:pt>`)).join("")}</c:numCache>`
          : "") +
        `</c:numRef></c:val>${chart.type === "line" ? '<c:smooth val="0"/>' : ""}</c:ser>`
      );
    })
    .join("");
  const grey = '<a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill>';
  const axes =
    `<c:catAx><c:axId val="111111111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:spPr><a:ln w="9525">${grey}</a:ln></c:spPr><c:crossAx val="222222222"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>` +
    `<c:valAx><c:axId val="222222222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines><c:spPr><a:ln w="9525">${grey}</a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr><c:crossAx val="111111111"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
  const ids = '<c:axId val="111111111"/><c:axId val="222222222"/>';
  const plot =
    chart.type === "bar"
      ? `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}<c:gapWidth val="60"/>${ids}</c:barChart>${axes}`
      : chart.type === "line"
        ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/>${ids}</c:lineChart>${axes}`
        : `<c:pieChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/></c:pieChart>`;
  const title = chart.title
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:pPr><a:defRPr sz="1400" b="0"/></a:pPr><a:r><a:rPr lang="en-US" sz="1400" b="0"/><a:t>${esc(chart.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`
    : "";
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="${NS_CHART}" xmlns:a="${NS_DRAW}" xmlns:r="${NS_REL}"><c:roundedCorners val="0"/><c:chart>${title}` +
    `<c:autoTitleDeleted val="${chart.title ? 0 : 1}"/><c:plotArea><c:layout/>${plot}</c:plotArea>` +
    (chart.series.length > 1 || chart.type === "pie" ? '<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>' : "") +
    // Hidden rows count here, as they do in GleamSuite.
    '<c:plotVisOnly val="0"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>'
  );
}

/** A one-pixel picture that holds a chart's place while the workbook is written. */
export const PLACEHOLDER = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** Puts the charts where their placeholders are. `media` names each placeholder's picture in the file ("image3.png"). */
export async function placeCharts(zip: JSZip, charts: { media: string; name: string; content: ChartContent }[]): Promise<void> {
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
          `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${shape}" name="${esc(chart.name)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${NS_CHART}"><c:chart xmlns:c="${NS_CHART}" xmlns:r="${NS_REL}" r:id="${id}"/></a:graphicData></a:graphic></xdr:graphicFrame>`,
      );
      rels = rels.replace(rel, `<Relationship Id="${id}" Type="${NS_REL}/chart" Target="../charts/chart${number}.xml"/>`);
      zip.file(`xl/charts/chart${number}.xml`, chartXml(chart.content));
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
  type: ChartDef["type"];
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
  /** Charts shown as a plainer kind: stacked, 3D, area or doughnut. */
  simplified: number;
}

const EMU = 9525;
const all = (node: Document | Element, name: string) => Array.from(node.getElementsByTagNameNS("*", name)) as Element[];
const child = (node: Element | undefined, name: string) =>
  node ? (Array.from(node.childNodes) as Element[]).find((n) => n.nodeType === 1 && n.localName === name) : undefined;
const childText = (node: Element | undefined, name: string) => child(node, name)?.textContent ?? "";
const val = (node: Element | undefined) => node?.getAttribute("val") ?? "";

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

const KINDS: Record<string, { type: ChartDef["type"]; plain: boolean }> = {
  barChart: { type: "bar", plain: true },
  bar3DChart: { type: "bar", plain: false },
  lineChart: { type: "line", plain: true },
  line3DChart: { type: "line", plain: false },
  areaChart: { type: "line", plain: false },
  area3DChart: { type: "line", plain: false },
  pieChart: { type: "pie", plain: true },
  pie3DChart: { type: "pie", plain: false },
  ofPieChart: { type: "pie", plain: false },
  doughnutChart: { type: "pie", plain: false },
};

/** "'My tab'!$B$2:$B$9" as a tab name and a range. */
function readRef(ref: string | undefined): { sheet: string; range: CellRange } | null {
  const hit = /^(?:'((?:[^']|'')+)'|([^'!(),]+))!(\$?[A-Z]+\$?\d+(?::\$?[A-Z]+\$?\d+)?)$/i.exec((ref ?? "").trim());
  const range = hit && parseRangeA1(hit[3]!.replace(/\$/g, ""));
  return range ? { sheet: hit[1]?.replace(/''/g, "'") ?? hit[2]!, range } : null;
}

/** The block of cells a chart covers, when its data is laid out as GleamSuite reads it: columns side by side, names above, labels left. */
function dataBlock(series: Element[]): { sheet: string; range: CellRange } | null {
  const ref = (s: Element, part: string) => {
    const node = child(s, part);
    return node ? readRef(all(node, "f")[0]?.textContent ?? "") : undefined;
  };
  const values = series.map((s) => ref(s, "val"));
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
    const name = ref(s, "tx");
    if (name !== undefined && !(here(name) && name.range.r1 === r1 - 1 && name.range.r2 === r1 - 1)) return null;
  }
  const labels = ref(series[0]!, "cat");
  if (labels === undefined) return cols.length === 1 ? { sheet, range: { r1: r1 - 1, c1: cols[0]!, r2, c2: cols[0]! } } : null;
  if (!here(labels) || labels.range.c1 !== cols[0]! - 1 || labels.range.r1 !== r1) return null;
  return { sheet, range: { r1: r1 - 1, c1: labels.range.c1, r2, c2: cols[cols.length - 1]! } };
}

function readChart(xml: Document): { type: ChartDef["type"]; title: string; sheet: string; range: CellRange; plain: boolean } | null {
  const chart = all(xml, "chart")[0];
  const plot = child(chart, "plotArea");
  if (!chart || !plot) return null;
  const drawn = (Array.from(plot.childNodes) as Element[]).filter((n) => n.nodeType === 1 && /Chart$/.test(n.localName));
  const kind = drawn.length === 1 ? KINDS[drawn[0]!.localName] : undefined;
  if (!kind) return null;
  const series = (Array.from(drawn[0]!.childNodes) as Element[]).filter((n) => n.nodeType === 1 && n.localName === "ser");
  const data = dataBlock(kind.type === "pie" ? series.slice(0, 1) : series);
  if (!data) return null;
  const title = child(chart, "title");
  const words = title ? all(title, "t").map((t) => t.textContent ?? "").join("") || (all(title, "v")[0]?.textContent ?? "") : "";
  const stacked = /stacked/i.test(val(child(drawn[0], "grouping")));
  return { type: kind.type, title: words.trim().slice(0, 120), ...data, plain: kind.plain && !stacked };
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
          const read = xml && readChart(xml);
          if (!read || anchor.localName === "absoluteAnchor") {
            found.skipped++;
            continue;
          }
          if (!read.plain) found.simplified++;
          const ext = child(anchor, "ext");
          found.charts.push({
            type: read.type,
            title: read.title,
            range: read.range,
            sheet: read.sheet,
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
