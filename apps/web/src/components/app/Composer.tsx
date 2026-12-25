"use client";
import * as React from "react";
import { ArrowUp, FileText, Image as ImageIcon, Plus, Square, X } from "lucide-react";
import type { Attach } from "./attach";

/** With a real keyboard Enter sends; on glass it starts a new line, and the button sends. */
const hasKeyboard = () => window.matchMedia("(hover: hover) and (pointer: fine)").matches;

const DOUBLE_TAP_MS = 450;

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
}

export function Composer({ placeholder, draft, busy, disabled, onSend, onStop, onPlus, attach, tags = [], fill }: ComposerProps) {
  const [text, setText] = React.useState(draft.get);
  const box = React.useRef<HTMLTextAreaElement>(null);
  const change = (next: string) => {
    draft.set(next);
    setText(next);
  };
  React.useLayoutEffect(() => {
    const el = box.current!;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
    el.closest(".app-dock")?.toggleAttribute("data-typing", !!text);
  }, [text]);
  React.useImperativeHandle(fill, () => (more: string) => {
    const now = draft.get();
    change(now.trim() ? `${more}\n\n${now}` : more);
    box.current?.focus();
  });
  const ready = !!text.trim() && !disabled && !attach?.uploading;
  const send = () => {
    if (!ready) return;
    onSend(text.trim());
    change("");
    sentAt.current = performance.now();
    // The answer gets the whole screen.
    if (!hasKeyboard()) box.current?.blur();
  };
  const sentAt = React.useRef(0);
  const stops = busy && !text.trim();
  return (
    <form
      className="app-box"
      onSubmit={(e) => {
        e.preventDefault();
        if (!stops) send();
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
        rows={1}
        value={text}
        placeholder={placeholder}
        aria-label={placeholder}
        enterKeyHint={onPlus ? "enter" : "send"}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || (onPlus && !hasKeyboard())) return;
          e.preventDefault();
          send();
        }}
      />
      <div className="app-box-row">
        {onPlus && (
          <button type="button" className="app-ic" style={{ width: 44, height: 44 }} aria-label="Add files and options" onClick={onPlus}>
            <Plus size={24} strokeWidth={1.75} />
          </button>
        )}
        <span className="app-tags">
          {tags.map((t) => (
            <button key={t.label} type="button" className="app-tag" aria-label={`Switch off: ${t.label}`} onClick={t.off}>
              {t.label} <X size={14} />
            </button>
          ))}
        </span>
        {/* Pressing it keeps the keyboard up until the words are gone: it would move away from under the finger. */}
        <button
          type="submit" className="app-send" data-stop={stops || undefined} aria-label={stops ? "Stop" : busy ? "Send after this" : "Send"} disabled={!ready && !stops}
          onPointerDown={(e) => e.preventDefault()}
        >
          <ArrowUp size={21} strokeWidth={2.2} />
          <Square size={16} fill="currentColor" />
        </button>
      </div>
    </form>
  );
}
