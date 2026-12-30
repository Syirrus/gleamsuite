"use client";
import * as React from "react";
import { flushSync } from "react-dom";
import { Undo2, X } from "lucide-react";
import * as Y from "yjs";
import { SLIDE_H, SLIDE_W, parasOf, type MasterSlide, type SlideElement } from "@gleamsuite/core";
import { ASSISTANT_ORIGIN } from "@gleamsuite/core/sync";
import {
  LOCAL_ORIGIN, boxById, cellId, cellsMap, hasText, isChart, isPlaceholder, metaMap, readMaster, readSlides, slidesArray, writeText, type SlideData,
} from "@gleamsuite/core/slides";
import { publishSlidePresence } from "@/components/slides/presence";
import { ScaledSlide, sameSlide } from "@/components/slides/SlideView";
import type { SlidePlay } from "@/components/slides/play";
import { SlideTextEditor } from "@/components/slides/SlideTextEditor";
import { cellNear } from "@/components/slides/TableOverlay";
import { useYObserve } from "@/lib/collab";
import { Slide, type Part } from "@/lib/motion";
import { carriesOn, useSwipe } from "./gestures";
import { scrolled, type FileViewProps } from "./LiveFile";
import { useLiveUndo } from "./liveUndo";
import "@/components/slides/slides.css";

/** A finger is not exact: this far beside a small box still means it, in pixels on the screen. */
const SLACK = 18;
/** Charts of a slide beside the one in front wait there to grow, and do so once. */
const WAITING: SlidePlay = { hold: true };
const GROWING: SlidePlay = { grow: true, wait: 160 };
/** Space at the sides of the list. */
const SIDE = 16;

function useWidth(ref: React.RefObject<HTMLElement | null>): { w: number; h: number } {
  const [size, setSize] = React.useState({ w: 0, h: 0 });
  React.useLayoutEffect(() => {
    const el = ref.current!;
    const look = () => setSize((was) => (was.w === el.clientWidth && was.h === el.clientHeight ? was : { w: el.clientWidth, h: el.clientHeight }));
    look();
    const watch = new ResizeObserver(look);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);
  return size;
}

const wordsOf = (el: SlideElement | undefined) => (el ? parasOf(el).flatMap((p) => p.runs.map((r) => r.text)).join(" ").trim() : "");
const nameOf = (slide: SlideData) => wordsOf(slide.elements.find((e) => e.role === "title") ?? slide.elements.find((e) => hasText(e) && wordsOf(e)));

/** A presentation: its slides below each other. A tap shows one as large as the screen, and there its words can be changed. */
export default function SlidesFile({ collab, onEditing, onUndo, place }: FileViewProps) {
  const { doc, readOnly, awareness, fileId } = collab;
  const slidesY = React.useMemo(() => slidesArray(doc), [doc]);
  const metaY = React.useMemo(() => metaMap(doc), [doc]);
  const cellsY = React.useMemo(() => cellsMap(doc), [doc]);
  const [slidesV, metaV, cellsV] = [useYObserve(slidesY), useYObserve(metaY), useYObserve(cellsY)];
  const slides = React.useMemo(() => readSlides(doc), [doc, slidesV, metaV, cellsV]);
  const master = React.useMemo(() => readMaster(doc), [doc, metaV]);
  const list = React.useRef<HTMLDivElement>(null);
  const width = Math.min(useWidth(list).w - 2 * SIDE, 720);
  const [open, setOpen] = React.useState<{ id: string } | null>(null);
  const seen = React.useRef<string | null>(null);

  const [manager, setManager] = React.useState<Y.UndoManager | null>(null);
  React.useEffect(() => {
    if (readOnly) return;
    const made = new Y.UndoManager([slidesY, metaY, cellsY], { trackedOrigins: new Set([LOCAL_ORIGIN, ASSISTANT_ORIGIN]) });
    setManager(made);
    onUndo(made);
    return () => {
      onUndo(null);
      made.destroy();
    };
  }, [slidesY, metaY, cellsY, readOnly, onUndo]);

  const boxOf = (id: string) => list.current?.querySelector<HTMLElement>(`[data-slide="${CSS.escape(id)}"]`) ?? null;
  React.useEffect(() => {
    // "This slide" is the one that is open, or the one nearest to the middle.
    place.current = () => {
      const el = list.current;
      if (seen.current || !el) return { at: seen.current };
      const middle = el.getBoundingClientRect().top + el.clientHeight / 2;
      const away = (b: Element) => Math.abs(b.getBoundingClientRect().top + b.clientHeight / 2 - middle);
      const near = [...el.querySelectorAll<HTMLElement>("[data-slide]")].sort((a, b) => away(a) - away(b))[0];
      return { at: near?.dataset.slide ?? null };
    };
    return () => {
      place.current = null;
    };
  }, [place]);

  React.useLayoutEffect(() => {
    const el = list.current!;
    if (width > 0) el.scrollTop = scrolled.get(fileId) ?? 0;
    return () => void scrolled.set(fileId, el.scrollTop);
  }, [fileId, width > 0]);

  // What the assistant changed for this person is brought into sight.
  const mine = React.useRef(false);
  React.useEffect(() => {
    const note = (tr: Y.Transaction) => {
      if (tr.origin === ASSISTANT_ORIGIN) mine.current = true;
    };
    doc.on("beforeTransaction", note);
    return () => doc.off("beforeTransaction", note);
  }, [doc]);
  const before = React.useRef(slides);
  const [show, setShow] = React.useState<{ id: string } | null>(null);
  React.useEffect(() => {
    const was = new Map(before.current.map((s) => [s.id, s]));
    before.current = slides;
    if (!mine.current) return;
    mine.current = false;
    const changed = slides.find((s) => !was.has(s.id) || !sameSlide(s, was.get(s.id)!));
    if (!changed) return;
    setShow({ id: changed.id });
    boxOf(changed.id)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [slides]);

  const closed = React.useCallback(() => setOpen(null), []);
  return (
    <>
      <div ref={list} className="app-scroll" inert={!!open}>
        {width > 0 && (
          <ol className="app-deck">
            {slides.map((slide, i) => (
              <li key={slide.id} style={{ width }}>
                <button type="button" className="app-slide" data-slide={slide.id} aria-label={`Slide ${i + 1}: ${nameOf(slide) || "no title"}`} onClick={() => setOpen({ id: slide.id })}>
                  <Picture slide={slide} master={master} number={i + 1} width={width} />
                </button>
                <span aria-hidden>
                  {i + 1}
                  {slide.skip && " · Skipped"}
                </span>
              </li>
            ))}
          </ol>
        )}
        {width > 0 && !slides.length && (
          <div className="app-empty">
            <p>{readOnly ? "This presentation is empty." : "No slides yet. Say below what it should be about."}</p>
          </div>
        )}
      </div>
      {open && (
        <Viewer
          doc={doc} slides={slides} master={master} start={open.id} show={show} readOnly={readOnly} manager={manager} thumb={boxOf} onEditing={onEditing} onClose={closed}
          onAt={(id, edited) => {
            seen.current = id;
            publishSlidePresence(awareness, id, edited ? [edited] : []);
          }}
        />
      )}
    </>
  );
}

const Picture = React.memo(
  function Picture(p: { slide: SlideData; master: MasterSlide; number: number; width: number }) {
    return <ScaledSlide {...p} media="static" />;
  },
  (a, b) => a.master === b.master && a.number === b.number && a.width === b.width && sameSlide(a.slide, b.slide),
);

/** The box or table cell with words that is meant by a tap, in the slide's own measure. */
function wordsAt(slide: SlideData, master: MasterSlide, x: number, y: number, slack: number): string | null {
  const beside = (el: SlideElement) => {
    const turn = (-(el.rotation ?? 0) * Math.PI) / 180;
    const [dx, dy] = [x - el.x - el.w / 2, y - el.y - el.h / 2];
    const [px, py] = [dx * Math.cos(turn) - dy * Math.sin(turn), dx * Math.sin(turn) + dy * Math.cos(turn)];
    return Math.hypot(Math.max(0, Math.abs(px) - el.w / 2), Math.max(0, Math.abs(py) - el.h / 2));
  };
  const boxes = slide.elements.filter((el) => el.type === "table" || (hasText(el) && (wordsOf(el) || el.type === "text"))).reverse();
  const near = boxes.map((el) => ({ el, away: beside(el) })).sort((a, b) => a.away - b.away)[0];
  if (!near || near.away > slack) return null;
  return near.el.type === "table" ? cellNear(near.el, master, { x, y }).el.id : near.el.id;
}

interface ViewerProps {
  doc: Y.Doc;
  slides: SlideData[];
  master: MasterSlide;
  start: string;
  /** A slide to go to, because something changed there. */
  show: { id: string } | null;
  readOnly: boolean;
  manager: Y.UndoManager | null;
  /** Where a slide is in the list below, to grow out of it and go back into it. */
  thumb: (id: string) => HTMLElement | null;
  onEditing: (on: boolean) => void;
  onAt: (id: string | null, edited: string | null) => void;
  onClose: () => void;
}

function Viewer({ doc, slides, master, start, show, readOnly, manager, thumb, onEditing, onAt, onClose }: ViewerProps) {
  const root = React.useRef<HTMLDivElement>(null);
  const back = React.useRef<HTMLDivElement>(null);
  const pages = React.useRef<HTMLDivElement>(null);
  const undo = useLiveUndo(manager);
  const { w, h } = useWidth(pages);
  const scale = Math.min(w / SLIDE_W, h / SLIDE_H);
  // By its id, as slides may come and go before it.
  const [id, setId] = React.useState(start);
  const last = React.useRef(0);
  const found = slides.findIndex((s) => s.id === id);
  const at = found < 0 ? Math.min(last.current, slides.length - 1) : found;
  last.current = at;
  const slide = slides[at];
  const [box, setBox] = React.useState<string | null>(null);
  const edited = slide && box ? boxById(slide, box, master) : undefined;

  const tell = React.useRef({ onAt, onEditing, onClose });
  React.useLayoutEffect(() => {
    tell.current = { onAt, onEditing, onClose };
  });
  React.useEffect(() => tell.current.onAt(slide?.id ?? null, box), [slide?.id, box]);
  React.useEffect(() => {
    tell.current.onEditing(!!box);
  }, [box]);
  React.useEffect(
    () => () => {
      tell.current.onAt(null, null);
      tell.current.onEditing(false);
    },
    [],
  );

  /* ---------------- coming and going ---------------- */

  const [move] = React.useState(() => new Slide(0));
  const going = React.useRef(false);
  // Charts grow the first time their slide comes in front. The one that comes out of the list was seen there.
  const [grown, setGrown] = React.useState<ReadonlySet<string>>(() => new Set([start]));
  const front = slide?.id;
  React.useEffect(() => {
    if (!front) return;
    const timer = setTimeout(() => setGrown((was) => (was.has(front) ? was : new Set(was).add(front))), 1500);
    return () => clearTimeout(timer);
  }, [front]);
  const playOf = (s: SlideData, here: boolean): SlidePlay | undefined => (grown.has(s.id) || !s.elements.some(isChart) ? undefined : here ? GROWING : WAITING);
  const page = () => pages.current!.querySelector<HTMLElement>("[data-here] .app-page-slide");
  /** From its place in the list to its place here. */
  const grow = (): Part[] => {
    const el = page();
    const small = slide && thumb(slide.id);
    small?.scrollIntoView({ block: "nearest" });
    const [from, to] = [small?.getBoundingClientRect(), el?.getBoundingClientRect()];
    const parts: Part[] = [{ el: back.current!, pose: (n) => ({ opacity: String(1 - n) }) }];
    if (el && from && to?.width) {
      const [dx, dy, s] = [from.left - to.left, from.top - to.top, from.width / to.width];
      parts.push({ el, pose: (n) => ({ transform: `translate(${dx * n}px, ${dy * n}px) scale(${1 + (s - 1) * n})` }) });
    }
    return parts;
  };
  const drop = (): Part[] => [
    { el: back.current!, pose: (n) => ({ opacity: String(1 - n) }) },
    { el: pages.current!, pose: (n) => ({ transform: `translateY(${n * 100}%) scale(${1 - n * 0.2})` }) },
  ];
  const leave = (parts = grow(), speed?: number) => {
    if (going.current) return;
    going.current = true;
    root.current!.dataset.leaving = "";
    move.go(parts, 1, { speed, then: () => tell.current.onClose() });
  };
  const act = React.useRef({ leave, box });
  React.useLayoutEffect(() => {
    act.current = { leave, box };
  });
  const placed = w > 0;
  React.useLayoutEffect(() => {
    if (!placed) return;
    pages.current!.scrollLeft = at * pages.current!.clientWidth;
    move.go(grow(), 0, { from: 1, then: () => move.rest(0) });
    root.current!.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    return () => move.rest();
  }, [placed]);

  // Escape and Android's way back.
  React.useEffect(() => {
    const close = () => (act.current.box ? setBox(null) : act.current.leave());
    const Watcher = (window as unknown as { CloseWatcher?: new () => EventTarget & { destroy: () => void } }).CloseWatcher;
    let watch: InstanceType<NonNullable<typeof Watcher>> | null = null;
    const look = () => {
      watch = Watcher ? new Watcher() : null;
      watch?.addEventListener("close", () => {
        const goesOn = !!act.current.box;
        close();
        if (goesOn) look();
      });
    };
    look();
    const onKey = (e: KeyboardEvent) => !Watcher && e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => {
      watch?.destroy();
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  useSwipe(root, "y", (direction, target) => {
    if (direction < 0 || going.current || box || !(target instanceof Element) || !target.closest(".app-pages")) return null;
    const size = root.current!.offsetHeight;
    const from = move.hold(drop());
    return {
      move: (by) => move.move(from + by / size),
      end: (by, speed) => {
        const pace = (speed * 1000) / size;
        if (carriesOn(by, speed, size * 0.6)) leave(drop(), pace);
        else move.go(drop(), 0, { speed: pace, then: () => move.rest(0) });
      },
    };
  });

  /* ---------------- from slide to slide ---------------- */

  const settle = React.useRef(false);
  const onScroll = () => {
    const el = pages.current!;
    if (settle.current || !el.clientWidth) return;
    const next = slides[Math.round(el.scrollLeft / el.clientWidth)];
    if (next && next.id !== id) setId(next.id);
  };
  // The phone was turned, or slides came or went: the same one stays in front.
  React.useLayoutEffect(() => {
    const el = pages.current!;
    if (!el.clientWidth || Math.abs(el.scrollLeft - at * el.clientWidth) < el.clientWidth / 2) return;
    settle.current = true;
    el.scrollLeft = at * el.clientWidth;
    const raf = requestAnimationFrame(() => void (settle.current = false));
    return () => {
      cancelAnimationFrame(raf);
      settle.current = false;
    };
  }, [w, slides.length]);
  React.useEffect(() => {
    const n = show ? slides.findIndex((s) => s.id === show.id) : -1;
    if (n >= 0) pages.current!.scrollTo({ left: n * pages.current!.clientWidth, behavior: "smooth" });
  }, [show]);

  const onTap = (e: React.MouseEvent) => {
    const target = e.target as Element;
    const area = target.closest<HTMLElement>("[data-here] .app-page-slide");
    if (readOnly || !area || !slide || target.closest("a, [data-slide-media]")) return;
    const seen = area.getBoundingClientRect();
    const next = wordsAt(slide, master, (e.clientX - seen.left) / scale, (e.clientY - seen.top) / scale, SLACK / scale);
    // Within the tap: a phone brings its keyboard only then.
    flushSync(() => setBox(next));
  };

  if (!slide) return null;
  const cell = !!box && !!cellId(box);
  const outline = edited && !cell ? edited : cell && box ? boxById(slide, box, master) : undefined;
  return (
    <div ref={root} className="app-full" data-no-swipe role="dialog" aria-label={`Slide ${at + 1} of ${slides.length}`}>
      <div ref={back} className="app-full-back" />
      <header className="app-full-bar">
        <button type="button" className="app-ic" aria-label="Back to all slides" onClick={() => leave()}>
          <X size={24} strokeWidth={1.75} />
        </button>
        <span role="status">
          {at + 1} of {slides.length}
        </span>
        {readOnly ? (
          <span className="size-11" aria-hidden />
        ) : (
          <button type="button" className="app-ic" aria-label="Undo" disabled={!undo.can} onPointerDown={(e) => e.preventDefault()} onClick={undo.undo}>
            <Undo2 size={22} strokeWidth={1.75} />
          </button>
        )}
      </header>
      <div ref={pages} className="app-pages" data-still={box ? true : undefined} onScroll={onScroll} onClick={onTap}>
        {slides.map((s, i) => (
          <div key={s.id} className="app-page" data-here={i === at || undefined} aria-hidden={i !== at}>
            {placed && Math.abs(i - at) <= 1 && (
              <div className="app-page-slide" style={{ width: SLIDE_W * scale, height: SLIDE_H * scale }}>
                <ScaledSlide slide={s} master={master} number={i + 1} width={SLIDE_W * scale} media={i === at ? "playable" : "static"} links={i === at} play={playOf(s, i === at)} />
                {i === at && outline && (
                  <i aria-hidden style={{ left: outline.x * scale, top: outline.y * scale, width: outline.w * scale, height: outline.h * scale, rotate: outline.rotation ? `${outline.rotation}deg` : undefined }} />
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {edited && box && (
        <div className="app-words" data-text-tools>
          <SlideTextEditor
            key={`${slide.id} ${box}`} plain el={edited} master={master} at={isPlaceholder(slide, edited) ? null : "end"}
            onEditor={() => {}} onLink={() => {}} onDone={() => setBox(null)}
            onCommit={(paras) => writeText(doc, slide.id, box, paras)}
          />
          <div className="app-keys">
            <span className="flex-1" />
            <button type="button" className="app-btn" data-go onPointerDown={(e) => e.preventDefault()} onClick={() => setBox(null)}>
              Done
            </button>
          </div>
        </div>
      )}
      {!readOnly && !box && <p className="app-full-hint">Tap words to change them</p>}
    </div>
  );
}
