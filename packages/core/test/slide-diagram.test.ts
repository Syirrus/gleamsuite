import { describe, expect, it } from "vitest";
import { layoutDiagram, linePoints, joinPoint, type Area, type DiagramBox, type DiagramLine, type SlideElement } from "../src";

const AREA: Area = { x: 60, y: 120, w: 840, h: 370 };
const boxes = (...texts: string[]): DiagramBox[] => texts.map((text) => ({ text, type: "rect", shape: text.endsWith("?") ? "diamond" : "round" }));
const lines = (text: string): DiagramLine[] =>
  text.split(" ").map((l) => {
    const [, from, to, label] = /^(\d+)>(\d+)(?::(.+))?$/.exec(l)!;
    return { from: Number(from), to: Number(to), ...(label ? { label } : {}) };
  });

const overlap = (a: Area, b: Area, room = 0) => a.x < b.x + b.w + room && b.x < a.x + a.w + room && a.y < b.y + b.h + room && b.y < a.y + a.h + room;

/** What is wrong with a layout: boxes that touch or leave the slide, lines through boxes, labels on boxes. */
function faults(list: DiagramBox[], joins: DiagramLine[], down: boolean, area = AREA): string[] {
  const made = layoutDiagram(list, joins, area, down);
  if (!made) return ["does not fit"];
  const out: string[] = [];
  const els: SlideElement[] = made.boxes.map((b, i) => ({ ...b, id: String(i), type: list[i]!.type, shape: list[i]!.shape, z: i }));
  made.boxes.forEach((b, i) => {
    if (b.x < area.x || b.y < area.y || b.x + b.w > area.x + area.w || b.y + b.h > area.y + area.h) out.push(`box ${i} leaves the area`);
    made.boxes.slice(i + 1).forEach((c, k) => overlap(b, c, 8) && out.push(`boxes ${i} and ${i + 1 + k} touch`));
  });
  made.lines.forEach((l, i) => {
    const { from, to } = joins[i]!;
    const [s, e] = [joinPoint(els[from]!, l.from), joinPoint(els[to]!, l.to)];
    const line: SlideElement = {
      id: "l", type: "line", z: 99, x: Math.min(s.x, e.x), y: Math.min(s.y, e.y), w: Math.abs(s.x - e.x), h: Math.abs(s.y - e.y),
      line: { route: "elbow", flipX: e.x < s.x, flipY: e.y < s.y, from: { id: String(from), side: l.from }, to: { id: String(to), side: l.to } },
    };
    const points = linePoints(line, els);
    points.slice(1).forEach((p, k) => {
      const q = points[k]!;
      const run = { x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(p[0] - q[0]), h: Math.abs(p[1] - q[1]) };
      els.forEach((o, n) => n !== from && n !== to && overlap(run, o) && out.push(`line ${from}>${to} runs through box ${n}`));
      if (run.x < 0 || run.y < 0 || run.x + run.w > 960 || run.y + run.h > 540) out.push(`line ${from}>${to} leaves the slide`);
    });
    if (l.label) made.boxes.forEach((b, n) => overlap(l.label!, b, -4) && out.push(`the label of ${from}>${to} is on box ${n}`));
  });
  return out;
}

const CASES: Record<string, [DiagramBox[], DiagramLine[]]> = {
  "a chain": [boxes("Order", "Check", "Pack", "Send"), lines("0>1 1>2 2>3")],
  "a decision": [boxes("Order", "In stock?", "Send", "Reorder"), lines("0>1 1>2:Yes 1>3:No")],
  "a loop back": [boxes("Draft", "Review", "Good?", "Publish"), lines("0>1 1>2 2>3:Yes 2>0:No")],
  "a line that skips a step": [boxes("Start", "Check", "Fix", "Done"), lines("0>1 1>2 2>3 0>3")],
  "branches that meet again": [boxes("Order", "In stock?", "Send", "Reorder", "Done"), lines("0>1 1>2:Yes 1>3:No 2>4 3>4")],
  "a chart of people": [boxes("Ada", "Bob", "Cara", "Dan", "Eve"), lines("0>1 0>2 0>3 0>4")],
  "two levels of people": [boxes("Ada", "Bob", "Cara", "Dan", "Eve", "Finn", "Gus"), lines("0>1 0>2 1>3 1>4 2>5 2>6")],
  "a circle": [boxes("Plan", "Do", "Check", "Act"), lines("0>1 1>2 2>3 3>0")],
  "boxes without lines": [boxes("One", "Two", "Three", "Four", "Five", "Six", "Seven"), []],
};

describe("a diagram", () => {
  for (const [name, [list, joins]] of Object.entries(CASES)) {
    it(`lays out ${name}`, () => {
      expect(faults(list, joins, false)).toEqual([]);
      expect(faults(list, joins, true)).toEqual([]);
    });
  }

  it("puts every box after the ones that lead to it", () => {
    const right = layoutDiagram(boxes("C", "A", "B"), lines("1>2 2>0"), AREA, false)!;
    expect(right.boxes[1]!.x).toBeLessThan(right.boxes[2]!.x);
    expect(right.boxes[2]!.x).toBeLessThan(right.boxes[0]!.x);
    expect(new Set(right.boxes.map((b) => b.y)).size).toBe(1);
  });

  it("enters a loop where the flow starts", () => {
    const { boxes: at } = layoutDiagram(boxes("Draft", "Review", "Publish"), lines("0>1 1>0 1>2"), AREA, false)!;
    expect(at[0]!.x).toBeLessThan(at[1]!.x);
    expect(at[1]!.x).toBeLessThan(at[2]!.x);
  });

  it("lets the branches of a decision leave from different corners", () => {
    const { lines: at } = layoutDiagram(...CASES["a decision"]!, AREA, false)!;
    expect(at[1]!.from).not.toBe(at[2]!.from);
  });

  it("does not let a line arrive where another one leaves", () => {
    const { lines: at } = layoutDiagram(boxes("Order", "In stock?", "Send", "Reorder"), lines("0>1 1>2:Yes 1>3:No 3>1"), AREA, false)!;
    expect([at[1]!.from, at[2]!.from]).not.toContain(at[3]!.to);
  });

  it("does not make boxes too small to read", () => {
    const many = Array.from({ length: 12 }, (_, i) => `Step ${i}`);
    const chain = many.slice(1).map((_, i) => ({ from: i, to: i + 1 }));
    expect(layoutDiagram(boxes(...many), chain, AREA, false)).toBeNull();
    expect(layoutDiagram(boxes(...many), chain, AREA, true)).toBeNull();
  });

  it("copes with a box connected to itself and with two lines between the same boxes", () => {
    expect(layoutDiagram(boxes("A", "B"), lines("0>0 0>1 0>1 1>0"), AREA, false)!.lines).toHaveLength(4);
  });
});
