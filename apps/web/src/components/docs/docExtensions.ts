import { Collaboration, type CollaborationOptions, type CollaborationStorage } from "@tiptap/extension-collaboration";
import { CollaborationCaret } from "@tiptap/extension-collaboration-caret";
import { Placeholder, Selection } from "@tiptap/extensions";
import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import type { Editor, Extensions } from "@tiptap/react";
import { ySyncPluginKey, yUndoPluginKey } from "@tiptap/y-tiptap";
import type * as Y from "yjs";
import { DOC_FRAGMENT, DOC_PAGE } from "@gleamsuite/core";
import { PAGE_ORIGIN, docContent } from "@gleamsuite/core/docs";
import { ASSISTANT_ORIGIN } from "@gleamsuite/core/sync";
import type { Collab } from "@/lib/collab";
import { TableOfContents, createSuggestions, type SuggestionMode } from "./extensions";
import { SmoothCaret } from "../editor/smoothCaret";
import { LetterFade } from "../editor/letterFade";
import { SpokenText } from "../editor/spokenText";
import { insertMatching } from "./agent";
import { ChartNode } from "./chartNode";
import { Find } from "./find";
import { markdownToHtml, unwrapSingleParagraph } from "@gleamsuite/core";
import { FocusMode } from "./focusMode";
import { PageGaps } from "./pageGaps";

/**
 * The link with the shared document, which only writes to it when the text here changes. The sync plugin writes on every
 * update, a moved cursor included, and what the editor adds by itself, such as the empty line to type on below a table
 * at the end, would then be saved by merely opening a file. That line is saved with the first change someone makes.
 */
const DocCollaboration = Collaboration.extend<CollaborationOptions, CollaborationStorage & { emptying: boolean }>({
  addStorage() {
    return { isDisabled: false, ...this.parent?.(), emptying: false };
  },
  addProseMirrorPlugins() {
    return (this.parent?.() ?? []).map((plugin) => {
      const { view } = plugin.spec;
      if (plugin.spec.key !== ySyncPluginKey || !view) return plugin;
      return new Plugin({
        ...plugin.spec,
        view: (editorView) => {
          const sync = view(editorView);
          return {
            ...sync,
            update: (v, before) => {
              if (this.storage.emptying || v.state.doc !== before.doc) sync.update?.(v, before);
            },
          };
        },
      });
    });
  },
  /**
   * The sync plugin holds back an empty document until it has seen one with text in it. A copy that was just opened has
   * not shown it the text yet, so a first change that empties the document would be taken for one that is still loading:
   * blank here, and unchanged for everyone else. The plugin is therefore shown the text right before it goes.
   */
  dispatchTransaction({ transaction, next }) {
    const { view } = this.editor;
    const blank = transaction.docChanged && !transaction.getMeta(ySyncPluginKey) ? view.state.schema.topNodeType.createAndFill() : null;
    if (blank && transaction.doc.eq(blank) && !transaction.before.eq(blank)) {
      this.storage.emptying = true;
      try {
        view.updateState(view.state);
      } finally {
        this.storage.emptying = false;
      }
    }
    next(transaction);
  },
});

/**
 * The browser has an undo of its own, from its menu, by shaking a phone, or with the usual keys while the cursor is
 * elsewhere on the page. It only knows what was typed and would change the text behind the editor's back, so ours runs.
 */
const BrowserUndo = Extension.create({
  name: "browserUndo",
  addProseMirrorPlugins() {
    const { editor } = this;
    return [
      new Plugin({
        props: {
          handleDOMEvents: {
            beforeinput: (view, event) => {
              if (event.inputType !== "historyUndo" && event.inputType !== "historyRedo") return false;
              event.preventDefault();
              if (view.editable) editor.commands[event.inputType === "historyUndo" ? "undo" : "redo"]();
              return true;
            },
          },
        },
      }),
    ];
  },
});

/** What can be undone in a document: also its header, footer and page numbers, and what the assistant did on the server. */
export function docUndo(editor: Editor, doc: Y.Doc): Y.UndoManager | null {
  const undo = (yUndoPluginKey.getState(editor.state) as { undoManager?: Y.UndoManager } | undefined)?.undoManager;
  if (!undo) return null;
  undo.addToScope(doc.getMap(DOC_PAGE));
  undo.addTrackedOrigin(PAGE_ORIGIN);
  undo.addTrackedOrigin(ASSISTANT_ORIGIN);
  return undo;
}

/**
 * Everything a document is made of, for the editor on screen and for the copy a background task works in.
 * `caret: false` leaves out the cursors, which a copy nobody looks at has no use for.
 */
export function docExtensions(collab: Collab, opts: { mode: { current: SuggestionMode }; caret?: boolean }): Extensions {
  return [
    ...docContent({ openLinks: collab.readOnly, toc: TableOfContents, chart: ChartNode }),
    BrowserUndo,
    PageGaps,
    Find,
    Placeholder.configure({ placeholder: collab.readOnly ? "" : "Start typing" }),
    Selection,
    createSuggestions(opts.mode),
    DocCollaboration.configure({ document: collab.doc, field: DOC_FRAGMENT }),
    // The whole user object is published: the header's presence list relies on its id.
    ...(opts.caret === false ? [] : [CollaborationCaret.configure({ provider: collab.provider, user: collab.user }), SmoothCaret, LetterFade, FocusMode, SpokenText.configure({ write: (editor, tr, from, to, text) => insertMatching(editor, tr, from, to, unwrapSingleParagraph(markdownToHtml(text))) })]),
  ];
}
