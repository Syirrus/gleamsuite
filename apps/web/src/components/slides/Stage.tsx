"use client";
import * as React from "react";
import { useSpellcheck } from "@/lib/spellcheck";
import { Play, Square } from "lucide-react";
import { SLIDE_H, SLIDE_W, type MasterSlide, type SlideElement } from "@gleamsuite/core";
import { SlideView, boxCss, textCss } from "./SlideView";
import { TEXT_PAD_X, TEXT_PAD_Y, hasText, isMedia, isShape, type SlideData } from "./model";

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
  /** Elements other people have selected, with their colour. */
  peerSelections: Map<string, string>;
  onDropFiles: (files: File[], at: { x: number; y: number }) => void;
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
  kind: "move" | "resize" | "rotate";
  handle?: Handle;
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
  slide, master, number, readOnly, selection, onSelect, editingId, onEdit, onCommit, peerSelections, onDropFiles,
}: StageProps) {
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState({ w: 0, h: 0 });
  const [override, setOverride] = React.useState<Record<string, SlideElement> | null>(null);
  const [guides, setGuides] = React.useState<Guides | null>(null);
  const [playingId, setPlayingId] = React.useState<string | null>(null);
  const drag = React.useRef<Drag | null>(null);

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

  const shown = React.useMemo<SlideData>(
    () => (override ? { ...slide, elements: slide.elements.map((e) => override[e.id] ?? e) } : slide),
    [slide, override],
  );

  const toLogical = (e: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / scale, y: (e.clientY - rect.top) / scale };
  };

  const snapLines = (moving: Set<string>) => {
    const v = [0, SLIDE_W / 2, SLIDE_W];
    const h = [0, SLIDE_H / 2, SLIDE_H];
    for (const e of slide.elements) {
      if (moving.has(e.id)) continue;
      v.push(e.x, e.x + e.w / 2, e.x + e.w);
      h.push(e.y, e.y + e.h / 2, e.y + e.h);
    }
    return { v, h };
  };

  /** The angle shown beside an element while it is being turned. */
  const [rotating, setRotating] = React.useState<number | null>(null);

  const startMove = (e: React.PointerEvent<HTMLDivElement>, el: SlideElement) => {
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
      const left = Math.min(...d.originals.map((o) => o.x));
      const top = Math.min(...d.originals.map((o) => o.y));
      const right = Math.max(...d.originals.map((o) => o.x + o.w));
      const bottom = Math.max(...d.originals.map((o) => o.y + o.h));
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
      for (const o of d.originals) next[o.id] = { ...o, x: Math.round(o.x + dx), y: Math.round(o.y + dy) };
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
      next[o.id] = {
        ...o, x: Math.round(left), y: Math.round(top), w: Math.round(right - left), h: Math.round(bottom - top),
      };
    }
    d.latest = next;
    setOverride(next);
    setGuides(active.v.length || active.h.length ? active : null);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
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
        return now ? [{ ...now, x: el.x, y: el.y, w: el.w, h: el.h, rotation: el.rotation }] : [];
      });
      if (moved.length) onCommit(moved);
    }
    setOverride(null);
    setGuides(null);
    setRotating(null);
  };

  // An element that someone else deletes while it is being dragged ends the drag.
  React.useEffect(() => {
    const d = drag.current;
    if (!d || d.originals.every((o) => slide.elements.some((el) => el.id === o.id))) return;
    drag.current = null;
    setOverride(null);
    setGuides(null);
    setRotating(null);
  }, [slide]);

  const single = selection.length === 1 ? shown.elements.find((e) => e.id === selection[0]) : undefined;
  const editing = editingId ? shown.elements.find((e) => e.id === editingId) : undefined;

  return (
    <div
      ref={wrapRef}
      className="relative min-h-0 flex-1 overflow-hidden bg-surface-2"
      onPointerDown={() => {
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
        />

        {!readOnly && (
          <div className="absolute inset-0 select-none" style={{ touchAction: "none" }}>
            {shown.elements.map((el) => {
              if (el.id === editingId) return null;
              const selected = selection.includes(el.id);
              const peerColor = peerSelections.get(el.id);
              return (
                <div
                  key={el.id}
                  role="button"
                  aria-label={`${el.type} element${el.text ? `: ${el.text.slice(0, 40)}` : ""}`}
                  aria-pressed={selected}
                  onPointerDown={(e) => startMove(e, el)}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                  onDoubleClick={() => {
                    if (hasText(el)) {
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

            {editing && (
              <TextEditor
                key={editing.id}
                el={editing}
                master={master}
                onDone={(text) => {
                  if (text !== (editing.text ?? "")) onCommit([{ ...editing, text }]);
                  onEdit(null);
                }}
              />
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

            {single && !editing &&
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

            {single && !editing && playingId !== single.id && (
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

function TextEditor({ el, master, onDone }: { el: SlideElement; master: MasterSlide; onDone: (text: string) => void }) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  const [spell] = useSpellcheck();
  const done = React.useRef(false);
  const shape = isShape(el);

  React.useEffect(() => {
    const node = ref.current!;
    node.focus();
    node.select();
  }, []);

  const finish = () => {
    if (done.current) return;
    done.current = true;
    onDone(ref.current?.value ?? el.text ?? "");
  };

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        ...boxCss(el),
        display: "flex",
        flexDirection: "column",
        justifyContent: shape ? "center" : "flex-start",
        padding: `${TEXT_PAD_Y}px ${TEXT_PAD_X}px`,
        boxSizing: "border-box",
        outline: "2px solid var(--accent)",
        borderRadius: el.type === "ellipse" ? "50%" : undefined,
      }}
    >
      <textarea
        ref={ref}
        spellCheck={spell}
        aria-label="Element text"
        defaultValue={el.text ?? ""}
        data-centered={shape}
        className="slides-text-editor"
        onBlur={finish}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") e.currentTarget.blur();
        }}
        style={{ ...textCss(el, master), width: "100%", height: "100%", padding: 0 }}
      />
    </div>
  );
}
