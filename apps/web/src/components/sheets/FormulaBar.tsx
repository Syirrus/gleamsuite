"use client";
import * as React from "react";
import { useSpellcheck } from "@/lib/spellcheck";
import { parseRangeA1, rangeToA1, refToA1 } from "@gleamsuite/core/formula";
import { handleEditorKey, useRefCaret } from "./Grid";
import { useTopic, type SheetStore } from "./store";

export function FormulaBar({ store }: { store: SheetStore }) {
  const [spell] = useSpellcheck();
  useTopic(store, "sel");
  useTopic(store, "edit");
  useTopic(store, "data");
  const { row, col } = store.cell;
  const range = store.range;
  const multi = !store.oneCell(range);
  const ref = multi && !store.editing ? rangeToA1(range) : refToA1(row, col);
  const [name, setName] = React.useState<string | null>(null);
  const value = store.editing ? store.editing.text : store.getRaw(row, col);
  // A formula broken by a deletion remembers what it said, so it can be understood and repaired.
  const was = store.editing ? undefined : store.getCell(row, col)?.was;
  const content = React.useRef<HTMLTextAreaElement>(null);
  useRefCaret(store, content);
  // A formula that is being finished on another tab is typed here, since its own cell is out of sight.
  const away = store.editing && store.editing.sheetId !== store.activeSheet ? store.activeSheet : null;
  React.useEffect(() => {
    const el = content.current;
    if (!away || !el || document.activeElement === el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [away]);

  const jump = () => {
    const target = name ? parseRangeA1(name) : null;
    setName(null);
    if (target) {
      store.select(target.r1, target.c1);
      if (target.r2 !== target.r1 || target.c2 !== target.c1) store.selectRange(target);
    }
    store.focusGrid();
  };

  return (
    <div className="flex h-8 shrink-0 items-center border-b border-border bg-surface text-sm">
      <input
        aria-label="Cell reference"
        title="Type a cell or range, then press Enter"
        value={name ?? ref}
        spellCheck={false}
        onChange={(e) => setName(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={() => setName(null)}
        onKeyDown={(e) => {
          if (e.key === "Enter") jump();
          else if (e.key === "Escape") {
            setName(null);
            store.focusGrid();
          }
        }}
        className="h-full w-24 shrink-0 border-r border-border bg-transparent px-2 text-center text-xs tabular-nums focus:outline-none focus:ring-1 focus:ring-inset focus:ring-accent"
      />
      <span aria-hidden className="px-2.5 font-serif text-sm italic text-muted">
        fx
      </span>
      {/* One line high, but it keeps the line breaks of a cell that has them. */}
      <textarea
        ref={content}
        rows={1}
        aria-label="Cell content"
        value={value}
        readOnly={store.readOnly}
        spellCheck={spell && !value.startsWith("=")}
        autoComplete="off"
        placeholder={store.readOnly ? "" : "Type a value or a formula starting with ="}
        onFocus={() => store.startEdit(undefined, true)}
        onChange={(e) => {
          if (!store.editing) store.startEdit(undefined, true);
          store.setEditText(e.target.value);
          store.setCaret(e.target.selectionStart);
        }}
        onSelect={(e) => {
          if (store.editing?.inBar) store.setCaret(e.currentTarget.selectionStart);
        }}
        onKeyDown={(e) => handleEditorKey(store, e)}
        onBlur={() => {
          if (store.editing?.inBar) store.commitEdit();
        }}
        className="h-full min-w-0 flex-1 resize-none overflow-hidden whitespace-pre bg-transparent py-1.5 pr-2 text-[13px] leading-5 placeholder:text-muted/70 focus:outline-none"
      />
      {was && (
        <span className="max-w-[45%] shrink-0 truncate border-l border-border px-2 text-xs text-muted" title={`Before a cell it used was deleted: ${was}`}>
          was {was}
        </span>
      )}
    </div>
  );
}
