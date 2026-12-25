"use client";
import * as React from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import type { VersionViewProps } from "@/components/editor/VersionPreview";
import { docExtensions } from "./docExtensions";
import { readPageSetup } from "@gleamsuite/core/docs";
import { PageStrips, paperVars } from "./pageSetup";
import { createVersionMarks, showVersionMarks } from "./versionMarks";
import "./docs.css";

/** An earlier version of a document on its page, with what differs from the document now marked in the text. */
export default function DocVersionView({ collab, now, marks, onChanges }: VersionViewProps) {
  const setup = React.useMemo(() => readPageSetup(collab.doc), [collab]);
  const box = React.useRef<HTMLDivElement>(null);
  const at = React.useRef(-1);
  const [count, setCount] = React.useState(0);
  const editor = useEditor(
    {
      extensions: [...docExtensions(collab, { mode: { current: { enabled: false, author: "" } }, caret: false }), createVersionMarks(now, setCount)],
      editable: false,
      editorProps: { attributes: { class: "docs-content", "aria-label": "Earlier version" } },
    },
    [collab, now],
  );

  React.useEffect(() => {
    if (editor && !editor.isDestroyed) showVersionMarks(editor.view, marks);
  }, [editor, marks]);

  React.useEffect(() => {
    const page = JSON.stringify(setup) !== JSON.stringify(readPageSetup(now));
    onChanges({
      count: count + (page ? 1 : 0),
      notes: page ? ["The page setup, header or footer differs too."] : [],
      next: count
        ? () => {
            at.current = (at.current + 1) % count;
            const spots = box.current?.querySelectorAll(`[data-ver="${at.current}"]`);
            spots?.[0]?.scrollIntoView({ block: "center", behavior: "smooth" });
          }
        : undefined,
    });
  }, [count, setup, now, onChanges]);

  return (
    <div ref={box} className="docs-scroll h-full bg-bg">
      <div className="docs-paper" style={paperVars(setup.paper)}>
        <PageStrips setup={setup}>
          <EditorContent editor={editor} />
        </PageStrips>
      </div>
    </div>
  );
}
