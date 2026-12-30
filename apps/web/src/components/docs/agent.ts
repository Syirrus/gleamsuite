import * as React from "react";
import * as Y from "yjs";
import type { Editor } from "@tiptap/core";
import { DOMSerializer, type Fragment, type Node as PMNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { DocCopy, MAX_PICTURES, contentOf, docTools, insertMatching as insertContent, placeIn, readPageSetup, writePageSetup, type DocAgentHost, type HtmlReader } from "@gleamsuite/core/docs";
import type { FilePlace } from "@gleamsuite/core/agent";
import type { Collab } from "@/lib/collab";
import type { AgentConfig } from "@/components/editor/EditorChrome";
import { drawingsOf } from "@/lib/drawings";
import { numbersPath } from "@gleamsuite/core/slides";
import { api } from "@/lib/api";
import { DocAgentPreview, type PreviewBlock } from "./AgentPreview";

const PICTURE_EDGE = 1024;

const readHtml: HtmlReader = (html) => new DOMParser().parseFromString(html, "text/html");

/** HTML as content for this editor. */
export const fragment = (editor: Editor, html: string): Fragment => contentOf(editor.schema, html, readHtml);

/** Puts HTML in place of a range, styled like the text around it. Used when an AI answer is inserted by hand. */
export const insertMatching = (editor: Editor, tr: Transaction, from: number, to: number, html: string): void => insertContent(tr, from, to, fragment(editor, html));

/** Addresses of the document's images, in reading order. */
function pictureSources(doc: PMNode): string[] {
  const out: string[] = [];
  doc.descendants((node) => {
    if (node.type.name === "image" && typeof node.attrs.src === "string") out.push(node.attrs.src);
  });
  return out;
}

/** Scales an image down for the model. A grey stand-in keeps the numbering when one cannot be read. */
async function pictureData(src: string): Promise<string> {
  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    let sameOrigin = true;
    try {
      sameOrigin = new URL(src, location.href).origin === location.origin;
    } catch {
      /* a malformed address simply fails to load */
    }
    if (!sameOrigin) el.crossOrigin = "anonymous";
    el.onload = () => resolve(el.naturalWidth ? el : null);
    el.onerror = () => resolve(null);
    el.src = src;
  });
  const canvas = document.createElement("canvas");
  const scale = img ? Math.min(1, PICTURE_EDGE / Math.max(img.naturalWidth, img.naturalHeight)) : 1;
  canvas.width = img ? Math.max(1, Math.round(img.naturalWidth * scale)) : 320;
  canvas.height = img ? Math.max(1, Math.round(img.naturalHeight * scale)) : 120;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = img ? "#ffffff" : "#dddddd";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (img) ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  else {
    ctx.fillStyle = "#444444";
    ctx.font = "14px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("This picture could not be loaded", 160, 64);
  }
  return canvas.toDataURL("image/jpeg", 0.85);
}

/** Lines up the blocks of two versions of the document: which stayed, which are new, which are gone. */
function diffBlocks(before: PMNode, after: PMNode, html: (node: PMNode) => string): PreviewBlock[] {
  const a: PMNode[] = [];
  const b: PMNode[] = [];
  before.forEach((n) => void a.push(n));
  after.forEach((n) => void b.push(n));
  if (a.length * b.length > 1_500_000) return b.map((n) => ({ html: html(n), change: "same" }));
  // Longest common run of unchanged blocks, so everything outside it counts as removed or added.
  const lcs = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i]![j] = a[i]!.eq(b[j]!) ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const out: PreviewBlock[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i]!.eq(b[j]!)) {
      out.push({ html: html(b[j]!), change: "same" });
      i++;
      j++;
    } else if (i < a.length && (j >= b.length || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) out.push({ html: html(a[i++]!), change: "removed" });
    else out.push({ html: html(b[j++]!), change: "added" });
  }
  return out;
}

function previewed(before: PMNode, after: PMNode): React.ReactNode {
  const serializer = DOMSerializer.fromSchema(before.type.schema);
  const html = (node: PMNode) => {
    const holder = document.createElement("div");
    holder.appendChild(serializer.serializeNode(node));
    return holder.innerHTML;
  };
  return React.createElement(DocAgentPreview, { blocks: diffBlocks(before, after, html) });
}

/** Where the cursor is, or what is marked, for a request that is worked on elsewhere. */
export function hereIn(doc: Y.Doc, editor: Editor): FilePlace {
  const { binding } = (ySyncPluginKey.getState(editor.state) ?? {}) as { binding?: { mapping: Parameters<typeof placeIn>[1] } | null };
  return binding ? placeIn(doc, binding.mapping, editor.state.selection) : {};
}

/** The editing assistant of a document that is open in this browser. */
export function createDocAgent(collab: Collab, editor: Editor): AgentConfig {
  const { fileId, doc } = collab;
  const host = (text: Y.Doc): Omit<DocAgentHost, "state" | "dispatch"> => ({
    fileId,
    doc: text,
    title: () => collab.file.name,
    readHtml,
    page: { get: () => readPageSetup(text), set: (patch) => writePageSetup(text, patch) },
    drawings: drawingsOf(fileId),
    numbers: (from, ask) => api(numbersPath(from, ask)),
  });
  const tools = docTools({ ...host(doc), state: () => editor.state, dispatch: (tr) => editor.view.dispatch(tr.scrollIntoView()) });
  return {
    ...tools,
    here: () => hereIn(doc, editor),
    previewOf: (made, calls) => {
      const copy = new Y.Doc();
      Y.applyUpdate(copy, made);
      const text = new DocCopy(copy);
      const then = docTools({ ...host(copy), state: () => text.state, dispatch: (tr) => text.dispatch(tr) }).preview(calls);
      copy.destroy();
      return Promise.resolve(previewed(then.before, then.after));
    },
    getImages: async () => {
      const sources = pictureSources(editor.state.doc).slice(0, MAX_PICTURES);
      const out: string[] = [];
      for (const src of sources) {
        try {
          out.push(await pictureData(src));
        } catch {
          // A picture from a site that forbids reading it stops here, so the numbering stays right.
          break;
        }
      }
      return out;
    },
    imagesLabel: "Show it the pictures",
    preview: (calls) => {
      const { text, before, after } = tools.preview(calls);
      return { text, view: previewed(before, after) };
    },
    apply: async (calls) => {
      await tools.apply(calls);
      editor.commands.focus();
    },
  };
}
