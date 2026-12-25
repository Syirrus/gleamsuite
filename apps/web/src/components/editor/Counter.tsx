"use client";
import * as React from "react";
import { PencilLine } from "lucide-react";
import { way } from "@gleamsuite/core";
import { cn } from "@gleamsuite/ui";
import { useSquish } from "@/lib/textEffect";
import { Compacting, wordsOf } from "./Compacting";
import { FlipNumber } from "./FlipNumber";
import { useLinger } from "./VoiceLight";
import "./counter.css";

/*
 * While the assistant works, the box to write in makes room for a counter: how fast the model writes, and how much of
 * what it can hold is used. The box slides down and fades, the counter comes up in the same place, and the other way
 * round when the work is done. A click or a tap on the counter brings the box back for another message.
 */

/** So long the last figures can still be read once it is done. */
const LAST_MS = 600;
const GONE_MS = 200;
const LATER_MS = 140;
/** On a tap that brings up a phone's keyboard both only fade, and are done before the keyboard has moved far. */
const STILL_MS = 130;
/** So long after it began to come up, the counter is in its place. */
const READY_MS = 480;
/** How far both slide, in pixels. */
const FAR = 38;
/** A second tap that belongs to the one that sent does not stop what was just sent. */
const DOUBLE_TAP_MS = 450;

type Mode =
  /** The counter shows as long as nothing is written. */
  | "auto"
  /** The person wants to write: the box stays, also while it is empty. */
  | "writing"
  /** Just sent; the words may stand in the box for another moment. */
  | "sent";

export interface CounterState {
  shown: boolean;
  /** Brings the box back, with the cursor in it. */
  open: () => void;
  close: () => void;
  /** What was written is on its way. */
  sent: () => void;
  typed: () => void;
  /** Something was sent a moment ago. */
  fresh: () => boolean;
  /** The box was asked for just now on a phone, whose keyboard pushes it up: it must not move by itself as well. */
  pushed: () => boolean;
  mode: Mode;
  field: React.RefObject<HTMLTextAreaElement | null>;
}

/** `asks`: it ended with something for the person to answer or decide, so the box is back at once. */
export function useCounter({ on, asks, empty, field }: { on: boolean; asks: boolean; empty: boolean; field: React.RefObject<HTMLTextAreaElement | null> }): CounterState {
  const [mode, setMode] = React.useState<Mode>("auto");
  const sentAt = React.useRef(-Infinity);
  const tappedAt = React.useRef(-Infinity);
  const late = useLinger(on, LAST_MS);
  const working = on || (late && !asks);
  if (mode === "sent" && empty) setMode("auto");
  else if (mode === "auto" && on && !empty) setMode("writing");
  else if (mode === "writing" && !on) setMode("auto");
  return {
    shown: working && (mode === "sent" || (mode === "auto" && empty)),
    open: () => {
      setMode("writing");
      if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) tappedAt.current = performance.now();
      // Within the tap itself, or a phone does not bring up its keyboard.
      field.current?.focus({ preventScroll: true });
    },
    close: () => setMode((m) => (m === "writing" ? "auto" : m)),
    sent: () => {
      sentAt.current = performance.now();
      setMode("sent");
    },
    fresh: () => performance.now() - sentAt.current < 5_000,
    pushed: () => performance.now() - tappedAt.current < 300,
    typed: () => setMode((m) => (m === "sent" ? "auto" : m)),
    mode,
    field,
  };
}

const slides = new WeakMap<Element, Animation>();
/** Slides one of the two in or out, from wherever it is at this moment. `still`: it fades where it is. */
function slide(el: HTMLElement, into: boolean, still = false) {
  const old = slides.get(el);
  const now = getComputedStyle(el);
  const at = old ? { y: new DOMMatrixReadOnly(now.transform).m42, seen: Number(now.opacity) } : into ? { y: still ? 0 : FAR, seen: 0 } : { y: 0, seen: 1 };
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const look = (y: number, seen: number) => ({ transform: `translateY(${calm ? 0 : y}px)`, opacity: String(seen) });
  const { steps, duration } = way(1, 0, 0);
  const run = still
    ? el.animate([look(at.y, at.seen), look(into ? 0 : at.y, into ? 1 : 0)], { duration: STILL_MS, easing: "ease-out" })
    : into
      ? el.animate(steps.map((s) => look(at.y * s, Math.min(1, at.seen + (1 - at.seen) * (1 - s) * 1.4))), { duration, delay: old ? 0 : LATER_MS, fill: "backwards" })
      : el.animate([look(at.y, at.seen), look(FAR, 0)], { duration: GONE_MS, easing: "cubic-bezier(0.4, 0, 0.9, 0.6)" });
  slides.set(el, run);
  old?.cancel();
  run.onfinish = () => void (slides.get(el) === run && slides.delete(el));
}

/** Counts up to its new value instead of jumping to it. Written straight into the page, as it changes many times a second. */
function CountUp({ value }: { value: number }) {
  const [first] = React.useState(value);
  const el = React.useRef<HTMLElement>(null);
  const at = React.useRef(value);
  React.useEffect(() => {
    const from = at.current;
    const began = performance.now();
    const ms = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 500;
    let frame = 0;
    const step = (now: number) => {
      const t = ms ? Math.min(1, Math.max(0, now - began) / ms) : 1;
      at.current = from + (value - from) * t;
      const text = words(at.current);
      if (el.current && el.current.textContent !== text) el.current.textContent = text;
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <b ref={el}>{words(first)}</b>;
}
const words = (n: number) => Math.round(n).toLocaleString("en-US");
const short = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

export interface Figures {
  /** Tokens a second; null before the model writes. */
  rate: number | null;
  used: number;
  /** What the model can hold, where that is known. */
  window: number | null;
  /** The chat was just made shorter for the model: how much it was before. */
  compacted?: { n: number; from: number } | null;
  /** What was asked and answered in it, from the first on. */
  texts?: () => (string | undefined)[];
}

/** The one place for both. `children` is the box to write in, which keeps its height for the counter too. */
export function CounterPlace({ counter, figures, look, hint, stop, className, children }: {
  counter: CounterState;
  figures: Figures;
  /** The app on the phone, or one line of it below a file; the page or a side panel on the web. */
  look: "app" | "line" | "page" | "panel";
  /** What a tap does. None where no message can wait. */
  hint: string | null;
  /** The button that stops the work, where the one that sends was. */
  stop: React.ReactNode;
  /** The frame of the box, for the counter to have too. */
  className: string;
  children: React.ReactNode;
}) {
  const { shown, mode, close, open } = counter;
  const place = React.useRef<HTMLDivElement>(null);
  const box = React.useRef<HTMLDivElement>(null);
  const card = React.useRef<HTMLDivElement>(null);
  const there = useLinger(shown, GONE_MS + 40);
  const was = React.useRef(false);
  const { pushed } = counter;
  const keyboard = React.useRef(pushed);
  React.useLayoutEffect(() => {
    keyboard.current = pushed;
  });
  const since = React.useRef(0);
  React.useLayoutEffect(() => {
    if (shown === was.current) return;
    was.current = shown;
    if (shown) since.current = performance.now();
    const still = !shown && keyboard.current();
    slide(box.current!, !shown, still);
    if (card.current) slide(card.current, shown, still);
  }, [shown]);

  // Re:Search moves the box to another place with the first question. The cursor goes along, where there is a keyboard.
  const start = React.useRef(counter);
  React.useEffect(() => {
    const { fresh, field } = start.current;
    if (fresh() && document.activeElement === document.body && window.matchMedia("(hover: hover) and (pointer: fine)").matches) field.current?.focus({ preventScroll: true });
  }, []);

  // Left empty, the box makes room again: on a click elsewhere, or when the keyboard goes.
  const inside = React.useRef(0);
  const leave = React.useRef(close);
  React.useLayoutEffect(() => {
    leave.current = close;
  });
  React.useEffect(() => {
    if (mode !== "writing") return;
    const written = () => !!counter.field.current?.value.trim();
    const press = (e: PointerEvent) => {
      const at = e.target as Element;
      if (place.current?.contains(at)) return void (inside.current = performance.now());
      if (!written() && !at.closest?.("dialog, [role=dialog], [role=menu], [role=listbox]")) leave.current();
    };
    let timer: ReturnType<typeof setTimeout>;
    const out = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const away = document.hasFocus() && !place.current?.contains(document.activeElement) && performance.now() - inside.current > 600;
        if (away && !written() && !document.querySelector("dialog[open], [role=dialog], [role=menu]")) leave.current();
      }, 160);
    };
    const el = place.current!;
    document.addEventListener("pointerdown", press, true);
    el.addEventListener("focusout", out);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", press, true);
      el.removeEventListener("focusout", out);
    };
  }, [mode, counter.field]);

  const { rate, window: holds, compacted, texts } = figures;
  const going = rate !== null && rate > 0;

  /* A long chat is compacted: see Compacting.tsx. Until its words are in the bar, the count stays at what it was. */
  const [kind] = useSquish();
  const [squish, setSquish] = React.useState<{ n: number; from: number; lines: string[]; wait: number; at: "soon" | "words" | "bar" } | null>(null);
  const played = React.useRef<{ n: number; from: number } | null>(null);
  const read = React.useRef(texts);
  React.useLayoutEffect(() => {
    read.current = texts;
  });
  React.useEffect(() => {
    if (!compacted) return void (played.current = null);
    if (!shown || (played.current?.n === compacted.n && played.current.from === compacted.from)) return;
    played.current = compacted;
    setSquish({ ...compacted, lines: wordsOf(read.current?.() ?? [], look === "line" ? 1 : 3), wait: Math.max(0, READY_MS - (performance.now() - since.current)), at: "soon" });
  }, [compacted, shown, look]);
  if (squish && !shown && !there) setSquish(null);
  const step = (at: "words" | "bar") => setSquish((s) => s && { ...s, at });
  const used = squish && squish.at !== "bar" ? squish.from : figures.used;
  return (
    <div
      ref={place} className="gs-place" data-counting={shown || undefined} onInput={counter.typed}
      // The box keeps the cursor while the counter shows, so that typing goes on at once. Come to by Tab, it is seen.
      onKeyUp={(e) => e.key === "Tab" && shown && e.target === counter.field.current && open()}
    >
      <div ref={box} className="gs-place-box">
        {children}
      </div>
      {there && (
        <div ref={card} className={cn("gs-count", className)} data-look={look} data-squish={squish && squish.at !== "soon" ? squish.at : undefined} role="group" aria-label="The assistant is working" inert={!shown} onMouseDown={(e) => e.preventDefault()} onClick={() => hint && open()} style={hint ? { cursor: "pointer" } : undefined}>
          {squish && <Compacting key={`${squish.n} ${squish.from}`} lines={squish.lines} kind={kind} wait={squish.wait} onWords={() => step("words")} onBar={() => step("bar")} onDone={() => setSquish(null)} />}
          <div className="gs-count-figures">
            <span className="gs-count-speed" data-wait={!going || undefined}>
              <FlipNumber value={rate ?? 0} />
              <span aria-hidden>tok/s</span>
              {going && <span className="sr-only">{Math.round(rate)} tokens per second</span>}
            </span>
            <span className="gs-count-used">
              <CountUp value={used} /> <span>{holds ? `of ${short(holds)}` : "tokens"}</span>
            </span>
          </div>
          <div className="gs-count-full" style={holds ? undefined : { visibility: "hidden" }} aria-hidden>
            <i style={{ transform: `scaleX(${holds ? Math.min(1, Math.max(0.02, used / holds)) : 0})` }} />
          </div>
          <div className="gs-count-row">
            {hint ? (
              <button type="button" className="gs-count-more">
                <PencilLine size={15} strokeWidth={2} aria-hidden /> <span>{hint}</span>
              </button>
            ) : (
              <span />
            )}
            <span
              className="flex"
              onClickCapture={(e) => performance.now() - since.current < DOUBLE_TAP_MS && (e.preventDefault(), e.stopPropagation())}
              onClick={(e) => e.stopPropagation()}
            >
              {stop}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
