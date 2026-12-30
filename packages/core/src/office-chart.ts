/*
 * A chart as Excel, PowerPoint and Word know it: a real one, which can be selected, restyled and given other numbers
 * there. Only the chart's own part of the file is written here; the file around it is up to whoever makes it.
 */
import {
  averageOf, chartNumbers, chartTitle, hasAverage, hasTarget, lookOfChart, placeOf, placeTotals, type ChartColors, type ChartData, type ChartKind, type ChartLook, type ChartUnit,
} from "./chart";

export const OFFICE_NS = {
  chart: "http://schemas.openxmlformats.org/drawingml/2006/chart",
  draw: "http://schemas.openxmlformats.org/drawingml/2006/main",
  rel: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
} as const;
/** The mark under which GleamSuite keeps what Office has no place for, such as a title that counts itself. Office passes over it. */
export const GLEAM_EXT = "{6B1F5C1E-7A0B-4C53-9E57-6C8B2E6F1A90}";
const NS_GLEAM = "https://gleamsuite.cloud/ns/chart";

export const escapeXml = (s: string) =>
  // Control characters may not appear in XML at all.
  // eslint-disable-next-line no-control-regex
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export interface OfficeSeries {
  name: string;
  /** Where in the workbook the name and the values are, as "Sheet!$B$1". Without it they are written into the chart itself. */
  nameRef?: string;
  ref?: string;
  /** A value of undefined is not known here, such as a formula in a file that is not open; Excel works it out. */
  values: (number | null | undefined)[];
}
export interface OfficeChart {
  type: ChartKind;
  look: ChartLook;
  /** As it was typed, with its places for numbers. */
  title: string;
  series: OfficeSeries[];
  labels: { texts: string[]; ref?: string } | null;
  /** For a chart of points: the first column as numbers. */
  xs?: { values: (number | null)[]; ref?: string };
  xName?: string;
  unit?: ChartUnit;
  /** Where the title is read from when it shows one number large. */
  numberRef?: string;
  style: { colors: ChartColors; font?: string; /** In points. */ size: number; titleSize: number; numberSize?: number };
  /** What stands out as a series of its own, so that it can come after the others. The one before it leaves its place empty. */
  lit?: OfficeSeries;
  /** Where the title begins, as a share of the chart. Without it Office puts it in the middle. */
  titleAt?: { x: number; y: number };
  /** What the chart lies on, when that is not what is behind it. */
  fill?: string;
  /** How it comes in when presenting, when not by itself. Office has no word for it, so it is kept beside the rest. */
  play?: "steps" | "none";
  /** The part of the file with the numbers, for PowerPoint. */
  externalData?: string;
  /** Series that stand for a line across: at the average or at the goal. */
  lines?: { name: string; nameRef?: string; ref?: string; /** Unknown when it depends on formulas of a file that is not open. */ value: number | undefined }[];
}

/** The number format of a unit, as spreadsheets write it. */
export function unitFormat(unit: ChartUnit | undefined): string {
  if (!unit) return "General";
  if (unit.percent) return "0%";
  const quoted = (s: string | undefined) => (s ? `"${s.replace(/"/g, "")}"` : "");
  return `${quoted(unit.before)}#,##0.##${quoted(unit.after)}`.replace("#,##0.##", unit.decimals === 0 || unit.before ? "#,##0" : "General");
}

/** The unit a number format puts around a value: the other way round from `unitFormat`. */
export function unitOfFormat(format: string): ChartUnit | undefined {
  const first = format.split(";")[0]!.replace(/\[\$([^\]-]*)[^\]]*\]/g, '"$1"').replace(/\[[^\]]*\]|[_*]./g, "").replace(/\\(.)/g, '"$1"');
  const at = /General|[#0?][#0?,.]*/i.exec(first.replace(/"[^"]*"/g, (q) => " ".repeat(q.length)));
  if (!at || /[ymdhs]/i.test(first.replace(/"[^"]*"|General/gi, ""))) return undefined;
  const before = first.slice(0, at.index).replace(/["()+-]/g, "").trim();
  const after = first.slice(at.index + at[0].length).replace(/["()]/g, "").trimEnd();
  if (after.trim() === "%") return first.includes('"%') ? { after: "%" } : { percent: true };
  if (before.length > 4 || after.length > 6 || (!before && !after)) return undefined;
  return { ...(before ? { before } : {}), ...(after ? { after } : {}) };
}

const hex = (color: string) => (/^#?([0-9a-f]{6})$/i.exec(color)?.[1] ?? "888888").toUpperCase();
const solid = (color: string, alpha?: number) => `<a:solidFill><a:srgbClr val="${hex(color)}">${alpha === undefined ? "" : `<a:alpha val="${Math.round(alpha * 100_000)}"/>`}</a:srgbClr></a:solidFill>`;
const NOTHING = "<a:noFill/><a:ln><a:noFill/></a:ln>";
const EMU_PT = 12_700;

/** What an Office file cannot say about a chart, in words. */
export function officeLoses(type: ChartKind, look: ChartLook, sortedInFile = false): string[] {
  return [
    ...(type === "sideways" && look.average ? ["the average line in a chart of sideways bars"] : []),
    ...(type === "sideways" && look.target !== undefined ? ["the goal line in a chart of sideways bars"] : []),
    ...(look.sorted && !sortedInFile ? ["the order of a chart with the largest first"] : []),
  ];
}

/** The lines across a chart, with their value. */
export function linesAcross(data: ChartData, type: ChartKind, look: ChartLook): { name: string; value: number }[] {
  if (type === "sideways") return [];
  return [
    ...(hasAverage(data, type, look) ? [{ name: "Average", value: averageOf(data, type) }] : []),
    ...(hasTarget(type, look) ? [{ name: "Goal", value: look.target! }] : []),
  ];
}

export function officeChartXml(chart: OfficeChart): string {
  const { type, look, style } = chart;
  const { colors } = style;
  const color = (i: number) => colors.series[i % colors.series.length]!;
  const data: ChartData = {
    categories: chart.labels?.texts ?? chart.series[0]?.values.map((_, i) => String(i + 1)) ?? [],
    series: chart.series.map((s) => ({ name: s.name, values: s.values.map((v, i) => v ?? chart.lit?.values[i] ?? null) })),
    ...(chart.unit ? { unit: chart.unit } : {}),
  };
  const own = placeOf(data, type, look.highlight);
  const format = unitFormat(chart.unit);
  const several = chart.series.length > 1;
  const { lit } = chart;
  /** Whether what stands out is one of the points of its series. */
  const within = own >= 0 && !several && !lit;
  const font = (size = style.size, ink = colors.muted, bold = false) =>
    `<a:defRPr sz="${Math.round(size * 100)}" b="${bold ? 1 : 0}">${solid(ink)}${style.font ? `<a:latin typeface="${escapeXml(style.font)}"/><a:cs typeface="${escapeXml(style.font)}"/>` : ""}</a:defRPr>`;
  const text = (size?: number, ink?: string, bold?: boolean) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${font(size, ink, bold)}</a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;

  /* where the values are */
  const strings = (list: string[], ref?: string) => {
    const points = `<c:ptCount val="${list.length}"/>${list.map((t, i) => (t ? `<c:pt idx="${i}"><c:v>${escapeXml(t)}</c:v></c:pt>` : "")).join("")}`;
    return ref ? `<c:strRef><c:f>${escapeXml(ref)}</c:f><c:strCache>${points}</c:strCache></c:strRef>` : `<c:strLit>${points}</c:strLit>`;
  };
  const numbers = (list: (number | null | undefined)[], ref?: string) => {
    const points = `<c:formatCode>${escapeXml(format)}</c:formatCode><c:ptCount val="${list.length}"/>${list.map((v, i) => (v === null || v === undefined ? "" : `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`)).join("")}`;
    // Without all its values the file leaves them out, and Excel reads the cells when it opens.
    return ref ? `<c:numRef><c:f>${escapeXml(ref)}</c:f>${list.includes(undefined) ? "" : `<c:numCache>${points}</c:numCache>`}</c:numRef>` : `<c:numLit>${points}</c:numLit>`;
  };
  const named = (s: { name: string; nameRef?: string }) => `<c:tx>${s.nameRef ? strings([s.name], s.nameRef) : `<c:v>${escapeXml(s.name)}</c:v>`}</c:tx>`;
  const cat = chart.labels ? `<c:cat>${strings(chart.labels.texts, chart.labels.ref)}</c:cat>` : "";

  /* the values written on the chart */
  const flags = (value: boolean, more: { cat?: boolean; ser?: boolean; percent?: boolean } = {}) =>
    `<c:showLegendKey val="0"/><c:showVal val="${value ? 1 : 0}"/><c:showCatName val="${more.cat ? 1 : 0}"/><c:showSerName val="${more.ser ? 1 : 0}"/><c:showPercent val="${more.percent ? 1 : 0}"/><c:showBubbleSize val="0"/>`;
  const said = (where: string | null, strong: boolean, more: Parameters<typeof flags>[1] = {}, value = true, ink = colors.ink) =>
    `<c:numFmt formatCode="${escapeXml(more.percent ? "0%" : format)}" sourceLinked="${format === "General" && !more.percent ? 1 : 0}"/><c:spPr>${NOTHING}</c:spPr>${text(strong ? style.size * 1.2 : style.size, ink, strong)}${where ? `<c:dLblPos val="${where}"/>` : ""}${flags(value, more)}`;
  const labels = (one: string, all: string | null) => (one || all ? `<c:dLbls>${one}${all ?? flags(false)}</c:dLbls>` : "");
  const across = linesAcross(data, type, look);
  const few = chart.series.length === 1 && data.categories.length <= 6 && own < 0 && !across.length;
  const writes = look.labels === "all" || (look.labels !== "none" && (few || type === "sideways") && !several);

  const lines = chart.lines ?? across;
  let id = 0;
  const head = (s: OfficeSeries | { name: string; nameRef?: string }) => `<c:ser><c:idx val="${id}"/><c:order val="${id++}"/>${named(s)}`;
  const at = (where: string | null) => (own >= 0 && look.labels !== "none" ? `<c:dLbl><c:idx val="${own}"/>${said(where, true)}</c:dLbl>` : "");
  const bar = (s: OfficeSeries, i: number, where: string) =>
    `${head(s)}<c:spPr>${solid(own >= 0 && !several ? colors.quiet : color(i))}</c:spPr><c:invertIfNegative val="0"/>` +
    (within ? `<c:dPt><c:idx val="${own}"/><c:invertIfNegative val="0"/><c:bubble3D val="0"/><c:spPr>${solid(color(0))}</c:spPr></c:dPt>` : "") +
    labels(within ? at(where) : "", writes ? said(where, false) : null) +
    `${cat}<c:val>${numbers(s.values, s.ref)}</c:val></c:ser>`;
  /** The one that stands out by itself: a bar in the gap, or a dot on the line. */
  const litBar = (where: string) =>
    lit ? `${head(lit)}<c:spPr>${solid(color(0))}</c:spPr><c:invertIfNegative val="0"/>${labels(at(where), null)}${cat}<c:val>${numbers(lit.values, lit.ref)}</c:val></c:ser>` : "";
  const litDot = () =>
    lit ? `${head(lit)}<c:spPr><a:ln w="19050"><a:noFill/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="10"/><c:spPr>${solid(color(0))}<a:ln w="19050">${solid(colors.ground)}</a:ln></c:spPr></c:marker>${labels(at("t"), null)}${cat}<c:val>${numbers(lit.values, lit.ref)}</c:val><c:smooth val="0"/></c:ser>` : "";
  const line = (s: OfficeSeries, i: number, dots: boolean) =>
    `${head(s)}<c:spPr><a:ln w="${Math.round(2.25 * EMU_PT)}" cap="rnd">${solid(color(i))}<a:round/></a:ln></c:spPr>` +
    (dots ? `<c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr>${solid(color(i))}<a:ln w="9525">${solid(colors.ground)}</a:ln></c:spPr></c:marker>` : '<c:marker><c:symbol val="none"/></c:marker>') +
    (within ? `<c:dPt><c:idx val="${own}"/><c:marker><c:symbol val="circle"/><c:size val="10"/><c:spPr>${solid(color(i))}<a:ln w="19050">${solid(colors.ground)}</a:ln></c:spPr></c:marker><c:bubble3D val="0"/></c:dPt>` : "") +
    labels(within ? at("t") : "", writes && !several ? said("t", false) : null) +
    `${cat}<c:val>${numbers(s.values, s.ref)}</c:val><c:smooth val="0"/></c:ser>`;
  const rule = (s: NonNullable<OfficeChart["lines"]>[number]) => {
    const n = data.categories.length;
    // Of two lines the lower one has its name below, so that they do not meet.
    const lower = lines.some((other) => other !== s && other.value !== undefined && s.value !== undefined && other.value > s.value);
    return (
      `${head(s)}<c:spPr><a:ln w="${Math.round(1.5 * EMU_PT)}" cap="rnd">${solid(colors.muted)}<a:prstDash val="dash"/><a:round/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>` +
      labels(`<c:dLbl><c:idx val="0"/>${said(lower ? "b" : "t", false, { ser: true }, true, colors.muted).replace("<a:bodyPr/>", '<a:bodyPr wrap="none"/>')}<c:separator> </c:separator></c:dLbl>`, null) +
      `${cat}<c:val>${numbers(Array<number | undefined>(n).fill(s.value), s.ref)}</c:val><c:smooth val="0"/></c:ser>`
    );
  };
  const slices = (s: OfficeSeries, where: string | null) =>
    head(s) +
    s.values.map((_, n) => `<c:dPt><c:idx val="${n}"/><c:bubble3D val="0"/><c:spPr>${solid(own < 0 ? color(n) : n === own ? color(0) : colors.quiet)}<a:ln w="19050">${solid(colors.ground)}</a:ln></c:spPr></c:dPt>`).join("") +
    (look.labels === "none" ? "" : where ? `<c:dLbls>${said(where, false, { cat: true, percent: true }, false)}<c:separator> </c:separator><c:showLeaderLines val="1"/></c:dLbls>` : own >= 0 ? `<c:dLbls><c:dLbl><c:idx val="${own}"/>${said(null, true, { percent: true }, false)}</c:dLbl>${flags(false)}<c:showLeaderLines val="0"/></c:dLbls>` : "") +
    `${cat}<c:val>${numbers(s.values, s.ref)}</c:val></c:ser>`;

  /* the axes */
  const stroke = (c: string) => `<c:spPr><a:ln w="9525">${solid(c)}</a:ln></c:spPr>`;
  const axis = { cat: "111111111", val: "222222222" };
  const ids = `<c:axId val="${axis.cat}"/><c:axId val="${axis.val}"/>`;
  const bare = type === "number";
  const catAx = (side: "b" | "l") =>
    `<c:catAx><c:axId val="${axis.cat}"/><c:scaling><c:orientation val="${side === "l" ? "maxMin" : "minMax"}"/></c:scaling><c:delete val="${bare ? 1 : 0}"/><c:axPos val="${side}"/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/>${stroke(colors.quiet)}${text()}<c:crossAx val="${axis.val}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`;
  const valAx = (side: "b" | "l", me = axis.val, other = axis.cat, more: { title?: string; hidden?: boolean; format?: string } = {}) =>
    `<c:valAx><c:axId val="${me}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="${more.hidden ? 1 : 0}"/><c:axPos val="${side}"/>${more.hidden || me === axis.cat ? "" : `<c:majorGridlines>${stroke(colors.line)}</c:majorGridlines>`}` +
    (more.title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:pPr>${font()}</a:pPr><a:r><a:rPr lang="en-US" sz="${Math.round(style.size * 100)}" b="0">${solid(colors.muted)}</a:rPr><a:t>${escapeXml(more.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>` : "") +
    `<c:numFmt formatCode="${escapeXml(more.format ?? format)}" sourceLinked="${(more.format ?? format) === "General" ? 1 : 0}"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="${me === axis.cat ? "low" : "nextTo"}"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${text()}<c:crossAx val="${other}"/><c:crosses val="autoZero"/><c:crossBetween val="${type === "scatter" ? "midCat" : "between"}"/></c:valAx>`;

  const onTop = !!lit && type === "area";
  const ruled = lines.length || onTop ? () => `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${onTop ? litDot() : ""}${lines.map(rule).join("")}<c:marker val="1"/>${ids}</c:lineChart>` : () => "";
  const first = chart.series[0]!;
  const plot = (): string => {
    switch (type) {
      case "bar":
        return `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${chart.series.map((s, i) => bar(s, i, "outEnd")).join("")}${litBar("outEnd")}<c:gapWidth val="60"/>${lit ? '<c:overlap val="100"/>' : ""}${ids}</c:barChart>${ruled()}${catAx("b")}${valAx("l")}`;
      case "stacked":
      case "sideways": {
        const side = type === "sideways";
        // Only a stack puts its values inside; at the end of one there is no place for them in Office.
        const together = several || !side;
        return `<c:barChart><c:barDir val="${side ? "bar" : "col"}"/><c:grouping val="${together ? "stacked" : "clustered"}"/><c:varyColors val="0"/>${chart.series.map((s, i) => bar(s, i, together ? "ctr" : "outEnd")).join("")}${litBar(together ? "ctr" : "outEnd")}<c:gapWidth val="${side ? 45 : 60}"/>${together || lit ? '<c:overlap val="100"/>' : ""}${ids}</c:barChart>${ruled()}${catAx(side ? "l" : "b")}${valAx(side ? "b" : "l", undefined, undefined, { hidden: side })}`;
      }
      case "combo": {
        const last = several ? chart.series.length - 1 : -1;
        const bars = chart.series.filter((_, i) => i !== last);
        return `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${bars.map((s, i) => bar(s, i, "outEnd")).join("")}${litBar("outEnd")}<c:gapWidth val="60"/>${lit ? '<c:overlap val="100"/>' : ""}${ids}</c:barChart>${last < 0 ? ruled() : `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${line(chart.series[last]!, last, true)}${lines.map(rule).join("")}<c:marker val="1"/>${ids}</c:lineChart>`}${catAx("b")}${valAx("l")}`;
      }
      case "line":
        return `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${chart.series.map((s, i) => line(s, i, data.categories.length <= 40)).join("")}${litDot()}${lines.map(rule).join("")}<c:marker val="1"/>${ids}</c:lineChart>${catAx("b")}${valAx("l")}`;
      case "area":
      case "number": {
        const shown = type === "number" ? [first] : chart.series;
        const areas = shown
          .map((s, i) => `${head(s)}<c:spPr>${solid(color(i), 0.18)}<a:ln w="${Math.round(2 * EMU_PT)}" cap="rnd">${solid(color(i))}<a:round/></a:ln></c:spPr>${type === "area" && !several ? labels(within && look.labels !== "none" ? `<c:dLbl><c:idx val="${own}"/>${said(null, true)}</c:dLbl>` : "", look.labels === "all" ? said(null, false) : null) : ""}${cat}<c:val>${numbers(s.values, s.ref)}</c:val></c:ser>`)
          .join("");
        return `<c:areaChart><c:grouping val="standard"/><c:varyColors val="0"/>${areas}${ids}</c:areaChart>${type === "area" ? ruled() : ""}${catAx("b")}${valAx("l", undefined, undefined, { hidden: bare })}`;
      }
      case "scatter": {
        const dots = chart.series
          .map((s, i) => {
            const dot = (c: string, size: number) => `<c:marker><c:symbol val="circle"/><c:size val="${size}"/><c:spPr>${solid(c)}<a:ln w="9525">${solid(colors.ground)}</a:ln></c:spPr></c:marker>`;
            return `${head(s)}<c:spPr><a:ln w="19050"><a:noFill/></a:ln></c:spPr>${dot(own >= 0 ? colors.quiet : color(i), 8)}${own >= 0 && !lit ? `<c:dPt><c:idx val="${own}"/>${dot(color(i), 11)}<c:bubble3D val="0"/></c:dPt>` : ""}<c:xVal>${numbers(chart.xs?.values ?? [], chart.xs?.ref)}</c:xVal><c:yVal>${numbers(s.values, s.ref)}</c:yVal><c:smooth val="0"/></c:ser>`;
          })
          .join("") + (lit ? litDot().replace(cat, `<c:xVal>${numbers(chart.xs?.values ?? [], chart.xs?.ref)}</c:xVal>`).replace("<c:val>", "<c:yVal>").replace("</c:val>", "</c:yVal>") : "");
        return `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${dots}${ids}</c:scatterChart>${valAx("b", axis.cat, axis.val, { title: chart.xName, format: "General" })}${valAx("l", axis.val, axis.cat, { title: several ? undefined : first.name })}`;
      }
      case "pie":
        return `<c:pieChart><c:varyColors val="1"/>${slices(first, "outEnd")}<c:firstSliceAng val="0"/></c:pieChart>`;
      case "ring":
        return `<c:doughnutChart><c:varyColors val="1"/>${slices(first, null)}<c:firstSliceAng val="0"/><c:holeSize val="64"/></c:doughnutChart>`;
    }
  };

  /* the title, and the large number that stands in its place */
  const counted = chartTitle(chart.title, data, type, look);
  const placed = chart.titleAt ? `<c:layout><c:manualLayout><c:xMode val="edge"/><c:yMode val="edge"/><c:x val="${chart.titleAt.x.toFixed(4)}"/><c:y val="${chart.titleAt.y.toFixed(4)}"/></c:manualLayout></c:layout>` : "";
  const large = style.numberSize ?? style.titleSize * 2.4;
  const rich = (parts: { words: string; size: number; ink: string; bold: boolean }[], left = !!chart.titleAt) =>
    `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/>${parts.map((p) => `<a:p><a:pPr${left ? ' algn="l"' : ""}>${font(p.size, p.ink, p.bold)}</a:pPr><a:r><a:rPr lang="en-US" sz="${Math.round(p.size * 100)}" b="${p.bold ? 1 : 0}">${solid(p.ink)}${style.font ? `<a:latin typeface="${escapeXml(style.font)}"/>` : ""}</a:rPr><a:t>${escapeXml(p.words)}</a:t></a:r></a:p>`).join("")}</c:rich></c:tx>${placed}<c:overlay val="0"/></c:title>`;
  let title = counted ? rich([{ words: counted, size: style.titleSize, ink: colors.ink, bold: true }]) : "";
  if (bare) {
    const known = placeTotals(data, type).filter((v): v is number => v !== null);
    const sum = known.reduce((a, b) => a + b, 0);
    const value = look.show === "total" ? sum : look.show === "average" ? sum / (known.length || 1) : (known.at(-1) ?? 0);
    const words = chartNumbers(chart.unit).full(Math.round(value * 100) / 100);
    title =
      chart.numberRef && !counted && !look.show
        ? // Read from its cell, so that it follows the workbook.
          `<c:title><c:tx>${strings([words], chart.numberRef)}</c:tx>${placed}<c:overlay val="0"/><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${font(large, colors.ink, true)}</a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr></c:title>`
        : rich([...(counted ? [{ words: counted, size: style.titleSize, ink: colors.muted, bold: false }] : []), { words, size: large, ink: colors.ink, bold: true }]);
  }
  const legend = (several && type !== "pie" && type !== "ring" && !bare) || type === "ring";
  // The lines across say their own name.
  const hidden = legend ? lines.map((_, i) => `<c:legendEntry><c:idx val="${chart.series.length + i}"/><c:delete val="1"/></c:legendEntry>`).join("") : "";
  const kept = JSON.stringify({ v: 1, type, look: lookOfChart(look), title: chart.title, said: counted, ...(chart.play ? { play: chart.play } : {}) });
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="${OFFICE_NS.chart}" xmlns:a="${OFFICE_NS.draw}" xmlns:r="${OFFICE_NS.rel}"><c:roundedCorners val="0"/><c:chart>${title}` +
    `<c:autoTitleDeleted val="${title ? 0 : 1}"/><c:plotArea><c:layout/>${plot()}<c:spPr><a:noFill/></c:spPr></c:plotArea>` +
    (legend ? `<c:legend><c:legendPos val="${type === "ring" ? "r" : "t"}"/>${hidden}<c:overlay val="0"/>${text()}</c:legend>` : "") +
    // Hidden rows count here, as they do in GleamSuite.
    `<c:plotVisOnly val="0"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr>${chart.fill ? `${solid(chart.fill)}<a:ln><a:noFill/></a:ln>` : NOTHING}</c:spPr>${text()}` +
    (chart.externalData ? `<c:externalData r:id="${chart.externalData}"><c:autoUpdate val="0"/></c:externalData>` : "") +
    `<c:extLst><c:ext uri="${GLEAM_EXT}" xmlns:gs="${NS_GLEAM}"><gs:chart look="${escapeXml(kept)}"/></c:ext></c:extLst></c:chartSpace>`
  );
}
