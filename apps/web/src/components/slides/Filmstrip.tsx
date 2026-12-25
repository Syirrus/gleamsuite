"use client";
import * as React from "react";
import { Plus, EyeOff } from "lucide-react";
import type { MasterSlide, SlideLayout } from "@gleamsuite/core";
import { Button, Menu, MenuPopup, cn, type MenuItem } from "@gleamsuite/ui";
import { ScaledSlide } from "./SlideView";
import { LAYOUTS, type SlideData } from "@gleamsuite/core/slides";

export interface FilmstripPeer {
  clientId: number;
  name: string;
  color: string;
}

export interface FilmstripProps {
  slides: SlideData[];
  master: MasterSlide;
  currentId: string | null;
  readOnly: boolean;
  /** Other people by the slide they are on. */
  peers: Map<string, FilmstripPeer[]>;
  onSelect: (id: string) => void;
  onAdd: (layout: SlideLayout, at: number) => void;
  onDuplicate: (id: string) => void;
  /** Leaves a slide out when presenting, or brings it back. */
  onSkip: (id: string, skip: boolean) => void;
  onDelete: (id: string) => void;
  onMove: (from: number, to: number) => void;
}

const GUTTER = 28;
const ROW_GAP = 12;
const OVERSCAN = 4;

export function Filmstrip({ slides, master, currentId, readOnly, peers, onSelect, onAdd, onDuplicate, onSkip, onDelete, onMove }: FilmstripProps) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = React.useState(0);
  const [box, setBox] = React.useState({ w: 200, h: 600 });
  const [dropIndex, setDropIndex] = React.useState<number | null>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number; index: number } | null>(null);
  const dragFrom = React.useRef<number | null>(null);

  React.useLayoutEffect(() => {
    const el = ref.current!;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const thumbW = Math.max(56, box.w - GUTTER - 12);
  const thumbH = (thumbW * 9) / 16;
  const rowH = thumbH + ROW_GAP;
  const currentIndex = slides.findIndex((s) => s.id === currentId);

  React.useEffect(() => {
    const el = ref.current;
    if (!el || currentIndex < 0) return;
    const top = currentIndex * rowH;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + rowH > el.scrollTop + el.clientHeight) el.scrollTop = top + rowH - el.clientHeight;
  }, [currentIndex, rowH]);

  // Only thumbnails near the viewport are mounted, so long decks stay cheap.
  const first = Math.max(0, Math.floor(scrollTop / rowH) - OVERSCAN);
  const last = Math.min(slides.length, Math.ceil((scrollTop + box.h) / rowH) + OVERSCAN);

  const indexAt = (clientY: number) => {
    const el = ref.current!;
    const y = clientY - el.getBoundingClientRect().top + el.scrollTop;
    return Math.max(0, Math.min(slides.length, Math.round(y / rowH)));
  };

  const menuItems = (index: number): MenuItem[] => {
    const slide = slides[index]!;
    return [
      ...LAYOUTS.map((l) => ({ label: `New slide: ${l.label.toLowerCase()}`, onSelect: () => onAdd(l.id, index + 1) })),
      { label: "Duplicate slide", separator: true, onSelect: () => onDuplicate(slide.id) },
      { label: slide.skip ? "Unskip slide" : "Skip slide", onSelect: () => onSkip(slide.id, !slide.skip) },
      { label: "Move up", disabled: index === 0, onSelect: () => onMove(index, index - 1) },
      { label: "Move down", disabled: index === slides.length - 1, onSelect: () => onMove(index, index + 1) },
      { label: "Delete slide", danger: true, separator: true, disabled: slides.length <= 1, onSelect: () => onDelete(slide.id) },
    ];
  };

  const rows: React.ReactNode[] = [];
  for (let i = first; i < last; i++) {
    const slide = slides[i]!;
    const here = peers.get(slide.id) ?? [];
    const active = slide.id === currentId;
    rows.push(
      <div
        key={slide.id}
        className="absolute right-0 left-0 flex"
        style={{ top: i * rowH + ROW_GAP / 2, height: thumbH }}
        draggable={!readOnly}
        onDragStart={(e) => {
          dragFrom.current = i;
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", String(i + 1));
        }}
        onDragEnd={() => {
          dragFrom.current = null;
          setDropIndex(null);
        }}
        onContextMenu={(e) => {
          if (readOnly) return;
          e.preventDefault();
          onSelect(slide.id);
          setMenu({ x: e.clientX, y: e.clientY, index: i });
        }}
      >
        <span className="shrink-0 pt-0.5 pr-1.5 text-right text-xs text-muted tabular-nums" style={{ width: GUTTER }}>
          {i + 1}
        </span>
        <button
          type="button"
          data-slide-thumb={slide.id}
          aria-label={`Slide ${i + 1}${slide.skip ? ", skipped when presenting" : ""}`}
          aria-current={active}
          onClick={() => onSelect(slide.id)}
          className={cn(
            "relative block overflow-hidden rounded-sm ring-1 ring-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
            active && "ring-2 ring-accent",
          )}
          style={{ width: thumbW, height: thumbH }}
        >
          <span className={slide.skip ? "block opacity-40" : "block"}>
            <ScaledSlide width={thumbW} slide={slide} master={master} number={i + 1} media="static" />
          </span>
          {slide.skip && (
            <span className="absolute left-1 top-1 flex items-center gap-1 rounded bg-black/70 px-1 py-0.5 text-[10px] text-white" title="Skipped when presenting">
              <EyeOff size={10} /> Skipped
            </span>
          )}
          {here.length > 0 && (
            <span className="absolute right-1 bottom-1 flex gap-0.5">
              {here.slice(0, 4).map((p) => (
                <span
                  key={p.clientId}
                  title={p.name}
                  aria-label={`${p.name} is on this slide`}
                  className="h-2.5 w-2.5 rounded-full ring-1 ring-white"
                  style={{ background: p.color }}
                />
              ))}
            </span>
          )}
        </button>
      </div>,
    );
  }

  return (
    <aside className="no-print flex w-28 shrink-0 flex-col border-r border-border bg-surface sm:w-52" aria-label="Slides">
      {!readOnly && (
        <div className="shrink-0 border-b border-border p-2">
          <Menu
            trigger={
              <Button size="sm" className="w-full">
                <Plus size={14} /> New slide
              </Button>
            }
            items={LAYOUTS.map((l) => ({
              label: l.label,
              onSelect: () => onAdd(l.id, currentIndex < 0 ? slides.length : currentIndex + 1),
            }))}
          />
        </div>
      )}
      <div
        ref={ref}
        // Room for the scrollbar is always kept: thumbnails are sized by the width, so one coming and going would resize
        // them, which would make it come and go again without end.
        className="relative min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]"
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        onDragOver={(e) => {
          if (dragFrom.current === null) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          const index = indexAt(e.clientY);
          if (index !== dropIndex) setDropIndex(index);
        }}
        onDrop={(e) => {
          const from = dragFrom.current;
          if (from === null) return;
          e.preventDefault();
          const index = indexAt(e.clientY);
          const to = index > from ? index - 1 : index;
          dragFrom.current = null;
          setDropIndex(null);
          if (to !== from) onMove(from, to);
        }}
      >
        <div className="relative" style={{ height: slides.length * rowH }}>
          {rows}
          {dropIndex !== null && (
            <div
              className="pointer-events-none absolute right-1 h-0.5 rounded bg-accent"
              style={{ left: GUTTER, top: dropIndex * rowH - 1 }}
            />
          )}
        </div>
      </div>
      {menu && slides[menu.index] && (
        <MenuPopup x={menu.x} y={menu.y} items={menuItems(menu.index)} onClose={() => setMenu(null)} />
      )}
    </aside>
  );
}
