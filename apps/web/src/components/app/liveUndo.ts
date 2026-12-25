"use client";
import * as React from "react";
import type * as Y from "yjs";
import { ASSISTANT_ORIGIN } from "@gleamsuite/core/sync";

export interface LiveUndo {
  /** There is something of this person's to take back, by hand or by the assistant for them. */
  can: boolean;
  /** The last of it was the assistant's. */
  assistant: boolean;
  /** How often something of the assistant's was taken back. */
  taken: number;
  undo: () => void;
}
const NOTHING: LiveUndo = { can: false, assistant: false, taken: 0, undo: () => {} };
const BY = "assistant";

/** Follows what can be undone in an open file. */
export function useLiveUndo(manager: Y.UndoManager | null): LiveUndo {
  const [now, set] = React.useState(NOTHING);
  React.useEffect(() => {
    if (!manager) return set(NOTHING);
    const undo = () => void manager.undo();
    let taken = 0;
    const look = () => {
      const last = manager.undoStack.at(-1);
      const next = { can: !!last, assistant: !!last?.meta.get(BY), taken };
      set((was) => (was.undo === undo && was.can === next.can && was.assistant === next.assistant && was.taken === taken ? was : { ...next, undo }));
    };
    const added = (e: { stackItem: { meta: Map<unknown, unknown> }; origin: unknown; type: "undo" | "redo" }) => {
      if (e.type === "undo") e.stackItem.meta.set(BY, e.origin === ASSISTANT_ORIGIN);
      look();
    };
    const popped = (e: { stackItem: { meta: Map<unknown, unknown> }; type: "undo" | "redo" }) => {
      if (e.type === "undo" && e.stackItem.meta.get(BY)) taken++;
      look();
    };
    look();
    manager.on("stack-item-added", added);
    manager.on("stack-item-popped", popped);
    manager.on("stack-cleared", look);
    return () => {
      manager.off("stack-item-added", added);
      manager.off("stack-item-popped", popped);
      manager.off("stack-cleared", look);
    };
  }, [manager]);
  return now;
}
