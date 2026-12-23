import type { SlideElement } from "./schema";
import { SIDES, facingSides, joinPoint, linePoints, type LineRoute, type Side } from "./slide-shapes";

// Lays out a diagram, such as a flow chart or an organisation chart, from its boxes and what is connected to what.

export interface DiagramBox extends Pick<SlideElement, "type" | "shape"> {
  text: string;
}
export interface DiagramLine {
  /** Places in the list of boxes. */
  from: number;
  to: number;
  label?: string;
}
export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface DiagramLayout {
  boxes: Area[];
  lines: { from: Side; to: Side; label?: Area }[];
}

/** The size labels are written in, and what is known about their width without measuring. */
export const LABEL_SIZE = 13;
const labelWidth = (text: string) => Math.ceil(text.length * LABEL_SIZE * 0.56) + 20;
const MAX_LABEL = 110;
const labelArea = (text: string) => {
  const w = Math.min(MAX_LABEL, labelWidth(text));
  return { w, h: Math.ceil((labelWidth(text) - 20) / (MAX_LABEL - 20)) * Math.ceil(LABEL_SIZE * 1.25) + 12 };
};

type XY = readonly [number, number];

/** How far from the start of the flow each box is. A line that runs back to where the flow has been does not count. */
function levels(count: number, lines: DiagramLine[]): number[] {
  const next = Array.from({ length: count }, (_, i) => [...new Set(lines.filter((l) => l.from === i && l.to !== i).map((l) => l.to))]);
  const state = new Array<0 | 1 | 2>(count).fill(0);
  const order: number[] = [];
  const back = new Set<string>();
  const visit = (i: number) => {
    state[i] = 1;
    for (const to of next[i]!) {
      if (state[to] === 1) back.add(`${i} ${to}`);
      else if (!state[to]) visit(to);
    }
    state[i] = 2;
    order.push(i);
  };
  // Boxes nothing leads to come first, so that a loop is entered where the flow starts.
  const led = new Set(lines.filter((l) => l.from !== l.to).map((l) => l.to));
  const all = Array.from({ length: count }, (_, i) => i);
  for (const i of [...all.filter((i) => !led.has(i)), ...all]) if (!state[i]) visit(i);
  const level = new Array<number>(count).fill(0);
  for (const i of order.reverse()) for (const to of next[i]!) if (!back.has(`${i} ${to}`)) level[to] = Math.max(level[to]!, level[i]! + 1);
  return level;
}

/** The boxes of each level, in an order that keeps connected ones next to each other. */
function rowsOf(level: number[], lines: DiagramLine[]): number[][] {
  const rows: number[][] = Array.from({ length: Math.max(...level) + 1 }, () => []);
  level.forEach((l, i) => rows[l]!.push(i));
  const place = () => {
    const at: number[] = [];
    for (const row of rows) row.forEach((i, k) => (at[i] = (k + 0.5) / row.length));
    return at;
  };
  for (const down of [true, false, true]) {
    for (const row of down ? rows : [...rows].reverse()) {
      const at = place();
      const near = (i: number) => {
        const others = lines.flatMap((l) => (l.to === i && level[l.from]! < level[i]! === down ? [l.from] : l.from === i && level[l.to]! < level[i]! === down ? [l.to] : [])).filter((o) => o !== i && level[o] !== level[i]);
        return others.length ? others.reduce((sum, o) => sum + at[o]!, 0) / others.length : at[i]!;
      };
      const want = new Map(row.map((i) => [i, near(i)]));
      row.sort((a, b) => want.get(a)! - want.get(b)!);
    }
  }
  return rows;
}

const crosses = ([x1, y1]: XY, [x2, y2]: XY, b: Area, room: number) =>
  Math.max(x1, x2) > b.x - room && Math.min(x1, x2) < b.x + b.w + room && Math.max(y1, y2) > b.y - room && Math.min(y1, y2) < b.y + b.h + room;

/** Whether two stretches lie on top of each other, which makes two lines look like one. */
function shared([a1, b1]: [XY, XY], [a2, b2]: [XY, XY]): boolean {
  for (const [k, o] of [[0, 1], [1, 0]] as const) {
    if (Math.abs(a1[k] - b1[k]) > 0.5 || Math.abs(a2[k] - b2[k]) > 0.5 || Math.abs(a1[k] - a2[k]) > 4) continue;
    if (Math.min(Math.max(a1[o], b1[o]), Math.max(a2[o], b2[o])) - Math.max(Math.min(a1[o], b1[o]), Math.min(a2[o], b2[o])) > 4) return true;
  }
  return false;
}

/** The sides on which to connect two elements so that the line stays clear of the others, with as few corners as possible. */
export function clearSides(
  a: SlideElement,
  b: SlideElement,
  { others, route, flow, taken = [], within = { x: 0, y: 0, w: 960, h: 540 } }: { others: SlideElement[]; route: LineRoute; flow?: { from: Side; to: Side }; taken?: { from: string; to: string; sides: { from: Side; to: Side }; points: XY[] }[]; within?: Area },
): { from: Side; to: Side } {
  const usual = flow ?? facingSides(a, b);
  let best = usual;
  let least = Infinity;
  for (const from of SIDES) {
    for (const to of SIDES) {
      const points = pathOf(a, b, { from, to }, route);
      let cost = (points.length - 2) * 2 + points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - points[i]![0], p[1] - points[i]![1]), 0) / 400;
      // The branches of a decision each leave from a corner of their own; elsewhere lines run with the flow.
      if (from !== usual.from) cost += a.shape === "diamond" ? 1 : 5;
      if (to !== usual.to) cost += 5;
      for (const [i, p] of points.slice(1).entries()) {
        const q = points[i]!;
        if ([p, q].some(([x, y]) => x < within.x || x > within.x + within.w || y < within.y || y > within.y + within.h)) cost += 40;
        cost += others.filter((o) => crosses(q, p, o, 4)).length * 100;
        for (const [self, first] of [[a, i > 0], [b, i < points.length - 2]] as const) if (first && crosses(q, p, self, -2)) cost += 60;
        for (const t of taken) {
          const together = (t.from === a.id && t.sides.from === from) || (t.to === b.id && t.sides.to === to);
          if (!together && t.points.slice(1).some((r, k) => shared([q, p], [t.points[k]!, r]))) cost += 20;
        }
      }
      // A line that starts where another one arrives looks like the same line.
      for (const t of taken) {
        if ((t.to === a.id && t.sides.to === from) || (t.from === b.id && t.sides.from === to)) cost += 14;
        if (a.shape === "diamond" && t.from === a.id && t.sides.from === from) cost += 8;
      }
      if (cost < least - 1e-6) [best, least] = [{ from, to }, cost];
    }
  }
  return best;
}

/** The points of a line between two elements, without those it goes straight through. */
function pathOf(a: SlideElement, b: SlideElement, sides: { from: Side; to: Side }, route: LineRoute): XY[] {
  const [s, e] = [joinPoint(a, sides.from), joinPoint(b, sides.to)];
  const line: SlideElement = {
    id: "", type: "line", x: Math.min(s.x, e.x), y: Math.min(s.y, e.y), w: Math.abs(e.x - s.x), h: Math.abs(e.y - s.y), z: 0,
    line: { route, flipX: e.x < s.x, flipY: e.y < s.y, from: { id: a.id, side: sides.from }, to: { id: b.id, side: sides.to } },
  };
  return linePoints(line, [a, b]).filter((p, i, all) => {
    const [q, r] = [all[i - 1], all[i + 1]];
    return !q || !r || Math.abs((p[0] - q[0]) * (r[1] - p[1]) - (p[1] - q[1]) * (r[0] - p[0])) > 1;
  });
}

/** Room for a line that runs past the boxes. */
const PAST = 26;
/** How small and how large boxes get. */
const WIDTH = { least: 84, most: 215 };
const HEIGHT = { least: 44, most: 105 };

/**
 * Places the boxes in the area, level by level: to the right, or down. Null when they do not fit in a size that can
 * still be read.
 */
export function layoutDiagram(boxes: DiagramBox[], lines: DiagramLine[], area: Area, down: boolean): DiagramLayout | null {
  const across = Math.min(5, boxes.length);
  // Without lines there is no flow: the boxes fill rows, five to a row at most.
  const perRow = down ? Math.ceil(boxes.length / Math.ceil(boxes.length / 4)) : Math.ceil(boxes.length / Math.ceil(boxes.length / across));
  const level = lines.length ? levels(boxes.length, lines) : boxes.map((_, i) => i % perRow);
  const rows = rowsOf(level, lines);
  const past = lines.some((l) => level[l.to]! - level[l.from]! !== 1) ? PAST : 0;
  // Along the flow and across it; everything below is worked out as if the flow ran to the right.
  const [length, breadth] = down ? [area.h, area.w - past * 2] : [area.w, area.h - past * 2];
  const [along, crosswise] = down ? [HEIGHT, WIDTH] : [WIDTH, HEIGHT];
  const labels = lines.flatMap((l) => (l.label ? [labelArea(l.label)] : []));
  const wanted = Math.max(down ? 34 : 44, ...labels.map((l) => (down ? l.h + 14 : l.w + 20)));
  const count = rows.length;
  const widest = Math.max(...rows.map((r) => r.length));
  const size = Math.min(along.most, (length - (count - 1) * wanted) / count);
  const space = down ? 28 : 22;
  const thick = Math.min(crosswise.most, (breadth - (widest - 1) * space) / widest);
  if (size < along.least || thick < crosswise.least) return null;
  // What is left over goes between the levels first, and then around the whole.
  const gap = count > 1 ? Math.min(Math.max(wanted, down ? 60 : 90), (length - count * size) / (count - 1)) : 0;
  const start = (length - count * size - (count - 1) * gap) / 2;
  const placed: Area[] = [];
  rows.forEach((row, l) =>
    row.forEach((box, k) => {
      const slot = breadth / row.length;
      // Words get only half of a diamond, so it is made larger where there is room.
      const wide = boxes[box]!.shape === "diamond" ? Math.min(thick * 1.35, Math.max(thick, slot - 10)) : thick;
      // Whole middles and even sizes, so that boxes of different sizes in a row still have their middles at one height.
      const [a, b] = [start + l * (size + gap) + size / 2, past + (k + 0.5) * slot].map(Math.round) as [number, number];
      const [halfA, halfB] = [Math.floor((size - 1) / 2), Math.floor((wide - 1) / 2)];
      placed[box] = down ? { x: area.x + b - halfB, y: area.y + a - halfA, w: halfB * 2, h: halfA * 2 } : { x: area.x + a - halfA, y: area.y + b - halfB, w: halfA * 2, h: halfB * 2 };
    }),
  );

  const elements: SlideElement[] = placed.map((p, i) => ({ ...p, id: String(i), type: boxes[i]!.type, shape: boxes[i]!.shape, z: i }));
  const flow: { from: Side; to: Side } = down ? { from: "bottom", to: "top" } : { from: "right", to: "left" };
  // A line back to an earlier step runs beside the boxes.
  const beside: { from: Side; to: Side } = down ? { from: "right", to: "right" } : { from: "bottom", to: "bottom" };
  const taken: { from: string; to: string; sides: { from: Side; to: Side }; points: XY[] }[] = [];
  // Those that run with the flow choose first.
  const order = lines.map((_, i) => i).sort((i, j) => Number(level[lines[i]!.to]! <= level[lines[i]!.from]!) - Number(level[lines[j]!.to]! <= level[lines[j]!.from]!));
  const drawn: DiagramLayout["lines"] = [];
  for (const i of order) {
    const { from, to, label } = lines[i]!;
    const [a, b] = [elements[from]!, elements[to]!];
    const sides = clearSides(a, b, { others: elements.filter((e) => e !== a && e !== b), route: "elbow", flow: level[to]! > level[from]! ? flow : beside, taken });
    const points = pathOf(a, b, sides, "elbow");
    taken.push({ from: a.id, to: b.id, sides, points });
    drawn[i] = { ...sides, ...(label ? { label: labelPlace(label, points) } : {}) };
  }
  return { boxes: placed, lines: drawn };
}

/** Where the words of a line go: by its last stretch when they fit there, otherwise by its longest one. */
function labelPlace(text: string, points: XY[]): Area {
  const { w, h } = labelArea(text);
  const parts = points.slice(1).map((p, i) => ({ a: points[i]!, b: p, far: Math.hypot(p[0] - points[i]![0], p[1] - points[i]![1]), flat: Math.abs(p[1] - points[i]![1]) < 1 }));
  const last = parts[parts.length - 1]!;
  const part = last.far >= (last.flat ? w : h) + 6 ? last : [...parts].sort((p, q) => q.far - p.far)[0]!;
  const [x, y] = [(part.a[0] + part.b[0]) / 2, (part.a[1] + part.b[1]) / 2];
  const at = part.flat ? { x: x - w / 2, y: y - h + 3 } : { x: x + 1, y: y - h / 2 };
  return { x: Math.round(Math.min(960 - w, Math.max(0, at.x))), y: Math.round(Math.min(540 - h, Math.max(0, at.y))), w, h };
}
