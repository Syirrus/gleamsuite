"use client";
import * as React from "react";
import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

const KEY = "gleamsuite.focus-mode";
const EVENT = "gs:focus-mode";

const read = () => {
  try {
    return localStorage.getItem(KEY) === "on";
  } catch {
    return false;
  }
};
const listen = (changed: () => void) => {
  window.addEventListener(EVENT, changed);
  window.addEventListener("storage", changed);
  return () => {
    window.removeEventListener(EVENT, changed);
    window.removeEventListener("storage", changed);
  };
};

const key = new PluginKey<boolean>("focusMode");

/** The blocks the selection touches, and in a list the points it touches, so a long list does not stay bright as a whole. */
function lit(state: EditorState): DecorationSet {
  const { from, to } = state.selection;
  const marks: Decoration[] = [];
  state.doc.nodesBetween(from, to, (node, pos, parent) => {
    if (parent === state.doc || node.type.name === "listItem" || node.type.name === "taskItem") {
      marks.push(Decoration.node(pos, pos + node.nodeSize, { class: "docs-lit" }));
    }
    return !node.isTextblock;
  });
  return DecorationSet.create(state.doc, marks);
}

/** Dims everything but the paragraph being written. Only what is on screen: nothing is written to the document. */
export const FocusMode = Extension.create({
  name: "focusMode",
  addProseMirrorPlugins() {
    return [
      new Plugin<boolean>({
        key,
        state: { init: () => false, apply: (tr, was) => (tr.getMeta(key) as boolean | undefined) ?? was },
        props: {
          attributes: (state): Record<string, string> => (key.getState(state) ? { class: "docs-focusing" } : {}),
          decorations: (state) => (key.getState(state) ? lit(state) : null),
        },
      }),
    ];
  },
});

/** Whether focus mode is on in this browser, and a way to switch it. Text that cannot be edited is never dimmed. */
export function useFocusMode(editor: Editor | null, canEdit: boolean): [boolean, () => void] {
  const on = React.useSyncExternalStore(listen, read, () => false);
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const want = on && canEdit;
    if (key.getState(editor.state) !== want) editor.view.dispatch(editor.state.tr.setMeta(key, want).setMeta("addToHistory", false));
  }, [editor, on, canEdit]);
  const toggle = React.useCallback(() => {
    try {
      localStorage.setItem(KEY, read() ? "off" : "on");
    } catch {
      /* private mode: nothing to remember it in */
    }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [on, toggle];
}
