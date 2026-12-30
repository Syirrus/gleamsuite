"use client";
import * as React from "react";
import { spellLabel, useSpellcheck } from "@/lib/spellcheck";
import { useRouter } from "next/navigation";
import * as Y from "yjs";
import type { Editor } from "@tiptap/core";
import { ChevronDown, Download, MonitorPlay, Palette, Play, Plus, Printer, SlidersHorizontal, Upload } from "lucide-react";
import {
  SLIDE_H,
  SLIDE_W,
  canJoin,
  copyElements,
  extractJson,
  facingSides,
  fromMarkdown,
  insertRows,
  joinPoint,
  moveElements,
  newId,
  spansIn,
  styleBox,
  suggestKind,
  tableSpans,
  tableTexts,
  withParas,
  withEnds,
  withText,
  type AITaskDef,
  type MasterSlide,
  type SlideChart,
  type SlideElement,
  type SlideLayout,
  type SlideLine,
  type SlideTable,
  type SlideTheme,
  type ShapeChoice,
  layoutElements,
  shapeFields,
} from "@gleamsuite/core";
import { Button, Menu, useToast } from "@gleamsuite/ui";
import { EditorChrome } from "@/components/editor/EditorChrome";
import { downloadBlob, errorMessage, uploadMedia } from "@/lib/api";
import { useCollab, useYObserve } from "@/lib/collab";
import { useImportOnOpen } from "@/lib/importOnOpen";
import { downloadAsPdf, usePdfDownload } from "@/lib/pdf";
import { useTemplateOnOpen } from "@/lib/templates";
import { Filmstrip, type FilmstripPeer } from "./Filmstrip";
import { Stage } from "./Stage";
import { SlidesToolbar, type MediaKind } from "./SlidesToolbar";
import { MasterDialog, MediaUrlDialog, PowerPointDialog, ThemeDialog } from "./dialogs";
import { textShortcut, useTextTools } from "./textTools";
import type { CellMove } from "./SlideTextEditor";
import { selectedRange, type CellSelection } from "./TableOverlay";
import {
  cellId, tableLayout, DEFAULT_MASTER, LAYOUTS, LOCAL_ORIGIN, addSlide, appendOutline, applyLayout, buildSlide, clamp, clampBox, clean, deleteSlide,
  duplicateSlide, isLayout, metaMap, moveSlide, nextZ, putElements, readMaster, readSlides, readThemeId, removeElements, reorderZ, replaceElements,
  setMaster, setSlideField, slidesArray, boxById, cellsMap, putBoxes, setTransition, setSkip, flyingCharts, hasText, isChart, isNoColor, slideChartLoses, writeText, chartOfRows, insertChart, arrangeElements,
  type OutlineEntry, type SlideAgentState, type SlideData,
} from "@gleamsuite/core/slides";
import { newShape } from "./shapeTools";
import { TableMenu, copiedTable, tableElement } from "./tableTools";
import { ChartTools, NumbersDialog, SheetChartDialog, withNumbers } from "./chartTools";
import { useFreshNumbers } from "./chartNumbers";
import { publishSlidePresence, useSlidePeers } from "./presence";
import { ASSISTANT_ORIGIN } from "@gleamsuite/core/sync";
import { createSlideAgent } from "./agent";
import "./slides.css";
import { useFileActions } from "@/components/editor/fileActions";
import { alt, mod, useShortcuts, type ShortcutRows } from "@/components/editor/Shortcuts";

const CLIP_TYPE = "application/x-gleamsuite-slides";
const SLIDES_SHORTCUTS: ShortcutRows = [
  ["Undo / redo", `${mod("Z")} / ${mod("Y")}`],
  ["Select everything on the slide", mod("A")],
  ["Copy / cut / paste elements", `${mod("C")} / ${mod("X")} / ${mod("V")}`],
  ["Duplicate the selection, or the slide", mod("D")],
  ["Bold / italic / underline", `${mod("B")} / ${mod("I")} / ${mod("U")}`],
  ["Strikethrough", mod("Shift + X")],
  ["Link", mod("K")],
  ["Open a link while editing text", `Hold ${mod("click")}`],
  ["Edit the text of the selected box", "Double-click, or Enter"],
  ["Numbered / bulleted list", `${mod("Shift + 7")} / ${mod("Shift + 8")}`],
  ["Start a list", "Type - or 1. and a space"],
  ["List level in / out", "Tab / Shift + Tab"],
  ["Table: next / previous cell", "Tab / Shift + Tab (Tab in the last cell adds a row)"],
  ["Table: select several cells", "Drag across them, or Shift + click"],
  ["New line in the same list item", "Shift + Enter"],
  ["Join two shapes", "Select both, then pick a line or arrow"],
  ["Attach a line to a shape", `Drag an end onto it (hold ${alt} to leave it free)`],
  ["Draw a line level, upright or at 45°", "Hold Shift"],
  ["Skip a slide when presenting", "Right-click it in the slide list"],
  ["Move the selection", "Arrow keys (Shift for bigger steps)"],
  ["Rotate freely while dragging the handle", `Hold ${alt}`],
  ["Delete the selection, or the slide in the list", "Delete or Backspace"],
  ["Previous / next slide", "Arrow keys with nothing selected, or Page Up / Page Down"],
  ["Deselect", "Esc"],
  ["Presenting: next / previous", "Space, Enter or → / Backspace or ←"],
  ["Presenting: first / last slide", "Home / End"],
  ["Presenting: laser pointer", "L"],
  ["Presenting: black or white screen", "B / W"],
  ["Presenting: end", "Esc"],
  ["This list", mod("/")],
];

let clipboardMemory: { text: string; elements: SlideElement[] } | null = null;

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
    !!target.closest("dialog, [role=menu]")
  );
}

function mediaKind(file: File): MediaKind | null {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("audio/")) return "audio";
  return null;
}

function imageSize(src: string): Promise<{ w: number; h: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth && img.naturalHeight ? { w: img.naturalWidth, h: img.naturalHeight } : null);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

const DEFAULT_SIZE: Record<MediaKind, { w: number; h: number }> = {
  image: { w: 400, h: 300 },
  video: { w: 480, h: 270 },
  audio: { w: 360, h: 54 },
};

const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

/** Turns a model's layout answer into safe elements, or null when it is unusable. */
function parseLayoutAnswer(text: string): { layout: SlideLayout; elements: SlideElement[] } | null {
  const raw = extractJson<{ layout?: unknown; elements?: unknown }>(text);
  if (!raw || !Array.isArray(raw.elements)) return null;
  const elements: SlideElement[] = [];
  for (const item of raw.elements.slice(0, 12)) {
    if (!item || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    const type = e.type === "rect" || e.type === "ellipse" ? e.type : "text";
    const role = e.role === "title" || e.role === "subtitle" || e.role === "body" ? e.role : undefined;
    const align = e.align === "left" || e.align === "center" || e.align === "right" ? e.align : undefined;
    const content = typeof e.text === "string" ? e.text.slice(0, 2000) : "";
    if (type === "text" && !content.trim()) continue;
    elements.push(
      clean(withParas({
        id: newId(),
        type,
        z: elements.length + 1,
        ...clampBox({ x: num(e.x, 60), y: num(e.y, 60), w: num(e.w, 320), h: num(e.h, 80) }),
        role: type === "text" ? role : undefined,
        fontSize: clamp(Math.round(num(e.fontSize, role === "title" ? 36 : 20)), 8, 120),
        bold: e.bold === true ? true : undefined,
        align,
      } as SlideElement, fromMarkdown(content, { lists: role !== "title" }))),
    );
  }
  if (elements.length === 0) return null;
  return { layout: isLayout(raw.layout) ? raw.layout : "blank", elements };
}

function parseOutlineAnswer(text: string): OutlineEntry[] | null {
  const raw = extractJson<{ slides?: unknown }>(text);
  if (!raw || !Array.isArray(raw.slides)) return null;
  const entries: OutlineEntry[] = [];
  for (const item of raw.slides.slice(0, 40)) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    const title = typeof s.title === "string" ? s.title.trim().slice(0, 300) : "";
    const bullets = Array.isArray(s.bullets) ? s.bullets.filter((b): b is string => typeof b === "string" && !!b.trim()).slice(0, 12) : [];
    if (!title && bullets.length === 0) continue;
    entries.push({ title: title || "Untitled", bullets, notes: typeof s.notes === "string" ? s.notes : "" });
  }
  return entries.length ? entries : null;
}

function NotesBox({ value, readOnly, onChange }: { value: string; readOnly: boolean; onChange: (v: string) => void }) {
  const [draft, setDraft] = React.useState<string | null>(null);
  const [spell] = useSpellcheck();
  return (
    <textarea
      spellCheck={spell}
      aria-label="Speaker notes"
      placeholder={readOnly ? "No speaker notes" : "Speaker notes"}
      readOnly={readOnly}
      value={draft ?? value}
      onFocus={() => setDraft(value)}
      onChange={(e) => {
        setDraft(e.target.value);
        onChange(e.target.value);
      }}
      onBlur={() => setDraft(null)}
      className="no-print h-24 w-full shrink-0 resize-none border-t border-border bg-surface px-4 py-2 text-sm text-text placeholder:text-muted focus:outline-none"
    />
  );
}

export default function SlidesEditor({ id }: { id: string }) {
  const state = useCollab(id);
  const collab = state.collab;
  const doc = collab?.doc ?? null;
  const readOnly = collab?.readOnly ?? true;
  const router = useRouter();
  const toast = useToast();
  const [spell, toggleSpell] = useSpellcheck();

  const slidesY = React.useMemo(() => (doc ? slidesArray(doc) : null), [doc]);
  const metaY = React.useMemo(() => (doc ? metaMap(doc) : null), [doc]);
  const cellsY = React.useMemo(() => (doc ? cellsMap(doc) : null), [doc]);
  const slidesVersion = useYObserve(slidesY);
  const metaVersion = useYObserve(metaY);
  const cellsVersion = useYObserve(cellsY);
  const slides = React.useMemo<SlideData[]>(() => (doc ? readSlides(doc) : []), [doc, slidesVersion, cellsVersion, metaVersion]);
  const master = React.useMemo<MasterSlide>(() => (doc ? readMaster(doc) : DEFAULT_MASTER), [doc, metaVersion]);
  const themeId = React.useMemo(() => (doc ? readThemeId(doc) : ""), [doc, metaVersion]);

  const [currentId, setCurrentId] = React.useState<string | null>(null);
  const [selection, setSelection] = React.useState<string[]>([]);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [cells, setCells] = React.useState<CellSelection | null>(null);
  /** The kind of line the next press on the slide draws. */
  const [drawing, setDrawing] = React.useState<SlideLine | null>(null);
  const [dialog, setDialog] = React.useState<{ kind: "master" } | { kind: "theme" } | { kind: "url"; media: MediaKind } | { kind: "chart" } | { kind: "numbers"; id?: string } | { kind: "powerpoint"; flies: boolean; loses: string[] } | null>(null);
  const lastIndex = React.useRef(0);

  const foundIndex = slides.findIndex((s) => s.id === currentId);
  const index = foundIndex >= 0 ? foundIndex : Math.min(lastIndex.current, slides.length - 1);
  const current: SlideData | undefined = slides[index];

  React.useEffect(() => {
    if (index >= 0) lastIndex.current = index;
    if (current && current.id !== currentId) setCurrentId(current.id);
  }, [index, current, currentId]);

  const liveSelection = React.useMemo(
    () => selection.filter((sel) => current?.elements.some((e) => e.id === sel)),
    [selection, current],
  );
  const selected = React.useMemo(
    () => (current ? current.elements.filter((e) => liveSelection.includes(e.id)) : []),
    [current, liveSelection],
  );

  /** The table that is selected on its own, and its selected cells: the one being edited, or those marked together. */
  const table = selected.length === 1 && selected[0]!.table ? selected[0] : undefined;
  const range = React.useMemo(() => selectedRange(table, editingId && cellId(editingId) ? [editingId, editingId] : cells), [table, cells, editingId]);
  /** What the text and colour tools work on: boxes, and the cells of tables. */
  const boxes = React.useMemo(
    () => selected.flatMap((el) => {
      if (!el.table) return [el];
      const within = el === table && range ? new Set(spansIn(el.table, range).map((s) => `${s.r},${s.c}`)) : null;
      return tableLayout(el, master).cells.filter((c) => !within || within.has(`${c.r},${c.c}`)).map((c) => c.el);
    }),
    [selected, table, range, master],
  );
  // Whatever was being edited or marked may be taken away by someone else, or by a change to the table.
  React.useEffect(() => {
    if (editingId && current && !boxById(current, editingId, master)) setEditingId(null);
    if (cells && !selectedRange(table, cells)) setCells(null);
  }, [editingId, cells, current, table, master]);

  const undoManager = React.useRef<Y.UndoManager | null>(null);
  React.useEffect(() => {
    if (!slidesY || !metaY || !cellsY || readOnly) return;
    const manager = new Y.UndoManager([slidesY, metaY, cellsY], { trackedOrigins: new Set([LOCAL_ORIGIN, ASSISTANT_ORIGIN]) });
    undoManager.current = manager;
    return () => {
      manager.destroy();
      undoManager.current = null;
    };
  }, [slidesY, metaY, cellsY, readOnly]);

  const awareness = collab?.awareness ?? null;
  const selectionKey = liveSelection.join(",");
  React.useEffect(() => {
    if (awareness) publishSlidePresence(awareness, current?.id ?? null, selectionKey ? selectionKey.split(",") : []);
  }, [awareness, current?.id, selectionKey]);

  const peers = useSlidePeers(awareness);
  const peersBySlide = React.useMemo(() => {
    const map = new Map<string, FilmstripPeer[]>();
    for (const p of peers) {
      if (!p.slideId) continue;
      map.set(p.slideId, [...(map.get(p.slideId) ?? []), p]);
    }
    return map;
  }, [peers]);
  const peerSelections = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const p of peers) if (p.slideId === current?.id) for (const el of p.elements) map.set(el, p.color);
    return map;
  }, [peers, current?.id]);

  /* ----------------------------- Actions ----------------------------- */

  const canEdit = !!doc && !readOnly;

  const goTo = (slideId: string) => {
    if (slideId === current?.id) return;
    setCurrentId(slideId);
    setSelection([]);
    setEditingId(null);
    setDrawing(null);
  };

  const step = (delta: number) => {
    const next = slides[clamp(index + delta, 0, slides.length - 1)];
    if (next) goTo(next.id);
  };

  const commit = (elements: SlideElement[]) => {
    if (canEdit && current) putBoxes(doc, current.id, elements);
  };

  const patchSelected = (patch: Partial<SlideElement>) => {
    // Its own step to undo, also while text is being edited.
    if (editingId) undoManager.current?.stopCapturing();
    // The lines of a table belong to all of it, and are written before its cells, which take the rest.
    if ("stroke" in patch) commit(selected.filter((e) => e.table).map((e) => ({ ...e, stroke: patch.stroke })));
    const { stroke, strokeWidth, dash, color, ...rest } = patch;
    const pen = { ...("stroke" in patch ? { stroke } : {}), ...("strokeWidth" in patch ? { strokeWidth } : {}), ...("dash" in patch ? { dash } : {}) };
    commit(boxes.flatMap((e) => {
      if (e.type === "line") return Object.keys(pen).length ? [{ ...e, ...pen, ...(isNoColor(pen.stroke ?? e.stroke) ? { stroke: undefined } : {}) }] : [];
      if (e.chart) return "fill" in patch || "color" in patch ? [{ ...e, ...("fill" in patch ? { fill: patch.fill } : {}), ...("color" in patch ? { color } : {}) }] : [];
      if (!hasText(e)) return [];
      // A width or dashes need a border to show on.
      const edge = cellId(e.id) ? {} : "stroke" in pen || !Object.keys(pen).length || !isNoColor(e.stroke) ? pen : { stroke: master.bodyColor, ...pen };
      const next = { ...e, ...rest, ...edge };
      return ["color" in patch ? styleBox(next, { color }) : next];
    }));
    if (editingId) undoManager.current?.stopCapturing();
  };

  const [textEditor, setTextEditor] = React.useState<Editor | null>(null);
  /** Spoken words go into the text being edited, or at the end of the one box that is selected. */
  const opened = React.useRef<Editor | null>(null);
  React.useLayoutEffect(() => {
    opened.current = textEditor;
  });
  const placeToSpeak = async () => {
    if (!opened.current) {
      const box = boxes.length === 1 ? boxes[0]! : null;
      if (!box || !hasText(box)) return "Click into a text box first, then press the microphone.";
      setEditingId(box.id);
      for (let i = 0; i < 30 && !opened.current; i++) await new Promise((done) => setTimeout(done, 16));
      // It opens with all of its text selected, which the first word would replace.
      const now = opened.current as Editor | null;
      now?.commands.setTextSelection(now.state.doc.content.size - 1);
    }
    return (opened.current as Editor | null)?.view.dom ?? null;
  };
  const text = useTextTools({ editor: textEditor, selected: boxes, master, onCommit: commit });
  // The words typed into a box from opening to closing it are one step to undo.
  React.useEffect(() => {
    const manager = undoManager.current;
    if (!manager || !editingId) return;
    const pause = manager.captureTimeout;
    manager.stopCapturing();
    manager.captureTimeout = Infinity;
    return () => {
      manager.captureTimeout = pause;
      manager.stopCapturing();
    };
  }, [editingId]);

  const insertElement = (slideId: string, partial: Omit<SlideElement, "id" | "z">): string | null => {
    if (!canEdit) return null;
    const slide = readSlides(doc).find((s) => s.id === slideId);
    if (!slide) return null;
    const el: SlideElement = { ...partial, id: newId(), z: nextZ(slide) };
    putElements(doc, slideId, [el]);
    if (slideId === current?.id) setSelection([el.id]);
    return el.id;
  };

  const insertText = () => {
    const created = current && insertElement(current.id, { type: "text", x: 330, y: 240, w: 300, h: 60, text: "Text", fontSize: 24 });
    if (created) setEditingId(created);
  };

  const insertShape = (choice: ShapeChoice) => {
    if (!current) return;
    const shape = newShape(choice);
    // Several shapes added one after the other do not hide each other.
    const taken = (by: number) => current.elements.some((e) => Math.abs(e.x + e.w / 2 - (shape.x + shape.w / 2 + by)) < 8 && Math.abs(e.y + e.h / 2 - (shape.y + shape.h / 2 + by)) < 8);
    let by = 0;
    while (by < 160 && taken(by)) by += 24;
    insertElement(current.id, { ...shape, x: shape.x + by, y: shape.y + by });
  };

  const changeShape = (choice: ShapeChoice) => commit(selected.map((e) => ({ ...e, ...shapeFields(choice) })));

  /** The two selected elements a line can join, in the order they were selected. */
  const pair = liveSelection.length === 2 && selected.every(canJoin) ? liveSelection.map((sel) => selected.find((e) => e.id === sel)!) : null;
  const insertLine = (line: SlideLine) => {
    if (!current) return;
    if (!pair) {
      setSelection([]);
      setEditingId(null);
      setDrawing(line);
      return;
    }
    const [a, b] = pair as [SlideElement, SlideElement];
    const { from, to } = facingSides(a, b);
    const [p, q] = [joinPoint(a, from), joinPoint(b, to)];
    insertElement(current.id, withEnds(
      { type: "line", x: 0, y: 0, w: 0, h: 0, line: { ...line, from: { id: a.id, side: from }, to: { id: b.id, side: to } } }, { x1: p.x, y1: p.y, x2: q.x, y2: q.y },
    ));
  };
  const lineDrawn = (drawn: SlideElement | null) => {
    setDrawing(null);
    if (!drawn || !current) return;
    const { id: _id, z: _z, ...line } = drawn;
    insertElement(current.id, line);
  };
  const changeLine = (patch: Partial<SlideLine>) => commit(selected.map((e) => ({ ...e, line: clean({ ...e.line, ...patch }) })));

  const insertTable = (rows: string[][]) => {
    if (!current) return;
    const created = insertElement(current.id, tableElement(rows));
    const made = created ? readSlides(doc!).find((s) => s.id === current.id)?.elements.find((e) => e.id === created) : undefined;
    // An empty table is there to be typed into.
    if (made?.table && !rows.flat().some(Boolean)) setEditingId(tableLayout(made, master).cells[0]!.el.id);
  };

  /** The chart that is selected on its own, and whether its options are open. */
  const chart = selected.length === 1 && isChart(selected[0]!) ? selected[0] : undefined;
  const [chartOpen, setChartOpen] = React.useState<string | null>(null);
  const fresh = useFreshNumbers(current?.elements ?? [], canEdit);
  const renew = (elementId: string) => {
    const el = current?.elements.find((e) => e.id === elementId);
    const got = fresh.get(elementId);
    if (el && isChart(el) && got) commit([withNumbers(el, got)]);
  };
  const addChart = (made: SlideChart) => {
    if (!canEdit || !current) return;
    const created = insertChart(doc, current.id, made);
    if (!created) return;
    setSelection([created]);
    setChartOpen(created);
  };
  const startChart = (from: "sheet" | "rows" | "table") => {
    if (from !== "table") return setDialog(from === "sheet" ? { kind: "chart" } : { kind: "numbers" });
    if (!table?.table) return;
    try {
      const data = chartOfRows(tableTexts(table.table));
      addChart({ kind: suggestKind(data), title: "", data });
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  };

  const changeTable = (next: SlideTable) => {
    if (table) commit([{ ...table, table: next }]);
  };

  /** From one cell to the next, as the Tab and arrow keys go. Tab in the last cell adds a row. */
  const nextCell = (from: string, to: CellMove): string | null => {
    if (!canEdit || !current || !cellId(from)) return null;
    // The text of the cell was written a moment ago, so the deck is read again.
    const el = readSlides(doc).find((s) => s.id === current.id)?.elements.find((e) => e.id === cellId(from)!.element);
    if (!el?.table) return null;
    const placed = tableLayout(el, master).cells;
    const i = placed.findIndex((c) => c.el.id === from);
    const here = placed[i];
    if (!here) return null;
    if (to === "next" && i === placed.length - 1) {
      const longer = insertRows(el.table, el.table.rows.length, 1, el.table.rows.length - 1);
      if (longer === el.table) return null;
      commit([{ ...el, table: longer }]);
      return `${el.id}/${longer.rows[longer.rows.length - 1]!.id}/${longer.cols[0]!.id}`;
    }
    if (to === "next" || to === "previous") return placed[i + (to === "next" ? 1 : -1)]?.el.id ?? null;
    const row = to === "up" ? here.r - 1 : here.r + here.down;
    const span = tableSpans(el.table).owner[row]?.[here.c];
    return placed.find((c) => c.r === span?.r && c.c === span?.c)?.el.id ?? null;
  };

  /** Writes copied cells into the selected table, from the first marked cell on. Rows are not added unasked. */
  const fillCells = (rows: string[][]) => {
    if (!canEdit || !current || !table || !range) return;
    // The cell being edited was written a moment ago, so the deck is read again.
    const el = readSlides(doc).find((s) => s.id === current.id)?.elements.find((e) => e.id === table.id);
    if (!el?.table) return;
    const placed = tableLayout(el, master).cells;
    commit(rows.flatMap((row, y) => row.flatMap((value, x) => {
      const cell = placed.find((c) => c.r === range.r1 + y && c.c === range.c1 + x);
      return cell ? [withText(cell.el, value)] : [];
    })));
    if (rows.length > el.table.rows.length - range.r1 || Math.max(...rows.map((r) => r.length)) > el.table.cols.length - range.c1)
      toast("The table has fewer cells than were copied, so some were left out. Add rows or columns and paste again.");
  };

  const insertMedia = async (kind: MediaKind, src: string, slideId: string, at?: { x: number; y: number }) => {
    let size = DEFAULT_SIZE[kind];
    if (kind === "image") {
      const natural = await imageSize(src);
      if (natural) {
        const fit = Math.min(1, 560 / natural.w, 380 / natural.h);
        size = { w: Math.max(20, Math.round(natural.w * fit)), h: Math.max(20, Math.round(natural.h * fit)) };
      }
    }
    const center = at ?? { x: SLIDE_W / 2, y: SLIDE_H / 2 };
    insertElement(slideId, { type: kind, src, ...clampBox({ x: center.x - size.w / 2, y: center.y - size.h / 2, ...size }) });
  };

  const insertFiles = async (files: File[], at?: { x: number; y: number }) => {
    if (!canEdit || !current) return;
    const slideId = current.id;
    const usable = files.filter((f) => mediaKind(f));
    if (usable.length < files.length) toast("Only image, video and audio files can be added to a slide", "error");
    if (usable.length === 0) return;
    toast(usable.length === 1 ? `Uploading ${usable[0]!.name}` : `Uploading ${usable.length} files`);
    let offset = 0;
    for (const file of usable) {
      try {
        const url = await uploadMedia(id, file);
        await insertMedia(mediaKind(file)!, url, slideId, at ? { x: at.x + offset, y: at.y + offset } : undefined);
        offset += 24;
      } catch (err) {
        toast(`${file.name}: ${errorMessage(err)}`, "error");
      }
    }
  };

  const deleteSelected = () => {
    if (!canEdit || !current || liveSelection.length === 0) return;
    // With cells marked, their text goes and the table stays.
    if (table && range) return commit(boxes.filter((b) => b.text).map((b) => withText(b, "")));
    removeElements(doc, current.id, liveSelection);
    setSelection([]);
  };

  const pasteElements = (elements: SlideElement[], offset: number) => {
    if (!canEdit || !current || elements.length === 0) return;
    let z = nextZ(current);
    const copies = copyElements([...elements].sort((a, b) => a.z - b.z), newId)
      .map((e) => ({ ...e, z: z++, ...(e.type === "line" ? { x: e.x + offset, y: e.y + offset } : clampBox({ x: e.x + offset, y: e.y + offset, w: e.w, h: e.h })) }));
    putElements(doc, current.id, copies);
    setSelection(copies.map((c) => c.id));
  };

  const addNewSlide = (layout: SlideLayout, at: number) => {
    if (!canEdit) return;
    setCurrentId(addSlide(doc, layout, at));
    setSelection([]);
    setEditingId(null);
  };

  const removeSlide = (slideId: string) => {
    if (!canEdit || slides.length <= 1) return;
    deleteSlide(doc, slideId);
  };

  const copySlide = (slideId: string) => {
    if (!canEdit) return;
    const copy = duplicateSlide(doc, slideId);
    if (copy) goTo(copy);
  };

  const undo = () => (textEditor ? textEditor.chain().focus().undo().run() : undoManager.current?.undo());
  const redo = () => (textEditor ? textEditor.chain().focus().redo().run() : undoManager.current?.redo());

  /* ----------------------------- Keyboard and clipboard ----------------------------- */

  const handlers = React.useRef({ key: (_e: KeyboardEvent) => {}, copy: (_e: ClipboardEvent) => {}, paste: (_e: ClipboardEvent) => {} });
  React.useEffect(() => {
    handlers.current.key = (e) => {
      if (isTypingTarget(e.target) || !current) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      if (mod && (key === "z" || key === "y")) {
        e.preventDefault();
        if (key === "y" || e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && key === "d" && canEdit) {
        e.preventDefault();
        if (selected.length) pasteElements(selected, 16);
        else copySlide(current.id);
        return;
      }
      // Bold, lists, links and so on for the whole of the selected boxes, as in Google Slides.
      if (canEdit && textShortcut(e, text.tools)) return;
      if (mod && key === "a" && canEdit) {
        e.preventDefault();
        setSelection(current.elements.map((el) => el.id));
        return;
      }
      if (mod || e.altKey) return;

      if ((key === "delete" || key === "backspace") && canEdit) {
        if (selected.length) {
          e.preventDefault();
          deleteSelected();
        } else if (document.activeElement instanceof HTMLElement && document.activeElement.dataset.slideThumb === current.id) {
          e.preventDefault();
          removeSlide(current.id);
        }
        return;
      }
      if (key === "escape") {
        if (drawing) setDrawing(null);
        else if (cells) setCells(null);
        else setSelection([]);
        return;
      }
      if (key === "enter" && drawing) {
        // Without a pointer, the line goes in the middle and is moved from there.
        e.preventDefault();
        lineDrawn(withEnds<SlideElement>({ id: "", type: "line", x: 0, y: 0, w: 0, h: 0, z: 0, line: drawing }, { x1: 380, y1: 270, x2: 580, y2: 270 }));
        return;
      }
      // Not when Enter is pressed on a button that happens to have the focus.
      if (key === "enter" && canEdit && selected.length === 1 && hasText(selected[0]!) && !(e.target as HTMLElement).closest("button:not([data-slide-thumb]), a, summary")) {
        e.preventDefault();
        setEditingId(selected[0]!.id);
        return;
      }
      if (key === "enter" && canEdit && table && !(e.target as HTMLElement).closest("button:not([data-slide-thumb]), a, summary")) {
        e.preventDefault();
        setEditingId(boxes[0]?.id ?? null);
        return;
      }
      const arrows: Record<string, [number, number]> = {
        arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1],
      };
      const arrow = arrows[key];
      if (arrow) {
        e.preventDefault();
        if (table && cells && canEdit) {
          // The keys go through the cells; with Shift they mark more of them.
          const id = cellId(cells[1])!;
          const at = { r: table.table!.rows.findIndex((r) => r.id === id.row) + arrow[1], c: table.table!.cols.findIndex((c) => c.id === id.col) + arrow[0] };
          const [row, col] = [table.table!.rows[at.r], table.table!.cols[at.c]];
          const next = row && col ? `${table.id}/${row.id}/${col.id}` : null;
          if (next) setCells([e.shiftKey ? cells[0] : next, next]);
        } else if (selected.length && canEdit) {
          const amount = e.shiftKey ? 10 : 1;
          commit(moveElements(selected, arrow[0] * amount, arrow[1] * amount));
        } else {
          step(arrow[0] + arrow[1]);
        }
        return;
      }
      if (key === "pageup" || key === "pagedown") {
        e.preventDefault();
        step(key === "pageup" ? -1 : 1);
      }
    };

    handlers.current.copy = (e) => {
      if (isTypingTarget(e.target) || selected.length === 0) return;
      const tsv = (rows: string[][]) => rows.map((r) => r.map((t) => t.replace(/\s+/g, " ")).join("\t")).join("\n");
      if (table && range) {
        // Marked cells are copied as a table, for here and for other programs.
        const rows = tableTexts(table.table!).slice(range.r1, range.r2 + 1).map((r) => r.slice(range.c1, range.c2 + 1));
        clipboardMemory = null;
        e.clipboardData?.setData("text/plain", tsv(rows));
        const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>");
        e.clipboardData?.setData("text/html", `<table>${rows.map((r) => `<tr>${r.map((t) => `<td>${esc(t)}</td>`).join("")}</tr>`).join("")}</table>`);
        e.preventDefault();
        if (e.type === "cut") deleteSelected();
        return;
      }
      const text = selected.map((el) => (el.table ? tsv(tableTexts(el.table)) : (el.text ?? ""))).filter(Boolean).join("\n") || "Slide elements";
      clipboardMemory = { text, elements: selected };
      e.clipboardData?.setData("text/plain", text);
      e.clipboardData?.setData(CLIP_TYPE, JSON.stringify(selected));
      e.preventDefault();
      if (e.type === "cut") deleteSelected();
    };

    handlers.current.paste = (e) => {
      if (isTypingTarget(e.target) || !canEdit || !current || !e.clipboardData) return;
      const files = Array.from(e.clipboardData.files);
      if (files.length) {
        e.preventDefault();
        void insertFiles(files);
        return;
      }
      const text = e.clipboardData.getData("text/plain");
      let elements: SlideElement[] | null = null;
      try {
        const parsed: unknown = JSON.parse(e.clipboardData.getData(CLIP_TYPE) || "null");
        if (Array.isArray(parsed)) elements = parsed as SlideElement[];
      } catch {}
      // Some browsers drop custom clipboard types; the plain text tells us whether our copy is still the latest.
      if (!elements && clipboardMemory && clipboardMemory.text === text) elements = clipboardMemory.elements;
      if (elements?.length) {
        e.preventDefault();
        pasteElements(elements, 16);
        return;
      }
      const copied = copiedTable(e.clipboardData.getData("text/html"), text);
      if (table && range && (copied || text.trim())) {
        e.preventDefault();
        fillCells(copied ?? [[text.trim()]]);
      } else if (copied) {
        e.preventDefault();
        insertTable(copied);
      } else if (text.trim()) {
        e.preventDefault();
        insertElement(current.id, { type: "text", x: 180, y: 200, w: 600, h: 140, text: text.slice(0, 5000), fontSize: 20 });
      }
    };
  });

  React.useEffect(() => {
    const key = (e: KeyboardEvent) => handlers.current.key(e);
    const copy = (e: ClipboardEvent) => handlers.current.copy(e);
    const paste = (e: ClipboardEvent) => handlers.current.paste(e);
    window.addEventListener("keydown", key);
    document.addEventListener("copy", copy);
    document.addEventListener("cut", copy);
    document.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("keydown", key);
      document.removeEventListener("copy", copy);
      document.removeEventListener("cut", copy);
      document.removeEventListener("paste", paste);
    };
  }, []);

  /* ----------------------------- Present and export ----------------------------- */

  const present = (from: number) => {
    // Fullscreen must start inside the click; it survives the client-side navigation.
    void document.documentElement.requestFullscreen?.().catch(() => {});
    router.push(`/slides/${id}/present?slide=${from + 1}`);
  };

  const presenterView = () => {
    const audience = window.open(
      `/slides/${id}/present?audience=1&slide=${index + 1}`,
      `gleamsuite-audience-${id}`,
      "popup,width=1280,height=720",
    );
    if (!audience) toast("The audience window was blocked. Allow pop-ups, or open it from the presenter view.", "error");
    router.push(`/slides/${id}/present?presenter=1&slide=${index + 1}`);
  };

  /** Asks first when the charts of the deck leave a choice, or would lose something. */
  const askPptx = () => {
    const charts = slides.flatMap((s) => s.elements.filter(isChart));
    const flies = charts.length > 0 && flyingCharts(slides).some((s) => s.names.size);
    const loses = [...new Set(charts.flatMap(slideChartLoses))];
    if (flies || loses.length) setDialog({ kind: "powerpoint", flies, loses });
    else void exportPptx("real");
  };
  const exportPptx = async (charts: "real" | "fly") => {
    if (!collab) return;
    toast("Preparing the PowerPoint file");
    try {
      const { buildPptx } = await import("./exportPptx");
      const { blob, skipped } = await buildPptx(slides, master, collab.file.name, charts);
      downloadBlob(blob, `${collab.file.name}.pptx`);
      if (skipped) toast(`${skipped} image or media ${skipped === 1 ? "file" : "files"} could not be downloaded and were left out`, "error");
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  };

  const pptxInput = React.useRef<HTMLInputElement>(null);
  /** Adds the slides of a PowerPoint file; `replace` first empties the deck (used for a deck just created from an upload). */
  const importPptxFile = async (file: File, replace: boolean) => {
    if (!collab || !doc || readOnly) return;
    toast("Importing the presentation");
    try {
      const { importPptx } = await import("./importPptx");
      const result = await importPptx(await file.arrayBuffer(), (image) => uploadMedia(id, image));
      doc.transact(() => {
        const arr = slidesArray(doc);
        if (replace) for (const s of readSlides(doc)) deleteSlide(doc, s.id);
        arr.push(result.slides.map((s) => buildSlide(doc, s)));
      }, LOCAL_ORIGIN);
      const n = result.slides.length;
      toast(
        `Imported ${n} ${n === 1 ? "slide" : "slides"}.${result.skipped.length ? ` Left out: ${result.skipped.join(", ")}.` : ""}`,
      );
    } catch (err) {
      toast(`Could not import ${file.name}: ${errorMessage(err)}`, "error");
    }
  };
  // A link can carry ?import=, so a deck that already has content is only replaced after asking.
  useImportOnOpen(
    !!doc && state.synced && !readOnly,
    async (file) => {
      const untouched = slides.length <= 1 && !slides[0]?.elements.some((e) => !e.role);
      if (!untouched && !window.confirm(`Replace every slide in this presentation with "${file.name}"?`)) return;
      await importPptxFile(file, true);
    },
    (m) => toast(m, "error"),
  );

  // A deck made from a template is filled once, and only while it is still a single slide with nothing added to it.
  useTemplateOnOpen(!!doc && state.synced && !readOnly, "slides", (template) => {
    const first = slides[0];
    // Only a deck nobody has typed in yet: one slide, whose placeholders still say what a new slide says.
    const fresh = new Set(layoutElements(first?.layout ?? "title").map((e) => `${e.role}:${e.text ?? ""}`));
    if (!doc || !template.slides || slides.length !== 1 || !first || first.elements.some((e) => !e.role || !fresh.has(`${e.role}:${e.text ?? ""}`))) return;
    const { title, subtitle, outline } = template.slides;
    putElements(doc, first.id, first.elements.map((e) => (e.role === "title" ? { ...e, text: title } : e.role ? { ...e, text: subtitle } : e)));
    appendOutline(doc, outline);
  });

  const pdf = usePdfDownload();
  const fileActions = useFileActions(collab);
  const shortcuts = useShortcuts(SLIDES_SHORTCUTS);
  const downloadPdf = async () => {
    if (!collab) return;
    toast("Making the PDF");
    try {
      const { buildPptx } = await import("./exportPptx");
      // What makes the PDF draws charts in its own way, so they go there as they look here.
      const { blob } = await buildPptx(slides, master, collab.file.name, "drawn");
      await downloadAsPdf(blob, "pptx", collab.file.name);
    } catch (err) {
      toast(`Could not make the PDF: ${errorMessage(err)}`, "error");
    }
  };

  const exportPdf = () => {
    const url = `/slides/${id}/present?print=1`;
    if (!window.open(url, "_blank")) router.push(url);
  };

  /* ----------------------------- AI ----------------------------- */

  const applyAI = (task: AITaskDef, text: string) => {
    if (!canEdit) return;
    if (task.id === "slides.layout") {
      const parsed = parseLayoutAnswer(text);
      if (!parsed || !current) {
        toast("The answer was not a usable slide layout. Try again.", "error");
        return;
      }
      replaceElements(doc, current.id, parsed.layout, parsed.elements);
      setSelection([]);
    } else if (task.id === "slides.outline") {
      const entries = parseOutlineAnswer(text);
      if (!entries) {
        toast("The answer was not a usable outline. Try again.", "error");
        return;
      }
      const first = appendOutline(doc, entries);
      if (first) goTo(first);
      toast(`Added ${entries.length} ${entries.length === 1 ? "slide" : "slides"}`);
    }
  };

  const agentState = React.useRef<SlideAgentState>({ slides, master, currentId, selection: liveSelection, range, title: "" });
  React.useEffect(() => {
    agentState.current = { slides, master, currentId: current?.id ?? null, selection: liveSelection, range, title: collab?.file.name ?? "" };
  });
  const agentApplied = React.useRef<(id: string | null) => void>(() => {});
  React.useEffect(() => {
    agentApplied.current = (id) => {
      setSelection([]);
      if (id) goTo(id);
    };
  });
  // Changes that the assistant made on the server: the first new slide is shown, unless the person is writing.
  const writes = React.useRef(false);
  writes.current = !!editingId;
  React.useEffect(() => {
    if (!doc || !canEdit) return;
    const made = (tr: Y.Transaction) => {
      if (tr.origin !== ASSISTANT_ORIGIN || writes.current) return;
      const known = new Set(agentState.current.slides.map((s) => s.id));
      const added = readSlides(doc).find((s) => !known.has(s.id));
      if (added) requestAnimationFrame(() => agentApplied.current(added.id));
    };
    doc.on("afterTransaction", made);
    return () => doc.off("afterTransaction", made);
  }, [doc, canEdit]);
  const agent = React.useMemo(
    () => (doc && canEdit ? createSlideAgent(id, doc, () => agentState.current, (id) => agentApplied.current(id)) : undefined),
    [doc, canEdit],
  );

  const titleOf = (slide: SlideData) =>
    (slide.elements.find((e) => e.role === "title")?.text ?? slide.elements.find((e) => e.text)?.text ?? "").split("\n")[0] ?? "";

  const actions = collab && (
    <>
      <input
        ref={pptxInput}
        type="file"
        accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void importPptxFile(file, false);
        }}
      />
      <Menu
        trigger={
          <Button variant="ghost" size="sm">
            Deck <ChevronDown size={13} />
          </Button>
        }
        items={[
          { label: "Theme", icon: <Palette size={14} />, disabled: readOnly, onSelect: () => setDialog({ kind: "theme" }) },
          { label: "Edit master", icon: <SlidersHorizontal size={14} />, disabled: readOnly, onSelect: () => setDialog({ kind: "master" }) },
          { label: "Import PowerPoint (.pptx)", icon: <Upload size={14} />, separator: true, disabled: readOnly, onSelect: () => pptxInput.current?.click() },
          { label: "Download as PowerPoint (.pptx)", icon: <Download size={14} />, onSelect: askPptx },
          ...(pdf ? [{ label: "Download as PDF", icon: <Download size={14} />, onSelect: () => void downloadPdf() }] : []),
          { label: "Print or save as PDF", icon: <Printer size={14} />, onSelect: exportPdf },
          { label: spellLabel(spell), separator: true, onSelect: toggleSpell },
          ...fileActions.items,
          shortcuts.item,
        ]}
      />
      {fileActions.dialogs}
      {shortcuts.dialog}
      <Menu
        trigger={
          <Button size="sm" disabled={slides.length === 0}>
            <Play size={13} /> Present <ChevronDown size={13} />
          </Button>
        }
        items={[
          { label: "Present from this slide", icon: <Play size={14} />, onSelect: () => present(index) },
          { label: "Present from the beginning", onSelect: () => present(0) },
          {
            label: "Presenter view here, audience in a new window",
            icon: <MonitorPlay size={14} />,
            separator: true,
            onSelect: presenterView,
          },
        ]}
      />
    </>
  );

  const toolbar = canEdit ? (
    <SlidesToolbar
      slide={current}
      master={master}
      selected={selected}
      text={text.tools}
      onUndo={undo}
      onRedo={redo}
      onInsertText={insertText}
      onInsertShape={insertShape}
      onShape={changeShape}
      onInsertLine={insertLine}
      drawing={!!drawing}
      joins={!!pair}
      onLine={changeLine}
      onInsertTable={(rows, cols) => insertTable(Array.from({ length: rows }, () => Array<string>(cols).fill("")))}
      table={table && <TableMenu el={table} master={master} range={range} onChange={changeTable} />}
      onInsertChart={startChart}
      chart={chart && (
        <ChartTools
          el={chart} accent={master.accent} fresh={fresh.get(chart.id)} open={chartOpen === chart.id} onOpen={(open) => setChartOpen(open ? chart.id : null)}
          onChange={(next) => commit([next])} onNumbers={() => setDialog({ kind: "numbers", id: chart.id })}
        />
      )}
      onFiles={(files) => void insertFiles(files)}
      onMediaUrl={(media) => setDialog({ kind: "url", media })}
      onPatch={patchSelected}
      onOrder={(dir) => current && reorderZ(doc, current, liveSelection, dir)}
      onArrange={(how) => commit(arrangeElements(selected, how))}
      onDelete={deleteSelected}
      onLayout={(layout) => {
        if (current) applyLayout(doc, current.id, layout);
        setSelection([]);
      }}
      onBackground={(color) => current && setSlideField(doc, current.id, "background", color)}
      onTransition={(transition, all) => current && setTransition(doc, all ? null : current.id, transition)}
    />
  ) : undefined;

  return (
    <EditorChrome
      state={state}
      email={{
        attachment: async () => {
          if (!collab) return null;
          const { buildPptx } = await import("./exportPptx");
          return { blob: (await buildPptx(slides, master, collab.file.name)).blob, filename: `${collab.file.name}.pptx` };
        },
        label: "PowerPoint file",
      }}
      actions={actions}
      dictate={placeToSpeak}
      toolbar={toolbar}
      comments={{
        getAnchor: () => ({ anchor: current?.id ?? null, quote: current ? `Slide ${index + 1}` : null }),
        onSelect: (comment) => {
          if (comment.anchor && slides.some((s) => s.id === comment.anchor)) goTo(comment.anchor);
        },
      }}
      ai={{
        module: "slides",
        agent,
        getInput: (task) =>
          task.id === "slides.outline"
            ? { context: slides.map((s, i) => `${i + 1}. ${titleOf(s) || "(untitled)"}`).join("\n") }
            : {
                context: (current?.elements ?? [])
                  .filter((e) => e.text)
                  .map((e) => `[${e.role ?? e.type}] ${e.text}`)
                  .join("\n"),
                meta: { slide: `${index + 1} of ${slides.length}` },
              },
        onApply: canEdit ? applyAI : undefined,
        applyLabel: (task) => (task.id === "slides.outline" ? "Add slides" : "Apply to slide"),
      }}
    >
      {() => (
        <div className="absolute inset-0 flex">
          <Filmstrip
            slides={slides}
            master={master}
            currentId={current?.id ?? null}
            readOnly={!canEdit}
            peers={peersBySlide}
            onSelect={goTo}
            onAdd={addNewSlide}
            onDuplicate={copySlide}
            onSkip={(slideId, skip) => canEdit && setSkip(doc, slideId, skip)}
            onDelete={removeSlide}
            onMove={(from, to) => canEdit && moveSlide(doc, from, to)}
          />
          <div className="flex min-w-0 flex-1 flex-col">
            {current ? (
              <>
                <Stage
                  slide={current}
                  master={master}
                  number={index + 1}
                  readOnly={!canEdit}
                  selection={liveSelection}
                  onSelect={setSelection}
                  editingId={editingId}
                  onEdit={setEditingId}
                  onCommit={commit}
                  onText={(elementId, paras) => (canEdit ? writeText(doc, current.id, elementId, paras) : null)}
                  onTextEditor={setTextEditor}
                  onLink={text.openLink}
                  cells={cells}
                  range={range}
                  onCells={setCells}
                  onCellMove={nextCell}
                  onPasteCells={(data) => {
                    const rows = copiedTable(data.getData("text/html"), data.getData("text/plain"));
                    if (rows) fillCells(rows);
                    return !!rows;
                  }}
                  peerSelections={peerSelections}
                  onDropFiles={(files, at) => void insertFiles(files, at)}
                  drawing={canEdit ? drawing : null}
                  onDrawn={lineDrawn}
                  onChart={setChartOpen}
                  newer={new Set(fresh.keys())}
                  onRenew={renew}
                />
                <NotesBox
                  key={current.id}
                  value={current.notes}
                  readOnly={!canEdit}
                  onChange={(notes) => canEdit && setSlideField(doc, current.id, "notes", notes)}
                />
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-muted">
                <p>This presentation has no slides.</p>
                {canEdit && (
                  <Menu
                    trigger={
                      <Button>
                        <Plus size={15} /> New slide
                      </Button>
                    }
                    items={LAYOUTS.map((l) => ({ label: l.label, onSelect: () => addNewSlide(l.id, 0) }))}
                  />
                )}
              </div>
            )}
          </div>

          {canEdit && text.dialog}
          {dialog?.kind === "master" && canEdit && (
            <MasterDialog
              master={master}
              preview={current}
              number={index + 1}
              onSave={(next) => setMaster(doc, next)}
              onClose={() => setDialog(null)}
            />
          )}
          {dialog?.kind === "theme" && canEdit && (
            <ThemeDialog
              themeId={themeId}
              preview={current}
              number={index + 1}
              onPick={(theme: SlideTheme) => setMaster(doc, { ...theme.master, footer: master.footer }, theme.id)}
              onClose={() => setDialog(null)}
            />
          )}
          {dialog?.kind === "powerpoint" && <PowerPointDialog flies={dialog.flies} loses={dialog.loses} onDownload={(charts) => void exportPptx(charts)} onClose={() => setDialog(null)} />}
          {dialog?.kind === "chart" && canEdit && <SheetChartDialog onPick={addChart} onClose={() => setDialog(null)} />}
          {dialog?.kind === "numbers" && canEdit && (
            <NumbersDialog
              chart={dialog.id ? current?.elements.find((e) => e.id === dialog.id)?.chart : undefined}
              onDone={(data) => {
                const el = dialog.id && current?.elements.find((e) => e.id === dialog.id);
                if (!el) return addChart({ kind: suggestKind(data), title: "", data });
                // Numbers typed here are its own from now on.
                const { source: _, ...rest } = el.chart!;
                commit([{ ...el, chart: { ...rest, data } }]);
              }}
              onClose={() => setDialog(null)}
            />
          )}
          {dialog?.kind === "url" && canEdit && current && (
            <MediaUrlDialog
              kind={dialog.media}
              onSubmit={(url) => void insertMedia(dialog.media, url, current.id)}
              onClose={() => setDialog(null)}
            />
          )}
        </div>
      )}
    </EditorChrome>
  );
}
