"use client";
import * as React from "react";
import { ArrowUp, FileText, Image as ImageIcon, Mic, Plus, Quote, Sparkles, Square, X } from "lucide-react";
import { cn } from "@gleamsuite/ui";
import { CounterPlace, useCounter, type Figures } from "@/components/editor/Counter";
import { Elapsed, SpeakSlot, SpokenMark, useSpokenField } from "@/components/editor/DictationMark";
import type { RunState } from "@gleamsuite/core/agent";
import { useVoice } from "@/lib/dictation";
import type { Attach } from "./attach";

/** With a real keyboard Enter sends; on glass it starts a new line, and the button sends. */
const hasKeyboard = () => window.matchMedia("(hover: hover) and (pointer: fine)").matches;

const DOUBLE_TAP_MS = 450;

/** What the counter shows while it is at work, and whether it ended with something for the person. */
export const countOf = (run: Pick<RunState, "rate" | "used" | "liveUsed" | "compacted" | "question" | "status"> | null, window: number | null | undefined): Figures & { asks: boolean } => ({
  rate: run?.rate ?? null, used: run?.liveUsed ?? run?.used ?? 0, window: window ?? null, compacted: run?.compacted, asks: !!run?.question || run?.status === "review",
});

export interface ComposerProps {
  placeholder: string;
  /** What is typed so far, kept by whoever outlives this box. */
  draft: { get: () => string; set: (text: string) => void };
  /** It is at work: the button stops it, until something is typed. */
  busy?: boolean;
  disabled?: boolean;
  onSend: (text: string) => void;
  onStop?: () => void;
  onPlus?: () => void;
  attach?: Attach;
  tags?: { label: string; off: () => void }[];
  /** Puts text into the box from outside. */
  fill?: React.RefObject<((text: string) => void) | null>;
  /** The figures that take the box's place while it is at work. `line`: the box is one line high. */
  count?: Figures & { asks: boolean; line?: boolean };
}

export function Composer({ placeholder, draft, busy, disabled, onSend, onStop, onPlus, attach, tags = [], fill, count }: ComposerProps) {
  const [text, setText] = React.useState(draft.get);
  const box = React.useRef<HTMLTextAreaElement>(null);
  const change = (next: string) => {
    draft.set(next);
    setText(next);
  };
  React.useLayoutEffect(() => {
    box.current!.closest(".app-dock")?.toggleAttribute("data-typing", !!text);
  }, [text]);
  const { voice } = useVoice();
  /** Spoken words land in the box first, so they can be checked before anything is sent. */
  const spoken = useSpokenField(box, {
    onSaid: () => {
      const [exact, short] = [said.current, draft.get()];
      said.current = null;
      if (exact !== null && exact !== short) setSummed({ exact, short });
    },
  });
  const speaking = spoken.state !== "off";
  /** What stood in the box before Ramble summed it up. A phone has no Undo at hand, so a button swaps the two. */
  const said = React.useRef<string | null>(null);
  const [summed, setSummed] = React.useState<{ exact: string; short: string } | null>(null);
  const { state: hears } = spoken;
  React.useEffect(() => {
    if (hears === "starting") said.current = null;
    if (hears === "summing") said.current = box.current!.value;
  }, [hears]);
  // Once either is changed by hand there is no going back without losing that.
  const other = !summed || speaking ? null : text === summed.short ? { text: summed.exact, label: "My exact words", icon: Quote } : text === summed.exact ? { text: summed.short, label: "Summary", icon: Sparkles } : null;
  React.useImperativeHandle(fill, () => (more: string) => {
    const now = draft.get();
    change(now.trim() ? `${more}\n\n${now}` : more);
    box.current?.focus();
  });
  const counter = useCounter({ on: !!busy && !!count, asks: !!count?.asks, empty: !text.trim() && !speaking && !attach?.list.length, field: box });
  const ready = !!text.trim() && !disabled && !attach?.uploading && !speaking;
  const send = () => {
    if (!ready) return;
    counter.sent();
    onSend(text.trim());
    change("");
    sentAt.current = performance.now();
    // The answer gets the whole screen.
    if (!hasKeyboard()) box.current?.blur();
  };
  const sentAt = React.useRef(0);
  const stops = busy && !text.trim() && !speaking;
  const listens = spoken.state === "on";
  // An empty box has nothing to send, so the button takes speech.
  const kind = listens ? "listening" : stops ? "stop" : voice && !text.trim() && !disabled ? "mic" : "send";
  const NAMES = { listening: "Stop recording", stop: "Stop", mic: spoken.state === "starting" ? "Waiting for the microphone" : "Speak", send: busy ? "Send after this" : "Send" };
  const form = (
    <form
      className="app-box"
      {...spoken.boxProps}
      onSubmit={(e) => {
        e.preventDefault();
        if (kind === "listening") void spoken.finish();
        else if (kind === "mic") void spoken.start();
        else if (!stops) send();
        // A second tap that belongs to the first does not stop what was just sent.
        else if (performance.now() - sentAt.current > DOUBLE_TAP_MS) onStop?.();
      }}
    >
      {!!attach?.list.length && (
        <div className="app-files">
          {attach.list.map((f) => (
            <span key={f.id} className="app-file">
              {f.mime?.startsWith("image/") ? <ImageIcon size={18} strokeWidth={1.75} className="shrink-0" /> : <FileText size={18} strokeWidth={1.75} className="shrink-0" />}
              <span>{f.name}</span>
              <button type="button" aria-label={`Take ${f.name} off`} onClick={() => attach.remove(f.id)}>
                <X size={16} />
              </button>
              {f.progress !== undefined && <i style={{ width: `${Math.round(f.progress * 100)}%` }} />}
            </span>
          ))}
        </div>
      )}
      <textarea
        ref={box}
        className="gs-three"
        value={text}
        placeholder={placeholder}
        aria-label={placeholder}
        enterKeyHint={onPlus ? "enter" : "send"}
        onChange={(e) => change(e.target.value)}
        onScroll={(e) => e.currentTarget.toggleAttribute("data-more", e.currentTarget.scrollTop > 1)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || (onPlus && !hasKeyboard())) return;
          e.preventDefault();
          send();
        }}
      />
      <SpokenMark spoken={spoken} />
      <div className="app-box-row">
        {onPlus && (
          <button type="button" className="app-ic" style={{ width: 44, height: 44 }} aria-label="Add files and options" onClick={onPlus}>
            <Plus size={24} strokeWidth={1.75} />
          </button>
        )}
        <span className="app-tags">
          {other && (
            <button type="button" className="app-tag" onPointerDown={(e) => e.preventDefault()} onClick={() => change(other.text)}>
              <other.icon size={14} aria-hidden /> {other.label}
            </button>
          )}
          {tags.map((t) => (
            <button key={t.label} type="button" className="app-tag" aria-label={`Switch off: ${t.label}`} onClick={t.off}>
              {t.label} <X size={14} />
            </button>
          ))}
        </span>
        <SpeakSlot spoken={spoken}>
          {voice && !speaking && kind !== "mic" && !disabled && (
            <button type="button" className="app-ic app-say" aria-label="Speak" onPointerDown={(e) => e.preventDefault()} onClick={spoken.start}>
              <Mic size={21} strokeWidth={1.9} />
            </button>
          )}
          {/* Pressing it keeps the keyboard up until the words are gone: it would move away from under the finger. */}
          <button
            type="submit" className={cn("app-send", spoken.state === "starting" && "gs-pulse")} data-kind={kind} aria-label={NAMES[kind]}
            disabled={kind === "send" ? !ready : kind === "mic" && speaking}
            onPointerDown={(e) => e.preventDefault()}
          >
            <ArrowUp size={21} strokeWidth={2.2} />
            <Square size={16} fill="currentColor" />
            <Mic size={22} strokeWidth={1.9} />
            {listens && (
              <span>
                <i /> <Elapsed />
              </span>
            )}
          </button>
        </SpeakSlot>
      </div>
    </form>
  );
  if (!count) return form;
  return (
    <CounterPlace
      counter={counter} figures={count} look={count.line ? "line" : "app"} hint="Tap to add something" className="app-box"
      stop={
        <button type="button" className="app-send" data-kind="stop" aria-label="Stop" onClick={onStop}>
          <ArrowUp size={21} strokeWidth={2.2} />
          <Square size={16} fill="currentColor" />
        </button>
      }
    >
      {form}
    </CounterPlace>
  );
}
