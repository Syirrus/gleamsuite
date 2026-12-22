"use client";
import * as React from "react";
import { Trash2 } from "lucide-react";
import type { SheetPicture } from "@gleamsuite/core";
import { IconButton } from "@gleamsuite/ui";
import { useTopic, type SheetStore } from "./store";

const MIN_SIZE = 24;
const STEP = 8;

type Box = Pick<SheetPicture, "x" | "y" | "w" | "h">;

function PictureCard({ store, picture }: { store: SheetStore; picture: SheetPicture }) {
  const [drag, setDrag] = React.useState<Box | null>(null);
  const box = drag ?? picture;
  const fixed = store.readOnly;
  const name = picture.alt || "Picture";

  const begin = (e: React.PointerEvent, mode: "move" | "resize") => {
    if (fixed || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget.closest("figure") as HTMLElement | null)?.focus({ preventScroll: true });
    const from = { x: e.clientX, y: e.clientY };
    const start: Box = { x: picture.x, y: picture.y, w: picture.w, h: picture.h };
    let next = start;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - from.x;
      const dy = ev.clientY - from.y;
      if (mode === "move") next = { ...start, x: Math.max(0, Math.round(start.x + dx)), y: Math.max(0, Math.round(start.y + dy)) };
      else {
        // The shape stays: whichever way the corner is pulled further decides the size.
        const scale = Math.max(MIN_SIZE / Math.min(start.w, start.h), (start.w + dx) / start.w, (start.h + dy) / start.h);
        next = { ...start, w: Math.round(start.w * scale), h: Math.round(start.h * scale) };
      }
      setDrag(next);
    };
    const stop = (keep: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      setDrag(null);
      if (keep && (next.x !== start.x || next.y !== start.y || next.w !== start.w)) store.updatePicture(picture.id, next);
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
    if (by) store.updatePicture(picture.id, { x: Math.max(0, picture.x + by[0]!), y: Math.max(0, picture.y + by[1]!) });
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
      tabIndex={fixed ? undefined : 0}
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

/** Pictures and drawings of the active sheet, floating over the cells and scrolling with them. */
export function PictureLayer({ store }: { store: SheetStore }) {
  useTopic(store, "charts");
  return (
    <>
      {store.picturesOn().map((p) => (
        <PictureCard key={p.id} store={store} picture={p} />
      ))}
    </>
  );
}
