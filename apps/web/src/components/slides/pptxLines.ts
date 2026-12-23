import {
  LINE_WIDTH, SHAPES, SHAPE_KINDS, SIDES, joinPoint, jointOf, linePoints, withEnds,
  type LineDash, type LineEnd, type LineJoin, type LineRoute, type ShapeKind, type SlideElement,
} from "@gleamsuite/core";
import { kid, num } from "./importText";

// Lines and shapes between here and PowerPoint. A line is written as a connector, so it stays attached there too.

const EMU = 9525;
const emu = (px: number) => Math.round(px * EMU);

const DASHES: Record<LineDash, string> = { dash: "dash", dot: "sysDot" };
export const dashType = (dash: LineDash | undefined) => (dash ? (DASHES[dash] as "dash" | "sysDot") : undefined);

/** One end of a line. PowerPoint sizes it by the width of the line: medium is three times that, large five. */
function endXml(tag: "headEnd" | "tailEnd", end: LineEnd | undefined, width: number): string {
  if (!end) return "";
  const size = (5 + width * 3) / width > 4 ? "lg" : "med";
  return `<a:${tag} type="${end === "dot" ? "oval" : "triangle"}" w="${size}" len="${size}"/>`;
}

/** The connector for a line. `ids` are the numbers of the slide's elements in the file. */
export function connectorXml(el: SlideElement, id: string, elements: SlideElement[], ids: Map<string, string>, color: string): string {
  const points = linePoints(el, elements);
  const [first, last] = [points[0]!, points[points.length - 1]!];
  const [dx, dy] = [last[0] - first[0], last[1] - first[1]];
  const corners = points.length - 2;
  // PowerPoint's angled lines leave to the right; one that leaves upwards or downwards is a turned one.
  const upright = corners > 0 && points[1]![1] !== first[1];
  const [long, wide] = upright ? [Math.abs(dy), Math.abs(dx)] : [Math.abs(dx), Math.abs(dy)];
  const [w, h] = corners > 0 ? [Math.max(1, long), Math.max(1, wide)] : [long, wide];
  const middle = [(first[0] + last[0]) / 2, (first[1] + last[1]) / 2] as const;
  const flips = upright ? [dy < 0, dx > 0] : [dx < 0, dy < 0];
  const xfrm = `<a:xfrm${upright ? ' rot="5400000"' : ""}${flips[0] ? ' flipH="1"' : ""}${flips[1] ? ' flipV="1"' : ""}><a:off x="${emu(middle[0] - w / 2)}" y="${emu(middle[1] - h / 2)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm>`;
  // Where the corners are, along the way out and across it, in 1/100000 of the box.
  const [a, b] = upright ? [1, 0] : [0, 1];
  const along = (p: readonly number[]) => ((p[a]! - first[a]!) / (last[a]! - first[a]! || 1)) * 100000;
  const across = (p: readonly number[]) => ((p[b]! - first[b]!) / (last[b]! - first[b]! || 1)) * 100000;
  const adjust = corners < 2 ? [] : [along(points[1]!), ...(corners > 2 ? [across(points[2]!)] : []), ...(corners > 3 ? [along(points[3]!)] : [])];
  const geometry = corners > 0 ? `${el.line?.route === "curved" ? "curved" : "bent"}Connector${corners + 1}` : "straightConnector1";
  const guides = adjust.map((v, i) => `<a:gd name="adj${i + 1}" fmla="val ${Math.round(v)}"/>`).join("");
  const join = (tag: string, j: LineJoin | undefined) => {
    const on = j && elements.find((e) => e.id === j.id);
    const place = on ? jointOf(on, j.side) : null;
    return on && place !== null && ids.has(on.id) ? `<a:${tag} id="${ids.get(on.id)}" idx="${place}"/>` : "";
  };
  const width = el.strokeWidth ?? LINE_WIDTH;
  return (
    `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="Connector ${id}"/><p:cNvCxnSpPr>${join("stCxn", el.line?.from)}${join("endCxn", el.line?.to)}</p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr>` +
    `<p:spPr>${xfrm}<a:prstGeom prst="${geometry}"><a:avLst>${guides}</a:avLst></a:prstGeom>` +
    `<a:ln w="${emu(width)}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill>${el.dash ? `<a:prstDash val="${DASHES[el.dash]}"/>` : ""}<a:round/>` +
    `${endXml("headEnd", el.line?.start, width)}${endXml("tailEnd", el.line?.end, width)}</a:ln></p:spPr></p:cxnSp>`
  );
}

/* --------------------------------- Reading --------------------------------- */

const KINDS = new Map<string, ShapeKind>(SHAPE_KINDS.map((k) => [SHAPES[k].ppt, k]));
/** PowerPoint shapes that come closest to one here. */
const ALIKE: Record<string, ShapeKind | "rect" | "ellipse"> = {
  round1Rect: "round", round2SameRect: "round", round2DiagRect: "round", flowChartAlternateProcess: "round", flowChartTerminator: "round",
  snip1Rect: "rect", snip2SameRect: "rect", snip2DiagRect: "rect", snipRoundRect: "rect", flowChartProcess: "rect", flowChartPredefinedProcess: "rect", flowChartInternalStorage: "rect",
  flowChartDocument: "rect", flowChartMultidocument: "rect", foldedCorner: "rect", bevel: "rect", frame: "rect", cube: "rect", plaque: "octagon",
  flowChartDecision: "diamond", flowChartInputOutput: "parallelogram", flowChartManualOperation: "trapezoid", flowChartPreparation: "hexagon", flowChartConnector: "ellipse",
  flowChartMagneticDisk: "cylinder", flowChartOffpageConnector: "pentagon", flowChartExtract: "triangle", wedgeRectCallout: "callout", wedgeEllipseCallout: "callout", cloudCallout: "cloud",
  star4: "star", star6: "star", star7: "star", star8: "star", mathPlus: "plus", donut: "ellipse", heptagon: "octagon", decagon: "octagon", dodecagon: "octagon",
  notchedRightArrow: "arrow-right", stripedRightArrow: "arrow-right", rightArrowCallout: "arrow-right", leftArrowCallout: "arrow-left", upArrowCallout: "arrow-up", downArrowCallout: "arrow-down",
};

/** The shape here for a PowerPoint one, or null when none is close. */
export function shapeFor(geometry: string | null | undefined): Pick<SlideElement, "type" | "shape"> | null {
  if (geometry === "rect" || geometry === "ellipse") return { type: geometry };
  const kind = geometry ? (KINDS.get(geometry) ?? ALIKE[geometry]) : undefined;
  return !kind ? null : kind === "rect" || kind === "ellipse" ? { type: kind } : { type: "rect", shape: kind };
}

const isLine = (geometry: string | null | undefined) => !!geometry && /^(line|straightConnector1|(bent|curved)Connector[2-5])$/.test(geometry);
/** Whether a node is a line: a connector, or a shape that is one. */
export const isLineNode = (node: Element) => node.localName === "cxnSp" || isLine(kid(kid(node, "spPr"), "prstGeom")?.getAttribute("prst"));

/** Width and dashes of a border or line. `scale` is slide pixels per EMU, `usual` the width when none is given. */
export function penOf(ln: Element | null, scale: number, usual: number): Pick<SlideElement, "strokeWidth" | "dash"> {
  const width = Math.max(1, Math.round((num(ln?.getAttribute("w")) || usual) * scale));
  const dash = kid(ln, "prstDash")?.getAttribute("val") ?? "solid";
  return { ...(width === LINE_WIDTH ? {} : { strokeWidth: width }), ...(dash === "solid" ? {} : { dash: /dot$/i.test(dash) && !/dash/i.test(dash) ? "dot" : "dash" }) };
}

const endOf = (end: Element | null): LineEnd | undefined => {
  const type = end?.getAttribute("type") ?? "none";
  return type === "none" ? undefined : type === "oval" || type === "diamond" ? "dot" : "arrow";
};

/** A line from its box on the slide. What it is attached to is found out once every element is there. */
export function readLine(node: Element, box: { x: number; y: number; w: number; h: number }): Pick<SlideElement, "x" | "y" | "w" | "h" | "line"> {
  const spPr = kid(node, "spPr");
  const xfrm = kid(spPr, "xfrm");
  const on = (name: string) => /^(1|true)$/.test(xfrm?.getAttribute(name) ?? "");
  const turn = ((num(xfrm?.getAttribute("rot")) || 0) / 60000) * (Math.PI / 180);
  const at = (sign: 1 | -1) => {
    const [x, y] = [((on("flipH") ? -1 : 1) * sign * box.w) / 2, ((on("flipV") ? -1 : 1) * sign * box.h) / 2];
    return { x: box.x + box.w / 2 + x * Math.cos(turn) - y * Math.sin(turn), y: box.y + box.h / 2 + x * Math.sin(turn) + y * Math.cos(turn) };
  };
  const [start, end] = [at(-1), at(1)];
  const geometry = kid(spPr, "prstGeom")?.getAttribute("prst") ?? "";
  const route: LineRoute | undefined = geometry.startsWith("bent") ? "elbow" : geometry.startsWith("curved") ? "curved" : undefined;
  const ln = kid(spPr, "ln");
  const [head, tail] = [endOf(kid(ln, "headEnd")), endOf(kid(ln, "tailEnd"))];
  return withEnds({ x: 0, y: 0, w: 0, h: 0, line: { ...(route ? { route } : {}), ...(head ? { start: head } : {}), ...(tail ? { end: tail } : {}) } }, { x1: start.x, y1: start.y, x2: end.x, y2: end.y });
}

/** The side of an element a line ends on, or null when it ends somewhere else, for example on a corner. */
export function sideAt(el: SlideElement, x: number, y: number): LineJoin["side"] | null {
  const [near] = SIDES.map((side) => ({ side, far: Math.hypot(joinPoint(el, side).x - x, joinPoint(el, side).y - y) })).sort((a, b) => a.far - b.far);
  return near!.far <= 12 ? near!.side : null;
}
