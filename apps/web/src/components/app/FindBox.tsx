"use client";
import * as React from "react";
import { Search, X } from "lucide-react";
import { SpeakButton, SpokenMark, useSpokenField } from "@/components/editor/DictationMark";
import { useVoice } from "@/lib/dictation";

/** The box to look for something, by typing or by saying it. */
export function FindBox({ value, onChange, placeholder, label, style }: { value: string; onChange: (text: string) => void; placeholder: string; label: string; style?: React.CSSProperties }) {
  const field = React.useRef<HTMLInputElement>(null);
  const { voice } = useVoice();
  const spoken = useSpokenField(field, { whole: true });
  return (
    <label className="app-find" style={style} {...spoken.boxProps}>
      <Search size={20} strokeWidth={1.75} className="shrink-0" />
      <input ref={field} type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label} enterKeyHint="search" />
      <span className="-mr-2 flex shrink-0 items-center">
        {value && spoken.state === "off" && (
          <button type="button" aria-label="Clear the search" className="grid size-11 place-items-center" onClick={() => onChange("")}>
            <X size={18} />
          </button>
        )}
        {voice && (!value || spoken.state !== "off") && <SpeakButton spoken={spoken} label="Say what to search for" size={19} className={spoken.state === "on" ? "h-9" : "size-[44px]! rounded-full"} />}
      </span>
      <SpokenMark spoken={spoken} />
    </label>
  );
}
