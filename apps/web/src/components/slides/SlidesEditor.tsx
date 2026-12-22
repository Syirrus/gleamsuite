"use client";
import * as React from "react";
import { spellLabel, useSpellcheck } from "@/lib/spellcheck";
import { useRouter } from "next/navigation";
import * as Y from "yjs";
import { ChevronDown, Download, MonitorPlay, Palette, Play, Plus, Printer, SlidersHorizontal, Upload } from "lucide-react";
import {
  SLIDE_H,
  SLIDE_W,
  extractJson,
  newId,
  type AITaskDef,
  type MasterSlide,
  type SlideElement,
  type SlideLayout,
  type SlideTheme,
  layoutElements,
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
import { MasterDialog, MediaUrlDialog, ThemeDialog } from "./dialogs";
import { publishSlidePresence, useSlidePeers } from "./presence";
import {
  DEFAULT_MASTER,
  LAYOUTS,
  LOCAL_ORIGIN,
  addSlide,
  appendOutline,
  applyLayout,
  buildSlide,
  clamp,
  clampBox,
  clean,
  deleteSlide,
  duplicateSlide,
  isLayout,
  metaMap,
  moveSlide,
  nextZ,
  putElements,
  readMaster,
  readSlides,
  readThemeId,
  removeElements,
  reorderZ,
  replaceElements,
  setMaster,
  setSlideField,
  slidesArray,
  type OutlineEntry,
  type SlideData,
  setTransition,
  setSkip,
  hasText,
  arrangeElements,
} from "./model";
import { createSlideAgent, type SlideAgentState } from "./agent";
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
      clean({
        id: newId(),
        type,
        z: elements.length + 1,
        ...clampBox({ x: num(e.x, 60), y: num(e.y, 60), w: num(e.w, 320), h: num(e.h, 80) }),
        text: content || undefined,
        role: type === "text" ? role : undefined,
        fontSize: clamp(Math.round(num(e.fontSize, role === "title" ? 36 : 20)), 8, 120),
        bold: e.bold === true ? true : undefined,
        align,
      }),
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
  const slidesVersion = useYObserve(slidesY);
  const metaVersion = useYObserve(metaY);
  const slides = React.useMemo<SlideData[]>(() => (doc ? readSlides(doc) : []), [doc, slidesVersion]);
  const master = React.useMemo<MasterSlide>(() => (doc ? readMaster(doc) : DEFAULT_MASTER), [doc, metaVersion]);
  const themeId = React.useMemo(() => (doc ? readThemeId(doc) : ""), [doc, metaVersion]);

  const [currentId, setCurrentId] = React.useState<string | null>(null);
  const [selection, setSelection] = React.useState<string[]>([]);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [dialog, setDialog] = React.useState<{ kind: "master" } | { kind: "theme" } | { kind: "url"; media: MediaKind } | null>(null);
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

  const undoManager = React.useRef<Y.UndoManager | null>(null);
  React.useEffect(() => {
    if (!slidesY || !metaY || readOnly) return;
    const manager = new Y.UndoManager([slidesY, metaY], { trackedOrigins: new Set([LOCAL_ORIGIN]) });
    undoManager.current = manager;
    return () => {
      manager.destroy();
      undoManager.current = null;
    };
  }, [slidesY, metaY, readOnly]);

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
  };

  const step = (delta: number) => {
    const next = slides[clamp(index + delta, 0, slides.length - 1)];
    if (next) goTo(next.id);
  };

  const commit = (elements: SlideElement[]) => {
    if (canEdit && current) putElements(doc, current.id, elements);
  };

  const patchSelected = (patch: Partial<SlideElement>) => commit(selected.map((e) => ({ ...e, ...patch })));

  const insertElement = (slideId: string, partial: Omit<SlideElement, "id" | "z">): string | null => {
    if (!canEdit) return null;
    const slide = readSlides(doc).find((s) => s.id === slideId);
    if (!slide) return null;
    const el: SlideElement = { ...partial, id: newId(), z: nextZ(slide) };
    putElements(doc, slideId, [el]);
    if (slideId === current?.id) setSelection([el.id]);
    return el.id;
  };

  const insertShape = (type: "text" | "rect" | "ellipse") => {
    if (!current) return;
    if (type === "text") {
      const created = insertElement(current.id, { type, x: 330, y: 240, w: 300, h: 60, text: "Text", fontSize: 24 });
      if (created) setEditingId(created);
    } else if (type === "rect") {
      insertElement(current.id, { type, x: 380, y: 195, w: 200, h: 150 });
    } else {
      insertElement(current.id, { type, x: 390, y: 180, w: 180, h: 180 });
    }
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
    removeElements(doc, current.id, liveSelection);
    setSelection([]);
  };

  const pasteElements = (elements: SlideElement[], offset: number) => {
    if (!canEdit || !current || elements.length === 0) return;
    let z = nextZ(current);
    const copies = [...elements]
      .sort((a, b) => a.z - b.z)
      .map((e) => ({ ...e, id: newId(), z: z++, ...clampBox({ x: e.x + offset, y: e.y + offset, w: e.w, h: e.h }) }));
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

  const undo = () => undoManager.current?.undo();
  const redo = () => undoManager.current?.redo();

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
      // Bold, italic, underline and strikethrough on the selected boxes, as in Google Slides.
      const textual = selected.filter(hasText);
      const style = mod && !e.altKey ? ({ b: "bold", i: "italic", u: "underline" } as const)[key as "b" | "i" | "u"] : undefined;
      const strike = mod && e.shiftKey && key === "x" ? "strike" : (e.altKey && e.shiftKey && e.code === "Digit5" ? "strike" : undefined);
      const toggle = (!e.shiftKey && style) || strike;
      if (toggle && canEdit && textual.length) {
        e.preventDefault();
        const on = !textual[0]![toggle];
        commit(textual.map((el) => ({ ...el, [toggle]: on || undefined })));
        return;
      }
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
        setSelection([]);
        return;
      }
      const arrows: Record<string, [number, number]> = {
        arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1],
      };
      const arrow = arrows[key];
      if (arrow) {
        e.preventDefault();
        if (selected.length && canEdit) {
          const amount = e.shiftKey ? 10 : 1;
          commit(selected.map((el) => ({ ...el, x: el.x + arrow[0] * amount, y: el.y + arrow[1] * amount })));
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
      const text = selected.map((el) => el.text ?? "").filter(Boolean).join("\n") || "Slide elements";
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

  const exportPptx = async () => {
    if (!collab) return;
    toast("Preparing the PowerPoint file");
    try {
      const { buildPptx } = await import("./exportPptx");
      const { blob, skipped } = await buildPptx(slides, master, collab.file.name);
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
        if (replace) arr.delete(0, arr.length);
        arr.push(result.slides.map((s) => buildSlide(s)));
      }, LOCAL_ORIGIN);
      const n = result.slides.length;
      toast(
        `Imported ${n} ${n === 1 ? "slide" : "slides"}.${result.skipped.length ? ` Left out: ${result.skipped.join(", ")}.` : ""} Fonts, themes and animations are not carried over.`,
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
      const { blob } = await buildPptx(slides, master, collab.file.name);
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

  const agentState = React.useRef<SlideAgentState>({ slides, master, currentId, selection: liveSelection, title: "" });
  React.useEffect(() => {
    agentState.current = { slides, master, currentId: current?.id ?? null, selection: liveSelection, title: collab?.file.name ?? "" };
  });
  const agentApplied = React.useRef<(id: string | null) => void>(() => {});
  React.useEffect(() => {
    agentApplied.current = (id) => {
      setSelection([]);
      if (id) goTo(id);
    };
  });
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
          { label: "Download as PowerPoint (.pptx)", icon: <Download size={14} />, onSelect: () => void exportPptx() },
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
      onUndo={undo}
      onRedo={redo}
      onInsert={insertShape}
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
                  peerSelections={peerSelections}
                  onDropFiles={(files, at) => void insertFiles(files, at)}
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
