import type JSZip from "jszip";
import { MAX_POINTS, MAX_SERIES, OFFICE_NS, officeChartXml, unitOfFormat, type SlideChart } from "@gleamsuite/core";
import { chartWorkbook, type SlideOfficeChart } from "@gleamsuite/core/slides";
import type { ReadChart } from "./readOffice";

/* A chart as the parts of a Word or PowerPoint file, and back. */

const CHART_MIME = "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";

/** Writes chart number `n` with the small workbook its numbers are changed in. `folder` is "ppt" or "word". */
export async function putChart(zip: JSZip, make: () => JSZip, folder: string, n: number, made: SlideOfficeChart): Promise<void> {
  const book = make();
  for (const [path, text] of Object.entries(chartWorkbook(made.rows, made.chart.unit))) book.file(path, text, { createFolders: false });
  const options = { createFolders: false };
  zip.file(`${folder}/embeddings/Chart${n}.xlsx`, await book.generateAsync({ type: "uint8array", compression: "DEFLATE" }), options);
  zip.file(`${folder}/charts/chart${n}.xml`, officeChartXml(made.chart), options);
  zip.file(
    `${folder}/charts/_rels/chart${n}.xml.rels`,
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${OFFICE_NS.rel}/package" Target="../embeddings/Chart${n}.xlsx"/></Relationships>`,
    options,
  );
}
/** The line of a part's relationships that points at chart `n`. */
export const chartRel = (n: number, target: string): string => `<Relationship Id="rIdChart${n}" Type="${OFFICE_NS.rel}/chart" Target="${target}"/>`;

/** Names charts 1 to `count` in the list of the file's contents. */
export async function nameCharts(zip: JSZip, folder: string, count: number): Promise<void> {
  if (!count) return;
  const path = "[Content_Types].xml";
  let types = await zip.file(path)!.async("string");
  if (!types.includes('Extension="xlsx"')) types = types.replace(/(<Types\b[^>]*>)/, '$1<Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/>');
  const names = Array.from({ length: count }, (_, i) => `<Override PartName="/${folder}/charts/chart${i + 1}.xml" ContentType="${CHART_MIME}"/>`);
  zip.file(path, types.replace("</Types>", `${names.join("")}</Types>`));
}

/** A category that is a date is written as a number of days. */
function dateLabel(text: string, format: string): string {
  const days = Number(text);
  if (!text.trim() || !Number.isFinite(days) || days < 1) return text;
  const code = format.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "").toLowerCase();
  if (!/[dmy]/.test(code) || /general/.test(code)) return text;
  const words: Intl.DateTimeFormatOptions = {
    ...(code.includes("d") ? { day: "numeric" } : {}), ...(/m/.test(code) ? { month: "short" } : {}), ...(code.includes("y") ? { year: "numeric" } : {}), timeZone: "UTC",
  };
  return new Intl.DateTimeFormat(undefined, words).format(new Date(Math.round((days - 25_569) * 86_400_000)));
}

/** A chart that was read, with its own copy of the numbers, and what of it could not be kept, in words. Null when it is empty. */
export function chartWithNumbers(read: ReadChart): { chart: SlideChart; left: string[] } | null {
  const first = read.series[0];
  if (!first) return null;
  const length = Math.max(...read.series.map((s) => s.values.length), first.labels.length);
  if (!length || !read.series.some((s) => s.values.some((v) => v !== null))) return null;
  const left = [
    ...(length > MAX_POINTS || read.series.length > MAX_SERIES ? [`chart rows after the first ${MAX_POINTS} and series after the first ${MAX_SERIES}`] : []),
    ...(read.plain ? [] : ["the 3D look of charts"]),
  ];
  const at = Array.from({ length: Math.min(MAX_POINTS, length) }, (_, i) => i);
  const unit = unitOfFormat(read.format);
  return {
    left,
    chart: {
      kind: read.type, title: read.title, ...read.look,
      data: {
        categories: at.map((i) => dateLabel(first.labels[i] ?? "", first.labelFormat ?? "").slice(0, 200) || String(i + 1)),
        series: read.series.slice(0, MAX_SERIES).map((s, i) => ({ name: s.name.slice(0, 200) || `Series ${i + 1}`, values: at.map((k) => s.values[k] ?? null) })),
        ...(first.xs ? { xs: at.map((i) => first.xs![i] ?? null) } : {}),
        ...(read.xName ? { xName: read.xName.slice(0, 200) } : {}),
        ...(unit ? { unit } : {}),
      },
    },
  };
}
