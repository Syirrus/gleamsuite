import { createNodeFromContent, type Editor } from "@tiptap/core";
import { PAPER_MARGINS, PAPER_SIZES, cleanDrawing, cleanPaper, describePaper, fingerprint } from "@gleamsuite/core";
import { LINE_SPACINGS, MAX_INDENT } from "./extensions";
import { CellSelection, TableMap, mergeCells, splitCell } from "@tiptap/pm/tables";
import { EditorState } from "@tiptap/pm/state";
import * as React from "react";
import { DOMSerializer, Fragment, Slice, type Mark, type Node as PMNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import type { AIToolCall } from "@gleamsuite/core";
import type { Collab } from "@/lib/collab";
import type { AgentConfig } from "@/components/editor/EditorChrome";
import { drawingWords, hasDrawing, readDrawing, saveDrawings, unsaved, type DrawingSource } from "@gleamsuite/core/agent";
import { drawingsOf } from "@/lib/drawings";
import { DocAgentPreview, type PreviewBlock } from "./AgentPreview";
import { markdownToHtml, unwrapSingleParagraph } from "@gleamsuite/core";
import type { PageSetup } from "./pageSetup";
import { DOC_FONTS } from "./fonts";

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
    case "pageBreak":
      return "page break";
    case "toc":
      return "table of contents";
    default:
      return node.type.name;
  }
}

const MAX_PICTURES = 4;
const PICTURE_EDGE = 1024;

/** Addresses of the document's images, in reading order. */
/** Where each picture sits, in the order the model knows them by. */
function picturePositions(doc: PMNode): number[] {
  const out: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "image") out.push(pos);
  });
  return out;
}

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

/** A table row by row, so the model can name rows and columns: "row 1: Name | Price". Shaded and merged cells say so. */
function tableText(table: PMNode): string {
  const map = TableMap.get(table);
  const head = table.firstChild?.firstChild?.type.name === "tableHeader";
  const rows: string[] = [`${map.height} rows by ${map.width} columns${head ? ", the first row is a header" : ""}`];
  table.forEach((row, _offset, r) => {
    const cells: string[] = [];
    row.forEach((cell) => {
      const notes = [
        cell.attrs.colspan > 1 ? `spans ${cell.attrs.colspan} columns` : "",
        cell.attrs.rowspan > 1 ? `spans ${cell.attrs.rowspan} rows` : "",
        typeof cell.attrs.backgroundColor === "string" && cell.attrs.backgroundColor ? `shaded ${cell.attrs.backgroundColor}` : "",
      ].filter(Boolean);
      cells.push(`${cell.textBetween(0, cell.content.size, " ", LEAF).trim()}${notes.length ? ` {${notes.join(", ")}}` : ""}`);
    });
    rows.push(`row ${r + 1}: ${cells.join(" | ")}`);
  });
  return rows.join("\n");
}

function blocksOf(doc: PMNode): Block[] {
  const out: Block[] = [];
  let pictures = 0;
  doc.forEach((node, offset, index) => {
    let text = node.isTextblock ? node.textContent : node.textBetween(0, node.content.size, "\n", " ");
    if (node.type.name === "table") text = tableText(node);
    const mark = (n: PMNode) => {
      if (n.type.name !== "image") return;
      pictures++;
      const alt = typeof n.attrs.alt === "string" && n.attrs.alt ? `, described as "${n.attrs.alt}"` : "";
      const look = `${n.attrs.width ? `, width ${n.attrs.width}%` : ""}${n.attrs.align ? `, placed ${n.attrs.align}` : ""}`;
      text += `${text ? " " : ""}{picture ${pictures}${alt}${look}${pictures > MAX_PICTURES ? ", not attached" : ""}}`;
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

const hexColor = (value: unknown, what: string): string =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim().toLowerCase() : fail(`${what} must be a hex colour such as #b3261e, or "none".`);

/** Every place an exact piece of text occurs, within single paragraphs. */
function findText(base: Base, find: string, all: boolean, verb: string): { from: number; to: number }[] {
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
  if (hits.length > 1 && !all) {
    fail(`The text ${quote(find)} occurs ${hits.length} times. Pass all: true to ${verb} every one, or include more surrounding text.`);
  }
  return hits;
}

/** The header, footer and page numbering, which live beside the text. */
export interface PageSetupAccess {
  get: () => PageSetup;
  set: (patch: Partial<PageSetup>) => void;
}

interface Step {
  summary: string;
  /** A change outside the text, made when the edits are applied. */
  effect?: () => void;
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
    fail("{picture N} is only a label in the outline, not something that can be written into the document. To resize, place or move a picture use set_picture with its number.");
  }
  if (HTML_TAG.test(text)) {
    fail("Raw HTML is not accepted: it would appear in the document as code. Write Markdown. To resize a picture or put it beside the text use set_picture. If the request needs something else Markdown cannot express, call cannot_do.");
  }
}

function markdown(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) fail("markdown is empty.");
  checkContent(value as string);
  return value as string;
}

export function fragment(editor: Editor, html: string): Fragment {
  const content = createNodeFromContent(html, editor.schema, { slice: true });
  return content instanceof Fragment ? content : Fragment.from(content);
}

/** The font, size and colour of the text just before a position (or, at the very start, just after it). */
function styleNear(doc: PMNode, pos: number): Mark | null {
  const textStyle = doc.type.schema.marks.textStyle;
  if (!textStyle) return null;
  const at = Math.max(0, Math.min(pos, doc.content.size));
  let seen = false;
  let found: Mark | null = null;
  doc.nodesBetween(Math.max(0, at - 4000), at, (node) => {
    if (!node.isText) return;
    seen = true;
    found = node.marks.find((m) => m.type === textStyle) ?? null;
  });
  if (!seen) {
    doc.nodesBetween(at, Math.min(doc.content.size, at + 4000), (node) => {
      if (!node.isText || seen) return;
      seen = true;
      found = node.marks.find((m) => m.type === textStyle) ?? null;
    });
  }
  const mark = found as Mark | null;
  return mark && Object.values(mark.attrs).some((v) => v !== null && v !== undefined && v !== "") ? mark : null;
}

/**
 * Runs an edit that adds content between `from` and `to`, then gives the new text the font, size and colour of the
 * text at `source`, so it looks like what surrounds it. Text that brings its own style keeps it; headings keep
 * their own size, and code keeps its own font.
 */
export function matchingStyle(tr: Transaction, from: number, to: number, source: number, edit: () => void): void {
  const mark = styleNear(tr.doc, source);
  const first = tr.steps.length;
  edit();
  if (!mark) return;
  const map = tr.mapping.slice(first);
  const start = map.map(from, -1);
  const end = map.map(to, 1);
  const todo: { from: number; to: number; heading: boolean }[] = [];
  tr.doc.nodesBetween(start, end, (node, pos, parent) => {
    if (!node.isText || node.marks.some((m) => m.type === mark.type || m.type.name === "code") || parent?.type.name === "codeBlock") return;
    todo.push({ from: Math.max(pos, start), to: Math.min(pos + node.nodeSize, end), heading: parent?.type.name === "heading" });
  });
  const filled = (attrs: Record<string, unknown>) => Object.values(attrs).some((v) => v !== null && v !== undefined && v !== "");
  for (const t of todo) {
    const attrs = t.heading ? { ...mark.attrs, fontSize: null } : mark.attrs;
    if (filled(attrs)) tr.addMark(t.from, t.to, mark.type.create(attrs));
  }
}

/** Puts HTML in place of a range, styled like the text around it. Used when an AI answer is inserted by hand. */
export function insertMatching(editor: Editor, tr: Transaction, from: number, to: number, html: string): void {
  matchingStyle(tr, from, to, to, () => void tr.replaceRange(from, to, new Slice(fragment(editor, html), 0, 0)));
}

const blockName = (a: Block, b: Block) => (a.n === b.n ? `block ${a.n}` : `blocks ${a.n}-${b.n}`);

/** The spot between blocks that the position and block arguments name. */
function placeFor(base: Base, a: Record<string, unknown>): { at: number; where: string } {
  let position = String(a.position ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  const folded = /^(before|after)(?:_block)?[_:]*(\d+)$/.exec(position);
  if (folded) {
    position = `${folded[1]}_block`;
    a.block ??= Number(folded[2]);
  } else if (position === "before" || position === "after") position = `${position}_block`;
  if (position === "start") return { at: 0, where: "at the start" };
  if (position === "end") return { at: base.doc.content.size, where: "at the end" };
  if (position === "before_block" || position === "after_block") {
    // Models often name this argument differently or fold the number into the position.
    const given = a.block ?? a.block_number ?? a.block_index ?? a.after_block ?? a.before_block ?? a.index ?? a.number;
    if (given === undefined || given === null) {
      fail(`block is missing. You sent ${JSON.stringify({ ...a, svg: undefined }).slice(0, 200)}. Add "block": a number from 1 to ${base.blocks.length}.`);
    }
    const b = blockAt(base, given);
    return { at: position === "before_block" ? b.from : b.to, where: `${position === "before_block" ? "before" : "after"} block ${b.n} (${quote(b.text, 28)})` };
  }
  return fail('position must be "start", "end", "before_block", "after_block" or "cursor".');
}

function plan(base: Base, call: AIToolCall, page?: PageSetupAccess, source: DrawingSource = unsaved): Step {
  const a = call.arguments;
  switch (call.name) {
    case "add_drawing": {
      const drawing = cleanDrawing(a.svg);
      const alt = drawingWords(a.description);
      const size = a.width_percent === undefined || a.width_percent === null ? null : Math.round(Number(a.width_percent));
      if (size !== null && !(size >= 5 && size <= 100)) fail("width_percent must be a number from 5 to 100.");
      const side = a.placement === undefined || a.placement === null ? null : String(a.placement).toLowerCase().replace("centre", "center");
      if (side !== null && !["left", "right", "center", "default"].includes(side)) fail("placement must be left, right, center or default.");
      const align = side === null ? undefined : side === "default" ? null : side;
      if (a.replace !== undefined && a.replace !== null && Number(a.replace) !== 0) {
        const n = Number(a.replace);
        const at = picturePositions(base.doc)[n - 1];
        if (at === undefined) fail(`replace must be the number of a picture in the document. You sent ${JSON.stringify(a.replace)}.`);
        return {
          summary: `Redraw picture ${n} as ${quote(alt, 60)}`,
          run: (tr) => {
            const spot = tr.mapping.mapResult(at!, 1);
            const node = tr.doc.nodeAt(spot.pos);
            if (spot.deleted || node?.type.name !== "image") fail(`Picture ${n} is removed by another proposed edit.`);
            tr.setNodeMarkup(spot.pos, undefined, { ...node!.attrs, src: source(drawing), alt, ...(size !== null ? { width: size } : {}), ...(align !== undefined ? { align } : {}) });
          },
        };
      }
      let { at, where } = { at: 0, where: "at the cursor" };
      if (String(a.position ?? "").trim().toLowerCase() === "cursor") {
        // Between blocks: after the one the cursor is in, or in place of an empty line's spot.
        const b = base.blocks.find((x) => base.selection.to >= x.from && base.selection.to <= x.to);
        at = !b ? base.doc.content.size : b.text ? b.to : b.from;
      } else ({ at, where } = placeFor(base, a));
      return {
        summary: `Draw ${quote(alt, 60)} ${where}`,
        run: (tr) => {
          const type = tr.doc.type.schema.nodes.image ?? fail("This document cannot hold pictures.");
          // Text flows beside a picture that comes before it, so one at an edge goes ahead of text added at the same spot.
          const ahead = at === 0 || align === "left" || align === "right";
          tr.insert(tr.mapping.map(at, ahead ? -1 : 1), type.create({ src: source(drawing), alt, width: size ?? 40, align: align === undefined ? "center" : align }));
        },
      };
    }
    case "insert_content": {
      const md = markdown(a.markdown);
      if (String(a.position ?? "").trim().toLowerCase() === "cursor") {
        const at = base.selection.to;
        return {
          summary: `Insert at the cursor: ${quote(md)}`,
          run: (tr, editor) => {
            const pos = tr.mapping.map(at, 1);
            insertMatching(editor, tr, pos, pos, unwrapSingleParagraph(markdownToHtml(md)));
          },
        };
      }
      const { at, where } = placeFor(base, a);
      return {
        summary: `Insert ${where}: ${quote(md)}`,
        run: (tr, editor) => {
          const pos = tr.mapping.map(at, 1);
          matchingStyle(tr, pos, pos, pos, () => void tr.insert(pos, fragment(editor, markdownToHtml(md))));
        },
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
        run: (tr, editor) => {
          const from = tr.mapping.map(first.from, 1);
          const to = tr.mapping.map(last.to, -1);
          // The replaced blocks' own style is the one to keep.
          matchingStyle(tr, from, to, to, () => void tr.replaceWith(from, to, fragment(editor, markdownToHtml(md))));
        },
      };
    }
    case "set_picture": {
      const spots = picturePositions(base.doc);
      const n = Number(a.picture);
      if (!Number.isInteger(n) || n < 1 || n > spots.length) {
        fail(spots.length ? `picture must be a number from 1 to ${spots.length}. You sent ${JSON.stringify(a.picture)}.` : "The document has no pictures.");
      }
      const at = spots[n - 1]!;
      const attrs: Record<string, unknown> = {};
      const parts: string[] = [];
      if (a.width_percent !== undefined && a.width_percent !== null) {
        const w = Math.round(Number(a.width_percent));
        if (!Number.isFinite(w) || w < 5 || w > 100) fail("width_percent must be a number from 5 to 100.");
        attrs.width = w;
        parts.push(`${w}% of the page width`);
      }
      if (a.placement !== undefined && a.placement !== null) {
        const p = String(a.placement).toLowerCase();
        if (!["left", "right", "center", "centre", "default"].includes(p)) fail("placement must be left, right, center or default.");
        attrs.align = p === "default" ? null : p === "centre" ? "center" : p;
        parts.push(p === "default" ? "default placement" : p === "left" || p === "right" ? `on the ${p} with text beside it` : "centred");
      }
      if (typeof a.description === "string" && a.description.trim()) {
        attrs.alt = a.description.trim().slice(0, 300);
        parts.push("new description");
      }
      let target: Block | null = null;
      if (a.move_before_block !== undefined && a.move_before_block !== null) {
        target = blockAt(base, a.move_before_block, "move_before_block");
        if (base.doc.resolve(at).depth !== 0) fail("This picture sits inside a table or list and cannot be moved from there.");
        if (target.from === at) target = null;
        else parts.push(`moved before block ${target.n}`);
      }
      if (!parts.length) fail("Nothing to change: give width_percent, placement, move_before_block or description.");
      return {
        summary: `Picture ${n}: ${parts.join(", ")}`,
        run: (tr) => {
          const spot = tr.mapping.mapResult(at, 1);
          const node = tr.doc.nodeAt(spot.pos);
          if (spot.deleted || node?.type.name !== "image") fail(`Picture ${n} is removed by another proposed edit.`);
          tr.setNodeMarkup(spot.pos, undefined, { ...node!.attrs, ...attrs });
          if (!target) return;
          const moved = tr.doc.nodeAt(spot.pos)!;
          const to = tr.mapping.map(target.from, -1);
          tr.delete(spot.pos, spot.pos + moved.nodeSize);
          tr.insert(tr.steps[tr.steps.length - 1]!.getMap().map(to, -1), moved);
        },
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
    case "insert_text": {
      const anchor = typeof a.anchor === "string" && a.anchor ? a.anchor : fail("anchor is empty.");
      const text = typeof a.text === "string" && a.text.trim() ? a.text.trim() : fail("text is empty.");
      checkContent(text);
      const before = String(a.where ?? "after").toLowerCase() === "before";
      const [hit] = findText(base, anchor, false, "use");
      const at = before ? hit!.from : hit!.to;
      return {
        summary: `Insert ${quote(text)} ${before ? "before" : "after"} ${quote(anchor, 32)}`,
        run: (tr) => {
          const pos = tr.mapping.map(at, before ? -1 : 1);
          // One space separates the new words from what is already there.
          const prev = tr.doc.textBetween(Math.max(0, pos - 1), pos, "\n", " ");
          const next = tr.doc.textBetween(pos, Math.min(tr.doc.content.size, pos + 1), "\n", " ");
          const lead = prev && !/\s/.test(prev) ? " " : "";
          const trail = next && !/[\s.,;:!?)]/.test(next) ? " " : "";
          tr.insertText(`${lead}${text}${trail}`, pos);
        },
      };
    }
    case "format_text": {
      const find = typeof a.find === "string" && a.find ? a.find : fail("find is empty.");
      const hits = findText(base, find, a.all === true, "format");
      const schema = base.doc.type.schema;
      const toggles: { mark: string; on: boolean }[] = [];
      const parts: string[] = [];
      for (const [arg, mark, word] of [
        ["bold", "bold", "bold"],
        ["italic", "italic", "italic"],
        ["underline", "underline", "underlined"],
        ["strikethrough", "strike", "struck through"],
        ["superscript", "superscript", "superscript"],
        ["subscript", "subscript", "subscript"],
      ] as const) {
        if (typeof a[arg] !== "boolean") continue;
        if (!schema.marks[mark]) fail(`${arg} is not available in this document.`);
        toggles.push({ mark, on: a[arg] as boolean });
        parts.push(a[arg] ? word : `not ${word}`);
      }
      const style: Record<string, string | null> = {};
      if (a.color !== undefined && a.color !== null) {
        style.color = String(a.color).toLowerCase() === "none" ? null : hexColor(a.color, "color");
        parts.push(style.color ? `colour ${style.color}` : "no colour");
      }
      if (a.font_size !== undefined && a.font_size !== null) {
        const pt = Number(a.font_size);
        if (!Number.isFinite(pt) || pt < 6 || pt > 96) fail("font_size must be a number of points from 6 to 96.");
        style.fontSize = `${Math.round(pt * 2) / 2}pt`;
        parts.push(`${Math.round(pt * 2) / 2} pt`);
      }
      if (a.font !== undefined && a.font !== null) {
        const wanted = String(a.font).trim().toLowerCase();
        if (wanted === "default" || wanted === "none") style.fontFamily = null;
        else style.fontFamily = (DOC_FONTS.find((f) => f.name.toLowerCase() === wanted) ?? fail(`font must be one of: ${DOC_FONTS.map((f) => f.name).join(", ")}, or "default".`)).family;
        parts.push(style.fontFamily ? `font ${String(a.font).trim()}` : "default font");
      }
      let highlight: string | null | undefined;
      if (a.highlight !== undefined && a.highlight !== null) {
        highlight = String(a.highlight).toLowerCase() === "none" ? null : hexColor(a.highlight, "highlight");
        parts.push(highlight ? `highlight ${highlight}` : "no highlight");
      }
      if (a.superscript === true && a.subscript === true) fail("Text cannot be superscript and subscript at once.");
      // Raising text lowers it no more, and the other way round, as the toolbar does.
      if (a.superscript === true && schema.marks.subscript && typeof a.subscript !== "boolean") toggles.push({ mark: "subscript", on: false });
      if (a.subscript === true && schema.marks.superscript && typeof a.superscript !== "boolean") toggles.push({ mark: "superscript", on: false });
      if (!parts.length) fail("Nothing to change: pass at least one of bold, italic, underline, strikethrough, superscript, subscript, color, highlight, font_size, font.");
      return {
        summary: `Format ${quote(find)}: ${parts.join(", ")}${hits.length > 1 ? ` (${hits.length} places)` : ""}`,
        run: (tr) => {
          for (const hit of hits) {
            const from = tr.mapping.map(hit.from, 1);
            const to = tr.mapping.map(hit.to, -1);
            if (to <= from) continue;
            for (const t of toggles) {
              const type = schema.marks[t.mark]!;
              if (t.on) tr.addMark(from, to, type.create());
              else tr.removeMark(from, to, type);
            }
            if (highlight !== undefined && schema.marks.highlight) {
              if (highlight) tr.addMark(from, to, schema.marks.highlight.create({ color: highlight }));
              else tr.removeMark(from, to, schema.marks.highlight);
            }
            const textStyle = schema.marks.textStyle;
            if (Object.keys(style).length && textStyle) {
              // Colour, size and font share one mark, so each stretch of text keeps what it already had.
              const spans: { from: number; to: number; attrs: Record<string, unknown> }[] = [];
              tr.doc.nodesBetween(from, to, (node, pos) => {
                if (!node.isText) return;
                const had = node.marks.find((m) => m.type === textStyle)?.attrs ?? {};
                spans.push({ from: Math.max(from, pos), to: Math.min(to, pos + node.nodeSize), attrs: { ...had, ...style } });
              });
              for (const s of spans) tr.addMark(s.from, s.to, textStyle.create(s.attrs));
            }
          }
        },
      };
    }
    case "format_blocks": {
      const [first, last] = blockRun(base, a.first_block, a.last_block);
      const align = a.align === undefined || a.align === null ? null : String(a.align).toLowerCase();
      if (align && !["left", "center", "right", "justify"].includes(align)) fail("align must be left, center, right or justify.");
      const styleName = a.style === undefined || a.style === null ? null : String(a.style).toLowerCase().replace(/[\s_-]/g, "");
      const level = styleName && styleName !== "normal" ? Number(/^heading([1-4])$/.exec(styleName)?.[1]) : 0;
      if (styleName && styleName !== "normal" && !level) fail("style must be normal, heading1, heading2, heading3 or heading4.");
      const spacingName = a.line_spacing === undefined || a.line_spacing === null ? null : String(a.line_spacing).toLowerCase().trim();
      const spacing = spacingName ? LINE_SPACINGS.find((l) => l.id === spacingName || (spacingName === "1" && l.id === "single") || (spacingName === "2" && l.id === "double")) : null;
      if (spacingName && !spacing) fail("line_spacing must be single, 1.15, 1.5, double or default.");
      const indent = a.indent === undefined || a.indent === null ? null : Number(a.indent);
      if (indent !== null && (!Number.isInteger(indent) || indent < 0 || indent > MAX_INDENT)) fail(`indent must be a whole number from 0 to ${MAX_INDENT}.`);
      if (!align && !styleName && !spacing && indent === null) fail("Nothing to change: pass align, style, line_spacing or indent.");
      const run = base.blocks.slice(first.n - 1, last.n);
      const wrong = run.find((b) => !["paragraph", "heading"].includes(base.doc.nodeAt(b.from)?.type.name ?? ""));
      // Line spacing alone reaches the paragraphs inside lists, quotes and tables too; alignment and style do not.
      if (wrong && (align || styleName || indent !== null)) fail(`Block ${wrong.n} is a ${wrong.label}; align, style and indent work on paragraphs and headings only.`);
      const parts = [
        styleName ? (level ? `heading ${level}` : "normal text") : "",
        align ? `aligned ${align}` : "",
        spacing ? `${spacing.name.toLowerCase()} line spacing` : "",
        indent === null ? "" : indent ? `indented ${indent / 2} in` : "no indent",
      ].filter(Boolean);
      return {
        summary: `Format ${blockName(first, last)} (${quote(first.text, 28)}): ${parts.join(", ")}`,
        run: (tr) => {
          const schema = tr.doc.type.schema;
          for (const b of run) {
            const pos = tr.mapping.map(b.from, 1);
            const node = tr.doc.nodeAt(pos);
            if (!node || !["paragraph", "heading"].includes(node.type.name)) continue;
            const type = styleName ? (level ? schema.nodes.heading! : schema.nodes.paragraph!) : node.type;
            const attrs: Record<string, unknown> = { ...node.attrs };
            if (styleName) {
              if (level) attrs.level = level;
              else delete attrs.level;
            }
            if (align) attrs.textAlign = align === "left" ? null : align;
            if (indent !== null) attrs.indent = indent;
            tr.setNodeMarkup(pos, type, attrs);
          }
          if (spacing) {
            const from = tr.mapping.map(first.from, 1);
            const to = tr.mapping.map(last.to, -1);
            tr.doc.nodesBetween(from, to, (node, pos) => {
              if (["paragraph", "heading"].includes(node.type.name)) tr.setNodeMarkup(pos, undefined, { ...node.attrs, lineHeight: spacing.value });
            });
          }
        },
      };
    }
    case "format_table": {
      const block = blockAt(base, a.block, "block");
      const table = base.doc.nodeAt(block.from);
      if (!table || table.type.name !== "table") return fail(`Block ${block.n} is a ${block.label}, not a table.`);
      const map = TableMap.get(table);
      const whole = (v: unknown, name: string, max: number, fallback: number): number => {
        if (v === undefined || v === null) return fallback;
        const n = Number(v);
        return Number.isInteger(n) && n >= 1 && n <= max ? n : fail(`${name} must be from 1 to ${max}: the table has ${map.height} rows and ${map.width} columns.`);
      };
      const top = whole(a.first_row, "first_row", map.height, 1) - 1;
      const bottom = whole(a.last_row, "last_row", map.height, a.first_row ? top + 1 : map.height);
      const left = whole(a.first_column, "first_column", map.width, 1) - 1;
      const right = whole(a.last_column, "last_column", map.width, a.first_column ? left + 1 : map.width);
      if (bottom <= top || right <= left) fail("The last row and column must not come before the first.");
      const rect = { left, top, right, bottom };
      const header = typeof a.header_row === "boolean" ? a.header_row : null;
      const color = a.cell_color === undefined || a.cell_color === null ? undefined : String(a.cell_color).toLowerCase() === "none" ? null : hexColor(a.cell_color, "cell_color");
      const merge = typeof a.merge === "boolean" ? a.merge : null;
      if (header === null && color === undefined && merge === null) fail("Nothing to change: pass header_row, cell_color or merge.");
      const cellAt = (m: TableMap, row: number, col: number) => m.map[row * m.width + col]!;
      const selectionIn = (doc: PMNode, start: number, m: TableMap) =>
        CellSelection.create(doc, start + cellAt(m, top, left), start + cellAt(m, bottom - 1, right - 1));
      if (merge) {
        if ((bottom - top) * (right - left) < 2) fail("Merging needs two or more cells: give rows or columns that cover more than one cell.");
        const state = EditorState.create({ doc: base.doc, selection: selectionIn(base.doc, block.from + 1, map) });
        if (!mergeCells(state)) fail("Those cells cannot be merged: the range cuts through cells that are already merged. Widen it to cover them.");
      }
      const where = top === 0 && bottom === map.height && left === 0 && right === map.width
        ? "every cell"
        : `rows ${top + 1}-${bottom}, columns ${left + 1}-${right}`.replace(/(\d+)-\1\b/g, "$1").replace(/^rows (\d+),/, "row $1,").replace(/columns (\d+)$/, "column $1");
      const parts = [
        header === null ? "" : header ? "first row as a header" : "first row as a normal row",
        color === undefined ? "" : color ? `${where} shaded ${color}` : `${where} without shading`,
        merge === null ? "" : merge ? `${where} merged` : `merged cells in ${where} split`,
      ].filter(Boolean);
      return {
        summary: `Table in block ${block.n}: ${parts.join(", ")}`,
        run: (tr) => {
          const schema = tr.doc.type.schema;
          const tablePos = tr.mapping.map(block.from, 1);
          const current = () => {
            const node = tr.doc.nodeAt(tablePos);
            return node?.type.name === "table" ? { node, map: TableMap.get(node), start: tablePos + 1 } : null;
          };
          // Runs a table command as if those cells were selected, adding its steps to this change.
          const command = (selection: (doc: PMNode, start: number, m: TableMap) => CellSelection, cmd: typeof mergeCells) => {
            const t = current();
            if (!t) return false;
            const state = EditorState.create({ doc: tr.doc, selection: selection(tr.doc, t.start, t.map) });
            return cmd(state, (done) => done.steps.forEach((step) => tr.step(step)));
          };
          let t = current();
          if (t && header !== null) {
            const type = header ? schema.nodes.tableHeader : schema.nodes.tableCell;
            for (const rel of t.map.cellsInRect({ left: 0, top: 0, right: t.map.width, bottom: 1 })) {
              const cell = t.node.nodeAt(rel);
              if (type && cell && cell.type !== type) tr.setNodeMarkup(t.start + rel, type, cell.attrs);
            }
          }
          t = current();
          if (t && color !== undefined) {
            for (const rel of t.map.cellsInRect(rect)) {
              const cell = t.node.nodeAt(rel);
              if (cell) tr.setNodeMarkup(t.start + rel, undefined, { ...cell.attrs, backgroundColor: color });
            }
          }
          if (merge) command(selectionIn, mergeCells);
          else if (merge === false) {
            // Each split moves the cells after it, so look again after every one.
            for (let guard = 0; guard < 200; guard++) {
              const now = current();
              const rel = now?.map.cellsInRect(rect).find((r) => {
                const cell = now.node.nodeAt(r);
                return !!cell && (cell.attrs.colspan > 1 || cell.attrs.rowspan > 1);
              });
              if (!now || rel === undefined || !command((doc, start) => CellSelection.create(doc, start + rel), splitCell)) break;
            }
          }
        },
      };
    }
    case "insert_page_break": {
      const block = blockAt(base, a.before_block, "before_block");
      if (!base.doc.type.schema.nodes.pageBreak) fail("Page breaks are not available in this document.");
      if (block.n === 1) fail("A page break before the first block would leave an empty first page.");
      return {
        summary: `Page break before block ${block.n} (${quote(block.text, 28)})`,
        run: (tr) => void tr.insert(tr.mapping.map(block.from, -1), tr.doc.type.schema.nodes.pageBreak!.create()),
      };
    }
    case "insert_table_of_contents": {
      const block = blockAt(base, a.before_block, "before_block");
      const type = base.doc.type.schema.nodes.toc ?? fail("A table of contents is not available in this document.");
      if (base.blocks.some((b) => b.label === "table of contents")) fail("The document already has a table of contents; it updates itself.");
      return {
        summary: `Table of contents before block ${block.n} (${quote(block.text, 28)})`,
        run: (tr) => {
          // Asked for twice in one go, it is still put in once.
          let has = false;
          tr.doc.descendants((node) => !(has ||= node.type === type));
          if (!has) tr.insert(tr.mapping.map(block.from, -1), type.create());
        },
      };
    }
    case "set_page_setup": {
      const access = page ?? fail("Page setup is not available here.");
      const patch: Partial<PageSetup> = {};
      if (typeof a.header === "string") patch.header = a.header;
      if (typeof a.footer === "string") patch.footer = a.footer;
      if (typeof a.page_numbers === "boolean") patch.numbers = a.page_numbers;
      if (a.paper_size !== undefined || a.orientation !== undefined || a.margins !== undefined) {
        const now = access.get().paper;
        const size = a.paper_size === undefined ? now.size : String(a.paper_size).toLowerCase();
        const turn = a.orientation === undefined ? (now.landscape ? "landscape" : "portrait") : String(a.orientation).toLowerCase();
        const margin = a.margins === undefined ? now.margin : String(a.margins).toLowerCase();
        if (!PAPER_SIZES.some((s) => s.id === size)) fail("paper_size must be letter, a4, legal or a5.");
        if (turn !== "portrait" && turn !== "landscape") fail("orientation must be portrait or landscape.");
        if (!PAPER_MARGINS.some((m) => m.id === margin)) fail("margins must be normal, narrow or wide.");
        patch.paper = cleanPaper({ size, landscape: turn === "landscape", margin });
      }
      const parts = [
        patch.header !== undefined && (patch.header ? `header ${quote(patch.header)}` : "no header"),
        patch.footer !== undefined && (patch.footer ? `footer ${quote(patch.footer)}` : "no footer"),
        patch.numbers !== undefined && (patch.numbers ? "page numbers on" : "page numbers off"),
        patch.paper && describePaper(patch.paper),
      ].filter(Boolean);
      if (!parts.length) fail("Give header, footer, page_numbers, paper_size, orientation or margins.");
      return { summary: `Page setup: ${parts.join(", ")}`, run: () => {}, effect: () => access.set(patch) };
    }
    case "replace_text": {
      const find = typeof a.find === "string" && a.find ? a.find : fail("find is empty.");
      const replace = typeof a.replace === "string" ? a.replace : fail("replace must be text.");
      checkContent(replace);
      const hits = findText(base, find, a.all === true, "replace");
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
        run: (tr, editor) => insertMatching(editor, tr, tr.mapping.map(from, 1), tr.mapping.map(to, -1), unwrapSingleParagraph(markdownToHtml(md))),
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
export function createDocAgent(collab: Collab, editor: Editor, page?: PageSetupAccess): AgentConfig {
  const { fileId } = collab;
  const title = () => collab.file.name;
  const snapshot = (): Base => {
    const { from, to } = editor.state.selection;
    return { doc: editor.state.doc, blocks: blocksOf(editor.state.doc), selection: { from, to } };
  };
  let base = snapshot();
  const mark = (b: Base) => fingerprint(b.blocks.map((x) => line(x)).join("\n"));

  return {
    basis: () => mark(base),
    resume: (basis) => {
      const now = snapshot();
      if (mark(now) !== basis) return false;
      base = now;
      return true;
    },
    changes: () => {
      const { from } = editor.state.selection;
      let under: string | undefined;
      editor.state.doc.forEach((node, at) => {
        if (node.type.name === "heading" && at <= from && node.textContent.trim()) under = node.textContent;
      });
      return { fileId, kind: "doc", doc: collab.doc, here: under ? { under } : {} };
    },
    wholeText: () => editor.state.doc.textBetween(0, editor.state.doc.content.size, "\n"),
    getInput: () => {
      base = snapshot();
      const { from, to } = base.selection;
      const selected = base.doc.textBetween(from, to, " ").trim();
      const meta: Record<string, string> = { title: title() };
      const setup = page?.get();
      if (setup?.header) meta.header = setup.header;
      if (setup?.footer) meta.footer = setup.footer;
      if (setup?.numbers) meta["page numbers"] = "on";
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
      if (call.name === "read_drawing") {
        const sources = picturePositions(base.doc).map((pos) => base.doc.nodeAt(pos)?.attrs.src as string | undefined);
        const n = Number(call.arguments.picture);
        if (!Number.isInteger(n) || n < 1 || n > sources.length) fail(sources.length ? `picture must be a number from 1 to ${sources.length}.` : "The document has no pictures.");
        return readDrawing(drawingsOf(fileId), sources[n - 1]);
      }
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
    describe: (call) => plan(base, call, page).summary,
    preview: (calls) => {
      const tr = editor.state.tr;
      // The edits are positioned against the document the assistant read, so the preview starts from it too.
      if (editor.state.doc.eq(base.doc)) for (const call of calls) plan(base, call, page).run(tr, editor);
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
    apply: async (calls) => {
      const source = hasDrawing(calls) ? await saveDrawings(drawingsOf(fileId), calls) : unsaved;
      // Positions were worked out against the document the assistant read.
      if (!editor.state.doc.eq(base.doc)) {
        fail("The document changed after the assistant read it. Ask again so it works from the current text.");
      }
      const steps = calls.map((call) => plan(base, call, page, source));
      const tr = editor.state.tr;
      for (const step of steps) step.run(tr, editor);
      if (tr.docChanged) editor.view.dispatch(tr.scrollIntoView());
      for (const step of steps) step.effect?.();
      editor.commands.focus();
    },
  };
}
