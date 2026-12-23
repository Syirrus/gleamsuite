import type { SlideElement } from "./schema";

/**
 * Shapes and lines on slides. The outlines follow PowerPoint's own shapes with their usual proportions, so a deck looks
 * the same there. A line can be attached to other elements; it then runs between them wherever they are.
 */

type XY = [number, number];
interface Insets {
  l: number;
  t: number;
  r: number;
  b: number;
}

interface ShapeDef {
  /** As shown in menus. */
  label: string;
  /** PowerPoint's name. */
  ppt: string;
  /** The outline, as an SVG path in a box of w by h. */
  path: (w: number, h: number) => string;
  /** How far the text stays from the sides of the box. */
  inset?: (w: number, h: number) => Partial<Insets>;
  /** A lighter part drawn on top. */
  lid?: (w: number, h: number) => string;
  /** Where lines meet the shape when that is not the middle of a side of its box, as fractions. */
  sites?: (w: number, h: number) => Partial<Record<Side, XY>>;
  /** PowerPoint's numbers for those places when they are not the usual ones; null where it has none. */
  joints?: Partial<Record<Side, number | null>>;
}

const n = (v: number) => Math.round(v * 100) / 100;
const poly = (points: XY[]) => `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}Z`;
const least = (w: number, h: number) => Math.min(w, h);
const rounded = (w: number, h: number, r = least(w, h) / 6, wedge = "") =>
  `M${n(r)} 0H${n(w - r)}A${n(r)} ${n(r)} 0 0 1 ${n(w)} ${n(r)}V${n(h - r)}A${n(r)} ${n(r)} 0 0 1 ${n(w - r)} ${n(h)}${wedge}H${n(r)}A${n(r)} ${n(r)} 0 0 1 0 ${n(h - r)}V${n(r)}A${n(r)} ${n(r)} 0 0 1 ${n(r)} 0Z`;
const star = (): XY[] =>
  Array.from({ length: 10 }, (_, i) => {
    const [r, a] = [i % 2 ? 0.382 : 1, (Math.PI / 5) * i - Math.PI / 2];
    return [(r * Math.cos(a) + 0.95106) / 1.90212, (r * Math.sin(a) + 1) / 1.80902];
  });
/** The cloud's bulges: the radii and the end of each arc, as fractions of the box. */
const CLOUD = [
  [0.1563, 0.2127, 0.3242, 0.1204], [0.1234, 0.1682, 0.5198, 0.0794], [0.101, 0.1376, 0.6906, 0.0574], [0.1124, 0.1527, 0.887, 0.1291],
  [0.1234, 0.1684, 0.968, 0.3579], [0.1568, 0.2134, 0.8658, 0.6991], [0.1339, 0.1821, 0.661, 0.8522], [0.1563, 0.2133, 0.3815, 0.9089],
  [0.1787, 0.2441, 0.1344, 0.8211], [0.1009, 0.137, 0.0489, 0.5914], [0.1006, 0.1376, 0.0903, 0.3326],
] as const;
/** How far the arrow head of a block arrow reaches back, for an arrow `long` by `wide`. */
const headOf = (long: number, wide: number) => Math.min(long, least(long, wide) / 2);
/** Room for text in round corners. */
const corner = (w: number, h: number): Insets => { const x = (least(w, h) / 6) * 0.293; return { l: x, r: x, t: x, b: x }; };
/** A block arrow pointing right, in a box of w by h. */
const arrow = (w: number, h: number): XY[] => {
  const d = headOf(w, h);
  return [[0, h / 4], [w - d, h / 4], [w - d, 0], [w, h / 2], [w - d, h], [w - d, (h * 3) / 4], [0, (h * 3) / 4]];
};

const DEFS = {
  round: { label: "Rounded rectangle", ppt: "roundRect", path: (w, h) => rounded(w, h), inset: corner },
  triangle: {
    label: "Triangle", ppt: "triangle", path: (w, h) => poly([[w / 2, 0], [w, h], [0, h]]),
    inset: (w, h) => ({ l: w / 4, r: w / 4, t: h / 2 }), sites: () => ({ left: [0.25, 0.5], right: [0.75, 0.5] }), joints: { bottom: 3, right: 5 },
  },
  "right-triangle": {
    label: "Right triangle", ppt: "rtTriangle", path: (w, h) => poly([[0, 0], [w, h], [0, h]]),
    inset: (w, h) => ({ l: w / 12, r: (w * 5) / 12, t: (h * 7) / 12, b: h / 12 }), sites: () => ({ top: [0, 0], right: [0.5, 0.5] }), joints: { bottom: 3, right: 5 },
  },
  diamond: { label: "Diamond", ppt: "diamond", path: (w, h) => poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]), inset: (w, h) => ({ l: w / 4, r: w / 4, t: h / 4, b: h / 4 }) },
  parallelogram: {
    label: "Parallelogram", ppt: "parallelogram",
    path: (w, h) => { const x = least(w, h) / 4; return poly([[0, h], [x, 0], [w, 0], [w - x, h]]); },
    inset: (w, h) => ({ l: least(w, h) * 0.18, r: least(w, h) * 0.18 }),
    sites: (w, h) => { const x = least(w, h) / 8 / w; return { left: [x, 0.5], right: [1 - x, 0.5] }; }, joints: { right: 2, bottom: 4, left: 5 },
  },
  trapezoid: {
    label: "Trapezoid", ppt: "trapezoid",
    path: (w, h) => { const x = least(w, h) / 4; return poly([[0, h], [x, 0], [w - x, 0], [w, h]]); },
    inset: (w, h) => { const k = least(w, h) / 2 / w; return { l: (w / 3) * k, r: (w / 3) * k, t: (h / 3) * k }; },
    sites: (w, h) => { const x = least(w, h) / 8 / w; return { left: [x, 0.5], right: [1 - x, 0.5] }; },
  },
  pentagon: {
    label: "Pentagon", ppt: "pentagon", path: (w, h) => poly([[w / 2, 0], [w, h * 0.382], [w * 0.809, h], [w * 0.191, h], [0, h * 0.382]]), inset: (w, h) => ({ l: w * 0.19, r: w * 0.19, t: h * 0.2 }),
    sites: () => ({ left: [0, 0.382], right: [1, 0.382] }), joints: { bottom: 3, right: 5 },
  },
  hexagon: {
    label: "Hexagon", ppt: "hexagon", path: (w, h) => { const x = least(w, h) / 4; return poly([[0, h / 2], [x, 0], [w - x, 0], [w, h / 2], [w - x, h], [x, h]]); },
    inset: (w, h) => ({ l: least(w, h) * 0.18, r: least(w, h) * 0.18, t: h * 0.08, b: h * 0.08 }), joints: { right: 0, left: 3, top: null, bottom: null },
  },
  octagon: {
    label: "Octagon", ppt: "octagon", path: (w, h) => { const x = least(w, h) * 0.29289; return poly([[x, 0], [w - x, 0], [w, x], [w, h - x], [w - x, h], [x, h], [0, h - x], [0, x]]); },
    inset: (w, h) => { const x = least(w, h) * 0.146; return { l: x, r: x, t: x, b: x }; },
    joints: { top: null, right: null, bottom: null, left: null },
  },
  plus: {
    label: "Plus", ppt: "plus",
    path: (w, h) => { const x = least(w, h) / 4; return poly([[x, 0], [w - x, 0], [w - x, x], [w, x], [w, h - x], [w - x, h - x], [w - x, h], [x, h], [x, h - x], [0, h - x], [0, x], [x, x]]); },
    inset: (w, h) => ({ t: least(w, h) / 4, b: least(w, h) / 4 }),
  },
  star: {
    label: "Star", ppt: "star5", path: (w, h) => poly(star().map(([x, y]) => [x * w, y * h])), inset: (w, h) => ({ l: w * 0.31, r: w * 0.31, t: h * 0.38, b: h * 0.24 }),
    sites: () => ({ bottom: [0.5, 0.764], left: [0, 0.382], right: [1, 0.382] }), joints: { bottom: null, right: 4 },
  },
  heart: {
    label: "Heart", ppt: "heart", path: (w, h) => `M${n(w / 2)} ${n(h / 4)}C${n(w * 0.7083)} ${n(-h / 3)} ${n(w * 1.5208)} ${n(h / 4)} ${n(w / 2)} ${n(h)}C${n(w * -0.5208)} ${n(h / 4)} ${n(w * 0.2917)} ${n(-h / 3)} ${n(w / 2)} ${n(h / 4)}Z`,
    inset: (w, h) => ({ l: w * 0.17, r: w * 0.17, t: h * 0.25, b: h * 0.33 }), sites: () => ({ top: [0.5, 0.25], left: [0.03, 0.3], right: [0.97, 0.3] }), joints: { bottom: 1, left: null, right: null },
  },
  cloud: {
    label: "Cloud", ppt: "cloud",
    path: (w, h) => `M${n(w * 0.0903)} ${n(h * 0.3326)}${CLOUD.map(([rx, ry, x, y]) => `A${n(rx * w)} ${n(ry * h)} 0 0 1 ${n(x * w)} ${n(y * h)}`).join("")}Z`,
    inset: (w, h) => ({ l: w * 0.07, r: w * 0.21, t: h * 0.15, b: h * 0.2 }), sites: () => ({ top: [0.5, 0.057] }), joints: { right: 0, bottom: 1, left: 2, top: 3 },
  },
  cylinder: {
    label: "Cylinder", ppt: "can",
    path: (w, h) => { const y = least(w, h) / 8; return `M0 ${n(y)}A${n(w / 2)} ${n(y)} 0 0 1 ${n(w)} ${n(y)}V${n(h - y)}A${n(w / 2)} ${n(y)} 0 0 1 0 ${n(h - y)}Z`; },
    lid: (w, h) => { const y = least(w, h) / 8; return `M0 ${n(y)}A${n(w / 2)} ${n(y)} 0 0 1 ${n(w)} ${n(y)}A${n(w / 2)} ${n(y)} 0 0 1 0 ${n(y)}Z`; },
    inset: (w, h) => ({ t: least(w, h) / 4 }), joints: { top: 1, left: 2, bottom: 3, right: 4 },
  },
  callout: {
    label: "Speech bubble", ppt: "wedgeRoundRectCallout",
    path: (w, h) => rounded(w, h, least(w, h) / 6, `H${n((w * 5) / 12)}L${n(w * 0.29167)} ${n(h * 1.125)}L${n(w / 6)} ${n(h)}`), inset: corner,
  },
  process: {
    label: "Process step", ppt: "homePlate", path: (w, h) => { const x = Math.min(w, least(w, h) / 2); return poly([[0, 0], [w - x, 0], [w, h / 2], [w - x, h], [0, h]]); },
    inset: (w, h) => ({ r: least(w, h) / 4 }),
  },
  chevron: {
    label: "Chevron", ppt: "chevron", path: (w, h) => { const x = Math.min(w, least(w, h) / 2); return poly([[0, 0], [w - x, 0], [w, h / 2], [w - x, h], [0, h], [x, h / 2]]); },
    inset: (w, h) => { const x = Math.min(w * 0.4, least(w, h) / 2); return { l: x, r: x }; }, sites: (w, h) => ({ left: [least(w, h) / 2 / w, 0.5] }),
  },
  "arrow-right": { label: "Arrow right", ppt: "rightArrow", path: (w, h) => poly(arrow(w, h)), inset: (w, h) => ({ r: least(w, h) / 4, t: h / 4, b: h / 4 }), sites: (w, h) => { const x = 1 - headOf(w, h) / w; return { top: [x, 0], bottom: [x, 1] }; } },
  "arrow-left": { label: "Arrow left", ppt: "leftArrow", path: (w, h) => poly(arrow(w, h).map(([x, y]) => [w - x, y])), inset: (w, h) => ({ l: least(w, h) / 4, t: h / 4, b: h / 4 }), sites: (w, h) => { const x = headOf(w, h) / w; return { top: [x, 0], bottom: [x, 1] }; } },
  "arrow-up": { label: "Arrow up", ppt: "upArrow", path: (w, h) => poly(arrow(h, w).map(([x, y]) => [y, h - x])), inset: (w, h) => ({ t: least(w, h) / 4, l: w / 4, r: w / 4 }), sites: (w, h) => { const y = headOf(h, w) / h; return { left: [0, y], right: [1, y] }; } },
  "arrow-down": { label: "Arrow down", ppt: "downArrow", path: (w, h) => poly(arrow(h, w).map(([x, y]) => [y, x])), inset: (w, h) => ({ b: least(w, h) / 4, l: w / 4, r: w / 4 }), sites: (w, h) => { const y = 1 - headOf(h, w) / h; return { left: [0, y], right: [1, y] }; } },
  "arrow-both": {
    label: "Double arrow", ppt: "leftRightArrow",
    path: (w, h) => { const d = Math.min(w / 2, least(w, h) / 2); return poly([[0, h / 2], [d, 0], [d, h / 4], [w - d, h / 4], [w - d, 0], [w, h / 2], [w - d, h], [w - d, (h * 3) / 4], [d, (h * 3) / 4], [d, h]]); },
    inset: (w, h) => ({ l: least(w, h) / 4, r: least(w, h) / 4, t: h / 4, b: h / 4 }),
    sites: () => ({ top: [0.5, 0.25], bottom: [0.5, 0.75] }), joints: { right: 0, left: 3, top: null, bottom: null },
  },
} satisfies Record<string, ShapeDef>;

export type ShapeKind = keyof typeof DEFS;
/** The shapes beside the plain rectangle and ellipse, in the order menus show them. */
export const SHAPES: Record<ShapeKind, ShapeDef> = DEFS;
export const SHAPE_KINDS = Object.keys(DEFS) as ShapeKind[];

/** Everything a shape can be, the plain ones included, in the order menus show them. */
export type ShapeChoice = "rect" | "ellipse" | ShapeKind;
export const SHAPE_CHOICES: ShapeChoice[] = ["rect", "round", "ellipse", ...SHAPE_KINDS.filter((k) => k !== "round")];
export const shapeLabel = (choice: ShapeChoice): string => (choice === "rect" ? "Rectangle" : choice === "ellipse" ? "Ellipse" : SHAPES[choice].label);
export const shapeFields = (choice: ShapeChoice): Pick<SlideElement, "type" | "shape"> =>
  choice === "rect" || choice === "ellipse" ? { type: choice, shape: undefined } : { type: "rect", shape: choice };
export const choiceOf = (el: SlideElement): ShapeChoice => (el.type === "ellipse" ? "ellipse" : (shapeOf(el) ?? "rect"));

/** The kind of shape an element is, when it is one of those above. Read with care: it comes from the shared document. */
export const shapeOf = (el: Pick<SlideElement, "type" | "shape">): ShapeKind | null =>
  el.type === "rect" && el.shape && Object.hasOwn(SHAPES, el.shape) ? el.shape : null;

/** How far text stays from the sides of its box, besides the margin every box has. */
export function textInsets(el: Pick<SlideElement, "type" | "shape" | "w" | "h">): Insets {
  const kind = shapeOf(el);
  return { l: 0, t: 0, r: 0, b: 0, ...(kind ? SHAPES[kind].inset?.(el.w, el.h) : undefined) };
}

/** The outline of a box or shape as an SVG path, from its top left corner. */
export function shapePath(el: Pick<SlideElement, "type" | "shape" | "w" | "h">): string {
  const { w, h } = el;
  if (el.type === "ellipse") return `M0 ${n(h / 2)}A${n(w / 2)} ${n(h / 2)} 0 0 1 ${n(w)} ${n(h / 2)}A${n(w / 2)} ${n(h / 2)} 0 0 1 0 ${n(h / 2)}Z`;
  const kind = shapeOf(el);
  return kind ? SHAPES[kind].path(w, h) : `M0 0H${n(w)}V${n(h)}H0Z`;
}

/* --------------------------------- Lines --------------------------------- */

export type Side = "top" | "right" | "bottom" | "left";
export const SIDES: readonly Side[] = ["top", "right", "bottom", "left"];
export type LineEnd = "arrow" | "dot";
export type LineRoute = "elbow" | "curved";
export type LineDash = "dash" | "dot";

/** The element a line is attached to, and the side it leaves from. */
export interface LineJoin {
  id: string;
  side: Side;
}

/**
 * What a line has besides its box. It runs from the top left corner of the box to the bottom right one; flipped, it
 * starts at the right or at the bottom.
 */
export interface SlideLine {
  flipX?: boolean;
  flipY?: boolean;
  route?: LineRoute;
  start?: LineEnd;
  end?: LineEnd;
  from?: LineJoin;
  to?: LineJoin;
}

export const LINE_WIDTH = 2;

/** Where a line starts and ends on the slide. */
export function lineEnds(el: SlideElement): { x1: number; y1: number; x2: number; y2: number } {
  const { flipX, flipY } = el.line ?? {};
  const [left, right, top, bottom] = [el.x, el.x + el.w, el.y, el.y + el.h];
  return { x1: flipX ? right : left, y1: flipY ? bottom : top, x2: flipX ? left : right, y2: flipY ? top : bottom };
}

/** The line with other ends. */
export function withEnds<E extends Pick<SlideElement, "x" | "y" | "w" | "h" | "line">>(el: E, { x1, y1, x2, y2 }: { x1: number; y1: number; x2: number; y2: number }): E {
  const [a, b, c, d] = [x1, y1, x2, y2].map(Math.round) as [number, number, number, number];
  const { flipX: _x, flipY: _y, ...line } = el.line ?? {};
  return { ...el, x: Math.min(a, c), y: Math.min(b, d), w: Math.abs(c - a), h: Math.abs(d - b), line: { ...line, ...(c < a ? { flipX: true } : {}), ...(d < b ? { flipY: true } : {}) } };
}

const VECTORS: Record<Side, XY> = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };
const OPPOSITE: Record<Side, Side> = { top: "bottom", right: "left", bottom: "top", left: "right" };

/** Where a line meets a side of an element, and which way it leaves there; both turn with the element. */
export function joinPoint(el: SlideElement, side: Side): { x: number; y: number; dir: Side } {
  const [vx, vy] = VECTORS[side];
  const kind = shapeOf(el);
  const [fx, fy] = (kind && SHAPES[kind].sites?.(el.w || 1, el.h || 1)[side]) || [(vx + 1) / 2, (vy + 1) / 2];
  const turn = ((el.rotation ?? 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const [dx, dy] = [(fx - 0.5) * el.w, (fy - 0.5) * el.h];
  const [ux, uy] = [vx * cos - vy * sin, vx * sin + vy * cos];
  return {
    x: el.x + el.w / 2 + dx * cos - dy * sin,
    y: el.y + el.h / 2 + dx * sin + dy * cos,
    dir: Math.abs(ux) >= Math.abs(uy) - 1e-6 ? (ux > 0 ? "right" : "left") : uy > 0 ? "bottom" : "top",
  };
}

/** PowerPoint's number for the place where a line meets this side, or null when it has none there. */
export function jointOf(el: Pick<SlideElement, "type" | "shape">, side: Side): number | null {
  if (el.type === "ellipse") return { top: 0, left: 2, bottom: 4, right: 6 }[side];
  const kind = shapeOf(el);
  const own = kind ? SHAPES[kind].joints?.[side] : undefined;
  return own === undefined ? { top: 0, left: 1, bottom: 2, right: 3 }[side] : own;
}

/** The place nearest to a point where a line can meet one of these elements. */
export function nearestJoin(elements: SlideElement[], x: number, y: number, reach: number): (LineJoin & { x: number; y: number }) | null {
  let best: (LineJoin & { x: number; y: number }) | null = null;
  let least = Infinity;
  for (const el of elements) {
    if (!canJoin(el)) continue;
    const inside = x >= el.x && x <= el.x + el.w && y >= el.y && y <= el.y + el.h;
    for (const side of SIDES) {
      const at = joinPoint(el, side);
      const far = Math.hypot(at.x - x, at.y - y);
      // Letting go anywhere on a small shape means that shape; on a large one the line may well end inside it.
      if (far > (inside ? Math.max(reach, 80) : reach) || far >= least) continue;
      [best, least] = [{ id: el.id, side, x: at.x, y: at.y }, far];
    }
  }
  return best;
}

/** The sides on which two elements face each other. */
export function facingSides(a: SlideElement, b: SlideElement): { from: Side; to: Side } {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2);
  const dy = b.y + b.h / 2 - (a.y + a.h / 2);
  // The gap between the boxes counts, not the distance of their middles: wide boxes under each other are joined top to bottom.
  const [gapX, gapY] = [Math.abs(dx) - (a.w + b.w) / 2, Math.abs(dy) - (a.h + b.h) / 2];
  const from: Side = gapX >= gapY ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
  return { from, to: OPPOSITE[from] };
}

const followed = new WeakMap<SlideElement, { from?: SlideElement; to?: SlideElement; line: SlideElement }>();

/** Whether an element can have lines attached to it. */
export const canJoin = (el: SlideElement): boolean => el.type !== "line";

/** The elements of a slide with every attached line running to where the elements it is attached to are now. */
export function followLines(elements: SlideElement[]): SlideElement[] {
  if (!elements.some((e) => e.type === "line" && (e.line?.from || e.line?.to))) return elements;
  const byId = new Map(elements.filter(canJoin).map((e) => [e.id, e]));
  return elements.map((el) => {
    if (el.type !== "line" || (!el.line?.from && !el.line?.to)) return el;
    const [from, to] = [el.line.from, el.line.to].map((j) => (j && SIDES.includes(j.side) ? byId.get(j.id) : undefined));
    if (!from && !to) return el;
    // The same line for the same elements, so that a slide on which nothing changed is not drawn again.
    const known = followed.get(el);
    if (known && known.from === from && known.to === to) return known.line;
    const ends = lineEnds(el);
    const [a, b] = [from && joinPoint(from, el.line.from!.side), to && joinPoint(to, el.line.to!.side)];
    const line = withEnds(el, { x1: a?.x ?? ends.x1, y1: a?.y ?? ends.y1, x2: b?.x ?? ends.x2, y2: b?.y ?? ends.y2 });
    followed.set(el, { from, to, line });
    return line;
  });
}

/** The line without its attachments to these elements; it stays where it is. */
export function letGo(el: SlideElement, ids: ReadonlySet<string>): SlideElement {
  const { from, to, ...line } = el.line ?? {};
  return { ...el, line: { ...line, ...(from && !ids.has(from.id) ? { from } : {}), ...(to && !ids.has(to.id) ? { to } : {}) } };
}

/** Elements moved by hand. A line that is moved without anything it is attached to comes off. */
export function moveElements(elements: SlideElement[], dx: number, dy: number): SlideElement[] {
  const moving = new Set(elements.filter(canJoin).map((e) => e.id));
  return elements.map((el) => {
    const moved = { ...el, x: Math.round(el.x + dx), y: Math.round(el.y + dy) };
    const joins = [el.line?.from, el.line?.to].flatMap((j) => (j ? [j.id] : []));
    return !joins.length || joins.some((id) => moving.has(id)) ? moved : letGo(moved, new Set(joins));
  });
}

/** Copies of elements under new ids. Lines between copied elements join the copies; other attachments end. */
export function copyElements(elements: SlideElement[], newId: () => string): SlideElement[] {
  const ids = new Map(elements.map((e) => [e.id, newId()]));
  const join = (j: LineJoin | undefined) => (j && ids.has(j.id) ? { ...j, id: ids.get(j.id)! } : undefined);
  return elements.map((e) => {
    if (!e.line) return { ...e, id: ids.get(e.id)! };
    const { from, to, ...line } = e.line;
    const [a, b] = [join(from), join(to)];
    return { ...e, id: ids.get(e.id)!, line: { ...line, ...(a ? { from: a } : {}), ...(b ? { to: b } : {}) } };
  });
}

/** How far an angled line goes straight on from an element before it turns. */
const GAP = 20;
const swap = ([x, y]: XY): XY => [y, x];
const TURNED: Record<Side, Side> = { left: "top", right: "bottom", top: "left", bottom: "right" };

/** The corners of an angled line that leaves in direction `d1` and arrives at a side facing `d2`. */
function corners([x1, y1]: XY, [x2, y2]: XY, d1: Side, d2: Side): XY[] {
  if (d1 === "top" || d1 === "bottom") return corners([y1, x1], [y2, x2], TURNED[d1], TURNED[d2]).map(swap);
  const s = d1 === "right" ? 1 : -1;
  if (d2 === d1) {
    const m = (s > 0 ? Math.max(x1, x2) : Math.min(x1, x2)) + s * GAP;
    return [[m, y1], [m, y2]];
  }
  if (d2 === OPPOSITE[d1]) {
    if ((x2 - x1) * s >= 0) return [[(x1 + x2) / 2, y1], [(x1 + x2) / 2, y2]];
    const [a, b, m] = [x1 + s * GAP, x2 - s * GAP, (y1 + y2) / 2];
    return [[a, y1], [a, m], [b, m], [b, y2]];
  }
  const e = d2 === "bottom" ? 1 : -1;
  if ((x2 - x1) * s >= 0 && (y1 - y2) * e >= 0) return [[x2, y1]];
  const [a, c] = [x1 + s * GAP, y2 + e * GAP];
  return [[a, y1], [a, c], [x2, c]];
}

/** The points a line goes through, on the slide. `elements` are those of its slide, for the sides it is attached to. */
export function linePoints(el: SlideElement, elements: SlideElement[]): XY[] {
  const { x1, y1, x2, y2 } = lineEnds(el);
  const [start, end]: XY[] = [[x1, y1], [x2, y2]];
  if (!el.line?.route) return [start!, end!];
  const side = (j: LineJoin | undefined) => {
    const on = j && SIDES.includes(j.side) ? elements.find((e) => e.id === j.id && canJoin(e)) : undefined;
    return on && joinPoint(on, j!.side).dir;
  };
  const towards: Side = el.w >= el.h ? (x2 >= x1 ? "right" : "left") : y2 >= y1 ? "bottom" : "top";
  const [a, b] = [side(el.line.from), side(el.line.to)];
  const d1 = a ?? (b ? OPPOSITE[b] : towards);
  return [start!, ...corners(start!, end!, d1, b ?? OPPOSITE[d1]), end!];
}

const headLength = (width: number) => 5 + width * 3;

export interface LineDrawing {
  /** The line itself, as an SVG path on the slide. */
  path: string;
  /** Its arrow heads and dots, filled with the colour of the line. */
  heads: string[];
}

/** How a line is drawn. */
export function drawLine(el: SlideElement, elements: SlideElement[]): LineDrawing {
  const width = el.strokeWidth ?? LINE_WIDTH;
  const points = linePoints(el, elements).filter((p, i, all) => !i || i === all.length - 1 || Math.hypot(p[0] - all[i - 1]![0], p[1] - all[i - 1]![1]) > 0.01);
  const heads: string[] = [];
  /** Puts a head on the last point of `list`, and lets the line end inside it. */
  const cap = (list: XY[], kind: LineEnd | undefined): XY[] => {
    if (!kind) return list;
    const tip = list[list.length - 1]!;
    if (kind === "dot") {
      const r = 2 + width * 1.5;
      heads.push(`M${n(tip[0] - r)} ${n(tip[1])}a${n(r)} ${n(r)} 0 1 0 ${n(r * 2)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-r * 2)} 0Z`);
      return list;
    }
    const before = [...list].reverse().find((p) => Math.hypot(p[0] - tip[0], p[1] - tip[1]) > 0.01) ?? [tip[0] - 1, tip[1]];
    const far = Math.hypot(tip[0] - before[0], tip[1] - before[1]);
    const [ux, uy] = [(tip[0] - before[0]) / far, (tip[1] - before[1]) / far];
    const length = headLength(width);
    const [bx, by, half] = [tip[0] - ux * length, tip[1] - uy * length, length * 0.45];
    heads.push(poly([tip, [bx - uy * half, by + ux * half], [bx + uy * half, by - ux * half]]));
    const cut = Math.min(length * 0.8, far * 0.9);
    return [...list.slice(0, -1), [tip[0] - ux * cut, tip[1] - uy * cut]];
  };
  let list = cap(points, el.line?.end);
  list = cap([...list].reverse(), el.line?.start).reverse();
  const at = ([x, y]: XY) => `${n(x)} ${n(y)}`;
  const [first, ...rest] = list;
  if (el.line?.route !== "curved" || list.length < 3) return { path: `M${at(first!)}${rest.map((p) => `L${at(p)}`).join("")}`, heads };
  // A curve that touches the middle of every stretch between two corners.
  const path = rest.slice(0, -1).map((p, i) => {
    const next = rest[i + 1]!;
    return `Q${at(p)} ${at(i === rest.length - 2 ? next : [(p[0] + next[0]) / 2, (p[1] + next[1]) / 2])}`;
  });
  return { path: `M${at(first!)}${path.join("")}`, heads };
}

/** The lengths of dashes and gaps, for a stroke of this width. */
export const dashOf = (dash: LineDash | undefined, width: number): number[] | undefined => (dash === "dash" ? [width * 4, width * 3] : dash === "dot" ? [width, width * 2] : undefined);
