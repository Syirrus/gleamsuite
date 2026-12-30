"use client";
import * as React from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import { ASSISTANT_ORIGIN } from "@gleamsuite/core/sync";
import { hereIn } from "@/components/docs/agent";
import { docExtensions, docUndo } from "@/components/docs/docExtensions";
import type { SuggestionMode } from "@/components/docs/extensions";
import { DictateButton } from "@/components/editor/DictationMark";
import { safeLink } from "@gleamsuite/core";
import { scrolled, type FileViewProps } from "./LiveFile";
import { heightOf } from "@/lib/glide";
import "@/components/docs/docs.css";

/** Between the cursor and what lies over the text. */
const ROOM = 28;

/**
 * A document as one column of text. A tap on a paragraph puts the cursor there and brings the keyboard, as in any app
 * for notes; "Done" puts it away. Pages, headers and tools are left to the full editor.
 */
export default function DocFile({ collab, onEditing, onUndo, place }: FileViewProps) {
  const { readOnly, doc, fileId } = collab;
  const box = React.useRef<HTMLDivElement>(null);
  const [editing, setEditing] = React.useState(false);
  const mode = React.useRef<SuggestionMode>({ enabled: false, author: "" });
  const editor = useEditor(
    {
      extensions: docExtensions(collab, { mode }),
      editable: false,
      immediatelyRender: true,
      editorProps: { attributes: { class: "docs-content", "aria-label": "Document", spellcheck: "true" }, scrollMargin: ROOM, scrollThreshold: ROOM },
    },
    [collab],
  );
  const empty = useEditorState({ editor, selector: ({ editor: e }) => e.isEmpty });

  React.useEffect(() => {
    onUndo(readOnly ? null : docUndo(editor, doc));
    place.current = () => hereIn(doc, editor);
    return () => {
      onUndo(null);
      place.current = null;
    };
  }, [editor, doc, readOnly, onUndo, place]);

  // Opened again, it is where it was.
  React.useLayoutEffect(() => {
    const el = box.current!;
    el.scrollTop = scrolled.get(fileId) ?? 0;
    return () => void scrolled.set(fileId, el.scrollTop);
  }, [fileId]);

  /** Keeps the cursor in sight, between the bar at the top and the keyboard. */
  const follow = React.useCallback(() => {
    const el = box.current;
    if (!el || editor.isDestroyed || !editor.isEditable) return;
    const at = editor.view.coordsAtPos(editor.state.selection.head);
    const seen = el.getBoundingClientRect();
    const top = seen.top + parseFloat(getComputedStyle(el).paddingTop) + 8;
    const bottom = seen.top + heightOf(el) - ROOM;
    if (at.bottom > bottom) el.scrollTop += at.bottom - bottom;
    else if (at.top < top) el.scrollTop -= top - at.top;
  }, [editor]);

  const finish = React.useCallback(() => {
    if (editor.isDestroyed || !editor.isEditable) return;
    editor.view.dom.blur();
    editor.setEditable(false, false);
    setEditing(false);
    onEditing(false);
  }, [editor, onEditing]);

  /** Has to happen within the tap: a phone brings its keyboard only then. */
  const start = (at: { left: number; top: number } | null) => {
    const { view } = editor;
    editor.setEditable(true, false);
    const pos = at && view.posAtCoords(at)?.pos;
    const { doc: text, tr } = editor.state;
    view.dispatch(tr.setSelection(pos == null ? TextSelection.atEnd(text) : TextSelection.near(text.resolve(pos))));
    view.focus();
    setEditing(true);
    onEditing(true);
  };

  React.useEffect(() => {
    if (!editing) return;
    const { dom } = editor.view;
    const seen = window.visualViewport;
    const fit = () => requestAnimationFrame(follow);
    // The keyboard was put away with its own button. Speaking goes on without one.
    const left = () =>
      setTimeout(() => {
        if (document.hasFocus() && !dom.contains(document.activeElement) && !dom.hasAttribute("data-speaking") && !document.querySelector('.app-keys [aria-label="Stop recording"]')) finish();
      }, 120);
    seen?.addEventListener("resize", fit);
    editor.on("update", fit);
    dom.addEventListener("blur", left);
    return () => {
      seen?.removeEventListener("resize", fit);
      editor.off("update", fit);
      dom.removeEventListener("blur", left);
    };
  }, [editing, editor, finish, follow]);

  // What the assistant changed for this person is brought into sight.
  React.useEffect(() => {
    let before = editor.state.doc;
    let mine = false;
    const note = (tr: { origin: unknown }) => {
      if (tr.origin === ASSISTANT_ORIGIN) mine = true;
    };
    const drawn = () => {
      const now = editor.state.doc;
      const at = mine ? before.content.findDiffStart(now.content) : null;
      before = now;
      if (at === null || editor.isEditable) return;
      mine = false;
      requestAnimationFrame(() => {
        const el = box.current;
        if (!el || editor.isDestroyed) return;
        const seen = el.getBoundingClientRect();
        const { top } = editor.view.coordsAtPos(Math.min(at, editor.state.doc.content.size));
        if (top < seen.top + 80 || top > seen.bottom - 60) el.scrollBy({ top: top - seen.top - seen.height / 3, behavior: "smooth" });
      });
    };
    doc.on("beforeTransaction", note);
    editor.on("transaction", drawn);
    return () => {
      doc.off("beforeTransaction", note);
      editor.off("transaction", drawn);
    };
  }, [editor, doc]);

  const onClick = (e: React.MouseEvent) => {
    if (editing || window.getSelection()?.toString()) return;
    const target = e.target as Element;
    const link = target.closest("a[href]");
    if (link) {
      e.preventDefault();
      const href = safeLink(link.getAttribute("href") ?? undefined);
      if (href) window.open(href, "_blank", "noopener,noreferrer");
      return;
    }
    if (readOnly || target.closest(".doc-toc, .doc-chart, iframe, video")) return;
    const tick = target.closest("li[data-checked] > label");
    if (tick) {
      e.preventDefault();
      const pos = editor.view.posAtDOM(tick.parentElement!, 0) - 1;
      const node = editor.state.doc.nodeAt(pos);
      if (node?.type.name === "taskItem") editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked: !node.attrs.checked }));
      return;
    }
    // Below the last line it goes on at the end.
    const end = editor.view.dom.getBoundingClientRect().bottom;
    start(e.clientY > end ? null : { left: e.clientX, top: e.clientY });
  };

  return (
    <>
      <div ref={box} role="region" aria-label="Text of the document" tabIndex={editing ? undefined : 0} className="app-scroll app-doc" data-editing={editing || undefined} onClick={onClick}>
        <EditorContent editor={editor} />
        {empty && !editing && <p className="app-doc-empty">{readOnly ? "This document is empty." : "Nothing here yet. Tap to write, or say below what it should be about."}</p>}
      </div>
      {editing && (
        <div className="app-keys" data-text-tools>
          <DictateButton find={() => editor.view.dom} />
          <span className="flex-1" />
          <button type="button" className="app-btn" data-go onPointerDown={(e) => e.preventDefault()} onClick={finish}>
            Done
          </button>
        </div>
      )}
    </>
  );
}
