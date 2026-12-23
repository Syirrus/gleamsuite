"use client";
import { openCollab, type Collab } from "@/lib/collab";
import type { AgentConfig } from "@/components/editor/EditorChrome";
import { withFileTools } from "@/components/editor/fileTools";

/**
 * A file's assistant without its editor: a background copy of the document, opened the way a second tab would open
 * it, with the same agent the editor builds. A task moves here when its editor closes, and work handed over from Drive
 * starts here. What it changes reaches the document, and everyone who has it open, as it is applied.
 */
export interface BackgroundAgent {
  agent: AgentConfig;
  collab: Collab;
  close: () => void;
}

export async function openBackground(fileId: string, go: (href: string) => void): Promise<BackgroundAgent> {
  const { collab, close } = await openCollab(fileId);
  try {
    const built = await build(collab);
    return {
      agent: withFileTools(built.agent, { collab, count: { current: 0 }, go }),
      collab,
      close: () => {
        built.close();
        close();
      },
    };
  } catch (err) {
    close();
    throw err;
  }
}

async function build(collab: Collab): Promise<{ agent: AgentConfig; close: () => void }> {
  if (collab.readOnly) throw new Error("You can only view this file, so the assistant cannot change it.");
  const kind = collab.file.kind;
  if (kind === "doc") {
    const [{ Editor }, { docExtensions }, { createDocAgent }, { readPageSetup, writePageSetup }] = await Promise.all([
      import("@tiptap/react"),
      import("@/components/docs/docExtensions"),
      import("@/components/docs/agent"),
      import("@/components/docs/pageSetup"),
    ]);
    // An editor nobody sees: it is the document as the assistant's edits need it, positions and all.
    const editor = new Editor({
      element: document.createElement("div"),
      extensions: docExtensions(collab, { mode: { current: { enabled: false, author: collab.user.name } }, caret: false }),
      editable: true,
    });
    const agent = createDocAgent(collab.fileId, editor, () => collab.file.name, { get: () => readPageSetup(collab.doc), set: (patch) => writePageSetup(collab.doc, patch) });
    return { agent, close: () => editor.destroy() };
  }
  if (kind === "sheet") {
    const [{ SheetStore }, { createSheetAgent }, { sampleForAI }, { refToA1, rangeToA1 }] = await Promise.all([
      import("@/components/sheets/store"),
      import("@/components/sheets/agent"),
      import("@/components/sheets/aiSample"),
      import("@gleamsuite/core/formula"),
    ]);
    const store = new SheetStore(collab);
    const agent = createSheetAgent(store, () => {
      const { row, col } = store.anchor;
      return { context: sampleForAI(store), meta: { activeCell: refToA1(row, col), selection: rangeToA1(store.range), sheet: store.sheetName() } };
    });
    return { agent, close: () => store.destroy() };
  }
  if (kind === "slides") {
    const [{ createSlideAgent }, { readSlides, readMaster }] = await Promise.all([import("@/components/slides/agent"), import("@/components/slides/model")]);
    const doc = collab.doc;
    const agent = createSlideAgent(
      collab.fileId,
      doc,
      () => {
        const slides = readSlides(doc);
        return { slides, master: readMaster(doc), currentId: slides[0]?.id ?? null, selection: [], range: null, title: collab.file.name };
      },
      () => {},
    );
    return { agent, close: () => {} };
  }
  throw new Error("The assistant cannot work on this kind of file in the background.");
}
