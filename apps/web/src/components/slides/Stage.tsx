"use client";
import * as React from "react";
import type { Editor } from "@tiptap/core";
import { Play, RefreshCw, Square } from "lucide-react";
import {
  SHAPES, SLIDE_H, SLIDE_W, chartTitle, followLines, moveElements, shapeOf, tableTexts,
  type LineJoin, type MasterSlide, type SlideElement, type SlideLine, type TableRange, type TextPara,
} from "@gleamsuite/core";
import { JoinDots, LineGrip, LineHandles, plainLine, pullEnd, startLine, type LineEndName } from "./LineOverlay";
import { SlideTextEditor, type CellMove } from "./SlideTextEditor";
import { SlideView, boxCss } from "./SlideView";
import type { SlidePlay } from "./play";
import { TableOverlay, cellNear, type CellSelection } from "./TableOverlay";
import { boxById, clean, hasText, isChart, isMedia, isPlaceholder, cellId, resizeTable, tableLayout, type SlideData } from "@gleamsuite/core/slides";

export interface StageProps {
  slide: SlideData;
  master: MasterSlide;
  number: number;
  readOnly: boolean;
  selection: string[];
  onSelect: (ids: string[]) => void;
  editingId: string | null;
  onEdit: (id: string | null) => void;
  /** Writes changed elements to the shared document. */
  onCommit: (elements: SlideElement[]) => void;
  /** Writes the text of the box being edited; returns the box as it then is, or null when it is gone. */
  onText: (id: string, paras: TextPara[]) => SlideElement | null;
  /** The text editor while it is open, for the toolbar. */
  onTextEditor: (editor: Editor | null) => void;
  onLink: () => void;
  /** The selected cells of the selected table. */
  cells: CellSelection | null;
  range: TableRange | null;
  onCells: (cells: CellSelection | null) => void;
  /** Goes on from the cell being edited; returns the cell to edit next, if there is one. */
  onCellMove: (from: string, to: CellMove) => string | null;
  /** Puts copied cells into the table from the edited cell on; false when nothing that was copied is a table. */
  onPasteCells: (data: DataTransfer) => boolean;
  /** Elements other people have selected, with their colour. */
  peerSelections: Map<string, string>;
  onDropFiles: (files: File[], at: { x: number; y: number }) => void;
  /** The kind of line to draw with the next press; null when lines are not being drawn. */
  drawing: SlideLine | null;
  onDrawn: (line: SlideElement | null) => void;
  /** Opens the options of a chart. */
  onChart: (id: string) => void;
  /** Charts whose spreadsheet has new numbers, and what takes them. */
  newer: ReadonlySet<string>;
  onRenew: (id: string) => void;
}

type Handle = { hx: -1 | 0 | 1; hy: -1 | 0 | 1; cursor: string; label: string };
const HANDLES: Handle[] = [
  { hx: -1, hy: -1, cursor: "nwse-resize", label: "top left" },
  { hx: 0, hy: -1, cursor: "ns-resize", label: "top" },
  { hx: 1, hy: -1, cursor: "nesw-resize", label: "top right" },
  { hx: 1, hy: 0, cursor: "ew-resize", label: "right" },
  { hx: 1, hy: 1, cursor: "nwse-resize", label: "bottom right" },
  { hx: 0, hy: 1, cursor: "ns-resize", label: "bottom" },
  { hx: -1, hy: 1, cursor: "nesw-resize", label: "bottom left" },
  { hx: -1, hy: 0, cursor: "ew-resize", label: "left" },
];

interface Drag {
  kind: "move" | "resize" | "rotate" | "end";
  handle?: Handle;
  end?: LineEndName;
  startX: number;
  startY: number;
  originals: SlideElement[];
  moved: boolean;
  latest: Record<string, SlideElement>;
}

interface Guides {
  v: number[];
  h: number[];
}

const MIN_SIZE = 10;

/** Whether a line is attached to anything, and so goes where that goes. */
const attached = (el: SlideElement) => !!el.line && !!(el.line.from || el.line.to);

/** What an element is called for people who cannot see it. */
function nameOf(el: SlideElement): string {
  const kind = shapeOf(el);
  if (isChart(el)) return `Chart: ${chartTitle(el.chart.title, el.chart.data, el.chart.kind, el.chart) || el.chart.data.series.map((s) => s.name).join(", ")}`.slice(0, 90);
  const text = (el.text ?? (el.table ? tableTexts(el.table).flat().filter(Boolean).join(", ") : "")).slice(0, 40);
  const what = kind ? SHAPES[kind].label : el.type === "rect" ? "Rectangle" : `${el.type[0]!.toUpperCase()}${el.type.slice(1)}`;
  return text ? `${what}: ${text}` : what;
}

/** A point given from an element's centre, turned with the element. */
function around(el: SlideElement, dx: number, dy: number): { x: number; y: number } {
  const turn = ((el.rotation ?? 0) * Math.PI) / 180;
  return {
    x: el.x + el.w / 2 + dx * Math.cos(turn) - dy * Math.sin(turn),
    y: el.y + el.h / 2 + dx * Math.sin(turn) + dy * Math.cos(turn),
  };
}

/** Nearest snap line to any of `points` within `threshold`, as the offset to apply. */
function snap(points: number[], lines: number[], threshold: number): { delta: number; line: number } | null {
  let best: { delta: number; line: number } | null = null;
  for (const p of points) {
    for (const line of lines) {
      const delta = line - p;
      if (Math.abs(delta) <= threshold && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, line };
    }
  }
  return best;
}

export function Stage({
  slide, master, number, readOnly, selection, onSelect, editingId, onEdit, onCommit, onText, onTextEditor, onLink, cells, range, onCells, onCellMove, onPasteCells, peerSelections, onDropFiles, drawing, onDrawn, onChart, newer, onRenew,
}: StageProps) {
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState({ w: 0, h: 0 });
  const [override, setOverride] = React.useState<Record<string, SlideElement> | null>(null);
  const [guides, setGuides] = React.useState<Guides | null>(null);
  const [playingId, setPlayingId] = React.useState<string | null>(null);
  const drag = React.useRef<Drag | null>(null);
  /** Where a box was double-clicked, so the cursor starts there. */
  const pressed = React.useRef<{ id: string; at: { x: number; y: number } | "start" | "end" } | null>(null);

  React.useLayoutEffect(() => {
    const el = wrapRef.current!;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  React.useEffect(() => {
    if (playingId && !selection.includes(playingId)) setPlayingId(null);
  }, [playingId, selection]);

  const scale = Math.max(0.1, Math.min((size.w - 48) / SLIDE_W, (size.h - 48) / SLIDE_H));
  const px = (n: number) => n / scale;

  /** The line being drawn, and where the pointer is while a line is drawn or an end of one is pulled. */
  const [draft, setDraft] = React.useState<SlideElement | null>(null);
  const [pull, setPull] = React.useState<{ at: { x: number; y: number }; join: LineJoin | null; line: string } | null>(null);
  React.useEffect(() => {
    if (drawing) return;
    setDraft(null);
    setPull(null);
  }, [drawing]);

  const shown = React.useMemo<SlideData>(
    () => (override || draft ? { ...slide, elements: followLines([...slide.elements.map((e) => override?.[e.id] ?? e), ...(draft ? [draft] : [])]) } : slide),
    [slide, override, draft],
  );

  // A chart grows when it is put on the slide in front, not when a slide that has it is opened.
  const known = React.useRef<{ slide: string; charts: Set<string>; play?: SlidePlay }>({ slide: "", charts: new Set() });
  const charts = slide.elements.filter(isChart).map((e) => e.id);
  if (known.current.slide !== slide.id) known.current = { slide: slide.id, charts: new Set(charts) };
  const added = charts.filter((id) => !known.current.charts.has(id));
  if (added.length) known.current.play = { grow: new Set(added) };
  known.current.charts = new Set(charts);

  const toLogical = (e: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / scale, y: (e.clientY - rect.top) / scale };
  };

  const snapLines = (moving: Set<string>) => {
    const v = [0, SLIDE_W / 2, SLIDE_W];
    const h = [0, SLIDE_H / 2, SLIDE_H];
    for (const e of slide.elements) {
      if (moving.has(e.id) || attached(e)) continue;
      v.push(e.x, e.x + e.w / 2, e.x + e.w);
      h.push(e.y, e.y + e.h / 2, e.y + e.h);
    }
    return { v, h };
  };

  /** The angle shown beside an element while it is being turned. */
  const [rotating, setRotating] = React.useState<number | null>(null);

  const startMove = (e: React.PointerEvent, el: SlideElement) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    let ids = selection;
    if (e.shiftKey) {
      ids = selection.includes(el.id) ? selection.filter((id) => id !== el.id) : [...selection, el.id];
      onSelect(ids);
      if (!ids.includes(el.id)) return;
    } else if (!selection.includes(el.id)) {
      ids = [el.id];
      onSelect(ids);
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toLogical(e);
    drag.current = {
      kind: "move", startX: p.x, startY: p.y, moved: false, latest: {},
      originals: slide.elements.filter((x) => ids.includes(x.id)),
    };
  };

  const startResize = (e: React.PointerEvent<HTMLDivElement>, el: SlideElement, handle: Handle) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toLogical(e);
    drag.current = { kind: "resize", handle, startX: p.x, startY: p.y, moved: false, latest: {}, originals: [el] };
  };

  const startEnd = (e: React.PointerEvent, el: SlideElement, end: LineEndName) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toLogical(e);
    drag.current = { kind: "end", end, startX: p.x, startY: p.y, moved: false, latest: {}, originals: [el] };
  };

  const startRotate = (e: React.PointerEvent<HTMLDivElement>, el: SlideElement) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toLogical(e);
    drag.current = { kind: "rotate", startX: p.x, startY: p.y, moved: false, latest: {}, originals: [el] };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = toLogical(e);
    let dx = p.x - d.startX;
    let dy = p.y - d.startY;
    if (!d.moved && Math.hypot(dx, dy) < px(3)) return;
    d.moved = true;

    if (d.kind === "end") {
      const o = d.originals[0]!;
      const { line, join } = pullEnd(o, d.end!, p, slide.elements, { reach: px(16), free: e.altKey, straight: e.shiftKey });
      d.latest = { [o.id]: line };
      setOverride(d.latest);
      setPull({ at: p, join, line: o.id });
      return;
    }
    if (d.kind === "rotate") {
      const o = d.originals[0]!;
      // The angle of the pointer around the element's centre, with 0 pointing up. It snaps to 15° steps unless Alt is held.
      let angle = (Math.atan2(p.x - (o.x + o.w / 2), -(p.y - (o.y + o.h / 2))) * 180) / Math.PI;
      angle = e.altKey ? Math.round(angle) : Math.round(angle / 15) * 15;
      angle = ((angle % 360) + 360) % 360;
      const turned: SlideElement = { ...o };
      if (angle) turned.rotation = angle;
      else delete turned.rotation;
      d.latest = { [o.id]: turned };
      setOverride(d.latest);
      setRotating(angle);
      return;
    }
    // A turned element is resized along its own edges.
    const turn = d.kind === "resize" ? ((d.originals[0]!.rotation ?? 0) * Math.PI) / 180 : 0;
    if (turn) {
      const cos = Math.cos(turn);
      const sin = Math.sin(turn);
      [dx, dy] = [dx * cos + dy * sin, -dx * sin + dy * cos];
    }

    const threshold = e.altKey || turn ? -1 : px(6);
    const lines = snapLines(new Set(d.originals.map((o) => o.id)));
    const active: Guides = { v: [], h: [] };
    const next: Record<string, SlideElement> = {};

    if (d.kind === "move") {
      const loose = d.originals.filter((o) => !attached(o));
      const outer = loose.length ? loose : d.originals;
      const left = Math.min(...outer.map((o) => o.x));
      const top = Math.min(...outer.map((o) => o.y));
      const right = Math.max(...outer.map((o) => o.x + o.w));
      const bottom = Math.max(...outer.map((o) => o.y + o.h));
      const sx = snap([left + dx, (left + right) / 2 + dx, right + dx], lines.v, threshold);
      const sy = snap([top + dy, (top + bottom) / 2 + dy, bottom + dy], lines.h, threshold);
      if (sx) {
        dx += sx.delta;
        active.v.push(sx.line);
      }
      if (sy) {
        dy += sy.delta;
        active.h.push(sy.line);
      }
      for (const o of moveElements(d.originals, dx, dy)) next[o.id] = o;
    } else {
      const o = d.originals[0]!;
      const { hx, hy } = d.handle!;
      let left = o.x;
      let top = o.y;
      let right = o.x + o.w;
      let bottom = o.y + o.h;
      if (hx === -1) {
        left += dx;
        const s = snap([left], lines.v, threshold);
        if (s) {
          left = s.line;
          active.v.push(s.line);
        }
        left = Math.min(left, right - MIN_SIZE);
      } else if (hx === 1) {
        right += dx;
        const s = snap([right], lines.v, threshold);
        if (s) {
          right = s.line;
          active.v.push(s.line);
        }
        right = Math.max(right, left + MIN_SIZE);
      }
      if (hy === -1) {
        top += dy;
        const s = snap([top], lines.h, threshold);
        if (s) {
          top = s.line;
          active.h.push(s.line);
        }
        top = Math.min(top, bottom - MIN_SIZE);
      } else if (hy === 1) {
        bottom += dy;
        const s = snap([bottom], lines.h, threshold);
        if (s) {
          bottom = s.line;
          active.h.push(s.line);
        }
        bottom = Math.max(bottom, top + MIN_SIZE);
      }
      // Corner handles keep the aspect ratio for images, and for anything while Shift is held.
      if (hx !== 0 && hy !== 0 && (e.shiftKey || o.type === "image") && o.h > 0) {
        const ratio = o.w / o.h;
        const w = right - left;
        const h = Math.max(MIN_SIZE, w / ratio);
        if (hy === -1) top = bottom - h;
        else bottom = top + h;
        active.h.length = 0;
      }
      if (turn) {
        // The box was worked out along the element's own edges. Its centre moved along those edges too, so the
        // move is turned back to the slide before the box is placed: the edge opposite the handle stays put.
        const mx = (left + right) / 2 - (o.x + o.w / 2);
        const my = (top + bottom) / 2 - (o.y + o.h / 2);
        const cx = o.x + o.w / 2 + mx * Math.cos(turn) - my * Math.sin(turn);
        const cy = o.y + o.h / 2 + mx * Math.sin(turn) + my * Math.cos(turn);
        const w = right - left;
        const h = bottom - top;
        left = cx - w / 2;
        top = cy - h / 2;
        right = left + w;
        bottom = top + h;
      }
      const box = { ...o, x: Math.round(left), y: Math.round(top), w: Math.round(right - left), h: Math.round(bottom - top) };
      if (o.table) {
        // A table gets no lower than its text, so the side opposite the handle is what stays put.
        const table = resizeTable({ ...o, x: box.x, y: box.y }, box.w, box.h, master);
        next[o.id] = hy === -1 ? { ...table, y: Math.round(bottom - table.h) } : table;
      } else next[o.id] = box;
    }
    d.latest = next;
    setOverride(next);
    setGuides(active.v.length || active.h.length ? active : null);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d.moved) {
      // Only where the element sits is written, onto the element as it is now: text someone else changed during
      // the drag is kept, and an element they deleted stays deleted.
      const live = new Map(slide.elements.map((el) => [el.id, el]));
      const moved = Object.values(d.latest).flatMap((el) => {
        const now = live.get(el.id);
        if (!now) return [];
        if (now.table) return [el.w === now.w && el.h === now.h ? { ...now, x: el.x, y: el.y } : { ...resizeTable(now, el.w, el.h, master), x: el.x, y: el.y }];
        if (now.type === "line") {
          const { flipX, flipY, from, to } = el.line ?? {};
          return [{ ...now, x: el.x, y: el.y, w: el.w, h: el.h, line: clean({ ...now.line, flipX, flipY, from, to }) }];
        }
        return [{ ...now, x: el.x, y: el.y, w: el.w, h: el.h, rotation: el.rotation }];
      });
      if (moved.length) onCommit(moved);
    }
    setOverride(null);
    setGuides(null);
    setRotating(null);
    setPull(null);
  };

  const drawTo = (e: React.PointerEvent) => {
    const p = toLogical(e);
    const options = { reach: px(16), free: e.altKey, straight: e.shiftKey };
    if (!draft) return setPull({ at: p, join: startLine({}, p, slide.elements, options.reach, options.free).line!.from ?? null, line: "" });
    const { line, join } = pullEnd(draft, "to", p, slide.elements, options);
    setDraft(line);
    setPull({ at: p, join, line: draft.id });
  };

  // An element that someone else deletes while it is being dragged ends the drag.
  React.useEffect(() => {
    const d = drag.current;
    if (!d || d.originals.every((o) => slide.elements.some((el) => el.id === o.id))) return;
    drag.current = null;
    setOverride(null);
    setGuides(null);
    setRotating(null);
    setPull(null);
  }, [slide]);

  const single = selection.length === 1 ? shown.elements.find((e) => e.id === selection[0]) : undefined;
  const editing = boxById(shown, editingId, master);
  const inCell = !!editing && !!cellId(editing.id);
  /** The selected table, whose cells can be opened and selected. */
  const table = single?.table ? single : undefined;
  const cellMaster = (table && inCell && tableLayout(table, master).cells.find((c) => c.el.id === editingId)?.master) || master;

  /** A press on a cell: letting go opens it, and going on to other cells selects them together. */
  const pressCell = (e: React.PointerEvent, el: SlideElement, inText: boolean) => {
    if (e.button !== 0) return;
    if (!inText) {
      e.stopPropagation();
      e.preventDefault();
    }
    const start = cellNear(el, master, toLogical(e)).el.id;
    const from = !inText && e.shiftKey ? (cells?.[0] ?? null) : null;
    let ranged = !!from;
    let last = start;
    if (from) onCells([from, start]);
    const move = (ev: PointerEvent) => {
      const now = cellNear(el, master, toLogical(ev)).el.id;
      if (now === last) return;
      last = now;
      if (!ranged) {
        ranged = true;
        onEdit(null);
        window.getSelection()?.removeAllRanges();
      }
      onCells([from ?? start, now]);
    };
    const stop = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      if (ranged || inText || ev.type !== "pointerup") return;
      onCells(null);
      pressed.current = { id: start, at: { x: ev.clientX, y: ev.clientY } };
      onEdit(start);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };
  const dragging = { onPointerMove, onPointerUp, onPointerCancel: onPointerUp };

  return (
    <div
      ref={wrapRef}
      className="relative min-h-0 flex-1 overflow-hidden bg-surface-2"
      onPointerDown={() => {
        if (drawing) onDrawn(null);
        if (selection.length) onSelect([]);
      }}
      onDragOver={(e) => {
        if (!readOnly && e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (readOnly || e.dataTransfer.files.length === 0) return;
        e.preventDefault();
        onDropFiles(Array.from(e.dataTransfer.files), toLogical(e));
      }}
    >
      {drawing && !draft && (
        <p role="status" className="pointer-events-none absolute inset-x-0 bottom-2 z-10 mx-auto w-fit max-w-[90%] rounded-md bg-black/75 px-3 py-1 text-center text-xs text-white">
          Drag on the slide to draw the line. Start and end on a shape to attach it. Esc cancels.
        </p>
      )}
      <div
        ref={canvasRef}
        className="absolute shadow-lg ring-1 ring-black/10"
        style={{
          width: SLIDE_W,
          height: SLIDE_H,
          left: Math.max(0, (size.w - SLIDE_W * scale) / 2),
          top: Math.max(0, (size.h - SLIDE_H * scale) / 2),
          transform: `scale(${scale})`,
          transformOrigin: "0 0",
          visibility: size.w ? "visible" : "hidden",
        }}
      >
        <SlideView
          slide={shown}
          master={master}
          number={number}
          media={readOnly ? "playable" : "live"}
          playableId={playingId}
          hideTextId={editingId}
          links={readOnly}
          play={known.current.play}
        />

        {!readOnly && (
          <div className="absolute inset-0 select-none" style={{ touchAction: "none" }}>
            {shown.elements.map((el) => {
              if (el.id === editingId) return null;
              const selected = selection.includes(el.id);
              const peerColor = peerSelections.get(el.id);
              if (el.type === "line") {
                return (
                  <LineGrip
                    key={el.id} el={el} elements={shown.elements} selected={selected} peerColor={peerColor} px={px} label={nameOf(el)}
                    onPointerDown={(e) => startMove(e, el)} {...dragging}
                  />
                );
              }
              return (
                <div
                  key={el.id}
                  role="button"
                  aria-label={nameOf(el)}
                  aria-pressed={selected}
                  data-chart-grip={el.chart ? el.id : undefined}
                  onPointerDown={(e) => startMove(e, el)}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                  onDoubleClick={(e) => {
                    if (el.chart) onChart(el.id);
                    else if (hasText(el)) {
                      pressed.current = { id: el.id, at: { x: e.clientX, y: e.clientY } };
                      onSelect([el.id]);
                      onEdit(el.id);
                    }
                  }}
                  style={{
                    ...boxCss(el),
                    cursor: "move",
                    pointerEvents: playingId === el.id ? "none" : "auto",
                    outline: selected
                      ? `${px(1.5)}px solid var(--accent)`
                      : peerColor
                        ? `${px(2)}px solid ${peerColor}`
                        : undefined,
                    outlineOffset: selected || !peerColor ? 0 : px(2),
                    boxShadow: selected && peerColor ? `0 0 0 ${px(4)}px ${peerColor}` : undefined,
                  }}
                />
              );
            })}

            {table && (
              <TableOverlay
                el={table}
                live={slide.elements.find((e) => e.id === table.id) ?? table}
                master={master}
                range={inCell ? null : range}
                px={px}
                toLogical={toLogical}
                onMoveStart={{ onPointerDown: (e) => startMove(e, table), ...dragging }}
                onCell={(e) => pressCell(e, table, false)}
                onPreview={(next) => setOverride(next && { [next.id]: next })}
                onCommit={(next) => onCommit([next])}
              />
            )}

            {editing && (
              <div className="contents" onPointerDownCapture={(e) => table && inCell && pressCell(e, table, true)}>
              <SlideTextEditor
                key={editing.id}
                el={editing}
                master={inCell ? cellMaster : master}
                at={pressed.current?.id === editing.id && !isPlaceholder(slide, editing) ? pressed.current.at : null}
                onEditor={onTextEditor}
                onCommit={(paras) => onText(editing.id, paras)}
                onLink={onLink}
                onMove={inCell ? (to) => {
                  const next = onCellMove(editing.id, to);
                  pressed.current = next && (to === "up" || to === "down") ? { id: next, at: to === "up" ? "end" : "start" } : null;
                  if (next) onEdit(next);
                } : undefined}
                onPasteCells={inCell ? onPasteCells : undefined}
                onDone={() => {
                  pressed.current = null;
                  onEdit(null);
                }}
              />
              </div>
            )}

            {single && !editing && isMedia(single) && single.src && (
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setPlayingId(playingId === single.id ? null : single.id)}
                className="absolute flex items-center gap-1 rounded bg-black/75 font-medium text-white"
                style={{
                  left: single.x,
                  top: single.y - px(26),
                  fontSize: px(12),
                  padding: `${px(3)}px ${px(7)}px`,
                }}
              >
                {playingId === single.id ? <Square size={px(11)} /> : <Play size={px(11)} />}
                {playingId === single.id ? "Back to moving" : "Use player"}
              </button>
            )}

            {!override && slide.elements.filter((e) => newer.has(e.id)).map((e) => (
              <button
                key={e.id}
                type="button"
                title="The spreadsheet of this chart has new numbers"
                onPointerDown={(ev) => ev.stopPropagation()}
                onDoubleClick={(ev) => ev.stopPropagation()}
                onClick={() => onRenew(e.id)}
                className="absolute flex items-center rounded-full bg-accent font-medium text-accent-fg shadow-md"
                style={{ right: SLIDE_W - e.x - e.w + px(6), top: e.y + px(6), gap: px(5), fontSize: px(12), padding: `${px(4)}px ${px(10)}px` }}
              >
                <RefreshCw size={px(12)} /> Update
              </button>
            ))}

            {single?.type === "line" && <LineHandles el={single} px={px} onStart={(e, end) => startEnd(e, single, end)} {...dragging} />}
            {pull && <JoinDots elements={slide.elements} at={pull.at} join={pull.join} px={px} />}

            {single && single.type !== "line" && (!editing || inCell) &&
              HANDLES.map((handle) => (
                <div
                  key={handle.label}
                  role="presentation"
                  title={`Resize ${handle.label}`}
                  onPointerDown={(e) => startResize(e, single, handle)}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                  className="absolute rounded-sm border-accent bg-white"
                  style={{
                    width: px(9),
                    height: px(9),
                    borderWidth: px(1.5),
                    borderStyle: "solid",
                    left: around(single, (handle.hx * single.w) / 2, (handle.hy * single.h) / 2).x - px(4.5),
                    top: around(single, (handle.hx * single.w) / 2, (handle.hy * single.h) / 2).y - px(4.5),
                    cursor: single.rotation ? "crosshair" : handle.cursor,
                  }}
                />
              ))}

            {single && !single.table && single.type !== "line" && !editing && playingId !== single.id && (
              <div
                role="presentation"
                title="Rotate (hold Alt for free rotation)"
                onPointerDown={(e) => startRotate(e, single)}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                className="absolute rounded-full border-accent bg-white"
                style={{
                  width: px(11),
                  height: px(11),
                  borderWidth: px(1.5),
                  borderStyle: "solid",
                  left: around(single, 0, -single.h / 2 - px(22)).x - px(5.5),
                  top: around(single, 0, -single.h / 2 - px(22)).y - px(5.5),
                  cursor: "grab",
                }}
              />
            )}
            {single && rotating !== null && (
              <div
                className="pointer-events-none absolute rounded bg-black/75 text-white"
                style={{ left: single.x + single.w / 2 + px(12), top: single.y + single.h / 2, fontSize: px(11), padding: `${px(2)}px ${px(5)}px` }}
              >
                {rotating}°
              </div>
            )}

            {drawing && (
              <div
                className="absolute inset-0"
                style={{ cursor: "crosshair" }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  if (e.button !== 0) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDraft(startLine(drawing, toLogical(e), slide.elements, px(16), e.altKey));
                }}
                onPointerMove={drawTo}
                onPointerUp={() => draft && onDrawn(draft.line?.to || Math.hypot(draft.w, draft.h) > px(8) ? draft : plainLine(draft))}
                onPointerCancel={() => onDrawn(null)}
              />
            )}

            {guides?.v.map((x) => (
              <div key={`v${x}`} className="pointer-events-none absolute top-0 bottom-0" style={{ left: x, width: px(1), background: "#e0218a" }} />
            ))}
            {guides?.h.map((y) => (
              <div key={`h${y}`} className="pointer-events-none absolute right-0 left-0" style={{ top: y, height: px(1), background: "#e0218a" }} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
