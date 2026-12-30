import {
  chartInWords, chartSlices, chartSteps, linesAcross, lookOfChart, orderOf, partText, placeOf, unitFormat, escapeXml, MAX_SERIES, officeLoses,
  type ChartData, type ChartPart, type MasterSlide, type OfficeChart, type SlideChart, type SlideElement,
} from "../index";
import { colToName } from "../formula";
import { chartsBefore, drawSlideChart, isChart, slideChartFrame } from "./chart";
import { isNoColor, toHex6, type SlideData } from "./model";

/*
 * Charts of a slide for PowerPoint, in two ways: as its own charts, with their numbers in a workbook and its own
 * animations, or drawn as shapes, which can fly from one slide to the next there (Morph) and look the same in a PDF.
 */

type ChartElement = SlideElement & { chart: SlideChart };
const pt = (px: number) => Math.round(px * 0.75 * 10) / 10;

/* --------------------------------- as a chart --------------------------------- */

type Cell = string | number | null | { f: string; v: number };
export interface SlideOfficeChart {
  chart: OfficeChart;
  /** The cells of its workbook, from A1. */
  rows: Cell[][];
  /** The parts it comes in with, one list for each tap; the first comes by itself. Empty when it stands still. */
  taps: ChartTap[][];
  by: "category" | "series";
  /** What it shows, in a sentence. */
  words: string;
}
interface ChartTap {
  /** The place in the row, or the number of the series. */
  at: number;
  how: Entrance;
}
type Entrance = "up" | "right" | "fade";

/** Over this many places, bars rise together: one after another would take too long. */
const ONE_BY_ONE = 40;

export function slideOfficeChart(el: ChartElement, background: string | undefined, master: MasterSlide, font: string): SlideOfficeChart {
  const { chart } = el;
  const { kind } = chart;
  const frame = slideChartFrame(el, background, master);
  const round = kind === "pie" || kind === "ring";
  const given = chart.data;
  // The order is made in the numbers themselves, as Office has no word for it.
  const slices = round ? chartSlices(given, chart.sorted) : [];
  const order = orderOf(given, kind, chart);
  const all = round ? [{ name: given.series[0]?.name ?? "", values: slices.map((s) => s.value) }] : given.series.slice(0, MAX_SERIES).map((s) => ({ name: s.name, values: order.map((i) => s.values[i] ?? null) }));
  const data: ChartData = {
    categories: round ? slices.map((s) => s.label) : order.map((i) => given.categories[i]!), series: all,
    ...(given.unit ? { unit: given.unit } : {}), ...(given.xs ? { xs: order.map((i) => given.xs![i] ?? null) } : {}), ...(given.xName ? { xName: given.xName } : {}),
  };
  const n = data.categories.length;
  const own = placeOf(given, kind, chart.highlight);
  const at = own < 0 ? -1 : round ? slices.findIndex((s) => s.at === own) : order.indexOf(own);
  const steps = chart.play === "steps" && chartSteps(given, kind, chart).length > 1;
  // What comes later has to be a series of its own.
  const apart = steps && at >= 0 && !round && all.length === 1;
  /** One number shows only the first. */
  const shown = kind === "number" ? 1 : all.length;
  const joined = kind === "bar" || kind === "stacked" || kind === "sideways" || kind === "scatter" || kind === "combo";
  const across = linesAcross(data, kind, chart);

  /* the workbook: labels, the series, the one that stands out, the lines across */
  const col = (c: number) => `$${colToName(c)}$2:$${colToName(c)}$${n + 1}`;
  const ref = (c: number) => `Sheet1!${col(c)}`;
  const nameRef = (c: number) => `Sheet1!$${colToName(c)}$1`;
  const values = all.map((s) => (apart && joined ? s.values.map((v, i) => (i === at ? null : v)) : s.values));
  const litName = apart ? data.categories[at]! : "";
  const lit = apart ? all[0]!.values.map((v, i) => (i === at ? v : null)) : null;
  const wide = all.length + (lit ? 1 : 0);
  const cells = `$B$2:$${colToName(apart && joined ? 2 : kind === "stacked" ? all.length : 1)}$${n + 1}`;
  const averaged = kind === "stacked" && all.length > 1 ? `SUM(${cells})/COUNT($B$2:$B$${n + 1})` : `AVERAGE(${cells})`;
  const first = kind === "scatter" ? (data.xs ?? []) : data.categories;
  const rows: Cell[][] = [
    [data.xName ?? "", ...all.map((s) => s.name), ...(lit ? [litName] : []), ...across.map((l) => l.name)],
    ...data.categories.map((_, i): Cell[] => [
      first[i] ?? null, ...values.map((v) => v[i] ?? null), ...(lit ? [lit[i]!] : []),
      ...across.map((l, k): Cell => (l.name === "Average" ? { f: averaged, v: l.value } : i ? { f: `$${colToName(1 + wide + k)}$2`, v: l.value } : l.value)),
    ]),
  ];

  const { colors, scale, title } = frame;
  const number = kind === "number" ? drawSlideChart(chart, frame).parts.find((p) => p.k === "v")?.size : undefined;
  const last = all[0]?.values.findLastIndex((v) => v !== null) ?? 0;
  const said = title?.text ?? "";
  const office: OfficeChart = {
    type: kind,
    look: lookOfChart(chart),
    title: chart.title,
    series: all.map((s, i) => ({ name: s.name, nameRef: nameRef(1 + i), ref: ref(1 + i), values: values[i]! })),
    labels: { texts: data.categories, ref: ref(0) },
    ...(kind === "scatter" ? { xs: { values: data.xs ?? [], ref: ref(0) }, xName: data.xName ?? "" } : {}),
    ...(data.unit ? { unit: data.unit } : {}),
    ...(lit ? { lit: { name: litName, nameRef: nameRef(1 + all.length), ref: ref(1 + all.length), values: lit } } : {}),
    lines: across.map((l, k) => ({ ...l, nameRef: nameRef(1 + wide + k), ref: ref(1 + wide + k) })),
    numberRef: `Sheet1!$B$${last + 2}`,
    style: { colors, font, size: pt(11 * scale), titleSize: pt(title?.fontSize ?? 14.5 * scale), ...(number ? { numberSize: pt(number) } : {}) },
    ...(el.align === "center" ? {} : { titleAt: { x: (title?.x ?? 0) / el.w, y: (title?.y ?? 0) / el.h } }),
    ...(isNoColor(el.fill) ? {} : { fill: toHex6(el.fill, "#ffffff") }),
    ...(chart.play ? { play: chart.play } : {}),
    externalData: "rId1",
  };

  /* how it comes in */
  const bars = kind === "bar" || kind === "stacked" || kind === "combo";
  const rise: Entrance = bars ? "up" : kind === "scatter" || round ? "fade" : "right";
  const each = (count: number, how: Entrance, from = 0): ChartTap[] => Array.from({ length: count }, (_, i) => ({ at: from + i, how }));
  const byPlace = round || (!steps && (bars || kind === "sideways") && n <= ONE_BY_ONE);
  let taps: ChartTap[][] = [];
  if (chart.play !== "none") {
    if (byPlace) taps = steps && at >= 0 ? [each(n, rise).filter((t) => t.at !== at), [{ at, how: rise }]] : [each(n, rise)];
    else if (!steps) taps = [[...each(shown, rise), ...each(across.length, "right", all.length)]];
    else
      taps = [
        ...(all.length > 1 && own < 0 ? each(all.length, rise).map((t) => [t]) : [each(shown, rise)]),
        ...(lit ? [[{ at: all.length, how: joined && kind !== "scatter" ? rise : ("fade" as const) }]] : []),
        ...each(across.length, "right", wide).map((t) => [t]),
      ];
  }
  return { chart: office, rows, taps, by: byPlace ? "category" : "series", words: chartInWords(given, kind, said) };
}

/** What a chart loses in a PowerPoint file, in words. */
export const slideChartLoses = (el: ChartElement): string[] => [
  ...officeLoses(el.chart.kind, el.chart, true),
  ...(el.rotation ? ["the turn of a chart"] : []),
];

/** The files of a small workbook with one tab, by their path in it. */
export function chartWorkbook(rows: Cell[][], unit: ChartData["unit"]): Record<string, string> {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const pack = "http://schemas.openxmlformats.org/package/2006";
  const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  const cell = (v: Cell, r: number, c: number): string => {
    const at = `r="${colToName(c)}${r + 1}"`;
    if (v === null || v === "") return "";
    if (typeof v === "string") return `<c ${at} t="inlineStr"><is><t xml:space="preserve">${escapeXml(v)}</t></is></c>`;
    const style = c ? ' s="1"' : "";
    return typeof v === "number" ? `<c ${at}${style}><v>${v}</v></c>` : `<c ${at}${style}><f>${escapeXml(v.f)}</f><v>${v.v}</v></c>`;
  };
  return {
    "[Content_Types].xml": `${head}<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${mime}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${mime}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${mime}.styles+xml"/></Types>`,
    "_rels/.rels": `${head}<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${head}<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${head}<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `${head}<styleSheet xmlns="${main}"><numFmts count="1"><numFmt numFmtId="164" formatCode="${escapeXml(unitFormat(unit))}"/></numFmts><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    "xl/worksheets/sheet1.xml": `${head}<worksheet xmlns="${main}"><cols><col min="1" max="1" width="22" customWidth="1"/></cols><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, i, c)).join("")}</row>`).join("")}</sheetData></worksheet>`,
  };
}

/* --------------------------------- animations --------------------------------- */

const EFFECT: Record<Entrance, { id: number; sub: number; filter: string }> = {
  up: { id: 22, sub: 4, filter: "wipe(down)" },
  right: { id: 22, sub: 8, filter: "wipe(left)" },
  fade: { id: 10, sub: 0, filter: "fade" },
};
/** One thing that comes in: a part of a chart, or a shape. */
export interface Arrival {
  shape: string;
  part?: { by: "category" | "series"; at: number };
  how: Entrance;
  /** Milliseconds after the ones before it began. */
  delay: number;
}
/** The arrivals of a chart, for `slideTiming`. */
export function chartArrivals({ taps, by }: Pick<SlideOfficeChart, "taps" | "by">, shape: string): Arrival[][] {
  return taps.map((tap) => {
    const each = by === "series" ? 0 : Math.min(90, 900 / Math.max(1, tap.length));
    return tap.map((t, i) => ({ shape, part: { by, at: t.at }, how: t.how, delay: Math.round(i * each) }));
  });
}
/** The timing of a slide: the first group begins by itself, and every further one waits for a tap. */
export function slideTiming(groups: Arrival[][]): string {
  const [auto = [], ...taps] = groups.filter((g, i) => !i || g.length);
  if (!auto.length && !taps.length) return "";
  let id = 2;
  const next = () => ++id;
  const come = (group: Arrival[], byItself: boolean): string => {
    const effects = (outer: { a: Arrival; k: number }): string => {
      const { a, k } = outer;
      const e = EFFECT[a.how];
      const target = `<p:tgtEl><p:spTgt spid="${a.shape}"${a.part ? `><p:graphicEl><a:chart seriesIdx="${a.part.by === "series" ? a.part.at : -3}" categoryIdx="${a.part.by === "category" ? a.part.at : -3}" bldStep="${a.part.by}"/></p:graphicEl></p:spTgt>` : "/>"}</p:tgtEl>`;
      const node = k ? "withEffect" : byItself ? "afterEffect" : "clickEffect";
      return (
        `<p:par><p:cTn id="${next()}" presetID="${e.id}" presetClass="entr" presetSubtype="${e.sub}" fill="hold" grpId="0" nodeType="${node}"><p:stCondLst><p:cond delay="${a.delay}"/></p:stCondLst><p:childTnLst>` +
        `<p:set><p:cBhvr><p:cTn id="${next()}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>${target}<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>` +
        `<p:animEffect transition="in" filter="${e.filter}"><p:cBhvr><p:cTn id="${next()}" dur="600"/>${target}</p:cBhvr></p:animEffect></p:childTnLst></p:cTn></p:par>`
      );
    };
    const [one, two] = [next(), next()];
    return (
      `<p:par><p:cTn id="${one}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/>${byItself ? '<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>' : ""}</p:stCondLst><p:childTnLst>` +
      `<p:par><p:cTn id="${two}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${group.map((a, k) => effects({ a, k })).join("")}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`
    );
  };
  const main = [...(auto.length ? [come(auto, true)] : []), ...taps.map((g) => come(g, false))].join("");
  // Every shape that comes in is named once more, with the way it is taken apart.
  const built = new Map<string, Arrival>();
  for (const a of groups.flat()) if (!built.has(a.shape)) built.set(a.shape, a);
  const list = [...built.values()]
    .map((a) => (a.part ? `<p:bldGraphic spid="${a.shape}" grpId="0"><p:bldSub><a:bldChart bld="${a.part.by}" animBg="0"/></p:bldSub></p:bldGraphic>` : `<p:bldP spid="${a.shape}" grpId="0" animBg="1"/>`))
    .join("");
  const go = (tag: string, evt: string) => `<p:${tag}><p:cond evt="${evt}" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:${tag}>`;
  return (
    `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${main}</p:childTnLst></p:cTn>` +
    `${go("prevCondLst", "onPrev")}${go("nextCondLst", "onNext")}</p:seq></p:childTnLst></p:cTn></p:par></p:tnLst><p:bldLst>${list}</p:bldLst></p:timing>`
  );
}

/** How a slide comes in. "morph" lets shapes of the same name fly to their new place, and fades where PowerPoint is too old for that. */
export function transitionXml(how: "fade" | "slide" | "morph" | undefined): string {
  if (!how) return "";
  if (how !== "morph") return `<p:transition spd="med">${how === "fade" ? "<p:fade/>" : '<p:cover dir="l"/>'}</p:transition>`;
  return (
    '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:p159="http://schemas.microsoft.com/office/powerpoint/2015/09/main" Requires="p159">' +
    '<p:transition spd="slow" xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" p14:dur="1000"><p159:morph option="byObject"/></p:transition></mc:Choice>' +
    '<mc:Fallback><p:transition spd="slow"><p:fade/></p:transition></mc:Fallback></mc:AlternateContent>'
  );
}

/* --------------------------------- as shapes --------------------------------- */

export interface FlyingCharts {
  /** By the name they keep on every slide they are on. */
  names: Map<string, string>;
  /** Those that begin on this slide. */
  first: Set<string>;
}
/** For each slide, the charts that go on from one slide to the next while presenting. */
export function flyingCharts(slides: SlideData[]): FlyingCharts[] {
  let count = 0;
  let before: { data: SlideData; at: number } | null = null;
  const out = slides.map(() => ({ names: new Map<string, string>(), first: new Set<string>() }));
  slides.forEach((data, at) => {
    if (data.skip) return;
    if (before) {
      for (const [id, old] of chartsBefore(before.data.elements, data.elements.filter((e) => isChart(e) && e.chart.play !== "none"))) {
        const was = out[before.at]!;
        let name = was.names.get(old.id);
        if (!name) {
          name = `chart ${++count}`;
          was.names.set(old.id, name);
          was.first.add(old.id);
        }
        out[at]!.names.set(id, name);
      }
    }
    before = { data, at };
  });
  return out;
}

const EMU = 9525;
const emu = (px: number) => Math.round(px * EMU);

export interface ChartShapes {
  xml: string;
  /** For the first slide of a chart that flies on: its bars rise and its lines are drawn. */
  arrivals: Arrival[];
}
/** The chart as it is drawn on the slide, in shapes. `id` gives each a number, and `fly` the name under which PowerPoint finds it again on the next slide. */
export function chartShapes(el: ChartElement, background: string | undefined, master: MasterSlide, font: string, id: () => string, fly?: string): ChartShapes {
  const frame = slideChartFrame(el, background, master);
  const { plot } = frame;
  const [dx, dy] = [el.x + plot.x, el.y + plot.y];
  const { parts } = drawSlideChart(el.chart, frame);
  const words = escapeXml(chartInWords(el.chart.data, el.chart.kind, frame.title?.text ?? ""));
  const solid = (color: string, alpha = 1) => `<a:solidFill><a:srgbClr val="${toHex6(color, "#888888").slice(1).toUpperCase()}">${alpha < 1 ? `<a:alpha val="${Math.round(alpha * 100_000)}"/>` : ""}</a:srgbClr></a:solidFill>`;
  const arrivals: Arrival[] = [];
  let described = false;

  const draw = (m: ChartPart): string => {
    const v = m.v as Record<string, number>;
    const seen = v.o ?? 1;
    const number = id();
    const name = `name="${escapeXml(fly ? `!!${fly} ${m.k}` : m.k)}"${described ? "" : ` descr="${words}"`}`;
    described = true;
    const outline = (color: string | undefined, wide = 1, more = "") => (color ? `<a:ln w="${emu(wide)}" cap="rnd">${solid(color, seen)}${more}<a:round/></a:ln>` : "<a:ln><a:noFill/></a:ln>");
    const at = (x: number, y: number, w: number, h: number) => `<a:xfrm><a:off x="${emu(dx + x)}" y="${emu(dy + y)}"/><a:ext cx="${emu(Math.max(0, w))}" cy="${emu(Math.max(0, h))}"/></a:xfrm>`;
    const shape = (box: string, geometry: string, look: string, body = "", text = false) =>
      `<p:sp><p:nvSpPr><p:cNvPr id="${number}" ${name}/><p:cNvSpPr${text ? ' txBox="1"' : ""}/><p:nvPr/></p:nvSpPr><p:spPr>${box}${geometry}${look}</p:spPr>${body}</p:sp>`;
    const preset = (kind: string, adjust: number[] = []) => `<a:prstGeom prst="${kind}"><a:avLst>${adjust.map((a, i) => `<a:gd name="adj${adjust.length > 1 ? i + 1 : ""}" fmla="val ${Math.round(a)}"/>`).join("")}</a:avLst></a:prstGeom>`;
    const enters = (how: Entrance, delay = 0) => arrivals.push({ shape: number, how, delay });
    switch (m.t) {
      case "bar": {
        if (m.i !== undefined) enters(m.end === "left" || m.end === "right" ? "right" : "up", m.i * 60);
        const [w, h] = [Math.max(0, v.w!), Math.max(0, v.h!)];
        const r = Math.min(4, w / 2, h) / (Math.min(w, h) || 1);
        const upright = r > 0 && (m.end === "up" || m.end === "down");
        return shape(at(v.x!, v.y!, w, h), upright ? preset("round2SameRect", m.end === "up" ? [r * 100_000, 0] : [0, r * 100_000]) : preset("rect"), `${solid(m.fill!, seen)}${outline(undefined)}`);
      }
      case "dot":
        if (m.i !== undefined) enters("fade", 500);
        return shape(at(v.x! - v.r!, v.y! - v.r!, v.r! * 2, v.r! * 2), preset("ellipse"), `${solid(m.fill!, seen)}${outline(m.stroke, m.wide)}`);
      case "slice": {
        enters("fade", (m.i ?? 0) * 90);
        const box = at(v.cx! - v.r1!, v.cy! - v.r1!, v.r1! * 2, v.r1! * 2);
        const whole = v.a1! - v.a0! > Math.PI * 2 - 0.001;
        // Counted from three o'clock there, and from twelve here.
        const angle = (a: number) => ((((a * 180) / Math.PI - 90 + 360) % 360) * 60_000);
        const thick = ((v.r1! - v.r0!) / (v.r1! * 2)) * 100_000;
        const geometry = v.r0 ? (whole ? preset("donut", [thick]) : preset("blockArc", [angle(v.a0!), angle(v.a1!), thick])) : whole ? preset("ellipse") : preset("pie", [angle(v.a0!), angle(v.a1!)]);
        return shape(box, geometry, `${solid(m.fill!, seen)}${outline(m.stroke, m.wide)}`);
      }
      case "rule":
        return (
          `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${number}" ${name}/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${at(Math.min(v.x1!, v.x2!), Math.min(v.y1!, v.y2!), Math.abs(v.x2! - v.x1!), Math.abs(v.y2! - v.y1!))}` +
          `${preset("line")}${outline(m.stroke, m.wide, m.dash ? '<a:prstDash val="dash"/>' : "")}</p:spPr></p:cxnSp>`
        );
      case "line":
      case "area": {
        const p = m.v.p as number[];
        const xs = p.filter((_, i) => i % 2 === 0);
        const ys = p.filter((_, i) => i % 2 === 1);
        const base = m.t === "area" ? v.base! : Math.max(...ys);
        const [x0, y0] = [Math.min(...xs), Math.min(...ys, base)];
        const [w, h] = [Math.max(...xs) - x0, Math.max(...ys, base) - y0];
        const point = (x: number, y: number) => `<a:pt x="${emu(x - x0)}" y="${emu(y - y0)}"/>`;
        const way = xs.map((x, i) => (i ? `<a:lnTo>${point(x, ys[i]!)}</a:lnTo>` : `<a:moveTo>${point(x, ys[i]!)}</a:moveTo>`)).join("");
        const closed = m.t === "area" ? `<a:lnTo>${point(xs.at(-1)!, base)}</a:lnTo><a:lnTo>${point(xs[0]!, base)}</a:lnTo><a:close/>` : "";
        enters("right");
        return shape(
          at(x0, y0, w, h),
          `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="${emu(w)}" h="${emu(h)}"${closed ? "" : ' fill="none"'}>${way}${closed}</a:path></a:pathLst></a:custGeom>`,
          m.t === "area" ? `${solid(m.fill!, 0.16)}${outline(undefined)}` : `<a:noFill/>${outline(m.stroke, m.wide)}`,
        );
      }
      case "text": {
        const say = partText(m, m.v);
        const size = m.size ?? 11;
        const w = say.length * size * 0.62 + 4;
        const x = m.anchor === "middle" ? v.x! - w / 2 : m.anchor === "end" ? v.x! - w : v.x!;
        const side = m.anchor === "middle" ? "ctr" : m.anchor === "end" ? "r" : "l";
        if (m.i !== undefined) enters("fade", 500);
        const face = escapeXml(font);
        return shape(at(x, v.y! - size * 0.93, w, size * 1.2), preset("rect"), "<a:noFill/>",
          `<p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn="${side}"/><a:r><a:rPr lang="en-US" sz="${Math.round(size * 75)}" b="${m.bold ? 1 : 0}" dirty="0">${solid(m.fill!, seen)}<a:latin typeface="${face}"/><a:cs typeface="${face}"/></a:rPr><a:t>${escapeXml(say)}</a:t></a:r></a:p></p:txBody>`, true);
      }
    }
  };
  const card = isNoColor(el.fill) ? "" : `<p:sp><p:nvSpPr><p:cNvPr id="${id()}" name="${escapeXml(fly ? `!!${fly} card` : "card")}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(el.x)}" y="${emu(el.y)}"/><a:ext cx="${emu(el.w)}" cy="${emu(el.h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${solid(el.fill!)}<a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;
  return { xml: card + parts.map(draw).join(""), arrivals };
}
