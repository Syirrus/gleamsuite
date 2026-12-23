"use client";
import * as React from "react";
import { createPortal } from "react-dom";
import { Mic, Sparkles, Square } from "lucide-react";
import { IconButton, cn, useToast } from "@gleamsuite/ui";
import { useDictation, useVoice, type DictationOptions } from "@/lib/dictation";
import type { Field } from "@/lib/fieldCaret";
import { fieldTarget, type SpeakTarget } from "@/lib/speakInto";
import { spokenTarget } from "./spokenText";

const SIZE = 28;
/** Between the cursor's line and the mark, and between the mark and the edges around it. */
const GAP = 7;
const EDGE = 10;
/** The three dots, and the space next to them. */
const DOTS = 23 + GAP;
/** Silence for this long at the start is more likely a wrong microphone than a pause. */
const SILENT_MS = 3500;

/** Moves towards a value, by the same amount whatever the screen's speed. */
const ease = (now: number, to: number, ms: number, over: number) => to + (now - to) * Math.exp(-ms / over);

type Dictation = ReturnType<typeof useDictation>;

/**
 * The microphone under the place where words land. It beats with the voice, so it shows not only that it records but
 * that it hears. Beside it is the switch for Ramble. For as long as words are on their way, small dots stand where they
 * will come, or beside the microphone when other text stands there. Inside a box (`field` given) it lies in the nearest positioned element, which gets `data-dictation-room`
 * when the line under the cursor needs more space; elsewhere it floats over the page.
 */
function DictationMark({ spoken, field, ramble }: { spoken: Dictation; field?: React.RefObject<Field | null>; ramble: boolean }) {
  const { state, target, meter, waiting, finish, setRamble, keepWords } = spoken;
  const mark = React.useRef<HTMLDivElement>(null);
  const dots = React.useRef<HTMLSpanElement>(null);
  const near = React.useRef<HTMLSpanElement>(null);
  const far = React.useRef<HTMLSpanElement>(null);
  const [silent, setSilent] = React.useState(false);
  const listening = state === "on";
  const canRamble = ramble && target !== null && target.kind !== "text";

  React.useEffect(() => {
    const [el, trail] = [mark.current, dots.current];
    const host = field ? (el?.offsetParent as HTMLElement | null | undefined) : null;
    const input = field?.current;
    if (!target || !el || !trail || (field && (!host || !input))) return;
    const began = performance.now();
    let frame = 0;
    let last = began;
    let [quick, slow] = [0, 0];
    let quiet = false;

    const place = () => {
      const at = target.place();
      if (!at) return;
      const box = host?.getBoundingClientRect();
      const [left0, top0] = [box?.left ?? 0, box?.top ?? 0];
      const room = box ?? target.room();
      const line = input?.getBoundingClientRect();
      const under = at.top + at.height + GAP;
      const oneLine = input instanceof HTMLInputElement;
      if (host && line && !oneLine && under + SIZE > line.bottom && !host.hasAttribute("data-dictation-room")) {
        host.setAttribute("data-dictation-room", "");
        if (input!.selectionEnd === input!.value.length) requestAnimationFrame(() => (input!.scrollTop = input!.scrollHeight));
      }
      // Under a field of one line it hangs from the edge, over whatever is below.
      let top = oneLine ? line!.bottom + 2 : host ? Math.min(under, room.bottom - SIZE - 4) : under;
      if (!host && top + SIZE > room.bottom - 4) top = at.top - GAP - SIZE;
      if (!host) top = Math.min(Math.max(top, room.top + 4), Math.max(room.top + 4, room.bottom - SIZE - 4));
      const width = el.offsetWidth;
      let left = Math.max(at.x - SIZE / 2, room.left + EDGE);
      // Near the right edge, what is beside the microphone goes to its other side.
      const flip = left + width > Math.min(room.right, window.innerWidth) - EDGE && left + SIZE - width > room.left;
      if (flip) left = Math.min(left, Math.min(room.right, window.innerWidth) - SIZE - EDGE) + SIZE - width;
      el.toggleAttribute("data-flip", flip);
      el.style.transform = `translate(${Math.round(left - left0)}px, ${Math.round(top - top0)}px)`;
      // The dots stand in the line itself, so only where nothing else does, and in sight.
      // Anywhere else they stand beside the microphone.
      const inLine = target.ends() && at.top >= room.top - 2 && at.top + at.height <= room.bottom + 2;
      const [x, y, height] = inLine ? [at.x + 5, at.top, at.height] : [flip ? left - DOTS : left + width + GAP, top, SIZE];
      trail.toggleAttribute("data-on", waiting());
      trail.style.height = `${height}px`;
      trail.style.transform = `translate(${Math.round(x - left0)}px, ${Math.round(y - top0)}px)`;
      // Glides from its second place on; it appears at the first.
      if (el.dataset.placed !== "true") requestAnimationFrame(() => (el.dataset.placed = "true"));
    };
    // With the page it moves at once, as part of it.
    const onScroll = () => {
      delete el.dataset.placed;
      place();
    };

    const step = (now: number) => {
      frame = requestAnimationFrame(step);
      const ms = Math.min(now - last, 100);
      last = now;
      place();
      const sound = meter();
      // Without a meter it breathes slowly, so it is never a dead picture.
      const level = !listening ? 0 : sound ? sound.level : 0.22 + 0.16 * Math.sin(now / 420);
      quick = ease(quick, level, ms, level > quick ? 35 : 130);
      slow = ease(slow, level, ms, level > slow ? 110 : 340);
      if (near.current) {
        near.current.style.transform = `scale(${(1 + quick * 0.55).toFixed(3)})`;
        near.current.style.opacity = (0.22 + quick * 0.3).toFixed(3);
      }
      if (far.current) {
        far.current.style.transform = `scale(${(1 + slow * 1.25).toFixed(3)})`;
        far.current.style.opacity = (0.08 + slow * 0.22).toFixed(3);
      }
      const nowQuiet = listening && !!sound && !sound.heard && now - began > SILENT_MS;
      if (nowQuiet !== quiet) setSilent((quiet = nowQuiet));
    };
    place();
    frame = requestAnimationFrame(step);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [target, listening, field, meter, waiting]);

  // The extra room goes only when all is done, not between speaking and writing.
  React.useEffect(() => {
    if (!target) return;
    const host = mark.current?.offsetParent;
    return () => {
      host?.removeAttribute("data-dictation-room");
      setSilent(false);
    };
  }, [target]);

  if (!target || (state !== "on" && state !== "busy" && state !== "summing")) return null;
  // The cursor stays where it is.
  const keepCursor = (e: React.MouseEvent) => e.preventDefault();
  const summing = state === "summing";
  const parts = (
    <>
      <span ref={dots} aria-hidden className={cn("gs-dictation-dots no-print", !field && "gs-dictation-page")}>
        <i />
        <i />
        <i />
      </span>
      <div ref={mark} data-text-tools className={cn("gs-dictation no-print", !field && "gs-dictation-page")}>
        <button
          type="button"
          tabIndex={-1}
          aria-label={summing ? "Keep my exact words" : listening ? "Finish dictating" : "Writing down what you said"}
          title={summing ? "Keep my exact words" : listening ? "Finish dictating" : "Writing down what you said"}
          disabled={state === "busy"}
          onMouseDown={keepCursor}
          onClick={summing ? keepWords : finish}
          className="gs-dictation-mic"
        >
          <span ref={far} className="gs-dictation-halo" />
          <span ref={near} className="gs-dictation-halo" />
          <span className="gs-dictation-face">
            {summing ? <Sparkles key="sum" size={15} strokeWidth={2.25} className="gs-summing-star" /> : listening ? <Mic key="mic" size={15} strokeWidth={2.25} /> : <span key="busy" className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent opacity-90" />}
          </span>
        </button>
        {summing ? (
          <span key="summing" className="gs-dictation-hint">
            <span className="gs-shimmer font-medium">Summarizing…</span>
          </span>
        ) : silent && listening ? (
          <span key="silent" className="gs-dictation-hint">I can&apos;t hear you yet. Is the right microphone on?</span>
        ) : (
          canRamble && (
            <button
              key="ramble"
              type="button"
              tabIndex={-1}
              aria-pressed={spoken.ramble}
              disabled={!listening}
              title={spoken.ramble ? "Ramble is on: when you finish, the assistant sums up what you said. Click to keep every word instead." : "Ramble: talk freely, and when you finish the assistant sums it up. Undo brings your exact words back."}
              onMouseDown={keepCursor}
              onClick={() => setRamble(!spoken.ramble)}
              className="gs-ramble"
            >
              <Sparkles size={13} aria-hidden /> Ramble
            </button>
          )
        )}
      </div>
    </>
  );
  return field ? parts : createPortal(parts, document.body);
}

/** Time since it appeared, as 0:07. */
function Elapsed() {
  const [seconds, setSeconds] = React.useState(0);
  React.useEffect(() => {
    const began = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - began) / 1000)), 250);
    return () => clearInterval(timer);
  }, []);
  return (
    <span className="tabular-nums">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}

function useSpoken(options: Omit<DictationOptions, "onProblem">) {
  const toast = useToast();
  return useDictation({ ...options, onProblem: (message) => toast(message, "error") });
}

/**
 * Lets a field take speech: what to put on the box around it, which has the class `gs-speakable` or `gs-searchbox`, and
 * what the button and the mark need. `whole` is for a search: what is said replaces what was there, and `onSaid` is told
 * once all of it is in the field.
 */
export function useSpokenField(field: React.RefObject<Field | null>, { onSaid, whole }: { onSaid?: () => void; whole?: boolean } = {}) {
  const dictation = useSpoken({
    target: () => (field.current ? fieldTarget(field.current, whole ? "text" : "request", { all: whole }) : "There is nothing to write in here."),
    onDone: onSaid,
    // A sentence's full stop has no place in a search.
    clean: whole ? (said) => said.replace(/[\s.,!?…]+$/, "") : undefined,
  });
  const { state, finish, cancel } = dictation;
  const [used, setUsed] = React.useState(false);
  if (state === "on" && !used) setUsed(true);
  const boxProps = {
    // Kept as "off" afterwards, so the box does not play its arrival again.
    "data-dictating": state === "off" || state === "starting" ? (used ? "off" : undefined) : "on",
    onKeyDownCapture: (e: React.KeyboardEvent) => {
      if (state !== "on" && state !== "starting") return;
      const done = e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing;
      if (!done && e.key !== "Escape") return;
      // Enter ends the recording and Escape drops it; neither sends the text or closes what the field is in.
      e.preventDefault();
      e.stopPropagation();
      if (done) void finish();
      else cancel(true);
    },
  };
  return { ...dictation, field, boxProps };
}
type SpokenField = ReturnType<typeof useSpokenField>;

/** Starts and stops speaking. While it listens it shows how to stop and for how long it has been going. */
export function SpeakButton({ spoken, label = "Speak instead of typing", hint = "Finish (Enter). Esc drops the recording.", size = 15, className }: { spoken: Dictation; label?: string; hint?: string; size?: number; className?: string }) {
  const { state, start, finish } = spoken;
  const keepCursor = (e: React.MouseEvent) => e.preventDefault();
  if (state === "on") {
    return (
      <button
        type="button"
        aria-label="Stop recording"
        title={hint}
        onMouseDown={keepCursor}
        onClick={finish}
        className={cn("gs-pop inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-accent px-2.5 text-xs font-medium text-accent-fg transition-opacity hover:opacity-90", className)}
      >
        <Square size={10} className="fill-current" aria-hidden /> <Elapsed />
      </button>
    );
  }
  return (
    <IconButton
      label={state === "starting" ? "Waiting for the microphone" : label}
      disabled={state !== "off"}
      onMouseDown={keepCursor}
      onClick={start}
      className={cn("text-muted hover:text-text", state === "starting" && "gs-pulse", className)}
    >
      <Mic size={size} />
    </IconButton>
  );
}

/** What a screen reader is told about the recording. */
function SpokenStatus({ state, how }: { state: Dictation["state"]; how: string }) {
  return (
    <span role="status" className="sr-only">
      {state === "on" ? `Recording. ${how}` : state === "busy" ? "Writing down what you said" : state === "summing" ? "Summing up what you said. You can go on working." : ""}
    </span>
  );
}

/** The mark under the cursor, and the same told to screen readers. Goes inside the box around the field. */
export function SpokenMark({ spoken }: { spoken: SpokenField }) {
  const { ramble } = useVoice();
  return (
    <>
      <DictationMark spoken={spoken} field={spoken.field} ramble={ramble} />
      <SpokenStatus state={spoken.state} how="Press Enter to finish, or Escape to drop it." />
    </>
  );
}

const kindOf = (field: HTMLTextAreaElement): SpeakTarget["kind"] =>
  field.closest("[role=grid]") || field.getAttribute("aria-label") === "Cell content" ? "cell" : field.closest(".gs-searchbox") ? "request" : "text";
/** Somewhere to speak at this element: in an editor's text, or in a field for more than a few words. */
const targetAt = (el: Element | null): SpeakTarget | null =>
  spokenTarget(el) ?? (el instanceof HTMLTextAreaElement && !el.readOnly && !el.disabled ? fieldTarget(el, kindOf(el)) : null);

/** Finds where to write when the cursor is nowhere, or says what to do first. */
export type FindPlace = () => Element | string | null | Promise<Element | string | null>;

/** Dictation for a whole editor: the words go where the cursor is. */
export function DictateButton({ find }: { find: FindPlace }) {
  const { voice, ramble } = useVoice();
  const spoken = useSpoken({
    target: async () => {
      const here = targetAt(document.activeElement);
      if (here) return here;
      const place = await find();
      return typeof place === "string" ? place : (targetAt(place) ?? "This cannot be written in.");
    },
  });
  const { state, target, finish } = spoken;
  React.useEffect(() => {
    if (state !== "on") return;
    const onKey = (e: KeyboardEvent) => {
      // In a cell Enter would close it before the last words are there. Elsewhere it starts a new line as always.
      if (e.isComposing || (e.key !== "Escape" && !(e.key === "Enter" && target?.kind === "cell" && !e.shiftKey && !e.altKey))) return;
      e.preventDefault();
      e.stopPropagation();
      void finish();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [state, target, finish]);
  if (!voice) return null;
  return (
    <span data-text-tools className="contents">
      <SpeakButton spoken={spoken} label="Dictate" hint="Finish dictating (Esc)" size={17} className={state === "on" ? undefined : "text-text"} />
      <DictationMark spoken={spoken} ramble={ramble} />
      <SpokenStatus state={state} how="Your words are written where the cursor is. Press Escape to finish." />
    </span>
  );
}

/** What an empty field says while it listens. Short, so it stays on one line in the narrowest box. */
export const listening = () => (window.matchMedia("(pointer: coarse)").matches ? "Listening… tap the mic to finish" : "Listening… Enter to finish");
