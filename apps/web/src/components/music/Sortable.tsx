"use client";
import * as React from "react";
import { GripVertical } from "lucide-react";
import { Rows } from "./bits";

/* A list whose lines are put into another order by their grip. While one is held, the others only make room for it. */

const EDGE = 70;

export function Sortable({ count, row, onMove, children }: { count: number; row: number; onMove: (from: number, to: number) => void; children: (i: number, grip: React.ReactNode) => React.ReactNode }) {
  const box = React.useRef<HTMLDivElement>(null);
  const held = React.useRef<{ from: number; to: number; y: number; scroll: number; pointer: number; end: () => void } | null>(null);

  const lines = () => box.current!.querySelectorAll<HTMLElement>("[data-line]");
  const show = () => {
    const h = held.current!;
    const scroller = box.current!.closest<HTMLElement>("[data-mu-scroll]")!;
    const by = Math.max(-h.from * row, Math.min((count - 1 - h.from) * row, h.pointer - h.y + scroller.scrollTop - h.scroll));
    h.to = Math.round(h.from + by / row);
    for (const el of lines()) {
      const i = Number(el.dataset.line);
      const aside = i === h.from ? by : i > h.from && i <= h.to ? -row : i < h.from && i >= h.to ? row : 0;
      el.style.transform = aside ? `translateY(${aside}px)` : "";
      el.toggleAttribute("data-held", i === h.from);
    }
  };
  const down = (i: number) => (e: React.PointerEvent<HTMLElement>) => {
    if (held.current || e.button) return;
    e.preventDefault();
    const grip = e.currentTarget;
    const scroller = box.current!.closest<HTMLElement>("[data-mu-scroll]")!;
    grip.setPointerCapture(e.pointerId);
    let frame = requestAnimationFrame(function roll() {
      const h = held.current;
      if (!h) return;
      const r = scroller.getBoundingClientRect();
      const by = h.pointer < r.top + EDGE + 40 ? -7 : h.pointer > r.bottom - EDGE ? 7 : 0;
      if (by) scroller.scrollTop += by;
      show();
      frame = requestAnimationFrame(roll);
    });
    const move = (m: PointerEvent) => void (held.current && (held.current.pointer = m.clientY));
    const end = (up?: Event) => {
      const h = held.current;
      if (!h) return;
      held.current = null;
      cancelAnimationFrame(frame);
      for (const [name, fn] of [["pointermove", move], ["pointerup", end], ["pointercancel", end]] as const) grip.removeEventListener(name, fn as EventListener);
      box.current?.removeAttribute("data-moving");
      for (const el of lines()) {
        el.style.transform = "";
        el.removeAttribute("data-held");
      }
      if (up?.type === "pointerup" && h.to !== h.from) onMove(h.from, h.to);
    };
    held.current = { from: i, to: i, y: e.clientY, scroll: scroller.scrollTop, pointer: e.clientY, end };
    box.current!.setAttribute("data-moving", "");
    for (const [name, fn] of [["pointermove", move], ["pointerup", end], ["pointercancel", end]] as const) grip.addEventListener(name, fn as EventListener);
  };
  React.useEffect(() => () => held.current?.end(), []);
  const keys = (i: number) => (e: React.KeyboardEvent) => {
    const to = e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 : -1;
    if (to < 0 || to >= count) return;
    e.preventDefault();
    onMove(i, to);
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`[data-line="${to}"] .mu-grip`)?.focus());
  };
  return (
    <div ref={box} className="mu-sortable">
      <Rows count={count} row={() => row} className="mu-list">
        {(i) =>
          children(
            i,
            <button key="grip" type="button" className="app-ic mu-grip" data-no-swipe aria-label="Move it: hold and drag, or use the arrow keys" onPointerDown={down(i)} onKeyDown={keys(i)}>
              <GripVertical size={20} strokeWidth={1.75} />
            </button>,
          )
        }
      </Rows>
    </div>
  );
}
