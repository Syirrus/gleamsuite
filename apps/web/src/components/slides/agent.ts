import * as React from "react";
import * as Y from "yjs";
import { numbersPath, readMaster, readSlides, slideTools, type SlideAgentState } from "@gleamsuite/core/slides";
import type { AgentConfig } from "@/components/editor/EditorChrome";
import { api } from "@/lib/api";
import { drawingsOf } from "@/lib/drawings";
import { browserEasel } from "@/lib/easel";
import { SlideAgentPreview } from "./AgentPreview";

/** The editing assistant of a deck that is open in this browser. */
export function createSlideAgent(fileId: string, doc: Y.Doc, state: () => SlideAgentState, onApplied: (newSlideId: string | null) => void): AgentConfig {
  const tools = slideTools({ fileId, doc, state, drawings: drawingsOf(fileId), easel: browserEasel, numbers: (from, ask) => api(numbersPath(from, ask)), onApplied });
  return {
    ...tools,
    here: () => {
      const { currentId, selection, range } = state();
      return { at: currentId, selection, range };
    },
    previewOf: async (made, calls) => {
      const copy = new Y.Doc();
      Y.applyUpdate(copy, made);
      const { title } = state();
      const then = createSlideAgent(fileId, copy, () => {
        const slides = readSlides(copy);
        return { slides, master: readMaster(copy), currentId: slides[0]?.id ?? null, selection: [], range: null, title };
      }, () => {});
      then.getInput();
      return then.preview!(calls).view;
    },
    imagesLabel: "Show it this slide",
    preview: (calls) => {
      const { text, image, changes, master, masterAfter, moved } = tools.preview(calls);
      return { text, image, view: React.createElement(SlideAgentPreview, { changes, master, masterAfter, moved }) };
    },
  };
}
