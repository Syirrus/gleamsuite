"use client";
import * as React from "react";
import { Textarea } from "@gleamsuite/ui";

export interface MentionPerson {
  id: string;
  name: string;
}

type Props = Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange"> & {
  value: string;
  onChange: (value: string) => void;
  people: MentionPerson[];
};

/** A comment box that offers the people who can open the file once "@" is typed. Picking one writes "@Name". */
export function MentionBox({ value, onChange, people, onKeyDown, ...rest }: Props) {
  const box = React.useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = React.useState(0);
  const [pick, setPick] = React.useState(0);
  // The "@" being typed: it starts a word and has no space-separated third word after it yet.
  const open = /(^|\s)@([^\s@]*(?: [^\s@]*)?)$/.exec(value.slice(0, caret));
  const typed = open?.[2]?.toLowerCase() ?? "";
  const matches = open ? people.filter((p) => p.name.toLowerCase().startsWith(typed) && p.name.toLowerCase() !== typed).slice(0, 6) : [];
  const at = Math.min(pick, matches.length - 1);

  const choose = (person: MentionPerson) => {
    const start = caret - typed.length;
    const next = `${value.slice(0, start)}${person.name} ${value.slice(caret)}`;
    onChange(next);
    const end = start + person.name.length + 1;
    setCaret(end);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(end, end);
    });
  };

  return (
    <div className="relative">
      <Textarea
        {...rest}
        ref={box}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setCaret(e.target.selectionStart);
          setPick(0);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={(e) => {
          if (matches.length) {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setPick((at + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
              return;
            }
            // With Ctrl or Cmd held, Enter sends the comment instead of picking a name.
            if ((e.key === "Enter" && !e.ctrlKey && !e.metaKey) || e.key === "Tab") {
              e.preventDefault();
              choose(matches[at]!);
              return;
            }
          }
          onKeyDown?.(e);
        }}
      />
      {matches.length > 0 && (
        <ul role="listbox" aria-label="People to mention" className="absolute bottom-full left-0 z-20 mb-1 w-full rounded-md border border-border bg-surface p-1 text-sm shadow-lg">
          {matches.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === at}>
              <button
                type="button"
                className={`block w-full truncate rounded px-2 py-1 text-left ${i === at ? "bg-surface-2" : "hover:bg-surface-2"}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(p);
                }}
              >
                @{p.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
