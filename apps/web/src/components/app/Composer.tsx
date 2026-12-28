"use client";
import * as React from "react";
import { createPortal } from "react-dom";
import { ArrowUp, EyeOff, FileText, Folder, Image as ImageIcon, Library, Mic, Plus, Quote, Sparkles, Square, X } from "lucide-react";
import { cn } from "@gleamsuite/ui";
import { CounterPlace, useCounter, type Figures } from "@/components/editor/Counter";
import { Options, OptionsButton, type Here } from "@/components/editor/Options";
import { FileShield } from "@/components/editor/Shielded";
import { Elapsed, SpeakSlot, SpokenMark, useSpokenField } from "@/components/editor/DictationMark";
import type { FileMeta, ResearchInfo } from "@gleamsuite/core";
import type { RunState } from "@gleamsuite/core/agent";
import { hideWords, useTyped } from "@/lib/anonymizer";
import { useVoice } from "@/lib/dictation";
import { makeRoom } from "@/lib/keyboard";
import { mentionAt, useMentioned, useTopics } from "@/lib/mention";
import { lookThrough, mayGo, staysHere, useLookAtNew, useLooked, type ToLook } from "@/lib/review";
import { reshape } from "@/lib/reshape";
import { KIND_LABEL, KindIcon } from "@/components/drive/KindIcon";
import { useWithin, type Attach } from "./attach";
import { isTopic } from "./chat";
import { useApp } from "./context";
import { Sheet } from "./Sheet";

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
  /** The file that is asked about, where the assistant reads it with every request. */
  file?: ToLook;
  /** Something is being chosen to go along. */
  adding?: boolean;
  tags?: { label: string; off: () => void }[];
  /** Before the tags: what the message is about, such as the server that was chosen. */
  about?: React.ReactNode;
  /** Puts text into the box from outside. */
  fill?: React.RefObject<((text: string) => void) | null>;
  /** The figures that take the box's place while it is at work. */
  count?: Figures & { asks: boolean };
  /** What the options here have beside the model and the anonymizer. */
  options?: { web?: { on: boolean; set: (on: boolean) => void } | null; more?: React.ReactNode };
  /** The conversation it belongs to: the files that went along in it, and the words that were hidden here by hand. */
  talk?: { files: readonly string[]; hid: Set<string> };
}
const NO_FILES: Attach["list"] = [];
const NO_COUNT = { rate: null, used: 0, window: null, asks: false };

/**
 * The box to write in: one slim line at rest, which opens when it is tapped and as long as there is something in it.
 * While the assistant works the counter takes its place; the options are a sheet.
 */
export function Composer({ placeholder, draft, busy, disabled, onSend, onStop, onPlus, attach, file, adding, tags = [], about, fill, count = NO_COUNT, options, talk }: ComposerProps) {
  const app = useApp();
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
  const counter = useCounter({ on: !!busy && count !== NO_COUNT, asks: count.asks, empty: !text.trim() && !speaking && !attach?.list.length, field: box });
  const [choosing, setChoosing] = React.useState(false);
  const typed = useTyped(text);
  const safe = !!app.status?.anonymizer?.on;

  /* One line, or open. The first is drawn as it is; after that it moves there. */
  const [focused, setFocused] = React.useState(false);
  const slim = counter.shown || (!focused && !text && !speaking && !attach?.list.length);
  const [first] = React.useState(slim);
  const form = React.useRef<HTMLFormElement>(null);
  React.useLayoutEffect(() => {
    const el = form.current!;
    if ("slim" in el.dataset === slim) return;
    const dock = el.closest<HTMLElement>(".app-dock")!;
    makeRoom(dock, !slim, () =>
      reshape(el, () => void (slim ? (el.dataset.slim = "") : delete el.dataset.slim), [...dock.children].filter((c): c is HTMLElement => c instanceof HTMLElement && !c.contains(el) && !c.matches("dialog"))),
    );
  }, [slim]);
  /* With the anonymizer on, what is attached is looked through first: at once, and otherwise before it goes. */
  const added = attach?.list ?? NO_FILES;
  const files = React.useMemo(() => (added.some(isTopic) ? added.filter((a) => !isTopic(a)) : added), [added]);
  const within = useWithin(files, safe);
  const looked = useLooked((within ?? files).map((f) => f.id));
  useLookAtNew(within ?? NO_FILES, !!within && !adding && !attach?.uploading);
  const [checking, setChecking] = React.useState(false);
  const ready = !!text.trim() && !disabled && !attach?.uploading && !speaking && !checking && (!safe || !!within);
  const send = async () => {
    if (!ready) return;
    if (safe && (within!.length || file)) {
      setChecking(true);
      const may = await mayGo([...(file ? [file] : []), ...within!]).finally(() => setChecking(false));
      if (!may) return;
    }
    counter.sent();
    onSend(text.trim());
    change("");
    sentAt.current = performance.now();
    // The answer gets the whole screen.
    if (!hasKeyboard()) box.current?.blur();
  };
  const sentAt = React.useRef(0);
  const [own] = React.useState(() => new Set<string>());
  const here: Here = { texts: () => [text, ...(count?.texts?.() ?? [])], files: [...(file ? [file.id] : []), ...(within ?? files).map((f) => f.id), ...(talk?.files ?? [])], added: talk?.hid ?? own };

  /* Typing @ offers files, folders and research, narrowed by what follows it. */
  const [at, setAt] = React.useState<ReturnType<typeof mentionAt>>(null);
  const sought = attach && app.status?.refsAllowed !== false && focused && at ? at.q.trim() : null;
  const topics = useTopics(sought, 4);
  const inDrive = useMentioned(sought, 8);
  const found = inDrive && [...inDrive.map((file) => ({ file, topic: null, id: file.id, name: file.name })), ...(topics ?? []).map((topic) => ({ file: null, topic, id: topic.id, name: topic.title }))];
  const seek = (el: HTMLTextAreaElement) => {
    const next = mentionAt(el.value, el.selectionStart);
    setAt((now) => (now?.at === next?.at && now?.q === next?.q ? now : next));
  };
  const add = (f: { name: string } & ({ file: FileMeta; topic: null } | { file: null; topic: ResearchInfo })) => {
    if (f.topic) attach!.addTopic(f.topic);
    else attach!.addDrive(f.file);
    const name = `${f.name} `;
    change(text.slice(0, at!.at) + name + text.slice(at!.at + 1 + at!.q.length).replace(/^ /, ""));
    setAt(null);
    const caret = at!.at + name.length;
    requestAnimationFrame(() => box.current?.setSelectionRange(caret, caret));
  };
  const stops = busy && !text.trim() && !speaking;
  const listens = spoken.state === "on";
  // An empty box has nothing to send, so the button takes speech.
  const kind = listens ? "listening" : stops ? "stop" : voice && !text.trim() && !disabled ? "mic" : "send";
  const NAMES = { listening: "Stop recording", stop: "Stop", mic: spoken.state === "starting" ? "Waiting for the microphone" : "Speak", send: busy ? "Send after this" : "Send" };
  const field = (
    <form
      ref={form} className="app-box" data-slim={first ? "" : undefined}
      {...spoken.boxProps}
      onSubmit={(e) => {
        e.preventDefault();
        if (kind === "listening") void spoken.finish();
        else if (kind === "mic") void spoken.start();
        else if (!stops) void send();
        // A second tap that belongs to the first does not stop what was just sent.
        else if (performance.now() - sentAt.current > DOUBLE_TAP_MS) onStop?.();
      }}
    >
      {!!attach?.list.length && (
        <div className="app-files">
          {attach.list.map((f) => (
            <span key={f.id} className="app-file">
              {isTopic(f) ? <Library size={18} strokeWidth={1.75} className="shrink-0" /> : f.kind === "folder" ? <Folder size={18} strokeWidth={1.75} className="shrink-0" /> : f.mime?.startsWith("image/") ? <ImageIcon size={18} strokeWidth={1.75} className="shrink-0" /> : <FileText size={18} strokeWidth={1.75} className="shrink-0" />}
              <span>{f.name}</span>
              {looked && f.kind !== "folder" && !isTopic(f) && f.progress === undefined && (
                <button type="button" className="app-file-shield" disabled={staysHere(f)} aria-label={`Look through ${f.name}`} onClick={() => void lookThrough([f])}>
                  <FileShield id={f.id} looked={looked} picture={staysHere(f)} />
                </button>
              )}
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
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          change(e.target.value);
          seek(e.target);
        }}
        onSelect={(e) => seek(e.currentTarget)}
        onScroll={(e) => e.currentTarget.toggleAttribute("data-more", e.currentTarget.scrollTop > 1)}
        onKeyDown={(e) => {
          if (found?.length && (e.key === "Escape" || ((e.key === "Enter" || e.key === "Tab") && hasKeyboard() && !e.nativeEvent.isComposing))) {
            e.preventDefault();
            return e.key === "Escape" ? setAt(null) : add(found[0]!);
          }
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || (onPlus && !hasKeyboard())) return;
          e.preventDefault();
          void send();
        }}
      />
      <SpokenMark spoken={spoken} />
      <span className="app-shine" aria-hidden>
        <i />
      </span>
      {!!found?.length && !speaking && (
        // The keyboard stays while something is picked.
        <div className="app-at" role="listbox" aria-label="Files, folders and research to add" onPointerDown={(e) => e.preventDefault()}>
          {found.map((f) => {
            const on = added.some((a) => a.id === f.id);
            return (
              <button key={f.id} type="button" role="option" aria-selected={on} onClick={() => add(f)}>
                {f.file ? <KindIcon file={f.file} size={20} /> : <Library size={20} strokeWidth={1.75} className="shrink-0" />}
                <span>{f.name}</span>
                <small>{on ? "Added" : f.file ? KIND_LABEL[f.file.kind] : "Research"}</small>
              </button>
            );
          })}
        </div>
      )}
      {typed.ask && !speaking && !found?.length && (
        <span key={typed.ask.text} className="app-hide" role="status" onPointerDown={(e) => e.preventDefault()}>
          <button type="button" onClick={() => void hideWords([typed.ask!]).catch(() => {})}>
            <EyeOff size={17} strokeWidth={1.9} aria-hidden /> <span>Hide {typed.ask.text}</span>
          </button>
          <button type="button" aria-label={`Leave ${typed.ask.text} as it is`} onClick={typed.leave}>
            <X size={17} />
          </button>
        </span>
      )}
      <div className="app-box-row">
        {onPlus && (
          <button type="button" className="app-ic" aria-label="Add files" onClick={onPlus}>
            <Plus size={24} strokeWidth={1.75} />
          </button>
        )}
        <OptionsButton on={safe} hidden={typed.hidden} className="app-opts" onClick={() => setChoosing(true)} />
        <span className="app-tags">
          {about}
          {other && (
            <button type="button" className="app-tag" onPointerDown={(e) => e.preventDefault()} onClick={() => change(other.text)}>
              <other.icon size={14} aria-hidden /> {other.label}
            </button>
          )}
          {tags.map((t) => (
            <button key={t.label} type="button" className="app-tag" aria-label={`Switch off: ${t.label}`} onPointerDown={(e) => e.preventDefault()} onClick={t.off}>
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
  return (
    <>
      <CounterPlace
        counter={counter} figures={count} look="line" tall="app" hint="Tap to add something" className="app-box"
        stop={
          <button type="button" className="app-send" data-kind="stop" aria-label="Stop" onClick={onStop}>
            <ArrowUp size={21} strokeWidth={2.2} />
            <Square size={16} fill="currentColor" />
          </button>
        }
      >
        {field}
      </CounterPlace>
      {/* Not inside the dock, which moves with the keyboard and would take it along. */}
      {choosing && createPortal(
        <Sheet label="Options" onClose={() => setChoosing(false)}>
          {app.desk && <h2>Options</h2>}
          <Options sheet status={app.status} web={options?.web} more={options?.more} here={here} />
        </Sheet>,
        document.querySelector(".app")!,
      )}
    </>
  );
}
