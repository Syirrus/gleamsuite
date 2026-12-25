"use client";
import * as React from "react";
import { cn, useToast } from "@gleamsuite/ui";
import type * as Y from "yjs";
import type { CellData } from "@gleamsuite/core";
import { ASSISTANT_ORIGIN } from "@gleamsuite/core/sync";
import { rangeToA1, refToA1 } from "@gleamsuite/core/formula";
import { Grid, useRefCaret } from "@/components/sheets/Grid";
import { SheetStore, useTopic } from "@/components/sheets/store";
import { useSpellcheck } from "@/lib/spellcheck";
import type { FileViewProps } from "./LiveFile";
import { usePinch } from "./pinch";
import "@/components/sheets/sheets.css";

/** A little larger than on a computer. Whoever pinches chooses for themselves, for as long as the app is open. */
let zoom = 1.12;
const [SMALLEST, LARGEST] = [0.5, 2];
/** More than this is edited in a field of three lines. It has its height from the start, and keeps it while someone types. */
const LONG = 34;

/** A spreadsheet: the grid to look around in, its tabs, and a bar above the keyboard for what is in a cell. */
export default function SheetFile({ collab, onEditing, onUndo, place }: FileViewProps) {
  const toast = useToast();
  const [store, setStore] = React.useState<SheetStore | null>(null);
  React.useEffect(() => {
    const next = new SheetStore(collab);
    next.zoom = zoom;
    next.onReject = (message) => toast(message, "error");
    setStore(next);
    onUndo(next.readOnly ? null : next.undoManager);
    place.current = () => ({ at: next.activeSheet, selection: [rangeToA1(next.range)] });
    return () => {
      // Left in the middle of typing: that counts.
      next.commitEdit();
      onUndo(null);
      place.current = null;
      next.destroy();
    };
  }, [collab, onUndo, place, toast]);
  return store && <Body store={store} onEditing={onEditing} />;
}

function Body({ store, onEditing }: { store: SheetStore; onEditing: (on: boolean) => void }) {
  useTopic(store, "layout");
  const [marked, setMarked] = React.useState(false);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const box = React.useRef<HTMLDivElement>(null);
  useTopic(store, "edit");
  const editing = !!store.editing;
  React.useEffect(() => {
    onEditing(editing);
    return () => onEditing(false);
  }, [editing, onEditing]);

  usePinch(box, {
    scroller: () => box.current?.querySelector<HTMLElement>("[role=grid]") ?? null,
    limits: () => [SMALLEST / store.zoom, LARGEST / store.zoom],
    done: (by) => store.setZoom((zoom = store.zoom * by)),
  });

  // What the assistant changed for this person is brought into sight.
  React.useEffect(() => {
    const look = (changes: Y.YMapEvent<CellData>, tr: Y.Transaction) => {
      if (tr.origin !== ASSISTANT_ORIGIN || store.editing) return;
      const first = [...changes.keysChanged]
        .map((key) => /^(.+)!(\d+),(\d+)$/.exec(key))
        .flatMap((m) => (m ? [{ sheet: m[1]!, row: Number(m[2]), col: Number(m[3]) }] : []))
        .sort((a, b) => a.row - b.row || a.col - b.col)[0];
      if (!first || !store.sheets.some((t) => t.id === first.sheet)) return;
      queueMicrotask(() => {
        if (first.sheet !== store.activeSheet) store.setActiveSheet(first.sheet);
        store.select(first.row, first.col);
        setMarked(true);
      });
    };
    store.cells.observe(look);
    return () => store.cells.unobserve(look);
  }, [store]);

  return (
    <div className="gs-sheets app-sheetfile">
      <div ref={box} className="app-grid">
        <Grid
          store={store}
          onTap={(again) => {
            // Within the tap, or the keyboard would not come. While one cell is edited, a tap goes on to the next.
            const on = document.activeElement === field.current && !!field.current;
            setMarked(true);
            if (store.readOnly || (!again && !on)) return;
            store.startEdit(undefined, true);
            field.current?.focus({ preventScroll: true });
          }}
        />
      </div>
      <Tabs store={store} />
      <CellBar store={store} field={field} shown={marked || editing} />
    </div>
  );
}

function Tabs({ store }: { store: SheetStore }) {
  const row = React.useRef<HTMLDivElement>(null);
  const tabs = store.sheets;
  const { activeSheet } = store;
  React.useEffect(() => {
    row.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeSheet]);
  if (tabs.length < 2) return null;
  return (
    <div ref={row} role="tablist" aria-label="Sheets" className="app-tabs">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={tab.id === activeSheet}
          style={tab.color ? { boxShadow: `inset 0 -3px 0 ${tab.color}` } : undefined}
          // A cell of another sheet can be tapped for the formula that is typed.
          onPointerDown={(e) => store.editing && e.preventDefault()}
          onMouseDown={(e) => store.editing && e.preventDefault()}
          onClick={() => store.setActiveSheet(tab.id)}
        >
          {tab.name}
        </button>
      ))}
    </div>
  );
}

function CellBar({ store, field, shown }: { store: SheetStore; field: React.RefObject<HTMLTextAreaElement | null>; shown: boolean }) {
  const [spell] = useSpellcheck();
  useTopic(store, "sel");
  useTopic(store, "edit");
  useTopic(store, "data");
  useRefCaret(store, field);
  const { editing } = store;
  const { row, col } = store.cell;
  const range = store.range;
  const several = !editing && !store.oneCell(range);
  const value = editing ? editing.text : store.getRaw(row, col);
  // Decided when it is opened, so that it never changes its height under someone's hands.
  const [long, setLong] = React.useState(false);
  const [was, setWas] = React.useState(editing);
  if (!!editing !== !!was) {
    setWas(editing);
    setLong(!!editing && (value.length > LONG || value.includes("\n")));
  }
  const at = editing ?? { row, col, sheetId: store.activeSheet };
  const rule = store.readOnly ? undefined : store.validationAt(at.row, at.col, at.sheetId);
  const choices = rule?.kind === "list" ? (rule.values ?? []) : [];
  const start = () => {
    store.startEdit(undefined, true);
    field.current?.focus({ preventScroll: true });
  };
  const finish = () => {
    store.commitEdit();
    field.current?.blur();
  };
  if (!shown) return null;
  return (
    <div className="app-cell" data-editing={editing ? true : undefined}>
      {choices.length > 0 && (
        <div role="group" aria-label="Choices" className="app-cell-choices">
          {choices.map((c) => (
            <button
              key={c}
              type="button"
              className="app-chip"
              aria-pressed={value === c}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                store.startEdit(undefined, true);
                store.setEditText(value === c ? "" : c);
                finish();
              }}
            >
              {c}
            </button>
          ))}
        </div>
      )}
      <div className="app-cell-row">
        <b>{several ? rangeToA1(range) : refToA1(at.row, at.col)}</b>
        <textarea
          ref={field}
          rows={1}
          aria-label={`Content of ${refToA1(at.row, at.col)}`}
          data-long={long || undefined}
          value={value}
          readOnly={store.readOnly}
          placeholder={store.readOnly ? "Empty" : "Tap to write"}
          spellCheck={spell && !value.startsWith("=")}
          autoComplete="off"
          enterKeyHint="next"
          className={cn(!editing && "truncate")}
          onFocus={(e) => {
            if (store.readOnly) return;
            store.startEdit(undefined, true);
            const { length } = e.currentTarget.value;
            e.currentTarget.setSelectionRange(length, length);
          }}
          onChange={(e) => {
            if (!store.editing) store.startEdit(undefined, true);
            store.setEditText(e.target.value);
            store.setCaret(e.target.selectionStart);
          }}
          onSelect={(e) => store.editing && store.setCaret(e.currentTarget.selectionStart)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") {
              store.cancelEdit();
              field.current?.blur();
            }
            if ((e.key !== "Enter" && e.key !== "Tab") || e.altKey) return;
            // On to the next cell, with the keyboard still there: a column is filled in one go.
            e.preventDefault();
            store.commitEdit();
            if (e.key === "Tab") store.move(0, e.shiftKey ? -1 : 1);
            else store.move(1, 0);
            start();
          }}
          onBlur={() => store.commitEdit()}
        />
        {editing && (
          <button type="button" className="app-btn" data-go onPointerDown={(e) => e.preventDefault()} onClick={finish}>
            Done
          </button>
        )}
      </div>
    </div>
  );
}
