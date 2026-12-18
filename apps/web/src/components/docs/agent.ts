import { createNodeFromContent, type Editor } from "@tiptap/core";
import * as React from "react";
import { DOMSerializer, Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import type { AIToolCall } from "@gleamsuite/core";
import type { AgentConfig } from "@/components/editor/EditorChrome";
import { DocAgentPreview, type PreviewBlock } from "./AgentPreview";
import { markdownToHtml, unwrapSingleParagraph } from "./markdown";

const CONTEXT_LIMIT = 24_000;
const BLOCK_PREVIEW = 1200;
/** Stands in for images, line breaks and other non-text inline nodes so text offsets match document positions. */
const LEAF = "\ufffc";

const fail = (message: string): never => {
  throw new Error(message);
};

interface Block {
  /** 1-based number shown to the model. */
  n: number;
  from: number;
  to: number;
  label: string;
  text: string;
  /** How many pictures the block holds. */
  pictures: number;
}

function label(node: PMNode): string {
  switch (node.type.name) {
    case "heading":
      return `heading ${node.attrs.level}`;
    case "bulletList":
      return "bullet list";
    case "orderedList":
      return "numbered list";
    case "taskList":
      return "checklist";
    case "codeBlock":
      return "code block";
    case "horizontalRule":
      return "line";
    default:
      return node.type.name;
  }
}

const MAX_PICTURES = 4;
const PICTURE_EDGE = 1024;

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

function blocksOf(doc: PMNode): Block[] {
  const out: Block[] = [];
  let pictures = 0;
  doc.forEach((node, offset, index) => {
    let text = node.isTextblock ? node.textContent : node.textBetween(0, node.content.size, "\n", " ");
    const mark = (n: PMNode) => {
      if (n.type.name !== "image") return;
      pictures++;
      const alt = typeof n.attrs.alt === "string" && n.attrs.alt ? `, described as "${n.attrs.alt}"` : "";
      text += `${text ? " " : ""}{picture ${pictures}${alt}${pictures > MAX_PICTURES ? ", not attached" : ""}}`;
    };
    const before = pictures;
    mark(node);
    node.descendants(mark);
    out.push({ n: index + 1, from: offset, to: offset + node.nodeSize, label: label(node), text, pictures: pictures - before });
  });
  return out;
}

const line = (b: Block, limit = Infinity) =>
  `[${b.n}] (${b.label}) ${b.text.length > limit ? `${b.text.slice(0, limit)}… (shortened, ${b.text.length} characters)` : b.text}`;

/** The document as numbered blocks for the model. */
function numbered(blocks: Block[]): string {
  if (!blocks.length || (blocks.length === 1 && !blocks[0]!.text)) return "(The document is empty.)";
  const out: string[] = [];
  let size = 0;
  for (const b of blocks) {
    const text = line(b, BLOCK_PREVIEW);
    if (size + text.length > CONTEXT_LIMIT) {
      out.push(`(Cut short here: the document has ${blocks.length} blocks. Call read_document to see blocks ${b.n} onwards.)`);
      break;
    }
    out.push(text);
    size += text.length + 1;
  }
  return out.join("\n");
}

const quote = (s: string, n = 48) => {
  const flat = s.replace(/\s+/g, " ").trim();
  return `"${flat.length > n ? `${flat.slice(0, n)}…` : flat}"`;
};

/** What the assistant saw when the run started; proposed edits are positioned against it. */
interface Base {
  doc: PMNode;
  blocks: Block[];
  selection: { from: number; to: number };
}

interface Step {
  summary: string;
  /** Applies the edit to a transaction that started from the base document. */
  run: (tr: Transaction, editor: Editor) => void;
}

function blockAt(base: Base, value: unknown, what = "block"): Block {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > base.blocks.length) {
    fail(
      value === undefined || value === null
        ? `${what} is missing. Give a block number from 1 to ${base.blocks.length}.`
        : `${what} was ${JSON.stringify(value)}, but it must be a block number from 1 to ${base.blocks.length}.`,
    );
  }
  return base.blocks[n - 1]!;
}

function blockRun(base: Base, first: unknown, last: unknown): [Block, Block] {
  const a = blockAt(base, first, "first_block");
  const b = last === undefined || last === null ? a : blockAt(base, last, "last_block");
  if (b.n < a.n) fail("last_block is before first_block.");
  return [a, b];
}

const HTML_TAG = /<\/?(?:table|thead|tbody|tr|td|th|div|span|img|p|br|hr|h[1-6]|ul|ol|li|a|b|i|u|strong|em|font|center|style|script|iframe|html|body|section|figure)\b[^>]*>/i;
const PICTURE_MARKER = /\{picture \d+/i;

/** Text the model wants to write into the document: Markdown only, and no stand-ins for pictures. */
function checkContent(text: string): void {
  if (PICTURE_MARKER.test(text)) {
    fail("{picture N} is only a label in the outline, not something that can be written into the document. Pictures cannot be moved, resized or re-inserted with these tools; call cannot_do if the request needs that.");
  }
  if (HTML_TAG.test(text)) {
    fail("Raw HTML is not accepted: it would appear in the document as code. Write Markdown. If the request needs something Markdown cannot express, such as an image size or position or text beside a picture, call cannot_do.");
  }
}

function markdown(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) fail("markdown is empty.");
  checkContent(value as string);
  return value as string;
}

function fragment(editor: Editor, html: string): Fragment {
  const content = createNodeFromContent(html, editor.schema, { slice: true });
  return content instanceof Fragment ? content : Fragment.from(content);
}

const blockName = (a: Block, b: Block) => (a.n === b.n ? `block ${a.n}` : `blocks ${a.n}-${b.n}`);

function plan(base: Base, call: AIToolCall): Step {
  const a = call.arguments;
  switch (call.name) {
    case "insert_content": {
      const md = markdown(a.markdown);
      let position = String(a.position ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
      const folded = /^(before|after)(?:_block)?[_:]*(\d+)$/.exec(position);
      if (folded) {
        position = `${folded[1]}_block`;
        a.block ??= Number(folded[2]);
      } else if (position === "before" || position === "after") position = `${position}_block`;
      if (position === "cursor") {
        const at = base.selection.to;
        return {
          summary: `Insert at the cursor: ${quote(md)}`,
          run: (tr, editor) => {
            const pos = tr.mapping.map(at, 1);
            tr.replaceRange(pos, pos, new Slice(fragment(editor, unwrapSingleParagraph(markdownToHtml(md))), 0, 0));
          },
        };
      }
      let at: number;
      let where: string;
      if (position === "start") [at, where] = [0, "at the start"];
      else if (position === "end") [at, where] = [base.doc.content.size, "at the end"];
      else if (position === "before_block" || position === "after_block") {
        // Models often name this argument differently or fold the number into the position.
        const given = a.block ?? a.block_number ?? a.block_index ?? a.after_block ?? a.before_block ?? a.index ?? a.number;
        if (given === undefined || given === null) {
          fail(`block is missing. You sent ${JSON.stringify(a).slice(0, 200)}. Add "block": a number from 1 to ${base.blocks.length}.`);
        }
        const b = blockAt(base, given);
        at = position === "before_block" ? b.from : b.to;
        where = `${position === "before_block" ? "before" : "after"} block ${b.n} (${quote(b.text, 28)})`;
      } else return fail('position must be "start", "end", "before_block", "after_block" or "cursor".');
      return {
        summary: `Insert ${where}: ${quote(md)}`,
        run: (tr, editor) => void tr.insert(tr.mapping.map(at, 1), fragment(editor, markdownToHtml(md))),
      };
    }
    case "replace_blocks": {
      const [first, last] = blockRun(base, a.first_block, a.last_block);
      const md = markdown(a.markdown);
      const withPicture = base.blocks.slice(first.n - 1, last.n).find((b) => b.pictures > 0);
      if (withPicture) {
        fail(`Block ${withPicture.n} holds a picture, and replacing the block would delete it. Leave that block alone and use insert_content before or after it, or replace_text for its text. If the user asked to remove the picture, use delete_blocks.`);
      }
      return {
        summary: `Replace ${blockName(first, last)} (${quote(first.text, 28)}) with ${quote(md)}`,
        run: (tr, editor) =>
          void tr.replaceWith(tr.mapping.map(first.from, 1), tr.mapping.map(last.to, -1), fragment(editor, markdownToHtml(md))),
      };
    }
    case "delete_blocks": {
      const [first, last] = blockRun(base, a.first_block, a.last_block);
      return {
        summary: `Delete ${blockName(first, last)} (${quote(first.text, 40)})`,
        run: (tr) => {
          const from = tr.mapping.map(first.from, 1);
          const to = tr.mapping.map(last.to, -1);
          // A document needs at least one block; emptying it leaves a blank paragraph.
          if (to > from) tr.delete(from, to);
        },
      };
    }
    case "replace_text": {
      const find = typeof a.find === "string" && a.find ? a.find : fail("find is empty.");
      const replace = typeof a.replace === "string" ? a.replace : fail("replace must be text.");
      checkContent(replace);
      const hits: { from: number; to: number }[] = [];
      base.doc.descendants((node, pos) => {
        if (!node.isTextblock) return true;
        const text = node.textBetween(0, node.content.size, undefined, LEAF);
        for (let i = text.indexOf(find); i >= 0; i = text.indexOf(find, i + find.length)) {
          hits.push({ from: pos + 1 + i, to: pos + 1 + i + find.length });
        }
        return false;
      });
      if (!hits.length) fail(`The text ${quote(find)} was not found. It must match exactly and sit inside one paragraph.`);
      if (hits.length > 1 && a.all !== true) {
        fail(`The text ${quote(find)} occurs ${hits.length} times. Pass all: true to replace every one, or include more surrounding text.`);
      }
      return {
        summary: `${replace ? `Replace ${quote(find)} with ${quote(replace)}` : `Remove ${quote(find)}`}${hits.length > 1 ? ` (${hits.length} places)` : ""}`,
        run: (tr) => {
          for (const hit of hits) {
            const from = tr.mapping.map(hit.from, 1);
            const to = tr.mapping.map(hit.to, -1);
            if (to < from) continue;
            if (replace) tr.insertText(replace, from, to);
            else tr.delete(from, to);
          }
        },
      };
    }
    case "replace_selection": {
      const { from, to } = base.selection;
      if (from === to) fail("Nothing is selected. Use insert_content or replace_blocks instead.");
      const md = markdown(a.markdown);
      return {
        summary: `Replace the selection (${quote(base.doc.textBetween(from, to, " "), 28)}) with ${quote(md)}`,
        run: (tr, editor) =>
          void tr.replaceRange(
            tr.mapping.map(from, 1),
            tr.mapping.map(to, -1),
            new Slice(fragment(editor, unwrapSingleParagraph(markdownToHtml(md))), 0, 0),
          ),
      };
    }
    default:
      return fail(`Unknown tool "${call.name}".`);
  }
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

/** Connects the editing assistant to a document. */
export function createDocAgent(editor: Editor, title: () => string): AgentConfig {
  const snapshot = (): Base => {
    const { from, to } = editor.state.selection;
    return { doc: editor.state.doc, blocks: blocksOf(editor.state.doc), selection: { from, to } };
  };
  let base = snapshot();

  return {
    getInput: () => {
      base = snapshot();
      const { from, to } = base.selection;
      const selected = base.doc.textBetween(from, to, " ").trim();
      const meta: Record<string, string> = { title: title() };
      if (selected) meta.selection = selected.slice(0, 400);
      const at = base.blocks.find((b) => base.selection.to >= b.from && base.selection.to <= b.to);
      if (at) meta.cursor = `in block ${at.n}`;
      return { context: numbered(base.blocks), meta };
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
    imagesLabel: "Show the model the pictures in this document",
    read: (call) => {
      if (call.name !== "read_document") fail(`Unknown tool "${call.name}".`);
      if (!base.blocks.length) return "(The document is empty.)";
      const first = call.arguments.first_block === undefined ? base.blocks[0]! : blockAt(base, call.arguments.first_block, "first_block");
      const last =
        call.arguments.last_block === undefined
          ? base.blocks[base.blocks.length - 1]!
          : blockAt(base, call.arguments.last_block, "last_block");
      const out: string[] = [];
      let size = 0;
      for (const b of base.blocks.slice(first.n - 1, last.n)) {
        const text = line(b);
        if (size + text.length > CONTEXT_LIMIT * 2 && out.length) {
          out.push(`(Stopped before block ${b.n}. Call read_document again with first_block ${b.n}.)`);
          break;
        }
        out.push(text);
        size += text.length + 1;
      }
      return out.join("\n");
    },
    describe: (call) => plan(base, call).summary,
    preview: (calls) => {
      const tr = editor.state.tr;
      // The edits are positioned against the document the assistant read, so the preview starts from it too.
      if (editor.state.doc.eq(base.doc)) for (const call of calls) plan(base, call).run(tr, editor);
      else fail("The document changed after the assistant read it. Ask again so it works from the current text.");
      const serializer = DOMSerializer.fromSchema(editor.schema);
      const html = (node: PMNode) => {
        const holder = document.createElement("div");
        holder.appendChild(serializer.serializeNode(node));
        return holder.innerHTML;
      };
      return {
        text: numbered(blocksOf(tr.doc)),
        view: React.createElement(DocAgentPreview, { blocks: diffBlocks(base.doc, tr.doc, html) }),
      };
    },
    apply: (calls) => {
      // Positions were worked out against the document the assistant read.
      if (!editor.state.doc.eq(base.doc)) {
        fail("The document changed after the assistant read it. Ask again so it works from the current text.");
      }
      const steps = calls.map((call) => plan(base, call));
      const tr = editor.state.tr;
      for (const step of steps) step.run(tr, editor);
      editor.view.dispatch(tr.scrollIntoView());
      editor.commands.focus();
    },
  };
}
