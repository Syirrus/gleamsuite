"use client";
import * as React from "react";
import { Trash2 } from "lucide-react";
import type { SheetPicture } from "@gleamsuite/core";
import { IconButton } from "@gleamsuite/ui";
import type { Box, SheetStore, Within } from "@gleamsuite/core/sheets";
import { InGrid } from "./Charts";
import { useFloating, useTopic } from "./store";

const MIN_SIZE = 24;
const STEP = 8;

function PictureCard({ store, picture, within }: { store: SheetStore; picture: SheetPicture; within?: Within }) {
  const drag = useFloating(store, picture.id);
  const top = store.lines.place(picture.y);
  const box = drag ?? { x: picture.x, y: top, w: picture.w, h: picture.h };
  if (within && (box.x >= within.w || box.y >= within.h)) return null;
  const fixed = store.readOnly;
  const name = picture.alt || "Picture";

  const begin = (e: React.PointerEvent, mode: "move" | "resize") => {
    if (fixed || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget.closest("figure") as HTMLElement | null)?.focus({ preventScroll: true });
    const from = { x: e.clientX, y: e.clientY };
    const start: Box = { x: picture.x, y: top, w: picture.w, h: picture.h };
    let next = start;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - from.x) / store.zoom;
      const dy = (ev.clientY - from.y) / store.zoom;
      if (mode === "move") next = { ...start, x: Math.max(0, Math.round(start.x + dx)), y: Math.max(0, Math.round(start.y + dy)) };
      else {
        // The shape stays: whichever way the corner is pulled further decides the size.
        const scale = Math.max(MIN_SIZE / Math.min(start.w, start.h), (start.w + dx) / start.w, (start.h + dy) / start.h);
        next = { ...start, w: Math.round(start.w * scale), h: Math.round(start.h * scale) };
      }
      store.setFloating({ id: picture.id, box: next });
    };
    const stop = (keep: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      store.setFloating(null);
      if (keep && (next.x !== start.x || next.y !== start.y || next.w !== start.w)) {
        store.updatePicture(picture.id, { ...next, y: mode === "move" ? store.lines.store(next.y) : picture.y });
      }
    };
    const up = () => stop(true);
    const cancel = () => stop(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (fixed || e.target !== e.currentTarget) return;
    const by = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }[e.key];
    if (by) store.updatePicture(picture.id, { x: Math.max(0, picture.x + by[0]!), y: store.lines.store(Math.max(0, top + by[1]!)) });
    else if (e.key === "Delete" || e.key === "Backspace") {
      store.removePicture(picture.id);
      store.focusGrid();
    } else if (e.key === "Escape") store.focusGrid();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <figure
      data-nogrid
      tabIndex={fixed ? undefined : within ? -1 : 0}
      aria-label={name}
      onKeyDown={onKeyDown}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className={`group absolute z-[5] m-0 rounded-sm outline-offset-2 ${fixed ? "" : "cursor-move touch-none hover:outline hover:outline-1 hover:outline-accent/50 focus:outline focus:outline-2 focus:outline-accent"}`}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
      onPointerDown={(e) => begin(e, "move")}
    >
      <img src={picture.src} alt={picture.alt} draggable={false} className="pointer-events-none block h-full w-full select-none" />
      {!fixed && (
        <>
          <IconButton
            label={`Delete ${name}`}
            className="absolute -right-2 -top-2 h-6 w-6 border border-border bg-surface opacity-0 shadow transition-opacity focus:opacity-100 group-hover:opacity-100 group-focus:opacity-100"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => store.removePicture(picture.id)}
          >
            <Trash2 size={13} />
          </IconButton>
          <span
            aria-hidden
            title="Drag to resize"
            className="absolute -bottom-1.5 -right-1.5 h-3 w-3 cursor-nwse-resize rounded-full border-2 border-accent bg-surface opacity-0 group-hover:opacity-100 group-focus:opacity-100"
            onPointerDown={(e) => begin(e, "resize")}
          />
        </>
      )}
    </figure>
  );
}

/** Pictures and drawings of the active sheet, floating over the cells and scrolling with them; frozen panes draw those that reach into them too. */
export function PictureLayer({ store, within }: { store: SheetStore; within?: Within }) {
  useTopic(store, "charts");
  return (
    <>
      {store.picturesOn().map((p) => (
        <InGrid key={p.id}>
          <PictureCard store={store} picture={p} within={within} />
        </InGrid>
      ))}
    </>
  );
}
