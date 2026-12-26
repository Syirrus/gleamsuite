import * as React from "react";
import * as Y from "yjs";
import { sheetInput, sheetTools, type SheetStore } from "@gleamsuite/core/sheets";
import { rangeToA1 } from "@gleamsuite/core/formula";
import type { AgentConfig } from "@/components/editor/EditorChrome";
import { drawingsOf } from "@/lib/drawings";
import { SheetAgentPreview } from "./AgentPreview";
import { sheetImage } from "./snapshot";
import { copyStore } from "./store";

/** The editing assistant of a spreadsheet that is open in this browser. */
export function createSheetAgent(fileId: string, store: SheetStore, getInput: AgentConfig["getInput"] = () => sheetInput(store)): AgentConfig {
  const tools = sheetTools({ fileId, store, getInput, drawings: drawingsOf(fileId) });
  return {
    ...tools,
    here: () => ({ at: store.activeSheet, selection: [rangeToA1(store.range)] }),
    previewOf: async (made, calls) => {
      const doc = new Y.Doc();
      Y.applyUpdate(doc, made);
      const copy = copyStore(doc);
      try {
        if (copy.sheets.some((t) => t.id === store.activeSheet)) copy.setActiveSheet(store.activeSheet);
        const then = createSheetAgent(fileId, copy);
        await copy.settled();
        then.getInput();
        // Describing a formula has it worked out, for what the preview shows under it.
        calls.forEach((call, i) => then.describe(call, calls.slice(0, i)));
        await copy.settled();
        return then.preview!(calls).view;
      } finally {
        copy.destroy();
        doc.destroy();
      }
    },
    getImages: async () => {
      const image = await sheetImage(store);
      return image ? [image] : [];
    },
    imagesLabel: "Show the model a picture of the visible cells",
    preview: (calls) => {
      const { text, changes } = tools.preview(calls);
      return { text, view: React.createElement(SheetAgentPreview, changes) };
    },
  };
}
