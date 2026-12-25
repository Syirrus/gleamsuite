import * as Y from "yjs";
import { docBlockTexts, fileShape, type AIModule, type AIToolCall, type FileKind, type FileShape } from "@gleamsuite/core";
import { withFileSteps, type AgentTools, type CallApi, type DrawingStore, type FileStepTools, type RunFile } from "@gleamsuite/core/agent";
import { measureWith, readMaster, readSlides, slideTools } from "@gleamsuite/core/slides";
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
}

/** The tools for one kind of file, on a document that nobody else has. */
function toolsFor(file: OpenFile, doc: Y.Doc, { drawings, here }: Needs): { tools: AgentTools; close?: () => void } {
  if (file.kind === "slides") {
    const tools = slideTools({
      fileId: file.id,
      doc,
      drawings,
      state: () => {
        const slides = readSlides(doc);
        const currentId = slides.some((s) => s.id === here?.at) ? here!.at! : (slides[0]?.id ?? null);
        return { slides, master: readMaster(doc), currentId, selection: here?.selection ?? [], range: here?.range ?? null, title: file.name };
      },
      onApplied: () => {},
    });
    return { tools };
  }
  throw new Error("The assistant cannot work on this kind of file here.");
}

export function openFileWork(file: OpenFile, state: Uint8Array, needs: Needs): FileWork {
  const doc = new Y.Doc();
  if (state.length) Y.applyUpdate(doc, state);
  const { tools: own, close } = toolsFor(file, doc, needs);
  const tools = withFileSteps(own, { api: needs.api, file, parentId: () => file.parentId, blocks: () => docBlockTexts(doc) }, () => {});
  // What the changes count by is how the copy is now.
  tools.getInput();
  return {
    file,
    doc,
    tools,
    workOut: async (latest, calls) => {
      if (latest.length) Y.applyUpdate(doc, latest);
      const from = Y.encodeStateVector(doc);
      const before = fileShape(file.kind, doc);
      await own.apply(calls);
      return { update: Y.encodeStateAsUpdate(doc, from), before, after: fileShape(file.kind, doc) };
    },
    close: () => {
      close?.();
      doc.destroy();
    },
  };
}
