import { describe, expect, it } from "vitest";
import { SHAPES, SHAPE_KINDS, SIDES, copyElements, drawLine, facingSides, followLines, joinPoint, jointOf, letGo, lineEnds, linePoints, moveElements, nearestJoin, shapeOf, textInsets, withEnds, type SlideElement, type SlideLine } from "../src";

const box = (id: string, x: number, y: number, more: Partial<SlideElement> = {}): SlideElement => ({ id, type: "rect", x, y, w: 100, h: 50, z: 1, ...more });
const line = (x1: number, y1: number, x2: number, y2: number, more: SlideLine = {}): SlideElement => withEnds({ id: "l", type: "line", x: 0, y: 0, w: 0, h: 0, z: 9, line: more }, { x1, y1, x2, y2 });
const numbers = (path: string) => path.match(/-?\d*\.?\d+/g)!.map(Number);

describe("shapes", () => {
  it("draws every shape inside its box and keeps room for text", () => {
    for (const kind of SHAPE_KINDS) for (const [w, h] of [[200, 100], [60, 240], [12, 10]] as const) {
      const path = SHAPES[kind].path(w, h);
      expect(path, kind).toMatch(/^M.*Z$/);
      expect(path, kind).not.toMatch(/NaN|Infinity/);
      // The control points of the heart's curves lie outside it.
      if (kind !== "heart") expect(numbers(path).every((v) => v >= 0 && v <= Math.max(w, h) * 1.13), `${kind} ${path}`).toBe(true);
      for (const side of SIDES) {
        const at = joinPoint(box("a", 0, 0, { shape: kind, w, h }), side);
        expect(at.x >= 0 && at.x <= w && at.y >= 0 && at.y <= h && at.dir === side, `${kind} ${side}`).toBe(true);
      }
      const { l, r, t, b } = textInsets({ type: "rect", shape: kind, w, h });
      expect(w - l - r, kind).toBeGreaterThan(w * 0.15);
      expect(h - t - b, kind).toBeGreaterThan(h * 0.2);
    }
  });

  it("takes only kinds it knows", () => {
    expect(shapeOf({ type: "rect", shape: "diamond" })).toBe("diamond");
    expect(shapeOf({ type: "rect", shape: "constructor" as never })).toBeNull();
    expect(shapeOf({ type: "ellipse", shape: "diamond" })).toBeNull();
  });
});

describe("lines", () => {
  it("keeps its direction in a box", () => {
    for (const ends of [{ x1: 10, y1: 20, x2: 110, y2: 60 }, { x1: 110, y1: 60, x2: 10, y2: 20 }, { x1: 10, y1: 60, x2: 110, y2: 20 }, { x1: 5, y1: 5, x2: 5, y2: 90 }]) {
      const el = line(ends.x1, ends.y1, ends.x2, ends.y2);
      expect(lineEnds(el)).toEqual(ends);
      expect(el.w >= 0 && el.h >= 0).toBe(true);
    }
  });

  it("follows the elements it is attached to", () => {
    const [a, b] = [box("a", 0, 0), box("b", 300, 100)];
    const l = line(1, 1, 2, 2, { from: { id: "a", side: "right" }, to: { id: "b", side: "left" } });
    const first = followLines([a, b, l]);
    expect(lineEnds(first[2]!)).toEqual({ x1: 100, y1: 25, x2: 300, y2: 125 });
    // The same line again as long as nothing moves.
    expect(followLines([a, b, l])[2]).toBe(first[2]);
    expect(lineEnds(followLines([a, { ...b, y: 300 }, l])[2]!)).toEqual({ x1: 100, y1: 25, x2: 300, y2: 325 });
    // With one of them gone, that end stays where it was last put.
    expect(lineEnds(followLines([a, first[2]!])[1]!)).toEqual({ x1: 100, y1: 25, x2: 300, y2: 125 });
    expect(letGo(first[2]!, new Set(["b"])).line).toEqual({ from: { id: "a", side: "right" } });
    // A turned element takes its sides along.
    expect(joinPoint({ ...a, rotation: 90 }, "right")).toMatchObject({ x: 50, y: 75, dir: "bottom" });
  });

  it("comes off when it is moved away, and goes along with what it is attached to", () => {
    const [a, b] = [box("a", 0, 0), box("b", 300, 0)];
    const l = line(100, 25, 300, 25, { from: { id: "a", side: "right" }, to: { id: "b", side: "left" } });
    expect(moveElements([l], 5, 30)[0]).toMatchObject({ x: 105, y: 55, line: {} });
    expect(moveElements([l], 5, 30)[0]!.line!.from).toBeUndefined();
    expect(moveElements([a, l], 5, 30)[1]!.line).toEqual(l.line);
    expect(nearestJoin([a, b, l], 296, 30, 10)).toMatchObject({ id: "b", side: "left", x: 300, y: 25 });
    expect(nearestJoin([a, b], 330, 20, 10)).toMatchObject({ id: "b", side: "top" });
    expect(nearestJoin([a, b], 200, 25, 10)).toBeNull();
    expect(nearestJoin([box("big", 0, 0, { w: 900, h: 500 })], 450, 250, 10)).toBeNull();
    expect([jointOf(a, "right"), jointOf({ type: "ellipse" }, "right"), jointOf({ type: "rect", shape: "cylinder" }, "top"), jointOf({ type: "rect", shape: "octagon" }, "top")]).toEqual([3, 6, 1, null]);
  });

  it("joins copies to copies", () => {
    let i = 0;
    const copy = copyElements([box("a", 0, 0), box("b", 300, 0), line(0, 0, 1, 1, { end: "arrow", from: { id: "a", side: "right" }, to: { id: "x", side: "left" } })], () => `n${i++}`);
    expect(copy.map((e) => e.id)).toEqual(["n0", "n1", "n2"]);
    expect(copy[2]!.line).toMatchObject({ end: "arrow", from: { id: "n0", side: "right" } });
    expect(copy[2]!.line!.to).toBeUndefined();
  });

  it("finds the sides that face each other", () => {
    expect(facingSides(box("a", 0, 0), box("b", 300, 10))).toEqual({ from: "right", to: "left" });
    expect(facingSides(box("a", 0, 0, { w: 400 }), box("b", 60, 200, { w: 400 }))).toEqual({ from: "bottom", to: "top" });
    expect(facingSides(box("a", 300, 300), box("b", 280, 0))).toEqual({ from: "top", to: "bottom" });
  });

  it("goes round corners without running back through the element", () => {
    const route = (s1: "top" | "right" | "bottom" | "left", s2: "top" | "right" | "bottom" | "left", bx: number, by: number) => {
      const all = [box("a", 200, 200), box("b", bx, by), line(0, 0, 1, 1, { route: "elbow", from: { id: "a", side: s1 }, to: { id: "b", side: s2 } })];
      const done = followLines(all);
      return linePoints(done[2]!, done);
    };
    expect(route("right", "left", 400, 300)).toEqual([[300, 225], [350, 225], [350, 325], [400, 325]]);
    expect(route("right", "top", 400, 300)).toEqual([[300, 225], [450, 225], [450, 300]]);
    expect(route("bottom", "top", 400, 300)).toEqual([[250, 250], [250, 275], [450, 275], [450, 300]]);
    expect(route("bottom", "left", 400, 300)).toEqual([[250, 250], [250, 325], [400, 325]]);
    expect(route("right", "right", 400, 300)).toEqual([[300, 225], [520, 225], [520, 325], [500, 325]]);
    // The other element is behind: out, round and in again.
    expect(route("right", "left", 0, 300)).toEqual([[300, 225], [320, 225], [320, 275], [-20, 275], [-20, 325], [0, 325]]);
    expect(route("right", "top", 0, 0)).toEqual([[300, 225], [320, 225], [320, -20], [50, -20], [50, 0]]);
    for (const s1 of ["top", "right", "bottom", "left"] as const) for (const s2 of ["top", "right", "bottom", "left"] as const) for (const [x, y] of [[0, 0], [400, 0], [0, 400], [400, 400]] as const) {
      const p = route(s1, s2, x, y);
      // Every stretch is level or upright, and the first one leads away from the element.
      p.slice(1).forEach((q, i) => expect(q[0] === p[i]![0] || q[1] === p[i]![1], `${s1} ${s2} ${JSON.stringify(p)}`).toBe(true));
      const [dx, dy] = [Math.sign(p[1]![0] - p[0]![0]), Math.sign(p[1]![1] - p[0]![1])];
      expect([dx, dy]).toEqual({ top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] }[s1]);
    }
  });

  it("draws arrow heads at the ends and lets the line stop inside them", () => {
    const { path, heads } = drawLine({ ...line(0, 0, 100, 0, { end: "arrow", start: "dot" }), strokeWidth: 2 }, []);
    expect(heads).toHaveLength(2);
    expect(heads[0]).toBe("M100 0L89 4.95L89 -4.95Z");
    expect(path).toBe("M0 0L91.2 0");
    expect(drawLine(line(0, 0, 100, 60, { route: "curved" }), []).path).toBe("M0 0Q50 0 50 30Q50 60 100 60");
    // A line without length does not break the drawing.
    expect(drawLine(line(5, 5, 5, 5, { end: "arrow", route: "elbow" }), []).path).not.toContain("NaN");
  });
});
