import * as Y from "yjs";
import { getSchema } from "@tiptap/core";
import { DOMParser as ContentParser } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import { DOC_FRAGMENT, markdownWithCharts, type PlacedChart } from "./index";
import { ChartNode } from "./docs/schema";

/*
 * New documents from Markdown, made the same way in the browser and on the server. Reading HTML is the one part that
 * needs a page, so whoever calls this brings a reader for it.
 */

/** The parts of the Docs editor that Markdown can produce, and charts, which a template puts in between; the editor reads the result with its full set. */
const EXTENSIONS = [StarterKit.configure({ undoRedo: false }), TaskList, TaskItem.configure({ nested: true }), TableKit, ChartNode];
let schema: ReturnType<typeof getSchema> | null = null;

export interface HtmlNode {
  nodeType: number;
  nodeValue: string | null;
  childNodes: ArrayLike<HtmlNode>;
  removeChild: (child: HtmlNode) => unknown;
}
/** Line breaks between blocks are no text; taken out as the editor does it when it reads HTML. */
export function withoutBreaks(node: HtmlNode): HtmlNode {
  // Listed once: a reader without a page counts all children again each time it is asked for them.
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3 && child.nodeValue && /^(\n\s\s|\n)$/.test(child.nodeValue)) node.removeChild(child);
    else if (child.nodeType === 1) withoutBreaks(child);
  }
  return node;
}

/**
 * The saved state of a new document holding the given Markdown, base64, ready for `POST /files`. With `charts`, a line
 * that says {chart 1} becomes the first of them.
 */
export function docStateFrom(markdown: string, readHtml: (html: string) => { body: unknown }, charts?: readonly PlacedChart[]): string {
  schema ??= getSchema(EXTENSIONS);
  const json = ContentParser.fromSchema(schema).parse(withoutBreaks(readHtml(`<!doctype html><html><body>${markdownWithCharts(markdown, charts)}</body></html>`).body as HtmlNode) as never).toJSON();
  const doc = new Y.Doc();
  prosemirrorJSONToYXmlFragment(schema, json, doc.getXmlFragment(DOC_FRAGMENT));
  const bytes = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
