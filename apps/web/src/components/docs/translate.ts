import type { Editor } from "@tiptap/core";
import { DOMSerializer, type Fragment } from "@tiptap/pm/model";
import * as Y from "yjs";
import { DOC_FRAGMENT } from "@gleamsuite/core";
import { runAI } from "@/lib/ai";
import { fragment } from "./agent";

export const LANGUAGES = [
  "English", "German", "French", "Spanish", "Italian", "Portuguese", "Dutch", "Polish", "Swedish", "Danish", "Norwegian", "Finnish",
  "Czech", "Greek", "Turkish", "Ukrainian", "Russian", "Arabic", "Hebrew", "Hindi", "Chinese (Simplified)", "Japanese", "Korean",
];

function xmlText(node: Y.XmlElement | Y.XmlText | Y.XmlHook): string {
  if (node instanceof Y.XmlText) return (node.toDelta() as { insert: unknown }[]).map((d) => (typeof d.insert === "string" ? d.insert : "")).join("");
  if (node instanceof Y.XmlElement) return node.toArray().map(xmlText).join("");
  return "";
}

/** The text of each top-level block of a document, read from its shared state. Used to tell what changed in an original. */
export function blockTexts(doc: Y.Doc): string[] {
  return doc
    .getXmlFragment(DOC_FRAGMENT)
    .toArray()
    .map((n) => xmlText(n).replace(/\s+/g, " ").trim());
}

/** The same, for a document that is not open: its saved state is fetched. */
export async function fetchBlockTexts(fileId: string): Promise<string[]> {
  const res = await fetch(`/api/files/${fileId}/state`, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`Could not read the original (${res.status})`);
  const doc = new Y.Doc();
  const state = new Uint8Array(await res.arrayBuffer());
  if (state.length) Y.applyUpdate(doc, state);
  const out = blockTexts(doc);
  doc.destroy();
  return out;
}

export interface BlockDiff {
  changed: { was: string; now: string }[];
  /** New paragraphs, with the unchanged paragraph each one follows (null at the very start). */
  added: { text: string; after: string | null }[];
  removed: string[];
}

/** What changed between two versions of a document's paragraphs. */
export function diffBlocks(before: string[], after: string[]): BlockDiff {
  const a = before.filter(Boolean);
  const b = after.filter(Boolean);
  const out: BlockDiff = { changed: [], added: [], removed: [] };
  type Op = { kind: "same" | "del" | "add"; text: string };
  const ops: Op[] = [];
  if (a.length * b.length > 4_000_000) {
    // Too long to line up paragraph by paragraph: report what is new and what is gone.
    const inA = new Set(a);
    const inB = new Set(b);
    for (const t of a) if (!inB.has(t)) out.removed.push(t);
    for (const t of b) if (!inA.has(t)) out.added.push({ text: t, after: null });
    return out;
  }
  const w = b.length + 1;
  const table = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * w + j] = a[i] === b[j] ? table[(i + 1) * w + j + 1]! + 1 : Math.max(table[(i + 1) * w + j]!, table[i * w + j + 1]!);
    }
  }
  for (let i = 0, j = 0; i < a.length || j < b.length; ) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      ops.push({ kind: "same", text: a[i++]! });
      j++;
    } else if (j < b.length && (i === a.length || table[i * w + j + 1]! >= table[(i + 1) * w + j]!)) ops.push({ kind: "add", text: b[j++]! });
    else ops.push({ kind: "del", text: a[i++]! });
  }
  let last: string | null = null;
  for (let k = 0; k < ops.length; ) {
    if (ops[k]!.kind === "same") {
      last = ops[k++]!.text;
      continue;
    }
    const dels: string[] = [];
    const adds: string[] = [];
    for (; k < ops.length && ops[k]!.kind !== "same"; k++) (ops[k]!.kind === "del" ? dels : adds).push(ops[k]!.text);
    const pairs = Math.min(dels.length, adds.length);
    for (let p = 0; p < pairs; p++) out.changed.push({ was: dels[p]!, now: adds[p]! });
    let anchor = pairs ? adds[pairs - 1]! : last;
    for (const t of adds.slice(pairs)) {
      out.added.push({ text: t, after: anchor });
      anchor = t;
    }
    out.removed.push(...dels.slice(pairs));
  }
  return out;
}

export const diffCount = (d: BlockDiff) => d.changed.length + d.added.length + d.removed.length;

/** The request handed to the assistant so it brings a translation in line with its changed original. */
export function updateRequest(d: BlockDiff, language: string, original: string): string {
  const q = (t: string, max = 4000) => JSON.stringify(t.length > max ? `${t.slice(0, max)}…` : t);
  const lines = [
    `This document is the ${language} translation of "${original}". The original has changed. Update this translation so it matches, writing in ${language}.`,
    "Change only the paragraphs listed below and leave everything else exactly as it is. Find each paragraph here by its meaning: the quotes below are in the original's language.",
  ];
  if (d.changed.length) {
    lines.push("", "Paragraphs that changed in the original:");
    d.changed.forEach((c, i) => lines.push(`${i + 1}. Was: ${q(c.was, 1200)}`, `   Now: ${q(c.now)}`));
  }
  if (d.added.length) {
    lines.push("", "Paragraphs added to the original (translate each and insert it at the matching place):");
    d.added.forEach((c, i) => lines.push(`${i + 1}. ${q(c.text)}`, c.after ? `   It comes after the paragraph that says: ${q(c.after, 300)}` : "   It comes at the very start."));
  }
  if (d.removed.length) {
    lines.push("", "Paragraphs removed from the original (delete the matching paragraph here):");
    d.removed.forEach((t, i) => lines.push(`${i + 1}. ${q(t, 1200)}`));
  }
  return lines.join("\n").slice(0, 38_000);
}

const MARK = /^\s*\[\[(\d+)\]\]\s*$/;

function parseParts(answer: string): Map<number, string> {
  const out = new Map<number, string>();
  let n: number | null = null;
  let buf: string[] = [];
  const flush = () => {
    if (n !== null) out.set(n, buf.join("\n").trim());
  };
  for (const line of answer.replace(/^```[a-z]*\s*$/gim, "").split("\n")) {
    const m = MARK.exec(line);
    if (m) {
      flush();
      n = Number(m[1]);
      buf = [];
    } else buf.push(line);
  }
  flush();
  return out;
}

/**
 * Translates the open document in place, block by block, keeping its formatting. Blocks with pictures, and very
 * long ones such as large tables, are left as they are and counted as skipped.
 */
export async function translateDocument(
  editor: Editor,
  language: string,
  fileId: string,
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<{ translated: number; skipped: number }> {
  const serializer = DOMSerializer.fromSchema(editor.schema);
  const items: { index: number; html: string }[] = [];
  let skipped = 0;
  editor.state.doc.forEach((node, _offset, index) => {
    if (!node.textContent.trim()) return;
    const holder = document.createElement("div");
    holder.appendChild(serializer.serializeNode(node));
    const html = holder.innerHTML;
    if (html.length > 9000 || /<img\b/i.test(html)) skipped++;
    else items.push({ index, html });
  });
  const batches: (typeof items)[] = [];
  for (const item of items) {
    const last = batches[batches.length - 1];
    if (last && last.length < 10 && last.reduce((n, x) => n + x.html.length, 0) + item.html.length <= 3500) last.push(item);
    else batches.push([item]);
  }
  const ask = async (batch: typeof items) =>
    parseParts(await runAI("docs.translate", { instruction: "", context: batch.map((x, i) => `[[${i + 1}]]\n${x.html}`).join("\n\n"), meta: { language } }, { fileId, signal }));

  let done = 0;
  let translated = 0;
  onProgress(0, items.length);
  for (const batch of batches) {
    const made = new Map<number, Fragment>();
    const take = (item: (typeof items)[number], html: string | undefined) => {
      if (!html) return false;
      try {
        const f = fragment(editor, html);
        if (f.childCount !== 1 || !f.firstChild!.textContent.trim()) return false;
        made.set(item.index, f);
        return true;
      } catch {
        return false;
      }
    };
    const parts = await ask(batch);
    const missed = batch.filter((item, i) => !take(item, parts.get(i + 1)));
    // A part the model dropped or mangled is asked for again on its own.
    for (const item of batch.length > 1 ? missed : []) {
      const again = await ask([item]);
      take(item, again.get(1));
    }
    editor
      .chain()
      .command(({ tr }) => {
        for (const index of [...made.keys()].sort((x, y) => y - x)) {
          if (index >= tr.doc.childCount) continue;
          let pos = 0;
          for (let i = 0; i < index; i++) pos += tr.doc.child(i).nodeSize;
          tr.replaceWith(pos, pos + tr.doc.child(index).nodeSize, made.get(index)!);
        }
        return true;
      })
      .run();
    translated += made.size;
    skipped += batch.length - made.size;
    done += batch.length;
    onProgress(done, items.length);
  }
  return { translated, skipped };
}
