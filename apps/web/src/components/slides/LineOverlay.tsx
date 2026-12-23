"use client";
import * as React from "react";
import {
  LINE_WIDTH, SIDES, SLIDE_H, SLIDE_W, canJoin, drawLine, joinPoint, lineEnds, nearestJoin, withEnds,
  type LineJoin, type SlideElement, type SlideLine,
} from "@gleamsuite/core";

// Working with lines on the slide: picking them up, pulling their ends to other elements, and drawing new ones.

type Point = { x: number; y: number };
export type LineEndName = "from" | "to";

export interface PullOptions {
  /** How near the pointer has to be to a place on another element, in slide pixels. */
  reach: number;
  /** Alt: goes exactly where the pointer is, without attaching. */
  free: boolean;
  /** Shift: keeps to steps of 45 degrees. */
  straight: boolean;
}

/** A line with one end pulled to a point, attached there when an element is near. */
export function pullEnd(el: SlideElement, end: LineEndName, p: Point, elements: SlideElement[], { reach, free, straight }: PullOptions): { line: SlideElement; join: LineJoin | null } {
  const { from, to, ...look } = el.line ?? {};
  const other = end === "from" ? to : from;
  // The element at the other end is left out: a line that comes back to where it started says nothing.
  const join = free ? null : nearestJoin(elements.filter((e) => e.id !== other?.id), p.x, p.y, reach);
  const { x1, y1, x2, y2 } = lineEnds(el);
  const still = end === "from" ? { x: x2, y: y2 } : { x: x1, y: y1 };
  let at: Point = join ?? p;
  if (!join && straight) {
    const length = Math.hypot(p.x - still.x, p.y - still.y);
    const angle = (Math.round(Math.atan2(p.y - still.y, p.x - still.x) / (Math.PI / 4)) * Math.PI) / 4;
    at = { x: still.x + length * Math.cos(angle), y: still.y + length * Math.sin(angle) };
  } else if (!join && !free) {
    // Nearly level or upright becomes just that.
    at = { x: Math.abs(p.x - still.x) < reach / 3 ? still.x : p.x, y: Math.abs(p.y - still.y) < reach / 3 ? still.y : p.y };
  }
  const next = { ...el, line: { ...look, ...(other ? { [end === "from" ? "to" : "from"]: other } : {}), ...(join ? { [end]: { id: join.id, side: join.side } } : {}) } };
  return {
    line: withEnds(next, end === "from" ? { x1: at.x, y1: at.y, x2, y2 } : { x1, y1, x2: at.x, y2: at.y }),
    join: join && { id: join.id, side: join.side },
  };
}

/** The part of a line that takes the pointer, wider than the line itself, and how it shows that it is selected. */
export function LineGrip({
  el, elements, selected, peerColor, px, label, ...handlers
}: { el: SlideElement; elements: SlideElement[]; selected: boolean; peerColor?: string; px: (n: number) => number; label: string } & Pick<
  React.SVGProps<SVGPathElement>, "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel"
>) {
  const { path } = drawLine({ ...el, line: { ...el.line, start: undefined, end: undefined } }, elements);
  const width = el.strokeWidth ?? LINE_WIDTH;
  const around = (color: string, by: number, opacity: number) => <path d={path} fill="none" stroke={color} strokeWidth={width + px(by)} strokeOpacity={opacity} strokeLinejoin="round" />;
  return (
    <svg className="absolute left-0 top-0 overflow-visible" width={SLIDE_W} height={SLIDE_H} style={{ pointerEvents: "none" }}>
      {peerColor && around(peerColor, 8, 0.6)}
      {selected && around("var(--accent)", 5, 0.35)}
      <path
        d={path} fill="none" stroke="transparent" strokeWidth={Math.max(width + px(6), px(14))} strokeLinejoin="round" role="button" aria-label={label} aria-pressed={selected}
        style={{ pointerEvents: "stroke", cursor: "move" }} {...handlers}
      />
    </svg>
  );
}

/** The two ends of the selected line. An attached end is filled. */
export function LineHandles({
  el, px, onStart, ...handlers
}: { el: SlideElement; px: (n: number) => number; onStart: (e: React.PointerEvent, end: LineEndName) => void } & Pick<React.HTMLAttributes<HTMLDivElement>, "onPointerMove" | "onPointerUp" | "onPointerCancel">) {
  const { x1, y1, x2, y2 } = lineEnds(el);
  return (["from", "to"] as const).map((end) => {
    const [x, y] = end === "from" ? [x1, y1] : [x2, y2];
    return (
      <div
        key={end}
        role="presentation"
        title={`${end === "from" ? "Start" : "End"} of the line. Drag it to a shape to attach it (hold Alt to leave it free).`}
        onPointerDown={(e) => onStart(e, end)}
        {...handlers}
        className="absolute rounded-full border-accent"
        style={{
          width: px(11), height: px(11), left: x - px(5.5), top: y - px(5.5), borderWidth: px(1.5), borderStyle: "solid", cursor: "crosshair",
          background: el.line?.[end] ? "var(--accent)" : "#ffffff",
        }}
      />
    );
  });
}

/** The places on the elements around the pointer where a line can be attached. */
export function JoinDots({ elements, at, join, px }: { elements: SlideElement[]; at: Point; join: LineJoin | null; px: (n: number) => number }) {
  const near = elements.filter((e) => canJoin(e) && (e.id === join?.id || (at.x > e.x - px(24) && at.x < e.x + e.w + px(24) && at.y > e.y - px(24) && at.y < e.y + e.h + px(24))));
  return near.flatMap((el) => SIDES.map((side) => {
    const on = join?.id === el.id && join.side === side;
    const { x, y } = joinPoint(el, side);
    const size = px(on ? 13 : 8);
    return (
      <div
        key={`${el.id} ${side}`}
        className="pointer-events-none absolute rounded-full border-accent"
        style={{ width: size, height: size, left: x - size / 2, top: y - size / 2, borderWidth: px(1.5), borderStyle: "solid", background: on ? "var(--accent)" : "#ffffffcc" }}
      />
    );
  }));
}

export type NewLine = Pick<SlideElement, "type" | "x" | "y" | "w" | "h" | "line">;

/** A line that starts at a point, attached when an element is near. */
export function startLine(look: SlideLine, p: Point, elements: SlideElement[], reach: number, free: boolean): SlideElement {
  const join = free ? null : nearestJoin(elements, p.x, p.y, reach);
  const at = join ?? p;
  const line: SlideLine = { ...look, ...(join ? { from: { id: join.id, side: join.side } } : {}) };
  return withEnds({ id: "new line", type: "line", x: 0, y: 0, w: 0, h: 0, z: Number.MAX_SAFE_INTEGER, line }, { x1: at.x, y1: at.y, x2: at.x, y2: at.y });
}

/** What a click without dragging draws. */
export function plainLine(el: SlideElement): SlideElement {
  const { x1, y1 } = lineEnds(el);
  return withEnds(el, { x1, y1, x2: x1 + 200 <= SLIDE_W ? x1 + 200 : x1 - 200, y2: y1 });
}
