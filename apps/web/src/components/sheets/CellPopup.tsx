"use client";
import * as React from "react";
import { ArrowDownAZ, ArrowUpAZ } from "lucide-react";
import { useToast } from "@gleamsuite/ui";
import type { SheetStore } from "@gleamsuite/core/sheets";

/** What a small button in a cell opens: the filter of a column, or the choices of a dropdown cell. */
export interface PopupTarget {
  kind: "filter" | "list";
  row: number;
  col: number;
  /** Where to put the popup, in window coordinates. */
  x: number;
  y: number;
}

const BLANK = "(Blanks)";

export function CellPopup({ store, target, onClose }: { store: SheetStore; target: PopupTarget; onClose: () => void }) {
  const box = React.useRef<HTMLDivElement>(null);
  const toast = useToast();
  const [, redraw] = React.useReducer((n: number) => n + 1, 0);

  React.useEffect(() => {
    const down = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        store.focusGrid();
      }
    };
    window.addEventListener("mousedown", down, true);
    window.addEventListener("keydown", key);
    box.current?.querySelector<HTMLElement>("button, input")?.focus();
    return () => {
      window.removeEventListener("mousedown", down, true);
      window.removeEventListener("keydown", key);
    };
  }, [onClose, store]);

  const style: React.CSSProperties = {
    left: Math.max(8, Math.min(target.x - 180, window.innerWidth - 248)),
    top: Math.min(target.y, window.innerHeight - 340),
  };
  const shell = "fixed z-50 w-60 rounded-lg border border-border bg-surface p-1.5 text-sm shadow-lg";
  const item = "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-surface-2";

  if (target.kind === "list") {
    const values = store.validationAt(target.row, target.col)?.values ?? [];
    const pick = (value: string) => {
      // Written exactly as listed, so a choice such as "12,50" still equals its list entry afterwards.
      store.setRaw(target.row, target.col, value, undefined, true);
      onClose();
      store.focusGrid();
    };
    return (
      <div ref={box} role="listbox" aria-label="Choose a value" className={shell} style={style}>
        <div className="max-h-64 overflow-auto">
          {values.map((value) => (
            <button key={value} type="button" role="option" aria-selected={store.getRaw(target.row, target.col) === value} className={item} onClick={() => pick(value)}>
              <span className="truncate">{value}</span>
            </button>
          ))}
        </div>
        <button type="button" className={`${item} mt-1 border-t border-border text-muted`} onClick={() => pick("")}>
          Clear
        </button>
      </div>
    );
  }

  const filter = store.filter;
  const rows = store.filterRows();
  if (!filter) return null;
  const values = store.filterValues(target.col);
  const hidden = store.filterHidden(target.col);
  const set = (next: Set<string>) => {
    store.setFilterHide(target.col, [...next]);
    redraw();
  };
  const sort = (ascending: boolean) => {
    const why = rows && store.mergeInWay(rows);
    if (why) toast(why);
    else if (rows) store.sortRange(rows, target.col, ascending);
    onClose();
    store.focusGrid();
  };

  return (
    <div ref={box} role="dialog" aria-label="Filter" className={shell} style={style}>
      {!store.readOnly && (
        <div className="mb-1 border-b border-border pb-1">
          <button type="button" className={item} onClick={() => sort(true)}>
            <ArrowDownAZ size={15} /> Sort A to Z
          </button>
          <button type="button" className={item} onClick={() => sort(false)}>
            <ArrowUpAZ size={15} /> Sort Z to A
          </button>
        </div>
      )}
      <div className="flex items-center justify-between px-2 py-1 text-xs text-muted">
        <span>Show rows with</span>
        <span className="flex gap-3">
          <button type="button" className="hover:text-text" onClick={() => set(new Set())}>
            All
          </button>
          <button type="button" className="hover:text-text" onClick={() => set(new Set(values))}>
            None
          </button>
        </span>
      </div>
      <div className="max-h-56 overflow-auto">
        {values.map((value) => (
          <label key={value} className={`${item} cursor-pointer`}>
            <input
              type="checkbox"
              checked={!hidden.has(value)}
              onChange={(e) => {
                const next = new Set(hidden);
                if (e.target.checked) next.delete(value);
                else next.add(value);
                set(next);
              }}
            />
            <span className={value ? "truncate" : "truncate text-muted"}>{value || BLANK}</span>
          </label>
        ))}
        {values.length === 0 && <p className="px-2 py-3 text-center text-xs text-muted">No rows under the header yet.</p>}
      </div>
    </div>
  );
}
