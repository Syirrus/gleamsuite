"use client";
import * as React from "react";
import { createPortal } from "react-dom";
import { Mic, Sparkles, Square } from "lucide-react";
import { IconButton, cn, useToast } from "@gleamsuite/ui";
import { useDictation, useVoice, type DictationOptions } from "@/lib/dictation";
import type { Field } from "@/lib/fieldCaret";
import { fieldTarget, type Dress, type SpeakTarget } from "@/lib/speakInto";
import { useVoiceShape } from "@/lib/textEffect";
import type { VoiceInk } from "@/lib/voiceInk";
import { spokenTarget } from "./spokenText";
import { VoiceRing, VoiceWaves, useLinger } from "./VoiceLight";
import "./voice.css";

/** Silence for this long at the start is more likely a wrong microphone than a pause. */
const SILENT_MS = 3500;
/** Between a cell or box and the bar below it, and between the bar and the window's edges. */
const [GAP, EDGE] = [8, 10];

type Dictation = ReturnType<typeof useDictation>;
/** The cursor stays where it is. */
const keepCursor = (e: React.SyntheticEvent) => e.preventDefault();

/** The microphone that beats with the voice, so it shows not only that it records but that it hears. */
function Beat({ spoken, ink }: { spoken: Dictation; ink: VoiceInk }) {
  const { state, finish, keepWords } = spoken;
  const [near, far] = [React.useRef<HTMLElement>(null), React.useRef<HTMLElement>(null)];
  React.useLayoutEffect(() => {
    ink.beat = { mark: near.current!.closest<HTMLElement>(".gs-voice-mark, .gs-voice-bar")!, near: near.current!, far: far.current! };
  }, [ink, near, far]);
  const label = state === "summing" ? "Keep my exact words" : state === "on" ? "Finish dictating" : "Writing down what you said";
  return (
    <button type="button" tabIndex={-1} aria-label={label} title={label} disabled={state !== "on" && state !== "summing"} onMouseDown={keepCursor} onClick={state === "summing" ? keepWords : finish} className="gs-beat">
      <b ref={far} />
      <b ref={near} />
      <em>
        <Mic size={15} />
        <Sparkles size={15} />
      </em>
    </button>
  );
}

/** What the marks below say about where the recording is. */
const marks = ({ state }: Dictation) => ({ "data-on": state === "off" ? undefined : true, "data-busy": state === "busy" || undefined, "data-sum": state === "summing" || undefined });

/**
 * The cursor turns into the microphone, which goes along at the end of the line while the voice is written there, and
 * back again (lib/voiceInk.ts moves it). In a document it has the light around it, as the page has no box for that.
 */
function LineMark({ spoken, ink, done }: { spoken: Dictation; ink: VoiceInk; done: number }) {
  const [there, setThere] = React.useState(false);
  React.useEffect(() => {
    const frame = requestAnimationFrame(() => setThere(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const lit = ink.paper.box === ink.paper.layer && "page" in ink.paper.shows;
  const now = marks(spoken);
  return createPortal(
    <div className={cn("gs-voice-mark", lit && "gs-voice-lit")} {...now} data-on={(there && now["data-on"]) || undefined}>
      <Beat spoken={spoken} ink={ink} />
      {lit && <VoiceRing on={there && spoken.state !== "off"} twist={spoken.ramble} quick={spoken.state === "summing"} done={done} />}
    </div>,
    ink.paper.layer,
  );
}

/** Below a cell or a box on a slide, where the text has no room for more: the microphone, the voice and Ramble. */
function VoiceBar({ spoken, ink, canRamble }: { spoken: Dictation; ink: VoiceInk; canRamble: boolean }) {
  const bar = React.useRef<HTMLDivElement>(null);
  const [shape] = useVoiceShape();
  React.useLayoutEffect(() => {
    const el = bar.current!;
    const { box } = ink.paper;
    const place = () => {
      const at = box.getBoundingClientRect();
      const [w, h] = [el.offsetWidth, el.offsetHeight];
      const below = at.bottom + GAP;
      const top = below + h > window.innerHeight - EDGE && at.top - GAP - h > EDGE ? at.top - GAP - h : Math.min(below, window.innerHeight - EDGE - h);
      el.style.transform = `translate(${Math.round(Math.max(EDGE, Math.min(at.left, window.innerWidth - w - EDGE)))}px, ${Math.round(Math.max(EDGE, top))}px)`;
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(box);
    window.addEventListener("scroll", place, { capture: true, passive: true });
    window.addEventListener("resize", place);
    return () => {
      watch.disconnect();
      window.removeEventListener("scroll", place, { capture: true });
      window.removeEventListener("resize", place);
    };
  }, [ink]);
  return createPortal(
    <div ref={bar} data-text-tools className="gs-voice-bar no-print" {...marks(spoken)}>
      <div>
        <Beat spoken={spoken} ink={ink} />
        <VoiceWaves ink={ink} shape={shape} twist={spoken.ramble} working={spoken.state === "summing"} />
        {canRamble && <RamblePill spoken={spoken} />}
      </div>
    </div>,
    document.body,
  );
}

/** Whether what is being spoken into can be summed up: a search needs the words as they are. */
const useRamble = ({ target }: Dictation) => useVoice().ramble && target !== null && target.kind !== "text";
const hasBar = (target: SpeakTarget | null) => target?.kind === "cell" || target?.kind === "slide";

/** Everything that is drawn at the place that is spoken into. `boxed`: the box around it draws its light itself. */
function SpokenPlace({ spoken, boxed, done }: { spoken: Dictation; boxed?: boolean; done: number }) {
  const { ink, state, ramble } = spoken;
  const target = React.useRef(spoken.target);
  if (spoken.target) target.current = spoken.target;
  const canRamble = useVoice().ramble;
  if (!ink) return null;
  const below = hasBar(target.current);
  const { box, layer, shows } = ink.paper;
  return (
    <React.Fragment key={ink.id}>
      {below ? state !== "off" && <VoiceBar spoken={spoken} ink={ink} canRamble={canRamble} /> : <LineMark spoken={spoken} ink={ink} done={done} />}
      {!boxed && (below || box !== layer || !("page" in shows)) && createPortal(<VoiceRing on={state !== "off"} twist={ramble} quick={state === "summing"} done={done} />, box)}
    </React.Fragment>
  );
}

/** The switch for Ramble. It counts for this recording and the next ones. */
function RamblePill({ spoken }: { spoken: Dictation }) {
  const { state, ramble, setRamble, keepWords } = spoken;
  const summing = state === "summing";
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-pressed={ramble}
      aria-label="Ramble"
      disabled={state !== "on" && !summing}
      title={summing ? "Summing up what you said. Click to keep your exact words instead." : ramble ? "Ramble is on: when you finish, the assistant sums up what you said. Click to keep every word instead." : "Ramble: talk freely, and when you finish the assistant sums it up. Undo brings your exact words back."}
      onMouseDown={keepCursor}
      onPointerDown={keepCursor}
      onClick={() => (summing ? keepWords() : setRamble(!ramble))}
      className="gs-ramble"
      data-sum={summing || undefined}
    >
      <Sparkles size={14} aria-hidden /> <span>Ramble</span>
    </button>
  );
}

/** Time since it appeared, as 0:07. */
export function Elapsed() {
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

/** Whether nothing at all was heard since the start. */
function useSilence({ ink, state }: Dictation): boolean {
  const [silent, setSilent] = React.useState(false);
  React.useEffect(() => {
    if (!ink || state !== "on") return;
    const began = performance.now();
    let was = false;
    const stop = ink.watch((now) => {
      const is = ink.silent && now - began > SILENT_MS;
      if (is !== was) setSilent((was = is));
    });
    return () => {
      stop();
      setSilent(false);
    };
  }, [ink, state]);
  return silent;
}

/**
 * Lets a field take speech: what to put on the box around it, which has the class `gs-speakable` or `gs-searchbox`, and
 * what the button and the mark need. `whole` is for a search: what is said replaces what was there, and `onSaid` is told
 * once all of it is in the field. `dress` says how parts of the field's text look, when it does not draw it itself.
 */
export function useSpokenField(field: React.RefObject<Field | null>, { onSaid, whole, dress }: { onSaid?: () => void; whole?: boolean; dress?: Dress } = {}) {
  const dictation = useSpoken({
    target: () => (field.current ? fieldTarget(field.current, whole ? "text" : "request", { all: whole, dress }) : "There is nothing to write in here."),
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

/** Shows how to stop, and for how long it has been listening. */
function StopButton({ spoken, hint, className }: { spoken: Dictation; hint: string; className?: string }) {
  return (
    <button
      type="button"
      aria-label="Stop recording"
      title={hint}
      onMouseDown={keepCursor}
      onPointerDown={keepCursor}
      onClick={spoken.finish}
      className={cn("gs-pop inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-accent px-2.5 text-xs font-medium text-accent-fg transition-opacity hover:opacity-90", className)}
    >
      <Square size={10} className="fill-current" aria-hidden /> <Elapsed />
    </button>
  );
}

/**
 * A microphone button with what slides out of it once it is pressed: the pill for Ramble. So the line itself belongs to
 * the voice, and the pill takes no room the rest of the time. `below` puts the hint under it, for a bar at the top.
 */
export function SpeakSlot({ spoken, below, children }: { spoken: Dictation; below?: boolean; children: React.ReactNode }) {
  const canRamble = useRamble(spoken) && !hasBar(spoken.target);
  const out = canRamble && (spoken.state === "on" || spoken.state === "busy" || spoken.state === "summing");
  const there = useLinger(out, 260);
  const silent = useSilence(spoken);
  return (
    <span className="gs-speak">
      {there && (
        <span className="gs-speak-out" data-out={out || undefined}>
          <RamblePill spoken={spoken} />
        </span>
      )}
      {children}
      {silent && <span className={cn("gs-speak-hint", below && "gs-speak-below")}>I can&apos;t hear you yet. Is the right microphone on?</span>}
    </span>
  );
}

interface SpeakButtonProps {
  spoken: Dictation;
  label?: string;
  hint?: string;
  size?: number;
  below?: boolean;
  className?: string;
}

/** Starts and stops speaking. */
export function SpeakButton({ spoken, label = "Speak instead of typing", hint = "Finish (Enter). Esc drops the recording.", size = 15, below, className }: SpeakButtonProps) {
  const { state, start } = spoken;
  return (
    <SpeakSlot spoken={spoken} below={below}>
      {state === "on" ? (
        <StopButton spoken={spoken} hint={hint} className={className} />
      ) : (
        <IconButton
          label={state === "starting" ? "Waiting for the microphone" : label}
          disabled={state !== "off"}
          onMouseDown={keepCursor}
          onClick={start}
          className={cn("text-muted hover:text-text", state === "starting" && "gs-pulse", className)}
        >
          <Mic size={size} />
        </IconButton>
      )}
    </SpeakSlot>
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

/** The light round the box and the voice in its line, and the same told to screen readers. Goes inside the box around the field. */
export function SpokenMark({ spoken }: { spoken: SpokenField }) {
  const { state, ramble, done } = spoken;
  return (
    <>
      <VoiceRing on={state !== "off" && state !== "starting"} twist={ramble} quick={state === "summing"} done={done} />
      <SpokenPlace spoken={spoken} boxed done={done} />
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
  const { voice } = useVoice();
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
      <SpeakButton spoken={spoken} below label="Dictate" hint="Finish dictating (Esc)" size={17} className={state === "on" ? undefined : "text-text"} />
      <SpokenPlace spoken={spoken} done={spoken.done} />
      <SpokenStatus state={state} how="Your words are written where the cursor is. Press Escape to finish." />
    </span>
  );
}
