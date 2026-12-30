"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, ExternalLink, Maximize, Printer, RotateCcw, X, MousePointer2 } from "lucide-react";
import { SLIDE_H, SLIDE_W, type MasterSlide } from "@gleamsuite/core";
import { Button, IconButton, Spinner } from "@gleamsuite/ui";
import { useCollab, useYObserve } from "@/lib/collab";
import { ScaledSlide, SlideView } from "./SlideView";
import { playInto, type SlidePlay } from "./play";
import { DEFAULT_MASTER, cellsMap, clamp, metaMap, readMaster, readSlides, shownSlides, slideSteps, slidesArray, type SlideData } from "@gleamsuite/core/slides";
import "./slides.css";

export interface PresentProps {
  id: string;
  mode: "show" | "presenter" | "print";
  /** 0-based slide to start on. */
  startSlide: number;
  /** True for the audience window opened by the presenter view. */
  popup: boolean;
}

type SyncMessage = { type: "goto"; index: number; taps?: number } | { type: "hello" } | { type: "end" };

/** Where the show is: which slide, and how many further steps of its charts were tapped. */
interface Place {
  index: number;
  taps: number;
}

/**
 * Where the show is, shared between the presenter and audience windows of
 * one file over a BroadcastChannel. Either window can navigate.
 */
function useDeckPosition(id: string, start: number, slides: SlideData[], onEnd?: () => void) {
  const [raw, setRaw] = React.useState<Place>({ index: start, taps: 0 });
  const channel = React.useRef<BroadcastChannel | null>(null);
  const latest = React.useRef({ raw, onEnd });
  React.useEffect(() => {
    latest.current = { raw, onEnd };
  });

  React.useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const chan = new BroadcastChannel(`gleamsuite-slides-${id}`);
    channel.current = chan;
    chan.onmessage = (event: MessageEvent<SyncMessage>) => {
      const message = event.data;
      if (message?.type === "goto" && Number.isInteger(message.index)) setRaw({ index: message.index, taps: Number.isInteger(message.taps) ? message.taps! : 0 });
      else if (message?.type === "hello") chan.postMessage({ type: "goto", ...latest.current.raw } satisfies SyncMessage);
      else if (message?.type === "end") latest.current.onEnd?.();
    };
    chan.postMessage({ type: "hello" } satisfies SyncMessage);
    return () => {
      channel.current = null;
      chan.close();
    };
  }, [id]);

  const last = Math.max(0, slides.length - 1);
  const stepsOf = (i: number) => (slides[i] ? slideSteps(slides[i].elements) : 0);
  const index = clamp(raw.index, 0, last);
  const steps = stepsOf(index);
  const taps = clamp(raw.taps, 0, steps);
  const go = (next: number, taps = 0) => {
    const target = { index: clamp(next, 0, last), taps };
    setRaw(target);
    channel.current?.postMessage({ type: "goto", ...target } satisfies SyncMessage);
  };
  /** One step on or back: the next part of a chart, or the next slide. A slide gone back to is shown whole. */
  const next = () => (taps < steps ? go(index, taps + 1) : index < last && go(index + 1));
  const back = () => (taps > 0 ? go(index, taps - 1) : index > 0 && go(index - 1, stepsOf(index - 1)));
  const end = () => channel.current?.postMessage({ type: "end" } satisfies SyncMessage);
  return { index, taps, steps, go, next, back, end, first: index === 0 && !taps, last: index >= last && taps >= steps };
}

function useNavigationKeys(deck: Pick<ReturnType<typeof useDeckPosition>, "go" | "next" | "back">, count: number, onExit: () => void, onFullscreen?: () => void) {
  const latest = React.useRef({ deck, count, onExit, onFullscreen });
  React.useEffect(() => {
    latest.current = { deck, count, onExit, onFullscreen };
  });
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { deck, count, onExit, onFullscreen } = latest.current;
      const target = e.target;
      if (target instanceof HTMLElement && (["VIDEO", "AUDIO", "INPUT", "TEXTAREA"].includes(target.tagName) || (target.tagName === "BUTTON" && (e.key === " " || e.key === "Enter")))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      switch (e.key) {
        case "ArrowRight":
        case "ArrowDown":
        case "PageDown":
        case " ":
        case "Enter":
          e.preventDefault();
          deck.next();
          break;
        case "ArrowLeft":
        case "ArrowUp":
        case "PageUp":
        case "Backspace":
          e.preventDefault();
          deck.back();
          break;
        case "Home":
          e.preventDefault();
          deck.go(0);
          break;
        case "End":
          e.preventDefault();
          deck.go(count - 1);
          break;
        case "Escape":
          onExit();
          break;
        case "f":
        case "F":
          onFullscreen?.();
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

const toggleFullscreen = () => {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  else void document.documentElement.requestFullscreen?.().catch(() => {});
};

interface DeckProps {
  id: string;
  /** The slides shown: skipped ones are left out. */
  slides: SlideData[];
  master: MasterSlide;
  /** Each slide's number in the whole deck, so slide numbers stay as in the editor. */
  numbers: Map<string, number>;
}

/** A red dot that follows the pointer while presenting (L), as in Google Slides. */
function LaserDot({ at }: { at: { x: number; y: number } | null }) {
  if (!at) return null;
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute z-20 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-red-500"
      style={{ left: at.x, top: at.y, boxShadow: "0 0 6px 3px rgba(255, 40, 40, 0.75), 0 0 18px 8px rgba(255, 40, 40, 0.35)" }}
    />
  );
}

function Show({ id, slides, master, numbers, start, popup }: DeckProps & { start: number; popup: boolean }) {
  const router = useRouter();
  const [size, setSize] = React.useState({ w: window.innerWidth, h: window.innerHeight });
  const [fullscreen, setFullscreen] = React.useState(!!document.fullscreenElement);

  const exit = React.useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    if (popup) {
      window.close();
      // Only windows opened by script may close themselves; otherwise fall back to the editor.
      setTimeout(() => router.push(`/slides/${id}`), 150);
    } else {
      router.push(`/slides/${id}`);
    }
  }, [id, popup, router]);

  const deck = useDeckPosition(id, start, slides, popup ? () => window.close() : undefined);
  const { index, taps } = deck;
  useNavigationKeys(deck, slides.length, exit, toggleFullscreen);

  // L turns the laser pointer on and off; B and W blank the screen to black or white until pressed again.
  const [laser, setLaser] = React.useState(false);
  const [pointer, setPointer] = React.useState<{ x: number; y: number } | null>(null);
  const [blank, setBlank] = React.useState<"black" | "white" | null>(null);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target instanceof HTMLElement && ["INPUT", "TEXTAREA"].includes(e.target.tagName))) return;
      const key = e.key.toLowerCase();
      if (key === "l") setLaser((on) => !on);
      else if (key === "b" || key === ".") setBlank((b) => (b === "black" ? null : "black"));
      else if (key === "w" || key === ",") setBlank((b) => (b === "white" ? null : "white"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Moving to another slide brings the screen back.
  const [blankAt, setBlankAt] = React.useState(index);
  if (blankAt !== index) {
    setBlankAt(index);
    if (blank) setBlank(null);
  }

  React.useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    let wasFullscreen = !!document.fullscreenElement;
    const onFullscreen = () => {
      const now = !!document.fullscreenElement;
      setFullscreen(now);
      // Escape leaves fullscreen without a key event, so treat that as ending the show.
      if (wasFullscreen && !now && !popup) router.push(`/slides/${id}`);
      wasFullscreen = now;
    };
    window.addEventListener("resize", onResize);
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => {
      window.removeEventListener("resize", onResize);
      document.removeEventListener("fullscreenchange", onFullscreen);
    };
  }, [id, popup, router]);

  const slide = slides[index];
  // Going back shows the slide at once: its entrance is for arriving, not for returning.
  const [seen, setSeen] = React.useState(index);
  const arrive = (from: number | null): SlidePlay => (slide && (from === null || index > from) ? playInto(from === index - 1 ? slides[from] : undefined, slide, master.background) : {});
  const [coming, setComing] = React.useState(() => arrive(null));
  if (seen !== index) {
    setComing(arrive(seen));
    setSeen(index);
  }
  const play = React.useMemo<SlidePlay>(() => ({ ...coming, taps }), [coming, taps]);
  // A chart that goes on keeps the slide in place, and the rest comes in around it.
  const whole = coming.grow && !coming.from ? slide?.transition : undefined;
  const scale = Math.min(size.w / SLIDE_W, size.h / SLIDE_H);

  return (
    <div
      className="slides-present fixed inset-0 overflow-hidden bg-black"
      style={laser ? { cursor: "none" } : undefined}
      onPointerMove={laser ? (e) => setPointer({ x: e.clientX, y: e.clientY }) : undefined}
      onPointerLeave={() => setPointer(null)}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("[data-slide-media], [data-present-controls], a[href]")) return;
        if (blank) setBlank(null);
        else deck.next();
      }}
    >
      {slide && (
        <div
          style={{
            position: "absolute",
            left: (size.w - SLIDE_W * scale) / 2,
            top: (size.h - SLIDE_H * scale) / 2,
            width: SLIDE_W,
            height: SLIDE_H,
            transform: `scale(${scale})`,
            transformOrigin: "0 0",
          }}
        >
          <div key={slide.id} className={whole ? `slides-enter-${whole}` : undefined} style={{ width: SLIDE_W, height: SLIDE_H }}>
            <SlideView slide={slide} master={master} number={numbers.get(slide.id) ?? index + 1} media="playable" links play={play} />
          </div>
        </div>
      )}
      {blank && <div aria-label={`${blank === "black" ? "Black" : "White"} screen; press ${blank === "black" ? "B" : "W"} to go back`} className="absolute inset-0 z-10" style={{ background: blank }} />}
      {laser && <LaserDot at={pointer} />}
      <div
        data-present-controls
        className="slides-present-bar absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-lg bg-black/75 px-2 py-1 text-white"
      >
        <IconButton label="Previous" className="text-white hover:bg-white/15" disabled={deck.first} onClick={deck.back}>
          <ChevronLeft size={18} />
        </IconButton>
        <span className="px-1 text-sm tabular-nums" aria-live="polite">
          {slides.length ? index + 1 : 0} / {slides.length}
        </span>
        <IconButton label="Next" className="text-white hover:bg-white/15" disabled={deck.last} onClick={deck.next}>
          <ChevronRight size={18} />
        </IconButton>
        <IconButton label="Laser pointer (L)" active={laser} className="text-white hover:bg-white/15" onClick={() => setLaser((on) => !on)}>
          <MousePointer2 size={16} />
        </IconButton>
        <IconButton label={fullscreen ? "Leave full screen" : "Full screen"} className="text-white hover:bg-white/15" onClick={toggleFullscreen}>
          <Maximize size={16} />
        </IconButton>
        <IconButton label="End presentation" className="text-white hover:bg-white/15" onClick={exit}>
          <X size={18} />
        </IconButton>
      </div>
    </div>
  );
}

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = React.useRef<T>(null);
  const [width, setWidth] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

function Presenter({ id, slides, master, numbers, start }: DeckProps & { start: number }) {
  const router = useRouter();
  const deck = useDeckPosition(id, start, slides);
  const { index, taps, steps } = deck;
  const [startedAt, setStartedAt] = React.useState(() => Date.now());
  const [now, setNow] = React.useState(() => Date.now());
  const [mainRef, mainWidth] = useWidth<HTMLDivElement>();
  const [sideRef, sideWidth] = useWidth<HTMLDivElement>();

  const exit = () => {
    deck.end();
    router.push(`/slides/${id}`);
  };
  useNavigationKeys(deck, slides.length, exit);
  const play = React.useMemo<SlidePlay>(() => ({ taps }), [taps]);

  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);

  const openAudience = () => {
    const number = slides[index] ? (numbers.get(slides[index]!.id) ?? index + 1) : index + 1;
    window.open(`/slides/${id}/present?audience=1&slide=${number}`, `gleamsuite-audience-${id}`, "popup,width=1280,height=720");
  };

  const slide = slides[index];
  const next = slides[index + 1];

  return (
    <div className="flex h-dvh flex-col bg-bg text-text">
      <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-border bg-surface px-4 py-2">
        <h1 className="text-sm font-semibold">Presenter view</h1>
        <span className="text-sm text-muted tabular-nums" aria-live="polite">
          Slide {slides.length ? index + 1 : 0} of {slides.length}
          {steps > 0 && ` · step ${taps + 1} of ${steps + 1}`}
        </span>
        <span className="ml-auto flex items-center gap-1">
          <span className="font-mono text-lg tabular-nums" role="timer" aria-label="Elapsed time">
            {formatElapsed(now - startedAt)}
          </span>
          <IconButton
            label="Reset timer"
            onClick={() => {
              setStartedAt(Date.now());
              setNow(Date.now());
            }}
          >
            <RotateCcw size={15} />
          </IconButton>
        </span>
        <Button size="sm" disabled={deck.first} onClick={deck.back}>
          <ChevronLeft size={14} /> Previous
        </Button>
        <Button size="sm" variant="primary" disabled={deck.last} onClick={deck.next}>
          Next <ChevronRight size={14} />
        </Button>
        <Button size="sm" onClick={openAudience} title="Opens the slides in a separate window to put on the shared screen">
          <ExternalLink size={14} /> Audience window
        </Button>
        <Button size="sm" variant="ghost" onClick={exit}>
          <X size={14} /> End
        </Button>
      </header>

      <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] gap-4 p-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] md:grid-rows-1">
        <div ref={mainRef} className="min-w-0">
          <p className="mb-1 text-xs font-medium text-muted">Current slide</p>
          {slide && mainWidth > 0 && (
            <ScaledSlide width={mainWidth} className="rounded-sm ring-1 ring-border" slide={slide} master={master} number={numbers.get(slide.id) ?? index + 1} media="static" play={play} />
          )}
          <p className="mt-2 text-xs text-muted">
            The audience window follows this view. Arrow keys, Space and Page Up or Down change slides in either window.
          </p>
        </div>
        <div ref={sideRef} className="flex min-h-0 min-w-0 flex-col gap-3">
          <div className="shrink-0">
            <p className="mb-1 text-xs font-medium text-muted">Next slide</p>
            {next && sideWidth > 0 ? (
              <ScaledSlide width={Math.min(sideWidth, 360)} className="rounded-sm ring-1 ring-border" slide={next} master={master} number={numbers.get(next.id) ?? index + 2} media="static" />
            ) : (
              <p className="rounded-md border border-dashed border-border px-3 py-6 text-center text-sm text-muted">End of presentation</p>
            )}
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
            <p className="mb-1 text-xs font-medium text-muted">Speaker notes</p>
            <div className="min-h-0 flex-1 overflow-y-auto rounded-md border border-border bg-surface px-4 py-3 text-base leading-relaxed whitespace-pre-wrap">
              {slide?.notes.trim() ? slide.notes : <span className="text-muted">No notes for this slide</span>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const PRINT_CSS = `
@page { size: ${SLIDE_W}px ${SLIDE_H}px; margin: 0; }
@media print {
  html, body { height: auto !important; background: #fff !important; }
  .slides-print-root { height: auto !important; overflow: visible !important; background: #fff !important; }
}`;

function PrintView({ id, slides, master, name }: Omit<DeckProps, "numbers"> & { name: string }) {
  const printed = React.useRef(false);

  React.useEffect(() => {
    if (printed.current || slides.length === 0) return;
    printed.current = true;
    const pending = Array.from(document.images)
      .filter((img) => !img.complete)
      .map((img) => new Promise<void>((resolve) => {
        img.addEventListener("load", () => resolve(), { once: true });
        img.addEventListener("error", () => resolve(), { once: true });
      }));
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, 8000));
    void Promise.race([Promise.all(pending), timeout]).then(() => setTimeout(() => window.print(), 100));
  }, [slides.length]);

  return (
    <div className="slides-print-root h-dvh overflow-auto bg-surface-2">
      <style>{PRINT_CSS}</style>
      <header className="no-print sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-border bg-surface px-4 py-2">
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">{name}</h1>
        <span className="text-xs text-muted">To save a PDF, choose "Save as PDF" as the printer.</span>
        <Button size="sm" variant="primary" onClick={() => window.print()}>
          <Printer size={14} /> Print
        </Button>
        <Link href={`/slides/${id}`} className="text-sm font-medium text-accent hover:underline">
          Back to editor
        </Link>
      </header>
      {slides.map((slide, i) => (
        <div key={slide.id} className="slides-print-page">
          <SlideView slide={slide} master={master} number={i + 1} media="static" links />
        </div>
      ))}
    </div>
  );
}

export default function Present({ id, mode, startSlide, popup }: PresentProps) {
  const state = useCollab(id);
  const doc = state.collab?.doc ?? null;
  const slidesY = React.useMemo(() => (doc ? slidesArray(doc) : null), [doc]);
  const metaY = React.useMemo(() => (doc ? metaMap(doc) : null), [doc]);
  const slidesVersion = useYObserve(slidesY);
  const metaVersion = useYObserve(metaY);
  const cellsY = React.useMemo(() => (doc ? cellsMap(doc) : null), [doc]);
  const cellsVersion = useYObserve(cellsY);
  const slides = React.useMemo(() => (doc ? readSlides(doc) : []), [doc, slidesVersion, cellsVersion, metaVersion]);
  const master = React.useMemo(() => (doc ? readMaster(doc) : DEFAULT_MASTER), [doc, metaVersion]);

  React.useEffect(() => {
    if (state.collab) document.title = state.collab.file.name;
  }, [state.collab]);

  if (state.error) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
        <h1 className="text-lg font-semibold">Could not open this presentation</h1>
        <p className="max-w-sm text-sm text-muted">
          {state.error.status === 403 || state.error.status === 404 ? "You do not have access to this file." : state.error.message}
        </p>
        <Link href="/drive" className="text-sm font-medium text-accent hover:underline">
          Go to Drive
        </Link>
      </div>
    );
  }

  if (!state.collab || !state.synced) {
    return (
      <div className={`flex h-dvh items-center justify-center ${mode === "show" ? "bg-black" : ""}`}>
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  if (mode === "print") return <PrintView id={id} slides={slides} master={master} name={state.collab.file.name} />;
  // Skipped slides are left out of the show, but keep their numbers.
  const numbers = new Map(slides.map((s, i) => [s.id, i + 1]));
  const shown = shownSlides(slides, startSlide);
  if (mode === "presenter") return <Presenter id={id} slides={shown.slides} master={master} numbers={numbers} start={shown.start} />;
  return <Show id={id} slides={shown.slides} master={master} numbers={numbers} start={shown.start} popup={popup} />;
}
