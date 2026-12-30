import * as Y from "yjs";
import { cellKey, docBlockTexts, fileShape, parseCellKey, type FormulaResult, type AIModule, type AIToolCall, type FileKind, type FileShape } from "@gleamsuite/core";
import { withFileSteps, type AgentTools, type CallApi, type DrawingStore, type FileStepTools, type RunFile } from "@gleamsuite/core/agent";
import { SheetStore, numbersOf, sheetInput, sheetTools, type NumbersAsk, type SheetNumbers } from "@gleamsuite/core/sheets";
import { measureWith, numbersPath, readMaster, readSlides, slideTools } from "@gleamsuite/core/slides";
import { parseRangeA1 } from "@gleamsuite/core/formula";
import { startFormulas } from "./formulas";
import { HttpError } from "./util";
import { ruler } from "./ruler";

/*
 * What a file's own assistant works on when this server does the work: a private copy of the document, as it was when
 * the request began. Nothing reaches the document itself from here. Once the person approves the changes, they are
 * worked out on the copy, with everything that others changed in the meantime, and handed on as one update.
 */

// Without a page to measure in, texts are measured by a table of letter widths.
measureWith(ruler);

export const MODULE_OF: Partial<Record<FileKind, AIModule>> = { doc: "docs", sheet: "sheets", slides: "slides" };

export interface OpenFile {
  id: string;
  kind: FileKind;
  name: string;
  /** The folder next to it when the person owns the file, as for copies. */
  parentId: string | null;
}

/** The changes to a document, worked out and not made yet. */
export interface WorkedOut {
  update: Uint8Array;
  /** The words and values before and after, for the log of what was changed. */
  before: FileShape | null;
  after: FileShape | null;
  /** What the person is told besides, such as cells that would not take a value. */
  notes: string[];
}

export interface FileWork {
  file: OpenFile;
  doc: Y.Doc;
  tools: FileStepTools;
  /** Makes these changes on the copy, on top of `latest`. The copy is of no use for anything else after that. */
  workOut: (latest: Uint8Array, calls: AIToolCall[]) => Promise<WorkedOut>;
  close: () => void;
}

interface Needs {
  api: CallApi;
  drawings: DrawingStore;
  here: RunFile["here"];
  /** The person's time zone, for what today and now are. */
  zone: string;
}

interface Opened {
  tools: AgentTools;
  /** Waits until there is all there is to read. */
  ready?: () => Promise<void>;
  /**
   * The changes go by the document as it was, and are then joined with what others did since, even in the same
   * paragraph. Without this they are worked out on the document as it is now, which knows its slides and cells by name.
   */
  joined?: boolean;
  close?: () => void;
}

/** The tools for one kind of file, on a document that nobody else has. */
async function toolsFor(file: OpenFile, doc: Y.Doc, { api, drawings, here, zone }: Needs, note: (text: string) => void): Promise<Opened> {
  if (file.kind === "slides") {
    const tools = slideTools({
      fileId: file.id,
      doc,
      drawings,
      numbers: (from, ask) => api(numbersPath(from, ask)),
      state: () => {
        const slides = readSlides(doc);
        const currentId = slides.some((s) => s.id === here?.at) ? here!.at! : (slides[0]?.id ?? null);
        return { slides, master: readMaster(doc), currentId, selection: here?.selection ?? [], range: here?.range ?? null, title: file.name };
      },
      onApplied: () => {},
    });
    return { tools };
  }
  if (file.kind === "sheet") {
    const store = new SheetStore({ doc, readOnly: false }, { startWorker: () => startFormulas(zone, (why) => store.giveUp(why)) });
    store.onReject = note;
    if (here?.at && store.sheets.some((t) => t.id === here.at)) store.setActiveSheet(here.at);
    const marked = parseRangeA1(here?.selection?.[0] ?? "");
    if (marked) store.selectRange(marked);
    return {
      tools: sheetTools({ fileId: file.id, store, drawings, getInput: () => sheetInput(store) }),
      ready: () => store.settled(),
      close: () => store.destroy(),
    };
  }
  if (file.kind === "doc") {
    // Only loaded for who needs it: what documents are made of takes some memory.
    const [{ DocCopy, docTools, readPageSetup, writePageSetup }, { readHtml }] = await Promise.all([import("@gleamsuite/core/docs"), import("./htmlReader")]);
    const text = new DocCopy(doc, here);
    return {
      tools: docTools({
        fileId: file.id,
        doc,
        title: () => file.name,
        state: () => text.state,
        dispatch: (tr) => text.dispatch(tr),
        readHtml,
        page: { get: () => readPageSetup(doc), set: (patch) => writePageSetup(doc, patch) },
        drawings,
        numbers: (from, ask) => api(numbersPath(from, ask)),
      }),
      joined: true,
    };
  }
  throw new Error("The assistant cannot work on this kind of file here.");
}

/** What the formulas of a spreadsheet give, as their cells show it. Knows nothing when they take too long to work out. */
export async function formulaResults(state: Uint8Array | null): Promise<FormulaResult> {
  if (!state) return () => null;
  const doc = new Y.Doc();
  const shown = new Map<string, string>();
  let store: SheetStore | undefined;
  try {
    Y.applyUpdate(doc, state);
    const sheet: SheetStore = new SheetStore({ doc, readOnly: true }, { startWorker: () => startFormulas("", (why) => sheet.giveUp(why)) });
    store = sheet;
    await sheet.settled();
    sheet.cells.forEach((cell, key) => {
      const at = cell?.v?.startsWith("=") ? parseCellKey(key) : null;
      if (at) shown.set(key, sheet.display(at.row, at.col, at.sheetId).text);
    });
  } catch {
    shown.clear();
  } finally {
    store?.destroy();
    doc.destroy();
  }
  return (sheetId, row, col) => shown.get(cellKey(sheetId, row, col)) ?? null;
}

/** The tables and charts of a spreadsheet, and the numbers asked for, for a chart in another file. */
export async function sheetNumbers(name: string, state: Uint8Array | null, ask: NumbersAsk): Promise<SheetNumbers> {
  const doc = new Y.Doc();
  let store: SheetStore | undefined;
  try {
    if (state?.length) Y.applyUpdate(doc, state);
    const sheet: SheetStore = new SheetStore({ doc, readOnly: true }, { startWorker: () => startFormulas("", (why) => sheet.giveUp(why)) });
    store = sheet;
    await sheet.settled();
    try {
      return { name, ...numbersOf(sheet, ask) };
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
  } finally {
    store?.destroy();
    doc.destroy();
  }
}

export async function openFileWork(file: OpenFile, state: Uint8Array, needs: Needs): Promise<FileWork> {
  const doc = new Y.Doc();
  if (state.length) Y.applyUpdate(doc, state);
  const notes: string[] = [];
  const { tools: own, ready, joined, close } = await toolsFor(file, doc, needs, (text) => notes.push(text));
  const end = () => {
    close?.();
    doc.destroy();
  };
  try {
    await ready?.();
  } catch (err) {
    end();
    throw err;
  }
  const tools = withFileSteps(own, { api: needs.api, file, parentId: () => file.parentId, blocks: () => docBlockTexts(doc) }, () => {});
  // What the changes count by is how the copy is now.
  tools.getInput();
  return {
    file,
    doc,
    tools,
    workOut: async (latest, calls) => {
      if (joined) {
        const was = new Y.Doc();
        if (latest.length) Y.applyUpdate(was, latest);
        const before = fileShape(file.kind, was);
        was.destroy();
        await own.apply(calls);
        if (latest.length) Y.applyUpdate(doc, latest);
        return { update: Y.encodeStateAsUpdate(doc, latest.length ? Y.encodeStateVectorFromUpdate(latest) : undefined), before, after: fileShape(file.kind, doc), notes };
      }
      if (latest.length) Y.applyUpdate(doc, latest);
      // Opening a copy may have changed it, as with the first tab of an empty spreadsheet. That is handed on as well.
      const from = latest.length ? Y.encodeStateVectorFromUpdate(latest) : undefined;
      const before = fileShape(file.kind, doc);
      await own.apply(calls);
      return { update: Y.encodeStateAsUpdate(doc, from), before, after: fileShape(file.kind, doc), notes };
    },
    close: end,
  };
}
