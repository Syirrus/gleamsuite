"use client";
import * as React from "react";
import { useSpellcheck } from "@/lib/spellcheck";
import { cellKey, type CellRange } from "@gleamsuite/core";
import { colToName } from "@gleamsuite/core/formula";
import { inkOn, matchesRule, type Display } from "./format";
import { DEFAULT_COL_W, HEAD_H, HEAD_W, MIN_COL_W, ROW_H, formulaRefs, normalizeRange, useTopic, type Pos, type SheetStore } from "./store";
import { ChevronDown, ListFilter } from "lucide-react";
import { ChartLayer } from "./Charts";
import { PictureLayer } from "./Pictures";
import { CellPopup, type PopupTarget } from "./CellPopup";

interface View {
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

interface Metrics {
  /** Left edge of every column, plus the right edge of the last one. */
  offsets: number[];
  totalW: number;
  totalH: number;
  rowCount: number;
  colCount: number;
  /** Rows hidden by the filter, in order. They take no room. */
  hidden: number[];
  /** Rows kept in place at the top. */
  frozen: number;
}

/** How many hidden rows lie above a row. */
function hiddenAbove(hidden: number[], row: number): number {
  let lo = 0;
  let hi = hidden.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (hidden[mid]! < row) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Distance of a row's top edge from the top of the cells. */
const rowTop = (m: Pick<Metrics, "hidden">, row: number) => (row - hiddenAbove(m.hidden, row)) * ROW_H;

/** The row drawn at a distance from the top of the cells. */
function rowAtY(m: Pick<Metrics, "hidden" | "rowCount">, y: number): number {
  const k = Math.max(0, Math.floor(y / ROW_H));
  // The kth visible row: k plus the hidden rows that come before it.
  let lo = 0;
  let hi = m.hidden.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (m.hidden[mid]! - mid <= k) lo = mid + 1;
    else hi = mid;
  }
  return Math.min(m.rowCount - 1, k + lo);
}

function colAt(offsets: number[], x: number): number {
  let lo = 0;
  let hi = offsets.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid]! <= x) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

const isField = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT");

/** Keys shared by the in-cell editor and the formula bar. */
// Colours for the references of the formula being edited, in order of appearance.
const REF_COLORS = ["#e8710a", "#9334e6", "#1a73e8", "#188038", "#d93025", "#12a4af"];

export function handleEditorKey(store: SheetStore, e: React.KeyboardEvent): void {
  if (e.nativeEvent.isComposing) return;
  if (e.key === "Enter") {
    e.preventDefault();
    store.commitEdit();
    store.move(e.shiftKey ? -1 : 1, 0);
    store.focusGrid();
  } else if (e.key === "Tab") {
    e.preventDefault();
    store.commitEdit();
    store.move(0, e.shiftKey ? -1 : 1);
    store.focusGrid();
  } else if (e.key === "Escape") {
    e.preventDefault();
    store.cancelEdit();
    store.focusGrid();
  }
}

export function Grid({ store }: { store: SheetStore }) {
  const layoutV = useTopic(store, "layout");
  const selV = useTopic(store, "sel");
  useTopic(store, "data");
  const scroller = React.useRef<HTMLDivElement>(null);
  const layer = React.useRef<HTMLDivElement>(null);
  const frozenPane = React.useRef<HTMLDivElement>(null);
  const [popup, setPopup] = React.useState<PopupTarget | null>(null);
  const openPopup = React.useCallback((target: PopupTarget) => setPopup(target), []);
  const hidden = store.hiddenRows;
  const frozen = store.frozen;
  const [view, setView] = React.useState<View>({ r0: 0, r1: 50, c0: 0, c1: 20 });
  const [resizing, setResizing] = React.useState<{ col: number; width: number } | null>(null);
  const [fillPreview, setFillPreview] = React.useState<CellRange | null>(null);

  const rowCount = store.rowCount;
  const colCount = store.colCount;
  const hiddenCols = store.hiddenCols;
  const metrics = React.useMemo<Metrics>(() => {
    const widths = store.widths;
    const offsets = new Array<number>(colCount + 1);
    let x = 0;
    for (let c = 0; c < colCount; c++) {
      offsets[c] = x;
      // A hidden column takes no room.
      if (hiddenCols.has(c)) continue;
      x += resizing?.col === c ? resizing.width : (widths.get(c) ?? DEFAULT_COL_W);
    }
    offsets[colCount] = x;
    return { offsets, totalW: x, totalH: (rowCount - hidden.length) * ROW_H, rowCount, colCount, hidden, frozen };
    // layoutV invalidates the widths read from the store.
  }, [store, layoutV, rowCount, colCount, resizing, hidden, hiddenCols, frozen]);
  const metricsRef = React.useRef(metrics);
  metricsRef.current = metrics;

  const updateView = React.useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const m = metricsRef.current;
    const top = el.scrollTop;
    const left = el.scrollLeft;
    const h = Math.max(0, el.clientHeight - HEAD_H);
    const w = Math.max(0, el.clientWidth - HEAD_W);
    store.scroll = { left, top };
    store.pageRows = Math.max(1, Math.floor(h / ROW_H) - 1);
    const next: View = {
      r0: Math.max(0, rowAtY(m, top) - 4),
      r1: Math.min(m.rowCount - 1, rowAtY(m, top + h) + 5),
      c0: Math.max(0, colAt(m.offsets, left) - 1),
      c1: Math.min(m.colCount - 1, colAt(m.offsets, left + w) + 1),
    };
    setView((v) => (v.r0 === next.r0 && v.r1 === next.r1 && v.c0 === next.c0 && v.c1 === next.c1 ? v : next));
    // Infinite scroll: add rows and columns when the viewport reaches the end.
    if (h > 0 && top + h >= m.totalH - ROW_H * 2) store.growRows();
    if (w > 0 && left + w >= m.totalW - 40) store.growCols();
  }, [store]);

  React.useLayoutEffect(updateView, [metrics, updateView]);

  React.useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(updateView);
    observer.observe(el);
    store.focusGrid = () => el.focus({ preventScroll: true });
    el.focus({ preventScroll: true });
    return () => {
      observer.disconnect();
      store.focusGrid = () => {};
    };
  }, [store, updateView]);

  React.useLayoutEffect(() => {
    const pos = store.reveal;
    const el = scroller.current;
    if (!pos || !el) return;
    const { offsets } = metrics;
    if (pos.col >= metrics.colCount) return;
    store.reveal = null;
    const left = offsets[pos.col]!;
    const right = offsets[pos.col + 1]!;
    const top = rowTop(metrics, pos.row);
    const viewW = el.clientWidth - HEAD_W;
    const viewH = el.clientHeight - HEAD_H;
    if (left < el.scrollLeft) el.scrollLeft = left;
    else if (right > el.scrollLeft + viewW) el.scrollLeft = Math.min(left, right - viewW + 1);
    // Frozen rows are always in view; the others must clear them.
    const pinned = rowTop(metrics, metrics.frozen);
    if (pos.row < metrics.frozen) return;
    if (top - pinned < el.scrollTop) el.scrollTop = top - pinned;
    else if (top + ROW_H > el.scrollTop + viewH) el.scrollTop = top + ROW_H - viewH + 1;
  }, [store, selV, metrics]);

  const cellFromPoint = React.useCallback((clientX: number, clientY: number): Pos => {
    const rect = layer.current!.getBoundingClientRect();
    const m = metricsRef.current;
    const z = store.zoom;
    const col = colAt(m.offsets, (clientX - rect.left) / z);
    // Over the frozen rows the pointer is on them, wherever the sheet is scrolled to.
    const pane = frozenPane.current?.getBoundingClientRect();
    if (pane && m.frozen > 0 && clientY < pane.bottom) {
      return { row: Math.min(m.frozen - 1, rowAtY(m, (clientY - pane.top) / z)), col };
    }
    return { row: rowAtY(m, (clientY - rect.top) / z), col };
  }, [store]);

  const drag = React.useCallback(
    (onMove: (pos: Pos, e: MouseEvent) => void, onEnd?: () => void) => {
      const move = (e: MouseEvent) => {
        const el = scroller.current;
        if (el) {
          const rect = el.getBoundingClientRect();
          if (e.clientY > rect.bottom - 8) el.scrollTop += ROW_H;
          else if (e.clientY < rect.top + HEAD_H) el.scrollTop -= ROW_H;
          if (e.clientX > rect.right - 8) el.scrollLeft += 40;
          else if (e.clientX < rect.left + HEAD_W) el.scrollLeft -= 40;
        }
        onMove(cellFromPoint(e.clientX, e.clientY), e);
      };
      const up = () => {
        window.removeEventListener("mousemove", move);
        window.removeEventListener("mouseup", up);
        onEnd?.();
      };
      window.addEventListener("mousemove", move);
      window.addEventListener("mouseup", up);
    },
    [cellFromPoint],
  );

  const grab = () => scroller.current?.focus({ preventScroll: true });

  const onCellsMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("[data-nogrid]")) return;
    e.preventDefault();
    const pos = cellFromPoint(e.clientX, e.clientY);
    // While a formula is being typed, clicking or dragging over cells inserts their reference.
    if (store.canPointRef()) {
      store.pointRef(normalizeRange(pos, pos));
      drag((p) => store.pointRef(normalizeRange(pos, p)));
      return;
    }
    store.commitEdit();
    grab();
    store.select(pos.row, pos.col, e.shiftKey);
    drag(
      (p) => {
        if (p.row !== store.focus.row || p.col !== store.focus.col) store.select(p.row, p.col, true, false);
      },
      () => store.finishPaint(),
    );
  };

  const onCellsDoubleClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("[data-nogrid]")) return;
    store.startEdit();
  };

  const startFill = React.useCallback(() => {
    const src = store.range;
    let target: CellRange | null = null;
    drag(
      (p) => {
        const down = p.row - src.r2;
        const right = p.col - src.c2;
        if (down > 0 && down >= right) target = { ...src, r2: p.row };
        else if (right > 0) target = { ...src, c2: p.col };
        else target = null;
        setFillPreview(target);
      },
      () => {
        setFillPreview(null);
        if (target) store.fill(target);
      },
    );
  }, [store, drag]);

  const selectColumns = (e: React.MouseEvent, col: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    store.commitEdit();
    grab();
    const last = metricsRef.current.rowCount - 1;
    const start = e.shiftKey ? store.anchor.col : col;
    const apply = (to: number) =>
      store.selectRange({ r1: 0, r2: last, c1: Math.min(start, to), c2: Math.max(start, to) }, { row: 0, col: start });
    apply(col);
    drag((p) => apply(p.col));
  };

  const selectRows = (e: React.MouseEvent, row: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    store.commitEdit();
    grab();
    const last = metricsRef.current.colCount - 1;
    const start = e.shiftKey ? store.anchor.row : row;
    const apply = (to: number) =>
      store.selectRange({ c1: 0, c2: last, r1: Math.min(start, to), r2: Math.max(start, to) }, { row: start, col: 0 });
    apply(row);
    drag((p) => apply(p.row));
  };

  const selectAll = () => {
    store.commitEdit();
    grab();
    store.selectRange({ r1: 0, c1: 0, r2: metricsRef.current.rowCount - 1, c2: metricsRef.current.colCount - 1 });
  };

  const startResize = (e: React.MouseEvent, col: number) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = metricsRef.current.offsets[col + 1]! - metricsRef.current.offsets[col]!;
    let width = startW;
    const move = (ev: MouseEvent) => {
      width = Math.max(MIN_COL_W, startW + (ev.clientX - startX) / store.zoom);
      setResizing({ col, width });
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      if (width !== startW) store.setColWidth(col, width);
      setResizing(null);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const pasteValues = React.useRef(false);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget || store.editing) return;
    const mod = e.metaKey || e.ctrlKey;
    const shift = e.shiftKey;
    const arrow = (dRow: number, dCol: number) => (mod ? store.jump(dRow, dCol, shift) : store.move(dRow, dCol, shift));
    let handled = true;
    switch (e.key) {
      case "ArrowUp": arrow(-1, 0); break;
      case "ArrowDown": arrow(1, 0); break;
      case "ArrowLeft": arrow(0, -1); break;
      case "ArrowRight": arrow(0, 1); break;
      case "Tab": store.move(0, shift ? -1 : 1); break;
      case "Enter": store.move(shift ? -1 : 1, 0); break;
      case "Home":
        if (mod) store.select(0, 0, shift);
        else store.select((shift ? store.focus : store.anchor).row, 0, shift);
        break;
      case "End": {
        const extent = store.extent();
        if (mod) store.select(extent.row, extent.col, shift);
        else {
          const row = (shift ? store.focus : store.anchor).row;
          let col = extent.col;
          while (col > 0 && !store.getRaw(row, col)) col--;
          store.select(row, col, shift);
        }
        break;
      }
      case "PageDown": store.move(store.pageRows, 0, shift); break;
      case "PageUp": store.move(-store.pageRows, 0, shift); break;
      case "F2": store.startEdit(); break;
      case "Delete":
      case "Backspace": store.clearRange(); break;
      case "Escape": store.select(store.anchor.row, store.anchor.col); break;
      default: {
        const key = e.key.toLowerCase();
        if (mod && key === "z") {
          if (shift) store.redo();
          else store.undo();
        } else if (mod && key === "y") store.redo();
        else if (mod && key === "b") store.toggleStyle("bold");
        else if (mod && key === "i") store.toggleStyle("italic");
        else if (mod && key === "u") store.toggleStyle("underline");
        else if (mod && key === "a") selectAll();
        else if (mod && !shift && key === ";") store.insertToday();
        else if (mod && key === "h") store.setReplaceOpen(true);
        else if (mod && shift && key === "v") {
          // The paste that follows takes values only; the browser still delivers it.
          pasteValues.current = true;
          handled = false;
        }
        else if (!mod && !e.altKey && e.key.length === 1 && !store.readOnly) store.startEdit(e.key);
        else handled = false;
      }
    }
    if (handled) e.preventDefault();
  };

  const onCopy = (e: React.ClipboardEvent) => {
    if (store.editing || isField(e.target)) return;
    e.preventDefault();
    store.copyTo(e.clipboardData);
  };
  const onCut = (e: React.ClipboardEvent) => {
    if (store.editing || isField(e.target)) return;
    e.preventDefault();
    store.copyTo(e.clipboardData, true);
    store.clearRange();
  };
  const onPaste = (e: React.ClipboardEvent) => {
    const valuesOnly = pasteValues.current;
    pasteValues.current = false;
    if (store.editing || isField(e.target)) return;
    e.preventDefault();
    store.pasteFrom(e.clipboardData, valuesOnly);
  };

  const frozenH = rowTop(metrics, frozen);

  return (
    <>
    <div
      ref={scroller}
      role="grid"
      tabIndex={0}
      aria-label={`${store.sheetName()} cells`}
      aria-rowcount={rowCount}
      aria-colcount={colCount}
      aria-readonly={store.readOnly}
      className="relative h-full w-full overflow-auto bg-surface outline-none"
      data-painting={store.paint ? true : undefined}
      data-nogridlines={store.view.gridlines ? undefined : true}
      style={{ zoom: store.zoom }}
      onScroll={updateView}
      onKeyDown={onKeyDown}
      onCopy={onCopy}
      onCut={onCut}
      onPaste={onPaste}
    >
      <div className="relative" style={{ width: metrics.totalW + HEAD_W, height: metrics.totalH + HEAD_H }}>
        <Headers
          store={store}
          view={view}
          metrics={metrics}
          onColumn={selectColumns}
          onRow={selectRows}
          onAll={selectAll}
          onResize={store.readOnly ? undefined : startResize}
          pinnedRef={frozenPane}
          pinned={
            frozen > 0 ? (
              <div
                className="gs-cells absolute overflow-hidden"
                style={{ left: HEAD_W, top: 0, width: metrics.totalW, height: frozenH }}
                onMouseDown={onCellsMouseDown}
                onDoubleClick={onCellsDoubleClick}
              >
                <CellLayer store={store} view={{ ...view, r0: 0, r1: frozen - 1 }} metrics={metrics} onPopup={openPopup} />
                <Overlay store={store} metrics={metrics} fillPreview={null} onFillStart={startFill} pinned />
              </div>
            ) : null
          }
        />
        <div
          ref={layer}
          className="gs-cells absolute"
          style={{ left: HEAD_W, top: HEAD_H, width: metrics.totalW, height: metrics.totalH }}
          onMouseDown={onCellsMouseDown}
          onDoubleClick={onCellsDoubleClick}
        >
          <CellLayer store={store} view={view} metrics={metrics} onPopup={openPopup} />
          <Overlay store={store} metrics={metrics} fillPreview={fillPreview} onFillStart={startFill} />
          <ChartLayer store={store} />
          <PictureLayer store={store} />
        </div>
      </div>
    </div>
    {popup && <CellPopup store={store} target={popup} onClose={() => setPopup(null)} />}
    </>
  );
}

interface HeadersProps {
  store: SheetStore;
  view: View;
  metrics: Metrics;
  onColumn: (e: React.MouseEvent, col: number) => void;
  onRow: (e: React.MouseEvent, row: number) => void;
  onAll: () => void;
  onResize?: (e: React.MouseEvent, col: number) => void;
  /** The frozen rows, drawn between the column letters and the scrolling rows. */
  pinned?: React.ReactNode;
  pinnedRef?: React.Ref<HTMLDivElement>;
}

function Headers({ store, view, metrics, onColumn, onRow, onAll, onResize, pinned, pinnedRef }: HeadersProps) {
  useTopic(store, "sel");
  const range = store.range;
  const { offsets } = metrics;
  const cols: React.ReactNode[] = [];
  const hiddenCols = store.hiddenCols;
  for (let c = view.c0; c <= view.c1 && c < metrics.colCount; c++) {
    if (hiddenCols.has(c)) continue;
    cols.push(
      <div
        key={c}
        role="columnheader"
        aria-colindex={c + 1}
        className="gs-head"
        // A column letter that follows hidden columns is marked, so the gap can be seen.
        data-gap-col={c > 0 && hiddenCols.has(c - 1) ? true : undefined}
        data-on={c >= range.c1 && c <= range.c2}
        style={{ left: HEAD_W + offsets[c]!, width: offsets[c + 1]! - offsets[c]!, height: HEAD_H, top: 0 }}
        onMouseDown={(e) => onColumn(e, c)}
      >
        {colToName(c)}
        {onResize && <span className="gs-resize" onMouseDown={(e) => onResize(e, c)} />}
      </div>,
    );
  }
  const rowHead = (r: number, key: string) => (
    <div
      key={key}
      role="rowheader"
      aria-rowindex={r + 1}
      className="gs-head"
      data-on={r >= range.r1 && r <= range.r2}
      // A row number that follows hidden rows is marked, so the gap can be seen.
      data-gap={r > 0 && store.isHidden(r - 1) ? true : undefined}
      style={{ left: 0, top: rowTop(metrics, r), width: HEAD_W, height: ROW_H }}
      onMouseDown={(e) => onRow(e, r)}
    >
      {r + 1}
    </div>
  );
  const rows: React.ReactNode[] = [];
  for (let r = view.r0; r <= view.r1 && r < metrics.rowCount; r++) {
    if (!store.isHidden(r)) rows.push(rowHead(r, String(r)));
  }
  const pinnedRows: React.ReactNode[] = [];
  for (let r = 0; r < metrics.frozen; r++) {
    if (!store.isHidden(r)) pinnedRows.push(rowHead(r, `p${r}`));
  }
  const pinnedH = rowTop(metrics, metrics.frozen);
  return (
    <>
      <div role="row" className="sticky top-0 z-30" style={{ height: HEAD_H, width: metrics.totalW + HEAD_W }}>
        {cols}
        <button
          type="button"
          tabIndex={-1}
          aria-label="Select all cells"
          className="gs-head sticky left-0 z-10"
          style={{ position: "sticky", width: HEAD_W, height: HEAD_H }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onAll}
        />
      </div>
      {pinned && (
        <div
          ref={pinnedRef}
          className="sticky z-[25] bg-surface"
          style={{ top: HEAD_H, height: pinnedH, marginBottom: -pinnedH, width: metrics.totalW + HEAD_W, boxShadow: "0 2px 0 var(--border)" }}
        >
          <div className="sticky left-0 z-10" style={{ width: HEAD_W, height: pinnedH }}>
            {pinnedRows}
          </div>
          {pinned}
        </div>
      )}
      <div className="sticky left-0 z-20" style={{ width: HEAD_W, height: metrics.totalH }}>
        {rows}
      </div>
    </>
  );
}

interface CellLayerProps {
  store: SheetStore;
  view: View;
  metrics: Metrics;
  onPopup: (target: PopupTarget) => void;
}

const CellLayer = React.memo(function CellLayer({ store, view, metrics, onPopup }: CellLayerProps) {
  useTopic(store, "data");
  const rules = store.rules;
  const filter = store.filter;
  const validations = store.validations;
  const hiddenCols = store.hiddenCols;
  const extras: React.ReactNode[] = [];
  /** A small button at the right edge of a cell that opens the filter of its column or the choices of its list. */
  const cellButton = (r: number, c: number, kind: PopupTarget["kind"], on: boolean) => (
    <button
      key={`${kind}${r},${c}`}
      type="button"
      data-nogrid
      tabIndex={-1}
      aria-label={kind === "filter" ? `Filter column ${colToName(c)}` : "Choose a value"}
      className={`absolute z-[1] flex h-[17px] w-[17px] items-center justify-center rounded-sm border border-border bg-surface ${on ? "text-accent" : "text-muted"} hover:text-text`}
      style={{ left: offsets[c + 1]! - 20, top: rowTop(metrics, r) + 3, cursor: "pointer" }}
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        onPopup({ kind, row: r, col: c, x: box.left, y: box.bottom + 2 });
      }}
    >
      {kind === "filter" ? <ListFilter size={11} /> : <ChevronDown size={12} />}
    </button>
  );
  const showFormulas = store.view.formulas;
  const { offsets } = metrics;
  const c1 = Math.min(view.c1, metrics.colCount - 1);
  const r1 = Math.min(view.r1, metrics.rowCount - 1);
  const rows: React.ReactNode[] = [];

  for (let r = view.r0; r <= r1; r++) {
    if (store.isHidden(r)) continue;
    let cells: React.ReactNode[] | null = null;
    for (let c = view.c0; c <= c1; c++) {
      if (hiddenCols.has(c)) continue;
      const data = store.getCell(r, c);
      const value = store.getValue(r, c);
      if (filter && r === filter.range.r1 && c >= filter.range.c1 && c <= filter.range.c2) {
        extras.push(cellButton(r, c, "filter", !!filter.hide[String(c)]?.length));
      } else if (validations.length && !store.readOnly) {
        const rule = store.validationAt(r, c);
        if (rule?.kind === "list") extras.push(cellButton(r, c, "list", false));
        if (rule && store.isInvalid(r, c)) {
          extras.push(
            <span
              key={`bad${r},${c}`}
              aria-hidden
              className="pointer-events-none absolute z-[1] border-[4px] border-transparent border-r-danger border-t-danger"
              style={{ left: offsets[c + 1]! - 9, top: rowTop(metrics, r) }}
            />,
          );
        }
      }
      const mark = store.marked?.get(cellKey(store.activeSheet, r, c));
      if (mark) {
        extras.push(
          <span
            key={`mark${r},${c}`}
            aria-hidden
            className={`gs-marked gs-marked-${mark}`}
            style={{ left: offsets[c]! - 1, top: rowTop(metrics, r) - 1, width: offsets[c + 1]! - offsets[c]! + 1, height: ROW_H + 1 }}
          />,
        );
      }
      let bg = data?.s?.bg;
      let color = data?.s?.color;
      let bold = data?.s?.bold;
      for (const rule of rules) {
        const q = rule.range;
        if (r < q.r1 || r > q.r2 || c < q.c1 || c > q.c2 || !matchesRule(rule, value)) continue;
        if (rule.bg) bg = rule.bg;
        if (rule.color) color = rule.color;
        if (rule.bold) bold = true;
        break;
      }
      if (value === null && !bg) continue;
      const shown: Display =
        showFormulas && data?.v?.startsWith("=")
          ? { text: data.v, align: "left", error: false }
          : store.display(r, c);
      (cells ??= []).push(
        <div
          key={c}
          role="gridcell"
          aria-colindex={c + 1}
          className={shown.error && !color ? "gs-cell text-danger" : "gs-cell"}
          style={{
            left: offsets[c]!,
            top: rowTop(metrics, r),
            width: offsets[c + 1]! - offsets[c]! - 1,
            textAlign: shown.align,
            fontWeight: bold ? 600 : undefined,
            fontStyle: data?.s?.italic ? "italic" : undefined,
            textDecoration:
              [data?.s?.underline && "underline", data?.s?.strike && "line-through"].filter(Boolean).join(" ") || undefined,
            fontFamily: data?.s?.font,
            fontSize: data?.s?.size ? `${data.s.size}pt` : undefined,
            color: color ?? (shown.error ? undefined : inkOn(bg)),
            background: bg,
          }}
        >
          {shown.text}
        </div>,
      );
    }
    if (cells) {
      rows.push(
        <div key={r} role="row" aria-rowindex={r + 1} className="contents">
          {cells}
        </div>,
      );
    }
  }

  const lines: React.ReactNode[] = [];
  const top = rowTop(metrics, view.r0);
  const height = rowTop(metrics, r1 + 1) - top;
  for (let c = view.c0; c <= c1; c++) {
    if (hiddenCols.has(c)) continue;
    lines.push(<div key={c} className="gs-vline" style={{ left: offsets[c + 1]! - 1, top, height }} />);
  }

  return (
    <>
      {lines}
      {rows}
      {extras}
    </>
  );
});

interface PeerCell {
  clientId: number;
  name: string;
  color: string;
  row: number;
  col: number;
}

function usePeerCells(store: SheetStore): PeerCell[] {
  const [peers, setPeers] = React.useState<PeerCell[]>([]);
  const sheetV = useTopic(store, "layout");
  React.useEffect(() => {
    const awareness = store.collab.awareness;
    const update = () => {
      const next: PeerCell[] = [];
      awareness.getStates().forEach((state, clientId) => {
        const cell = state.cell as { sheetId?: string; row?: number; col?: number } | undefined;
        const user = state.user as { name?: string; color?: string } | undefined;
        if (clientId === awareness.clientID || !cell || cell.sheetId !== store.activeSheet) return;
        if (typeof cell.row !== "number" || typeof cell.col !== "number") return;
        next.push({ clientId, row: cell.row, col: cell.col, name: user?.name ?? "Guest", color: user?.color ?? "#6a665d" });
      });
      setPeers(next);
    };
    update();
    awareness.on("change", update);
    return () => awareness.off("change", update);
  }, [store, sheetV]);
  return peers;
}

interface OverlayProps {
  store: SheetStore;
  metrics: Metrics;
  fillPreview: CellRange | null;
  onFillStart: () => void;
  /** Drawn over the frozen rows: the selection, and the editor while a frozen cell is being edited. */
  pinned?: boolean;
}

function Overlay({ store, metrics, fillPreview, onFillStart, pinned }: OverlayProps) {
  useTopic(store, "sel");
  useTopic(store, "edit");
  const peers = usePeerCells(store);
  const { offsets, colCount } = metrics;

  const box = (r: CellRange): React.CSSProperties | null => {
    if (r.c1 >= colCount) return null;
    const c2 = Math.min(r.c2, colCount - 1);
    return {
      left: offsets[r.c1]! - 1,
      top: rowTop(metrics, r.r1) - 1,
      width: offsets[c2 + 1]! - offsets[r.c1]! + 1,
      height: rowTop(metrics, r.r2 + 1) - rowTop(metrics, r.r1) + 1,
    };
  };
  const cellBox = (p: Pos) => box({ r1: p.row, c1: p.col, r2: p.row, c2: p.col });

  const range = store.range;
  const multi = range.r1 !== range.r2 || range.c1 !== range.c2;
  const rangeBox = box(range);
  const activeBox = cellBox(store.anchor);
  const editing = store.editing && store.editing.sheetId === store.activeSheet ? store.editing : null;
  const editBox = editing ? cellBox(editing) : null;
  const previewBox = fillPreview ? box(fillPreview) : null;

  if (pinned) {
    return (
      <>
        {multi && rangeBox && <div className="pointer-events-none absolute z-[1] border border-accent bg-accent/10" style={rangeBox} />}
        {activeBox && <div className="pointer-events-none absolute z-[2] border-2 border-accent" style={activeBox} />}
        {editing && editBox && editing.row < metrics.frozen && (
          <CellEditor store={store} left={Number(editBox.left)} top={Number(editBox.top)} minWidth={Number(editBox.width)} />
        )}
      </>
    );
  }

  return (
    <>
      {multi && rangeBox && (
        <div className="pointer-events-none absolute z-[1] border border-accent bg-accent/10" style={rangeBox} />
      )}
      {activeBox && <div className="pointer-events-none absolute z-[2] border-2 border-accent" style={activeBox} />}
      {editing &&
        formulaRefs(editing.text).map((ref, i) => {
          const refBox = box(ref);
          const color = REF_COLORS[i % REF_COLORS.length]!;
          return refBox ? (
            <div
              key={i}
              className="pointer-events-none absolute z-[2] border-2 border-dashed"
              style={{ ...refBox, borderColor: color, background: `${color}1f` }}
            />
          ) : null;
        })}
      {previewBox && <div className="pointer-events-none absolute z-[2] border border-dashed border-accent" style={previewBox} />}
      {rangeBox && !store.readOnly && !editing && (
        <div
          data-nogrid
          aria-hidden
          title="Drag to fill"
          className="absolute z-[3] h-[7px] w-[7px] cursor-crosshair border border-surface bg-accent"
          style={{ left: Number(rangeBox.left) + Number(rangeBox.width) - 4, top: Number(rangeBox.top) + Number(rangeBox.height) - 4 }}
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            onFillStart();
          }}
        />
      )}
      {peers.map((peer) => {
        const style = cellBox(peer);
        if (!style) return null;
        return (
          <div key={peer.clientId} className="pointer-events-none absolute z-[4]" style={{ ...style, outline: `2px solid ${peer.color}`, outlineOffset: -2 }}>
            <span
              className="absolute left-0 max-w-40 truncate rounded-sm px-1 text-[10px] font-medium leading-4 text-white"
              style={{ background: peer.color, top: peer.row === 0 ? "100%" : -16 }}
            >
              {peer.name}
            </span>
          </div>
        );
      })}
      {editing && editBox && editing.row >= metrics.frozen && (
        <CellEditor store={store} left={Number(editBox.left)} top={Number(editBox.top)} minWidth={Number(editBox.width)} />
      )}
    </>
  );
}

/** Keeps the caret right after a reference that was inserted by clicking cells. */
export function useRefCaret(store: SheetStore, ref: React.RefObject<HTMLInputElement | null>): void {
  const pickEnd = store.editing?.pick?.end;
  const text = store.editing?.text;
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (el && pickEnd !== undefined && document.activeElement === el) el.setSelectionRange(pickEnd, pickEnd);
  }, [ref, pickEnd, text]);
}

function CellEditor({ store, left, top, minWidth }: { store: SheetStore; left: number; top: number; minWidth: number }) {
  const ref = React.useRef<HTMLInputElement>(null);
  const editing = store.editing!;
  const inBar = editing.inBar;
  const [spell] = useSpellcheck();
  useRefCaret(store, ref);

  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el || inBar) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [inBar]);

  return (
    <input
      ref={ref}
      data-nogrid
      aria-label="Cell editor"
      className="gs-editor"
      style={{ left, top, width: Math.max(minWidth, editing.text.length * 7.6 + 18), height: ROW_H + 1, pointerEvents: inBar ? "none" : undefined }}
      value={editing.text}
      readOnly={inBar}
      tabIndex={-1}
      // Formulas are not prose: function names and cell references would all be underlined.
      spellCheck={spell && !editing.text.startsWith("=")}
      autoComplete="off"
      onChange={(e) => {
        store.setEditText(e.target.value);
        store.setCaret(e.target.selectionStart);
      }}
      onSelect={(e) => store.setCaret(e.currentTarget.selectionStart)}
      onKeyDown={(e) => handleEditorKey(store, e)}
      onBlur={() => {
        if (store.editing && !store.editing.inBar) store.commitEdit();
      }}
    />
  );
}
