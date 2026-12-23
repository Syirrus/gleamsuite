"use client";
import * as React from "react";
import type * as Y from "yjs";
import {
  SHEETS_CELLS, SHEETS_CF, SHEETS_CHARTS, SHEETS_COLS, SHEETS_DV, SHEETS_MERGES, SHEETS_PICTURES, SHEETS_ROWS, SHEETS_SETTINGS, SHEETS_TABS, parseCellKey, type CellData, type SheetTab,
} from "@gleamsuite/core";
import { refToA1 } from "@gleamsuite/core/formula";
import { cn } from "@gleamsuite/ui";
import type { VersionViewProps } from "@/components/editor/VersionPreview";
import { FormulaBar } from "./FormulaBar";
import { Grid } from "./Grid";
import { SheetTabs } from "./SheetTabs";
import { SheetStore, useTopic } from "./store";
import "./sheets.css";

interface CellDifference {
  key: string;
  tab: string;
  tabName: string;
  row: number;
  col: number;
  was: string;
  now: string;
  kind: "value" | "look";
}

const LISTED = 300;

/** JSON with its fields in order, so the same settings written in another order count as the same. */
const plain = (value: unknown): string =>
  JSON.stringify(value, (_, v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)) ?? "";

function compareSheets(old: Y.Doc, now: Y.Doc): { cells: CellDifference[]; notes: string[] } {
  const tabsThen = old.getArray<SheetTab>(SHEETS_TABS).toArray();
  const tabsNow = now.getArray<SheetTab>(SHEETS_TABS).toArray();
  const cellsThen = old.getMap<CellData>(SHEETS_CELLS);
  const cellsNow = now.getMap<CellData>(SHEETS_CELLS);
  const notes: string[] = [];
  const order = new Map<string, number>();
  const names = new Map<string, string>();
  tabsThen.forEach((tab, i) => {
    const today = tabsNow.find((t) => t.id === tab.id);
    if (!today) {
      notes.push(`The tab "${tab.name}" is not in the file now. Restoring brings it back.`);
      return;
    }
    order.set(tab.id, i);
    names.set(tab.id, tab.name);
    if (today.name !== tab.name) notes.push(`The tab "${tab.name}" is now called "${today.name}".`);
    const { name: _a, id: _b, ...lookThen } = tab;
    const { name: _c, id: _d, ...lookNow } = today;
    if (plain(lookThen) !== plain(lookNow)) notes.push(`Frozen rows or columns, filter, hidden rows or columns, or the tab color differ on "${tab.name}".`);
  });
  for (const tab of tabsNow) if (!tabsThen.some((t) => t.id === tab.id)) notes.push(`The tab "${tab.name}" was added since. Restoring removes it.`);

  const cells: CellDifference[] = [];
  for (const key of new Set([...cellsThen.keys(), ...cellsNow.keys()])) {
    const pos = parseCellKey(key);
    if (!pos || !order.has(pos.sheetId)) continue;
    const a = cellsThen.get(key);
    const b = cellsNow.get(key);
    const value = (a?.v ?? "") !== (b?.v ?? "");
    if (!value && plain(a?.s ?? {}) === plain(b?.s ?? {})) continue;
    cells.push({ key, tab: pos.sheetId, tabName: names.get(pos.sheetId)!, row: pos.row, col: pos.col, was: a?.v ?? "", now: b?.v ?? "", kind: value ? "value" : "look" });
  }
  cells.sort((x, y) => order.get(x.tab)! - order.get(y.tab)! || x.row - y.row || x.col - y.col);

  const differs = (name: string) => plain(old.getArray(name).toArray()) !== plain(now.getArray(name).toArray());
  const other = [
    differs(SHEETS_CHARTS) && "charts",
    differs(SHEETS_PICTURES) && "pictures",
    differs(SHEETS_CF) && "highlight rules",
    differs(SHEETS_MERGES) && "merged cells",
    differs(SHEETS_DV) && "dropdowns and input limits",
    plain(old.getMap(SHEETS_COLS).toJSON()) !== plain(now.getMap(SHEETS_COLS).toJSON()) && "column widths",
    plain(old.getMap(SHEETS_ROWS).toJSON()) !== plain(now.getMap(SHEETS_ROWS).toJSON()) && "row heights",
    plain(old.getMap(SHEETS_SETTINGS).toJSON()) !== plain(now.getMap(SHEETS_SETTINGS).toJSON()) && "default formats or page setup",
  ].filter((x): x is string => !!x);
  if (other.length) notes.push(`Also different: ${other.join(", ")}.`);
  return { cells, notes };
}

/** An earlier version of a spreadsheet, with the cells that differ from the spreadsheet now outlined and listed. */
export default function SheetVersionView({ collab, now, marks, onChanges }: VersionViewProps) {
  const [store, setStore] = React.useState<SheetStore | null>(null);
  const diff = React.useMemo(() => compareSheets(collab.doc, now), [collab, now]);
  const at = React.useRef(-1);

  React.useEffect(() => {
    const next = new SheetStore(collab);
    // Open where there is something to see.
    if (diff.cells[0]) next.setActiveSheet(diff.cells[0].tab);
    setStore(next);
    return () => {
      next.destroy();
      setStore(null);
    };
  }, [collab, diff]);

  React.useEffect(() => {
    store?.setMarked(marks ? new Map(diff.cells.map((c) => [c.key, c.kind])) : null);
  }, [store, diff, marks]);

  const show = React.useCallback(
    (index: number) => {
      const cell = diff.cells[index];
      if (!store || !cell) return;
      at.current = index;
      store.setActiveSheet(cell.tab);
      store.select(cell.row, cell.col);
    },
    [store, diff],
  );

  React.useEffect(() => {
    onChanges({
      count: diff.cells.length + diff.notes.length,
      notes: diff.notes,
      next: diff.cells.length ? () => show((at.current + 1) % diff.cells.length) : undefined,
    });
  }, [diff, show, onChanges]);

  if (!store) return null;
  return (
    <div className="flex h-full min-h-0 max-md:flex-col">
      <div className="gs-sheets flex min-h-0 min-w-0 flex-1 flex-col">
        <FormulaBar store={store} />
        <div className="min-h-0 flex-1">
          <Grid store={store} />
        </div>
        <SheetTabs store={store} />
      </div>
      {marks && diff.cells.length > 0 && <Differences store={store} cells={diff.cells} onShow={show} />}
    </div>
  );
}

function Differences({ store, cells, onShow }: { store: SheetStore; cells: CellDifference[]; onShow: (index: number) => void }) {
  useTopic(store, "sel");
  const active = store.anchor;
  const several = new Set(cells.map((c) => c.tab)).size > 1;
  return (
    <aside aria-label="Cells that differ" className="w-72 shrink-0 overflow-y-auto border-l border-border text-sm max-md:max-h-40 max-md:w-full max-md:border-l-0 max-md:border-t">
      <ul>
        {cells.slice(0, LISTED).map((c, i) => {
          const on = c.tab === store.activeSheet && c.row === active.row && c.col === active.col;
          return (
            <li key={c.key}>
              {several && c.tab !== cells[i - 1]?.tab && <p className="bg-surface-2 px-3 py-1 text-xs font-medium text-muted">{c.tabName}</p>}
              <button
                type="button"
                aria-current={on || undefined}
                onClick={() => onShow(i)}
                className={cn("block w-full border-b border-border px-3 py-1.5 text-left hover:bg-surface-2", on && "bg-surface-2")}
              >
                <span className="font-medium">{refToA1(c.row, c.col)}</span>
                {c.kind === "look" ? (
                  <span className="block text-xs text-muted">Same content, different formatting</span>
                ) : (
                  <span className="block break-words text-xs">
                    <span className="line-clamp-2">{c.was || "(empty)"}</span>
                    <span className="line-clamp-2 text-muted">Now: {c.now || "(empty)"}</span>
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {cells.length > LISTED && <p className="px-3 py-2 text-xs text-muted">and {cells.length - LISTED} more, outlined in the sheet</p>}
    </aside>
  );
}
