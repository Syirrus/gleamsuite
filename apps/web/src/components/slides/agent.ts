import * as React from "react";
import type * as Y from "yjs";
import { slideTools, type SlideAgentState } from "@gleamsuite/core/slides";
import type { AgentConfig } from "@/components/editor/EditorChrome";
import { drawingsOf } from "@/lib/drawings";
import { browserEasel } from "@/lib/easel";
import { SlideAgentPreview } from "./AgentPreview";

/** The editing assistant of a deck that is open in this browser. */
export function createSlideAgent(fileId: string, doc: Y.Doc, state: () => SlideAgentState, onApplied: (newSlideId: string | null) => void): AgentConfig {
  const tools = slideTools({ fileId, doc, state, drawings: drawingsOf(fileId), easel: browserEasel, onApplied });
  return {
    ...tools,
    imagesLabel: "Show the model a picture of this slide",
    preview: (calls) => {
      const { text, image, changes, master, moved } = tools.preview(calls);
      return { text, image, view: React.createElement(SlideAgentPreview, { changes, master, moved }) };
    },
  };
}
