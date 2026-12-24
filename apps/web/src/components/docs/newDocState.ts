"use client";
import * as Y from "yjs";
import { generateJSON, getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import { DOC_FRAGMENT } from "@gleamsuite/core";
import { markdownToHtml } from "@gleamsuite/core";

/** The parts of the Docs editor that Markdown can produce; the editor reads the result with its full set. */
const EXTENSIONS = [StarterKit.configure({ undoRedo: false }), TaskList, TaskItem.configure({ nested: true }), TableKit];

/** The saved state of a new document holding the given Markdown, base64, ready for `POST /files`. */
export function docStateFromMarkdown(markdown: string): string {
  const json = generateJSON(markdownToHtml(markdown), EXTENSIONS);
  const doc = new Y.Doc();
  prosemirrorJSONToYXmlFragment(getSchema(EXTENSIONS), json, doc.getXmlFragment(DOC_FRAGMENT));
  const bytes = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
