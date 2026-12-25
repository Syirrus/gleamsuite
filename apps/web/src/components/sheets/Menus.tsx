"use client";
import * as React from "react";
import type { CellRange, MergeWay } from "@gleamsuite/core";
import { Columns3, Globe, Paintbrush, Rows3, TableCellsMerge, TableCellsSplit, UnfoldVertical } from "lucide-react";
import { spellLabel, useSpellcheck } from "@/lib/spellcheck";
import { colToName as colName, rangeToA1 } from "@gleamsuite/core/formula";
import { Button, Dialog, Field, Input, Menu, useToast, type MenuItem } from "@gleamsuite/ui";
import { MAX_FROZEN, type SheetStore } from "@gleamsuite/core/sheets";
import { useTopic } from "./store";
import { VALIGNS, mergeSelection } from "./Toolbar";
import { ValidationDialog } from "./ValidationDialog";

const ZOOMS = [50, 75, 100, 125, 150, 200];
const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = (key: string) => (mac ? `⌘${key}` : `Ctrl+${key}`);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const trigger = (label: string) => (
  <Button variant="ghost" size="sm">
    {label}
  </Button>
);

/** Edit and View menus, shown between File and Insert. */
export function EditViewMenus({ store }: { store: SheetStore }) {
  useTopic(store, "sel");
  useTopic(store, "layout");
  const toast = useToast();
  const ro = store.readOnly;
  const [row, rows] = store.selectedLines("row");
  const [col, cols] = store.selectedLines("col");

  // Copy and cut go through the grid's own clipboard handlers, so styles and formulas travel too.
  const clipboard = (command: "copy" | "cut") => {
    store.focusGrid();
    document.execCommand(command);
  };
  const paste = async (valuesOnly = false) => {
    try {
      const text = await navigator.clipboard.readText();
      const data = new DataTransfer();
      data.setData("text/plain", text);
      store.pasteFrom(data, valuesOnly);
    } catch {
      toast(`The browser blocked clipboard access. Use ${mod("V")} to paste.`, "error");
    }
    store.focusGrid();
  };
  const restructure = (axis: "row" | "col", index: number, count: number) => {
    store.restructure(axis, index, count);
    store.focusGrid();
  };

  // Hide and show rows and columns, as Google Sheets does from the row numbers and column letters.
  const range = store.range;
  const lines = (axis: "row" | "col", first: number, count: number) =>
    axis === "row"
      ? count === 1 ? `row ${first + 1}` : `rows ${first + 1}-${first + count}`
      : count === 1 ? `column ${colName(first)}` : `columns ${colName(first)}-${colName(first + count - 1)}`;
  const handRows = store.handHiddenRows;
  const handCols = [...store.hiddenCols];
  const rowsInside = handRows.some((r) => r >= range.r1 && r <= range.r2);
  const colsInside = handCols.some((c) => c >= range.c1 && c <= range.c2);
  const hideItems: MenuItem[] = [
    { label: `Hide ${lines("row", row, rows)}`, separator: true, disabled: ro, onSelect: () => store.setHidden("row", row, rows, true) },
    { label: `Hide ${lines("col", col, cols)}`, disabled: ro, onSelect: () => store.setHidden("col", col, cols, true) },
    ...(rowsInside || colsInside
      ? [{
          label: "Unhide in the selection",
          disabled: ro,
          onSelect: () => {
            if (rowsInside) store.setHidden("row", range.r1, range.r2 - range.r1 + 1, false);
            if (colsInside) store.setHidden("col", range.c1, range.c2 - range.c1 + 1, false);
          },
        }]
      : []),
    ...(handRows.length || handCols.length
      ? [{
          label: "Unhide all rows and columns",
          disabled: ro,
          onSelect: () => {
            if (handRows.length) store.setHidden("row", 0, handRows[handRows.length - 1]! + 1, false);
            if (handCols.length) store.setHidden("col", 0, Math.max(...handCols) + 1, false);
          },
        }]
      : []),
  ];

  const edit: MenuItem[] = [
    { label: "Undo", shortcut: mod("Z"), disabled: ro, onSelect: () => store.undo() },
    { label: "Redo", shortcut: mod("Y"), disabled: ro, onSelect: () => store.redo() },
    { label: "Cut", shortcut: mod("X"), separator: true, disabled: ro, onSelect: () => clipboard("cut") },
    { label: "Copy", shortcut: mod("C"), onSelect: () => clipboard("copy") },
    { label: "Paste", shortcut: mod("V"), disabled: ro, onSelect: () => void paste() },
    { label: "Paste values only", shortcut: mod("Shift+V"), disabled: ro, onSelect: () => void paste(true) },
    {
      label: "Select all",
      shortcut: mod("A"),
      separator: true,
      onSelect: () => {
        store.selectRange({ r1: 0, c1: 0, r2: store.rowCount - 1, c2: store.colCount - 1 });
        store.focusGrid();
      },
    },
    { label: "Delete values", shortcut: "Del", disabled: ro, onSelect: () => store.clearRange() },
    { label: `Insert ${plural(rows, "row")} above`, separator: true, disabled: ro, onSelect: () => restructure("row", row, rows) },
    { label: `Insert ${plural(rows, "row")} below`, disabled: ro, onSelect: () => restructure("row", row + rows, rows) },
    { label: `Insert ${plural(cols, "column")} left`, disabled: ro, onSelect: () => restructure("col", col, cols) },
    { label: `Insert ${plural(cols, "column")} right`, disabled: ro, onSelect: () => restructure("col", col + cols, cols) },
    {
      label: rows === 1 ? `Delete row ${row + 1}` : `Delete rows ${row + 1}-${row + rows}`,
      separator: true,
      danger: true,
      disabled: ro,
      onSelect: () => restructure("row", row, -rows),
    },
    {
      label: cols === 1 ? "Delete column" : `Delete ${cols} columns`,
      danger: true,
      disabled: ro,
      onSelect: () => restructure("col", col, -cols),
    },
    ...hideItems,
    { label: "Find", separator: true, onSelect: () => store.setFindOpen(true) },
    { label: "Find and replace", shortcut: mod("H"), disabled: ro, onSelect: () => store.setReplaceOpen(true) },
  ];

  const freeze = (axis: "row" | "col", n: number) => {
    store.setFrozen(axis === "row" ? { rows: n } : { cols: n });
    const fits = store.canPin(axis, axis === "row" ? store.lines.top(n) : store.leftOf(n));
    if (n && !fits) toast(`This window is too small to keep ${axis === "row" ? "those rows" : "those columns"} in place. They stay in place where there is more room.`);
    store.focusGrid();
  };
  const zoom = Math.round(store.zoom * 100);
  const view: MenuItem[] = [
    { label: "Formula bar", checked: store.view.formulaBar, onSelect: () => store.setView({ formulaBar: !store.view.formulaBar }) },
    { label: "Gridlines", checked: store.view.gridlines, onSelect: () => store.setView({ gridlines: !store.view.gridlines }) },
    { label: "Show formulas", checked: store.view.formulas, onSelect: () => store.setView({ formulas: !store.view.formulas }) },
    { label: "No frozen rows", separator: true, checked: store.frozen === 0, disabled: ro, onSelect: () => freeze("row", 0) },
    { label: "Freeze 1 row", checked: store.frozen === 1, disabled: ro, onSelect: () => freeze("row", 1) },
    ...(row > 0 && row < MAX_FROZEN
      ? [{ label: `Freeze up to row ${row + 1}`, checked: store.frozen === row + 1, disabled: ro, onSelect: () => freeze("row", row + 1) }]
      : []),
    { label: "No frozen columns", separator: true, checked: store.frozenCols === 0, disabled: ro, onSelect: () => freeze("col", 0) },
    { label: "Freeze 1 column", checked: store.frozenCols === 1, disabled: ro, onSelect: () => freeze("col", 1) },
    ...(col > 0 && col < MAX_FROZEN
      ? [{ label: `Freeze up to column ${colName(col)}`, checked: store.frozenCols === col + 1, disabled: ro, onSelect: () => freeze("col", col + 1) }]
      : []),
    ...ZOOMS.map((z, i) => ({
      label: `Zoom ${z}%`,
      checked: zoom === z,
      separator: i === 0,
      onSelect: () => {
        store.setZoom(z / 100);
        store.focusGrid();
      },
    })),
    {
      label: "Full screen",
      separator: true,
      onSelect: () => {
        if (document.fullscreenElement) void document.exitFullscreen();
        else document.documentElement.requestFullscreen().catch(() => toast("Full screen is not available here", "error"));
      },
    },
  ];

  return (
    <>
      <Menu trigger={trigger("Edit")} items={edit} />
      <Menu trigger={trigger("View")} items={view} />
      {store.replaceOpen && (
        <ReplaceDialog
          store={store}
          onClose={() => {
            store.setReplaceOpen(false);
            store.focusGrid();
          }}
        />
      )}
    </>
  );
}

/** The Format menu. What it opens is shown by the editor. */
export function FormatMenu({ store, onDialog }: { store: SheetStore; onDialog: (dialog: "height" | "cf" | "formats") => void }) {
  useTopic(store, "sel");
  useTopic(store, "data");
  const toast = useToast();
  const ro = store.readOnly;
  const style = store.activeStyle;
  const merge = (label: string, how: MergeWay, rest: Partial<MenuItem> = {}): MenuItem => ({
    label,
    disabled: ro,
    onSelect: () => {
      mergeSelection(store, how, toast);
      store.focusGrid();
    },
    ...rest,
  });
  const apply = (patch: Parameters<SheetStore["applyStyle"]>[0]) => {
    store.applyStyle(patch);
    store.focusGrid();
  };
  const items: MenuItem[] = [
    { label: "Wrap text", checked: !!style.wrap, disabled: ro, onSelect: () => apply({ wrap: !style.wrap }) },
    ...VALIGNS.map((v) => ({
      label: v.label,
      checked: (style.valign ?? "bottom") === v.id,
      disabled: ro,
      onSelect: () => apply({ valign: v.id === "bottom" ? undefined : v.id }),
    })),
    { label: "Row height", icon: <UnfoldVertical size={15} />, disabled: ro, onSelect: () => onDialog("height") },
    merge("Merge cells", "all", { separator: true, icon: <TableCellsMerge size={15} /> }),
    merge("Merge each row", "rows", { icon: <Rows3 size={15} /> }),
    merge("Merge each column", "columns", { icon: <Columns3 size={15} /> }),
    {
      label: "Unmerge cells",
      icon: <TableCellsSplit size={15} />,
      disabled: ro || !store.mergesOf().touching(store.range).length,
      onSelect: () => {
        store.unmerge();
        store.focusGrid();
      },
    },
    { label: "Conditional formatting", icon: <Paintbrush size={15} />, separator: true, onSelect: () => onDialog("cf") },
    { label: "Numbers, currency and dates", icon: <Globe size={15} />, disabled: ro, onSelect: () => onDialog("formats") },
  ];
  return <Menu trigger={trigger("Format")} items={items} />;
}

const SHORTCUTS: [string, string][] = [
  ["Edit the active cell", "F2 or Enter after typing"],
  ["Start a new line in a cell", mac ? "⌥ + Enter" : "Alt + Enter"],
  ["Move between cells", "Arrow keys, Tab, Enter"],
  ["Jump to the edge of data", `${mac ? "⌘" : "Ctrl"} + arrow`],
  ["Extend the selection", "Shift + arrow"],
  ["Select all", mod("A")],
  ["Undo / redo", `${mod("Z")} / ${mod("Y")}`],
  ["Bold / italic / underline", `${mod("B")} / ${mod("I")} / ${mod("U")}`],
  ["Outline the selected cells", mod("Shift+7")],
  ["Copy / cut / paste", `${mod("C")} / ${mod("X")} / ${mod("V")}`],
  ["Clear cells", "Delete or Backspace"],
  ["Pick cells for a formula", "Type =, then click or drag cells"],
];

/** Find and replace across the tab or the selected cells, as Google Sheets' Edit > Find and replace. */
function ReplaceDialog({ store, onClose }: { store: SheetStore; onClose: () => void }) {
  const toast = useToast();
  const [find, setFind] = React.useState("");
  const [replace, setReplace] = React.useState("");
  const [matchCase, setMatchCase] = React.useState(false);
  const [formulas, setFormulas] = React.useState(false);
  const sel = store.range;
  const many = !store.oneCell(sel);
  const [inSelection, setInSelection] = React.useState(many);
  const all = () => {
    const n = store.replaceAll(find, replace, { matchCase, formulas, range: inSelection && many ? sel : undefined });
    toast(n ? `Replaced in ${plural(n, "cell")}` : "No matching cells");
  };
  const check = (label: string, on: boolean, set: (v: boolean) => void) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /> {label}
    </label>
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title="Find and replace"
      width="max-w-md"
      footer={
        <>
          <Button onClick={() => (store.find(find) ? undefined : toast("No matching cells"))} disabled={!find}>
            Find next
          </Button>
          <Button variant="primary" onClick={all} disabled={!find}>
            Replace all
          </Button>
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (find) all();
        }}
      >
        <Field label="Find">
          <Input autoFocus value={find} onChange={(e) => setFind(e.target.value)} />
        </Field>
        <Field label="Replace with">
          <Input value={replace} onChange={(e) => setReplace(e.target.value)} />
        </Field>
        {check("Match case", matchCase, setMatchCase)}
        {check("Also search within formulas", formulas, setFormulas)}
        {many && check(`Only in the selected cells (${rangeToA1(sel)})`, inSelection, setInSelection)}
      </form>
    </Dialog>
  );
}

/** Data and Tools menus, shown after Format. */
export function DataToolsMenus({ store }: { store: SheetStore }) {
  const [spell, toggleSpell] = useSpellcheck();
  useTopic(store, "sel");
  useTopic(store, "data");
  useTopic(store, "layout");
  const [validating, setValidating] = React.useState(false);
  const toast = useToast();
  const [dialog, setDialog] = React.useState<"stats" | "keys" | null>(null);
  const ro = store.readOnly;
  const col = store.anchor.col;

  const withTarget = (fn: (range: NonNullable<ReturnType<SheetStore["dataTarget"]>>) => void) => {
    const range = store.dataTarget();
    if (!range) toast("There is no data to work on");
    else fn(range);
    store.focusGrid();
  };
  const sortRows = (range: CellRange, by: number, ascending: boolean) => {
    const why = store.mergeInWay(range);
    if (why) toast(why);
    else store.sortRange(range, by, ascending);
  };
  const sortSheet = (ascending: boolean) => {
    const used = store.usedRange();
    // Rows kept in place at the top, and a filter's header row, are headings: they stay where they are.
    const first = Math.max(store.frozen, (store.filter?.range.r1 ?? -1) + 1);
    if (!used || used.r2 < first) toast("There is nothing to sort");
    else sortRows({ ...used, r1: Math.max(used.r1, first) }, col, ascending);
    store.focusGrid();
  };
  const sortRange = (ascending: boolean) =>
    withTarget((range) => sortRows(range, Math.min(Math.max(col, range.c1), range.c2), ascending));

  const data: MenuItem[] = [
    { label: "Sort sheet A to Z", disabled: ro, onSelect: () => sortSheet(true) },
    { label: "Sort sheet Z to A", disabled: ro, onSelect: () => sortSheet(false) },
    { label: "Sort range A to Z", separator: true, disabled: ro, onSelect: () => sortRange(true) },
    { label: "Sort range Z to A", disabled: ro, onSelect: () => sortRange(false) },
    {
      label: store.filter ? "Remove filter" : "Create a filter",
      separator: true,
      disabled: ro,
      onSelect: () => {
        if (store.filter) store.setFilter(null);
        else
          withTarget((range) => {
            store.setFilter(range);
            toast(`Filter on ${rangeToA1(range)}: use the buttons in row ${range.r1 + 1} to choose what to show`);
          });
        store.focusGrid();
      },
    },
    { label: "Data validation", disabled: ro, onSelect: () => setValidating(true) },
    {
      label: "Remove duplicates",
      separator: true,
      disabled: ro,
      onSelect: () =>
        withTarget((range) => {
          const why = store.mergeInWay(range, "compared and removed");
          if (why) return void toast(why);
          const n = store.removeDuplicates(range);
          toast(n ? `Removed ${plural(n, "duplicate row")} from ${rangeToA1(range)}` : "No duplicate rows found");
        }),
    },
    {
      label: "Trim whitespace",
      disabled: ro,
      onSelect: () =>
        withTarget((range) => {
          const n = store.trimWhitespace(range);
          toast(n ? `Trimmed ${plural(n, "cell")}` : "Nothing to trim");
        }),
    },
    {
      label: "Split text to columns",
      disabled: ro,
      onSelect: () => {
        const n = store.splitToColumns(store.dataSelection());
        toast(n ? `Split ${plural(n, "row")}` : "Select cells whose text contains a separator such as a comma");
        store.focusGrid();
      },
    },
  ];
  const tools: MenuItem[] = [
    { label: "Selection statistics", onSelect: () => setDialog("stats") },
    { label: spellLabel(spell), onSelect: toggleSpell },
    { label: "Keyboard shortcuts", separator: true, onSelect: () => setDialog("keys") },
  ];

  const stats = dialog === "stats" ? store.stats() : null;
  const num = (n: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 }).format(n);
  const statRows: [string, string][] = stats
    ? [
        ["Filled cells", String(stats.cells)],
        ["Numbers", String(stats.numbers)],
        ["Sum", stats.numbers ? num(stats.sum) : "-"],
        ["Average", stats.numbers ? num(stats.sum / stats.numbers) : "-"],
        ["Minimum", stats.numbers ? num(stats.min) : "-"],
        ["Maximum", stats.numbers ? num(stats.max) : "-"],
      ]
    : [];

  return (
    <>
      <Menu trigger={trigger("Data")} items={data} />
      <Menu trigger={trigger("Tools")} items={tools} />
      {validating && (
        <ValidationDialog
          store={store}
          onClose={() => {
            setValidating(false);
            store.focusGrid();
          }}
        />
      )}
      <Dialog
        open={dialog !== null}
        onClose={() => {
          setDialog(null);
          store.focusGrid();
        }}
        title={dialog === "stats" ? `Statistics for ${rangeToA1(store.dataSelection())}` : "Keyboard shortcuts"}
        width="max-w-md"
      >
        <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 text-sm">
          {(dialog === "stats" ? statRows : SHORTCUTS).map(([name, value]) => (
            <React.Fragment key={name}>
              <dt className="text-muted">{name}</dt>
              <dd className="text-right tabular-nums text-text">{value}</dd>
            </React.Fragment>
          ))}
        </dl>
      </Dialog>
    </>
  );
}
