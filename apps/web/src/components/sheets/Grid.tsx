"use client";
import * as React from "react";
import { useSpellcheck } from "@/lib/spellcheck";
import { BORDER_WIDTH, RowLines, borderRuns, cellKey, type BorderRun, type CellRange } from "@gleamsuite/core";
import { colToName } from "@gleamsuite/core/formula";
import { DEFAULT_COL_W, formulaRefs, HEAD_H, HEAD_W, inkOn, lineHeight, MAX_ROW_H, MIN_COL_W, MIN_ROW_H, normalizeRange, ROW_H, type Display, type Pos } from "@gleamsuite/core/sheets";
import { useTopic, type SheetStore } from "./store";
import { ChevronDown, ListFilter } from "lucide-react";
import { cn } from "@gleamsuite/ui";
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
  /** Where the rows are, with their heights and the hidden ones left out. */
  rows: RowLines;
  /** Rows kept in place at the top, columns kept in place at the left, and how much room they take. */
  frozen: number;
  frozenCols: number;
  pinnedH: number;
  pinnedW: number;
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

export function handleEditorKey(store: SheetStore, e: React.KeyboardEvent<HTMLTextAreaElement>): void {
  if (e.nativeEvent.isComposing) return;
  if (e.key === "Enter" && (e.altKey || e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    // Typed through the browser, so its own undo knows of it and the text is read as any other typing.
    document.execCommand("insertText", false, "\n");
  } else if (e.key === "Enter") {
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

/** On a phone more is drawn around what is seen, and only anew every so many rows and columns: it keeps up with a flick. */
const TOUCH = { rows: 14, cols: 3, step: 8, colStep: 2 };

export interface GridProps {
  store: SheetStore;
  /**
   * For fingers, in the app on the phone: a tap marks a cell and is told of here, with whether it was marked before.
   * Dragging scrolls, and there is nothing to pull at edges and corners.
   */
  onTap?: (again: boolean) => void;
}

export function Grid({ store, onTap }: GridProps) {
  const touch = !!onTap;
  const layoutV = useTopic(store, "layout");
  const selV = useTopic(store, "sel");
  useTopic(store, "data");
  const scroller = React.useRef<HTMLDivElement>(null);
  const layer = React.useRef<HTMLDivElement>(null);
  const [popup, setPopup] = React.useState<PopupTarget | null>(null);
  const openPopup = React.useCallback((target: PopupTarget) => setPopup(target), []);
  const lines = store.lines;
  const [room, setRoom] = React.useState(store.room);
  const [view, setView] = React.useState<View>({ r0: 0, r1: 50, c0: 0, c1: 20 });
  const [resizing, setResizing] = React.useState<{ col: number; width: number } | null>(null);
  const [rowDrag, setRowDrag] = React.useState<{ row: number; height: number } | null>(null);
  const [fillPreview, setFillPreview] = React.useState<CellRange | null>(null);

  const rowCount = store.rowCount;
  const colCount = store.colCount;
  const hiddenCols = store.hiddenCols;
  const sizes = React.useMemo(() => {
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
    // While a row's edge is dragged it is drawn at the height it would get.
    const rows = rowDrag ? new RowLines(rowCount, lines.hidden, new Map([...lines.tall, [rowDrag.row, rowDrag.height]])) : lines;
    return { offsets, totalW: x, totalH: rows.total, rowCount, colCount, rows };
    // layoutV invalidates the widths read from the store.
  }, [store, layoutV, rowCount, colCount, resizing, rowDrag, lines, hiddenCols]);
  // Rows and columns stay in place only while they leave room to scroll the others in: a phone may be too small for them.
  store.room = room;
  const wantedCols = Math.min(store.frozenCols, colCount - 1);
  const pinnedH = store.canPin("row", sizes.rows.top(store.frozen)) ? sizes.rows.top(store.frozen) : 0;
  const pinnedW = store.canPin("col", sizes.offsets[wantedCols]!) ? sizes.offsets[wantedCols]! : 0;
  const frozen = pinnedH ? store.frozen : 0;
  const frozenCols = pinnedW ? wantedCols : 0;
  const metrics = React.useMemo<Metrics>(() => ({ ...sizes, frozen, frozenCols, pinnedH, pinnedW }), [sizes, frozen, frozenCols, pinnedH, pinnedW]);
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
    store.pinned = { rows: m.frozen, cols: m.frozenCols, w: m.pinnedW, h: m.pinnedH };
    if (w > 0 && h > 0) setRoom((r) => (r && r.w === w && r.h === h ? r : { w, h }));
    store.pageRows = Math.max(1, m.rows.at(top + h) - m.rows.at(top + m.pinnedH) - 1);
    const next: View = touch ? {
      r0: Math.max(m.frozen, Math.floor((m.rows.at(top + m.pinnedH) - TOUCH.rows) / TOUCH.step) * TOUCH.step),
      r1: Math.min(m.rowCount - 1, Math.ceil((m.rows.at(top + h) + TOUCH.rows) / TOUCH.step) * TOUCH.step),
      c0: Math.max(m.frozenCols, Math.floor((colAt(m.offsets, left + m.pinnedW) - TOUCH.cols) / TOUCH.colStep) * TOUCH.colStep),
      c1: Math.min(m.colCount - 1, Math.ceil((colAt(m.offsets, left + w) + TOUCH.cols) / TOUCH.colStep) * TOUCH.colStep),
    } : {
      r0: Math.max(m.frozen, m.rows.at(top + m.pinnedH) - 4),
      r1: Math.min(m.rowCount - 1, m.rows.at(top + h) + 5),
      c0: Math.max(m.frozenCols, colAt(m.offsets, left + m.pinnedW) - 1),
      c1: Math.min(m.colCount - 1, colAt(m.offsets, left + w) + 1),
    };
    setView((v) => (v.r0 === next.r0 && v.r1 === next.r1 && v.c0 === next.c0 && v.c1 === next.c1 ? v : next));
    // Infinite scroll: add rows and columns when the viewport reaches the end.
    if (h > 0 && top + h >= m.totalH - ROW_H * 2) store.growRows();
    if (w > 0 && left + w >= m.totalW - 40) store.growCols();
  }, [store, touch]);

  React.useLayoutEffect(updateView, [metrics, updateView]);

  React.useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(updateView);
    observer.observe(el);
    store.focusGrid = () => el.focus({ preventScroll: true });
    if (!touch) el.focus({ preventScroll: true });
    return () => {
      observer.disconnect();
      store.focusGrid = () => {};
    };
  }, [store, touch, updateView]);

  React.useLayoutEffect(() => {
    const pos = store.reveal;
    const el = scroller.current;
    if (!pos || !el) return;
    const { offsets, pinnedH, pinnedW } = metrics;
    if (pos.col >= metrics.colCount) return;
    store.reveal = null;
    const m = store.mergesOf().at(pos.row, pos.col);
    const left = offsets[pos.col]!;
    const right = offsets[Math.min(m?.c2 ?? pos.col, metrics.colCount - 1) + 1]!;
    const top = metrics.rows.top(pos.row);
    const high = metrics.rows.top((m?.r2 ?? pos.row) + 1) - top;
    const viewW = el.clientWidth - HEAD_W;
    const viewH = el.clientHeight - HEAD_H;
    // Frozen rows and columns are always in view; the others must clear them.
    if (pos.col >= metrics.frozenCols) {
      if (left - pinnedW < el.scrollLeft) el.scrollLeft = left - pinnedW;
      else if (right > el.scrollLeft + viewW) el.scrollLeft = Math.min(left - pinnedW, right - viewW + 1);
    }
    if (pos.row < metrics.frozen) return;
    if (top - pinnedH < el.scrollTop) el.scrollTop = top - pinnedH;
    else if (top + high > el.scrollTop + viewH) {
      // A row higher than the window shows its beginning.
      el.scrollTop = Math.min(top - pinnedH, top + high - viewH + 1);
    }
  }, [store, selV, metrics]);

  const cellFromPoint = React.useCallback((clientX: number, clientY: number): Pos => {
    const rect = layer.current!.getBoundingClientRect();
    const m = metricsRef.current;
    const z = store.zoom;
    // Over the frozen rows and columns the pointer is on them, wherever the sheet is scrolled to.
    const window = scroller.current!.getBoundingClientRect();
    const x = (clientX - window.left) / z - HEAD_W;
    const y = (clientY - window.top) / z - HEAD_H;
    return {
      row: y < m.pinnedH ? Math.min(m.frozen - 1, m.rows.at(Math.max(0, y))) : m.rows.at((clientY - rect.top) / z),
      col: x < m.pinnedW ? Math.min(m.frozenCols - 1, colAt(m.offsets, x)) : colAt(m.offsets, (clientX - rect.left) / z),
    };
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
      if (!touch) drag((p) => store.pointRef(normalizeRange(pos, p)));
      return;
    }
    // The rest of a tap is the click.
    if (touch) return;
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

  const onCellsClick = (e: React.MouseEvent) => {
    if (!onTap || (e.target as HTMLElement).closest("[data-nogrid]") || store.canPointRef() || store.editing?.pick) return;
    const pos = cellFromPoint(e.clientX, e.clientY);
    const here = store.mergesOf().at(pos.row, pos.col);
    const [row, col] = [here?.r1 ?? pos.row, here?.c1 ?? pos.col];
    const again = store.anchor.row === row && store.anchor.col === col && store.oneCell(store.range);
    if (!again) {
      store.commitEdit();
      store.select(row, col);
    }
    onTap(again);
  };

  const onCellsDoubleClick = (e: React.MouseEvent) => {
    if (touch || (e.target as HTMLElement).closest("[data-nogrid]")) return;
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

  /** Dragging a row's lower edge. When it is one of several selected rows, they all get the height. */
  const startRowResize = (e: React.MouseEvent, row: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const startH = metricsRef.current.rows.height(row);
    let height = startH;
    const move = (ev: MouseEvent) => {
      height = Math.min(MAX_ROW_H, Math.max(MIN_ROW_H, Math.round(startH + (ev.clientY - startY) / store.zoom)));
      setRowDrag({ row, height });
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      if (height !== startH) store.setRowHeight(...rowsWith(row), height);
      setRowDrag(null);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  /** The selected rows when whole rows are selected and this is one of them, else just this one. */
  const rowsWith = (row: number): [number, number] => {
    const q = store.range;
    const whole = q.c1 === 0 && q.c2 >= metricsRef.current.colCount - 1;
    return whole && row >= q.r1 && row <= q.r2 ? [q.r1, q.r2 - q.r1 + 1] : [row, 1];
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
        // By the key itself: with Shift it types another sign on every keyboard.
        else if (mod && shift && e.code === "Digit7") store.applyBorders("outer", { style: "thin" });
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

  const peers = usePeerCells(store);
  // The grid is drawn in up to four parts: the cells that scroll, the frozen rows, the frozen columns, and the corner both share.
  const views = React.useMemo(() => {
    const top = { ...view, r0: 0, r1: frozen - 1 };
    const cols = { c0: 0, c1: frozenCols - 1 };
    return { top, left: { ...view, ...cols }, corner: { ...top, ...cols } };
  }, [view, frozen, frozenCols]);
  const pane = (kind: "top" | "left" | "corner") => {
    const w = kind === "top" ? metrics.totalW : pinnedW;
    const h = kind === "left" ? metrics.totalH : pinnedH;
    if (!w || !h) return null;
    const within = { w: kind === "top" ? Infinity : pinnedW, h: kind === "left" ? Infinity : pinnedH };
    return (
      <div className="gs-cells absolute" style={{ left: HEAD_W, top: 0, width: w, height: h }} onMouseDown={onCellsMouseDown} onClick={onCellsClick} onDoubleClick={onCellsDoubleClick}>
        <div data-pane={kind} className={cn("absolute inset-0 overflow-hidden bg-surface", kind !== "top" && "shadow-[2px_0_0_var(--border)]")}>
          <CellLayer store={store} view={views[kind]} metrics={metrics} onPopup={touch ? undefined : openPopup} />
          <Overlay store={store} metrics={metrics} peers={peers} fillPreview={fillPreview} onFillStart={touch ? undefined : startFill} />
          <ChartLayer store={store} within={within} />
          <PictureLayer store={store} within={within} />
        </div>
        {/* Not clipped: what is typed may need more room than the frozen cells take. */}
        <EditorAt store={store} metrics={metrics} inRows={kind !== "left"} inCols={kind !== "top"} />
      </div>
    );
  };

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
          onResize={touch || store.readOnly ? undefined : startResize}
          onRowResize={touch || store.readOnly ? undefined : startRowResize}
          onRowFit={(row) => store.setRowHeight(...rowsWith(row), null)}
          top={pane("top")}
          left={pane("left")}
          corner={pane("corner")}
        />
        <div
          ref={layer}
          data-pane="main"
          className="gs-cells absolute"
          style={{ left: HEAD_W, top: HEAD_H, width: metrics.totalW, height: metrics.totalH }}
          onMouseDown={onCellsMouseDown}
          onClick={onCellsClick}
          onDoubleClick={onCellsDoubleClick}
        >
          <CellLayer store={store} view={view} metrics={metrics} onPopup={touch ? undefined : openPopup} />
          <Overlay store={store} metrics={metrics} peers={peers} fillPreview={fillPreview} onFillStart={touch ? undefined : startFill} />
          <EditorAt store={store} metrics={metrics} inRows={false} inCols={false} />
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
  onRowResize?: (e: React.MouseEvent, row: number) => void;
  onRowFit: (row: number) => void;
  /** The frozen rows, the frozen columns, and the cells in both. */
  top: React.ReactNode;
  left: React.ReactNode;
  corner: React.ReactNode;
}

function Headers({ store, view, metrics, onColumn, onRow, onAll, onResize, onRowResize, onRowFit, top, left, corner }: HeadersProps) {
  useTopic(store, "sel");
  const range = store.range;
  const { offsets } = metrics;
  const hiddenCols = store.hiddenCols;
  const colHead = (c: number) => (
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
    </div>
  );
  const cols: React.ReactNode[] = [];
  for (let c = view.c0; c <= view.c1 && c < metrics.colCount; c++) if (!hiddenCols.has(c)) cols.push(colHead(c));
  const pinnedCols: React.ReactNode[] = [];
  for (let c = 0; c < metrics.frozenCols; c++) if (!hiddenCols.has(c)) pinnedCols.push(colHead(c));
  const rowHead = (r: number, key: string) => (
    <div key={key} role="row" aria-rowindex={r + 1} className="contents">
      <div
        role="rowheader"
        className="gs-head"
        data-on={r >= range.r1 && r <= range.r2}
        // A row number that follows hidden rows is marked, so the gap can be seen.
        data-gap={r > 0 && store.isHidden(r - 1) ? true : undefined}
        style={{ left: 0, top: metrics.rows.top(r), width: HEAD_W, height: metrics.rows.height(r) }}
        onMouseDown={(e) => onRow(e, r)}
      >
        {metrics.rows.height(r) >= 12 && r + 1}
        {onRowResize && (
          <span
            className="gs-resize-row"
            title="Drag to change the height, double-click to fit the text"
            onMouseDown={(e) => onRowResize(e, r)}
            onDoubleClick={() => onRowFit(r)}
          />
        )}
      </div>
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
  const { pinnedH, pinnedW } = metrics;
  return (
    <>
      <div role="row" className="sticky top-0 z-30" style={{ height: HEAD_H, width: metrics.totalW + HEAD_W }}>
        {cols}
        <div className="sticky left-0 z-10" style={{ width: HEAD_W, height: HEAD_H }}>
          <div role="columnheader" className="contents">
            <button
              type="button"
              tabIndex={-1}
              aria-label="Select all cells"
              className="gs-head left-0 top-0"
              style={{ width: HEAD_W, height: HEAD_H }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={onAll}
            />
          </div>
          {pinnedW > 0 && <div aria-hidden className="pointer-events-none absolute top-0 bg-border" style={{ left: HEAD_W + pinnedW, width: 2, height: HEAD_H }} />}
          {pinnedCols}
        </div>
      </div>
      {top && (
        <div
          className="sticky z-[25] bg-surface"
          style={{ top: HEAD_H, height: pinnedH, marginBottom: -pinnedH, width: metrics.totalW + HEAD_W, boxShadow: "0 2px 0 var(--border)" }}
        >
          <div className="sticky left-0 z-10" style={{ width: HEAD_W, height: pinnedH }}>
            {pinnedRows}
            {corner}
          </div>
          {top}
        </div>
      )}
      <div className="sticky left-0 z-20" style={{ width: HEAD_W, height: metrics.totalH }}>
        {rows}
        {left}
      </div>
    </>
  );
}

/** Where a stretch of border is drawn, given the edges of its columns and rows. */
export function runBox(run: BorderRun, edgeX: (i: number) => number, edgeY: (i: number) => number): { x: number; y: number; w: number; h: number } {
  const thick = BORDER_WIDTH[run.line.style];
  // Lines lie over the grid lines, which are the last pixel of a cell; heavier ones spread to both sides.
  const start = -1 - Math.floor((thick - 1) / 2);
  const flat = run.axis === "row";
  const [along, across] = flat ? [edgeX, edgeY] : [edgeY, edgeX];
  const at = Math.max(0, across(run.at) + start);
  const from = Math.max(0, along(run.from) + start);
  const length = along(run.to + 1) + start + thick - from;
  return flat ? { x: from, y: at, w: length, h: thick } : { x: at, y: from, w: thick, h: length };
}

interface CellLayerProps {
  store: SheetStore;
  view: View;
  metrics: Metrics;
  /** Without it there are no small buttons in the cells for filters and choices. */
  onPopup?: (target: PopupTarget) => void;
}

const CellLayer = React.memo(function CellLayer({ store, view, metrics, onPopup }: CellLayerProps) {
  useTopic(store, "data");
  const filter = store.filter;
  const validations = store.validations;
  const hiddenCols = store.hiddenCols;
  const extras: React.ReactNode[] = [];
  /** A small button at the right edge of a cell that opens the filter of its column or the choices of its list. */
  const cellButton = (r: number, c: number, kind: PopupTarget["kind"], on: boolean, right: number, bottom: number) => (
    <button
      key={`${kind}${r},${c}`}
      type="button"
      data-nogrid
      tabIndex={-1}
      aria-label={kind === "filter" ? `Filter column ${colToName(c)}` : "Choose a value"}
      className={`absolute z-[1] flex h-[17px] w-[17px] items-center justify-center rounded-sm border border-border bg-surface ${on ? "text-accent" : "text-muted"} hover:text-text`}
      style={{ left: right - 20, top: bottom - 21, cursor: "pointer" }}
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        onPopup?.({ kind, row: r, col: c, x: box.left, y: box.bottom + 2 });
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

  /** One cell with what belongs to it. A merged one is drawn over all the cells it takes. */
  const drawCell = (r: number, c: number, m?: CellRange): React.ReactNode => {
    const left = offsets[c]!;
    const right = offsets[Math.min(m?.c2 ?? c, metrics.colCount - 1) + 1]!;
    const top = metrics.rows.top(r);
    const bottom = metrics.rows.top((m?.r2 ?? r) + 1);
    const height = bottom - top;
    if (m && (right === left || !height)) return null;
    const data = store.getCell(r, c);
    const value = store.getValue(r, c);
    if (onPopup && filter && r === filter.range.r1 && c >= filter.range.c1 && c <= filter.range.c2) {
      extras.push(cellButton(r, c, "filter", !!filter.hide[String(c)]?.length, right, bottom));
    } else if (validations.length && !store.readOnly) {
      const rule = store.validationAt(r, c);
      if (onPopup && rule?.kind === "list") extras.push(cellButton(r, c, "list", false, right, bottom));
      if (rule && store.isInvalid(r, c)) {
        extras.push(
          <span
            key={`bad${r},${c}`}
            aria-hidden
            className="pointer-events-none absolute z-[1] border-[4px] border-transparent border-r-danger border-t-danger"
            style={{ left: right - 9, top }}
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
          style={{ left: left - 1, top: top - 1, width: right - left + 1, height: height + 1 }}
        />,
      );
    }
    const { bg, color, bold } = store.look(r, c);
    if (value === null && !bg && !m) return null;
    const shown: Display =
      showFormulas && data?.v?.startsWith("=")
        ? { text: data.v, align: "left", error: false }
        : store.display(r, c);
    // Text on one line in a row of the usual height is centred by its line. Anything else is a block with its own lines.
    const s = data?.s;
    const block = height !== ROW_H || !!s?.wrap || !!s?.valign;
    const line = block ? lineHeight(s) : 0;
    return (
      <div
        key={c}
        role="gridcell"
        aria-colindex={c + 1}
        aria-colspan={m && m.c2 > m.c1 ? m.c2 - m.c1 + 1 : undefined}
        aria-rowspan={m && m.r2 > m.r1 ? m.r2 - m.r1 + 1 : undefined}
        className={cn("gs-cell", block && "gs-cell-block", s?.wrap && typeof value === "string" && "gs-cell-wrap", shown.error && !color && "text-danger")}
        style={{
          left,
          top,
          width: right - left - 1,
          textAlign: shown.align,
          fontWeight: bold ? 600 : undefined,
          fontStyle: s?.italic ? "italic" : undefined,
          textDecoration: [s?.underline && "underline", s?.strike && "line-through"].filter(Boolean).join(" ") || undefined,
          fontFamily: s?.font,
          fontSize: s?.size ? `${s.size}pt` : undefined,
          color: color ?? (shown.error ? undefined : inkOn(bg)),
          // A merged cell hides the grid lines between the cells under it.
          background: bg ?? (m ? "var(--surface)" : undefined),
          ...(block
            ? {
                height: height - 1,
                lineHeight: `${line}px`,
                paddingBlock: Math.max(0, Math.min(2, (height - 1 - line) / 2)),
                justifyContent: s?.valign === "top" ? "flex-start" : s?.valign === "middle" ? "safe center" : undefined,
              }
            : {}),
        }}
      >
        {shown.text}
      </div>
    );
  };
  const drawRow = (key: string, r: number, cells: React.ReactNode) => (
    <div key={key} role="row" aria-rowindex={r + 1} className="contents">
      {cells}
    </div>
  );

  // Merged cells are drawn on their own, as one may begin outside the part on show.
  const merges = store.mergesOf();
  const merged = r1 < view.r0 || c1 < view.c0 ? [] : merges.touching({ r1: view.r0, c1: view.c0, r2: r1, c2: c1 });
  for (let r = view.r0; r <= r1; r++) {
    if (store.isHidden(r)) continue;
    const cells: React.ReactNode[] = [];
    for (let c = view.c0; c <= c1; c++) {
      if (hiddenCols.has(c) || (merged.length && merges.at(r, c))) continue;
      const cell = drawCell(r, c);
      if (cell) cells.push(cell);
    }
    if (cells.length) rows.push(drawRow(String(r), r, cells));
  }
  for (const m of merged) rows.push(drawRow(`m${m.r1},${m.c1}`, m.r1, drawCell(m.r1, m.c1, m)));

  const lines: React.ReactNode[] = [];
  const top = metrics.rows.top(view.r0);
  const height = metrics.rows.top(r1 + 1) - top;
  for (let c = view.c0; c <= c1; c++) {
    if (hiddenCols.has(c)) continue;
    lines.push(<div key={c} className="gs-line" style={{ left: offsets[c + 1]! - 1, top, height, width: 1 }} />);
  }
  const left = offsets[view.c0]!;
  const width = offsets[c1 + 1]! - left;
  for (let r = view.r0; r <= r1; r++) {
    if (metrics.rows.height(r)) lines.push(<div key={`r${r}`} className="gs-line" style={{ left, top: metrics.rows.top(r + 1) - 1, width, height: 1 }} />);
  }

  // One row and column further than is drawn, because the last edge may belong to the cell after it.
  const shownRows: number[] = [];
  for (let r = view.r0; r <= Math.min(r1 + 1, metrics.rowCount - 1); r++) if (!store.isHidden(r)) shownRows.push(r);
  const shownCols: number[] = [];
  for (let c = view.c0; c <= Math.min(c1 + 1, metrics.colCount - 1); c++) if (!hiddenCols.has(c)) shownCols.push(c);
  const edgeX = (i: number) => (i < shownCols.length ? offsets[shownCols[i]!]! : offsets[shownCols[i - 1]! + 1]!);
  const edgeY = (i: number) => (i < shownRows.length ? metrics.rows.top(shownRows[i]!) : metrics.rows.top(shownRows[i - 1]! + 1));
  const borders = borderRuns(shownRows, shownCols, (r, c) => merges.borderAt(r, c, store.getCell(r, c)?.s?.border)).map((run) => {
    const { x, y, w, h } = runBox(run, edgeX, edgeY);
    const flat = run.axis === "row";
    const { style, color = "var(--text)" } = run.line;
    const line = `${BORDER_WIDTH[style]}px ${style === "dashed" || style === "dotted" || style === "double" ? style : "solid"} ${color}`;
    return (
      <div
        key={`${run.axis}${run.at},${run.from}`}
        aria-hidden
        className="pointer-events-none absolute"
        style={flat ? { left: x, top: y, width: w, borderTop: line } : { left: x, top: y, height: h, borderLeft: line }}
      />
    );
  });

  return (
    <>
      {lines}
      {rows}
      {borders}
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
  peers: PeerCell[];
  fillPreview: CellRange | null;
  onFillStart?: () => void;
}

/** Where the outline of a range is drawn: over the grid lines around it. */
function outline({ offsets, colCount, rows }: Metrics, r: CellRange): { left: number; top: number; width: number; height: number } | null {
  if (r.c1 >= colCount) return null;
  const c2 = Math.min(r.c2, colCount - 1);
  return {
    left: offsets[r.c1]! - 1,
    top: rows.top(r.r1) - 1,
    width: offsets[c2 + 1]! - offsets[r.c1]! + 1,
    height: rows.top(r.r2 + 1) - rows.top(r.r1) + 1,
  };
}

/** The range a cell takes up: more than itself when it is merged. */
const cellRange = (store: SheetStore, p: Pos): CellRange => store.mergesOf().at(p.row, p.col) ?? { r1: p.row, c1: p.col, r2: p.row, c2: p.col };

/** The editor over the cell being edited, in the part of the grid that has the cell: the frozen rows, the frozen columns, both or neither. */
function EditorAt({ store, metrics, inRows, inCols }: { store: SheetStore; metrics: Metrics; inRows: boolean; inCols: boolean }) {
  useTopic(store, "edit");
  const editing = store.editing;
  if (!editing || editing.sheetId !== store.activeSheet) return null;
  if (editing.row < metrics.frozen !== inRows || editing.col < metrics.frozenCols !== inCols) return null;
  const box = outline(metrics, cellRange(store, editing));
  return box && <CellEditor store={store} left={box.left} top={box.top} minWidth={box.width} minHeight={box.height} still={inCols} />;
}

function Overlay({ store, metrics, peers, fillPreview, onFillStart }: OverlayProps) {
  useTopic(store, "sel");
  useTopic(store, "edit");
  const box = (r: CellRange) => outline(metrics, r);
  const cellBox = (p: Pos) => box(cellRange(store, p));

  const range = store.range;
  const multi = !store.oneCell(range);
  const rangeBox = box(range);
  const activeBox = cellBox(store.anchor);
  const editing = store.editing && store.editing.sheetId === store.activeSheet ? store.editing : null;
  const previewBox = fillPreview ? box(fillPreview) : null;

  return (
    <>
      {multi && rangeBox && (
        <div className="pointer-events-none absolute z-[1] border border-accent bg-accent/10" style={rangeBox} />
      )}
      {activeBox && <div className="pointer-events-none absolute z-[2] border-2 border-accent" style={activeBox} />}
      {editing &&
        formulaRefs(editing.text).map((ref, i) => {
          const refBox = box(store.mergesOf().expand(ref));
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
      {rangeBox && onFillStart && !store.readOnly && !editing && (
        <div
          data-nogrid
          aria-hidden
          title="Drag to fill"
          className="absolute z-[3] h-[7px] w-[7px] cursor-crosshair border border-surface bg-accent"
          style={{ left: rangeBox.left + rangeBox.width - 4, top: rangeBox.top + rangeBox.height - 4 }}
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
    </>
  );
}

/** Keeps the caret right after a reference that was inserted by clicking cells. */
export function useRefCaret(store: SheetStore, ref: React.RefObject<HTMLTextAreaElement | null>): void {
  const pickEnd = store.editing?.pick?.end;
  const text = store.editing?.text;
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (el && pickEnd !== undefined && document.activeElement === el) el.setSelectionRange(pickEnd, pickEnd);
  }, [ref, pickEnd, text]);
}

function CellEditor({ store, left, top, minWidth, minHeight, still }: { store: SheetStore; left: number; top: number; minWidth: number; minHeight: number; still: boolean }) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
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

  // The editor widens with what is typed as far as the window goes, then adds lines. A cell that wraps keeps its width.
  const wraps = !!store.getCell(editing.row, editing.col, editing.sheetId)?.s?.wrap && !editing.text.startsWith("=");
  const longest = editing.text.split("\n").reduce((n, line) => Math.max(n, line.length), 0);
  React.useLayoutEffect(() => {
    const el = ref.current;
    const grid = el?.closest<HTMLElement>("[role=grid]");
    if (!el || !grid) return;
    const room = (still ? 0 : grid.scrollLeft) + grid.clientWidth - HEAD_W - left - 4;
    const width = wraps ? minWidth : Math.max(minWidth, Math.min(room, longest * 7.6 + 18));
    el.style.width = `${width}px`;
    // Someone who speaks into it gets a little more room behind the words (sheets.css).
    el.style.setProperty("--speak-w", `${wraps ? minWidth : Math.max(width, Math.min(room, width + 110))}px`);
    // The text alone counts here, not the room for a voice.
    el.style.minHeight = el.style.height = "0";
    el.style.height = `${Math.max(minHeight, el.scrollHeight + 4)}px`;
    el.style.minHeight = "";
  }, [editing.text, longest, wraps, left, minWidth, minHeight, still]);

  return (
    <textarea
      ref={ref}
      data-nogrid
      data-wraps={wraps || undefined}
      rows={1}
      aria-label="Cell editor"
      className="gs-editor"
      style={{ left, top, pointerEvents: inBar ? "none" : undefined }}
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
