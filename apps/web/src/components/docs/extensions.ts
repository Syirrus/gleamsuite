import { Image } from "@tiptap/extension-image";
import { Extension, Mark, Node, mergeAttributes } from "@tiptap/core";
import type { Editor } from "@tiptap/core";
import type { Mark as PMMark, MarkType, Node as PMNode, Schema } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { newId } from "@gleamsuite/core";

/* ----------------------------- Marks ----------------------------- */

const dataAttr = (name: string, attr: string) => ({
  default: null,
  parseHTML: (el: HTMLElement) => el.getAttribute(attr),
  renderHTML: (attrs: Record<string, unknown>) => (attrs[name] ? { [attr]: String(attrs[name]) } : {}),
});

export const CommentMark = Mark.create({
  name: "comment",
  inclusive: false,
  // Lets several comment threads overlap on the same text.
  excludes: "",
  addAttributes() {
    return { commentId: dataAttr("commentId", "data-comment-id") };
  },
  parseHTML() {
    return [{ tag: "span[data-comment-id]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { class: "doc-comment" }), 0];
  },
});

const suggestionAttrs = () => ({
  id: dataAttr("id", "data-suggestion-id"),
  author: dataAttr("author", "data-author"),
});

export const InsertionMark = Mark.create({
  name: "insertion",
  inclusive: false,
  addAttributes: suggestionAttrs,
  parseHTML() {
    return [{ tag: "ins[data-suggestion-id]" }];
  },
  renderHTML({ HTMLAttributes, mark }) {
    const title = mark.attrs.author ? `Added by ${mark.attrs.author}` : "Suggested addition";
    return ["ins", mergeAttributes(HTMLAttributes, { class: "doc-insertion", title }), 0];
  },
});

export const DeletionMark = Mark.create({
  name: "deletion",
  inclusive: false,
  addAttributes: suggestionAttrs,
  parseHTML() {
    return [{ tag: "del[data-suggestion-id]" }];
  },
  renderHTML({ HTMLAttributes, mark }) {
    const title = mark.attrs.author ? `Deleted by ${mark.attrs.author}` : "Suggested deletion";
    return ["del", mergeAttributes(HTMLAttributes, { class: "doc-deletion", title }), 0];
  },
});

/* ----------------------------- Helpers ----------------------------- */

function markType(schema: Schema, name: string): MarkType {
  const type = schema.marks[name];
  if (!type) throw new Error(`Missing mark type: ${name}`);
  return type;
}

export interface MarkRange {
  from: number;
  to: number;
  mark: PMMark;
}

/** Every inline range carrying a mark of `type` that satisfies `pred`, in document order. */
export function findMarkRanges(doc: PMNode, type: MarkType, pred: (mark: PMMark) => boolean = () => true): MarkRange[] {
  const out: MarkRange[] = [];
  doc.descendants((node, pos) => {
    if (!node.isInline) return true;
    for (const mark of node.marks) {
      if (mark.type === type && pred(mark)) out.push({ from: pos, to: pos + node.nodeSize, mark });
    }
    return false;
  });
  return out;
}

/* ----------------------------- Comments ----------------------------- */

export function addCommentMark(editor: Editor, commentId: string): boolean {
  const { state, view } = editor;
  const { from, to } = state.selection;
  if (from === to) return false;
  view.dispatch(state.tr.addMark(from, to, markType(state.schema, "comment").create({ commentId })));
  return true;
}

export function commentRange(editor: Editor, commentId: string): { from: number; to: number } | null {
  const ranges = findMarkRanges(editor.state.doc, markType(editor.state.schema, "comment"), (m) => m.attrs.commentId === commentId);
  if (!ranges.length) return null;
  return { from: ranges[0]!.from, to: ranges[ranges.length - 1]!.to };
}

export function removeCommentMark(editor: Editor, commentId: string): void {
  const { state, view } = editor;
  const ranges = findMarkRanges(state.doc, markType(state.schema, "comment"), (m) => m.attrs.commentId === commentId);
  if (!ranges.length) return;
  const tr = state.tr;
  for (const r of ranges) tr.removeMark(r.from, r.to, r.mark);
  view.dispatch(tr);
}

/* ----------------------------- Suggestions ----------------------------- */

export interface SuggestionMode {
  enabled: boolean;
  author: string;
}

/**
 * Marks the text in [from, to) as a suggested deletion. Text that is itself a
 * pending insertion is removed for real. Call on a transaction with no prior steps.
 */
function trackDelete(tr: Transaction, from: number, to: number, author: string): void {
  const insertion = markType(tr.doc.type.schema, "insertion");
  const deletion = markType(tr.doc.type.schema, "deletion");
  const mine = (m: PMMark) => m.type === deletion && m.attrs.author === author;
  const neighbour =
    tr.doc.resolve(from).nodeBefore?.marks.find(mine) ?? tr.doc.resolve(to).nodeAfter?.marks.find(mine);
  const mark = deletion.create({ id: (neighbour?.attrs.id as string | undefined) ?? newId(), author });

  const strike: [number, number][] = [];
  const remove: [number, number][] = [];
  tr.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) return true;
    const range: [number, number] = [Math.max(pos, from), Math.min(pos + node.nodeSize, to)];
    if (insertion.isInSet(node.marks)) remove.push(range);
    else if (!deletion.isInSet(node.marks)) strike.push(range);
    return false;
  });
  for (const [s, e] of strike) tr.addMark(s, e, mark);
  for (const [s, e] of remove.reverse()) tr.delete(s, e);
}

function insertionMarkAt(doc: PMNode, pos: number, author: string): PMMark {
  const insertion = markType(doc.type.schema, "insertion");
  const mine = (m: PMMark) => m.type === insertion && m.attrs.author === author;
  const $pos = doc.resolve(pos);
  const neighbour = $pos.nodeBefore?.marks.find(mine) ?? $pos.nodeAfter?.marks.find(mine);
  return insertion.create({ id: (neighbour?.attrs.id as string | undefined) ?? newId(), author });
}

function trackTextInput(view: EditorView, from: number, to: number, text: string, author: string): boolean {
  const { state } = view;
  const { schema } = state;
  const insertion = markType(schema, "insertion");
  const $from = state.doc.resolve(from);
  if (!$from.parent.isTextblock || !$from.parent.type.allowsMarkType(insertion)) return false;

  const base = state.storedMarks ?? (to > from ? (state.doc.nodeAt(from)?.marks ?? []) : $from.marks());
  const tr = state.tr;
  if (to > from) trackDelete(tr, from, to, author);
  const pos = tr.mapping.map(to);
  const marks = base
    .filter((m) => m.type.name !== "insertion" && m.type.name !== "deletion" && m.type.name !== "comment")
    .concat(insertionMarkAt(tr.doc, pos, author));
  tr.insert(pos, schema.text(text, marks));
  tr.setSelection(TextSelection.create(tr.doc, pos + text.length));
  view.dispatch(tr.scrollIntoView());
  return true;
}

function deleteLength(text: string, dir: -1 | 1, event: KeyboardEvent): number {
  if (event.metaKey) return text.length;
  if (event.altKey || event.ctrlKey) {
    const m = dir < 0 ? text.match(/\S+\s*$/) : text.match(/^\s*\S+/);
    return m ? m[0].length : text.length;
  }
  if (text.length >= 2) {
    const code = dir < 0 ? text.charCodeAt(text.length - 1) : text.charCodeAt(0);
    const half = dir < 0 ? code >= 0xdc00 && code <= 0xdfff : code >= 0xd800 && code <= 0xdbff;
    if (half) return 2;
  }
  return 1;
}

function trackKeyDelete(view: EditorView, event: KeyboardEvent, author: string): boolean {
  const dir = event.key === "Backspace" ? -1 : event.key === "Delete" ? 1 : 0;
  if (dir === 0 || view.composing) return false;
  const { state } = view;
  const sel = state.selection;
  if (!(sel instanceof TextSelection)) return false;

  let from = sel.from;
  let to = sel.to;
  if (sel.empty) {
    const $pos = sel.$from;
    const node = dir < 0 ? $pos.nodeBefore : $pos.nodeAfter;
    // At a block boundary or next to an image or line break: the default (untracked) behaviour applies.
    if (!node || !node.isText || !$pos.parent.type.allowsMarkType(markType(state.schema, "deletion"))) return false;
    const len = deleteLength(node.text ?? "", dir, event);
    if (dir < 0) from = to - len;
    else to = from + len;
  }

  const tr = state.tr;
  trackDelete(tr, from, to, author);
  const cursor = dir < 0 ? tr.mapping.map(from, -1) : tr.mapping.map(to, 1);
  tr.setSelection(TextSelection.create(tr.doc, cursor));
  view.dispatch(tr.scrollIntoView());
  return true;
}

export const suggestionPluginKey = new PluginKey("suggestions");

/**
 * Replaces a stretch of text as a suggestion: the old text is marked deleted and the new text marked inserted.
 * Returns false, changing nothing, when this user is not in Suggesting mode.
 */
export function trackedReplace(state: EditorState, tr: Transaction, from: number, to: number, text: string): boolean {
  const mode = (suggestionPluginKey.get(state)?.spec as { suggestMode?: { current: SuggestionMode } } | undefined)?.suggestMode?.current;
  if (!mode?.enabled) return false;
  const base = (tr.doc.nodeAt(from)?.marks ?? []).filter((m) => !["insertion", "deletion", "comment"].includes(m.type.name));
  const before = tr.steps.length;
  trackDelete(tr, from, to, mode.author);
  const pos = tr.mapping.slice(before).map(to);
  if (text) tr.insert(pos, state.schema.text(text, base.concat(insertionMarkAt(tr.doc, pos, mode.author))));
  return true;
}

/**
 * Suggestion mode ("track changes"). While `mode.current.enabled` is true, text
 * the user types or pastes is marked as an insertion and text they delete is
 * marked as a deletion instead of being removed. The mode is local to this
 * user; the marks are part of the document and sync to everyone.
 *
 * Limit: only text edits are tracked. Structural changes (splitting or joining
 * paragraphs, list and table edits, images, formatting, drag and drop, text
 * entered through an IME composition) apply directly and are not recorded as
 * suggestions.
 */
export function createSuggestions(mode: { current: SuggestionMode }) {
  return Extension.create({
    name: "suggestions",
    // Runs before input rules and other keymaps so tracked edits are not rewritten by them.
    priority: 1000,
    addExtensions() {
      return [InsertionMark, DeletionMark];
    },
    addProseMirrorPlugins() {
      const active = (view: EditorView) => mode.current.enabled && view.editable;
      return [
        new Plugin({
          key: suggestionPluginKey,
          // Read by trackedReplace, for edits made by commands rather than by typing.
          suggestMode: mode,
          props: {
            handleTextInput(view, from, to, text) {
              if (!active(view) || view.composing) return false;
              return trackTextInput(view, from, to, text, mode.current.author);
            },
            handleKeyDown(view, event) {
              if (!active(view)) return false;
              return trackKeyDelete(view, event, mode.current.author);
            },
            handlePaste(view, _event, slice) {
              if (!active(view)) return false;
              const { state } = view;
              const sel = state.selection;
              if (!(sel instanceof TextSelection) || slice.size === 0) return false;
              const author = mode.current.author;
              const tr = state.tr;
              if (!sel.empty) trackDelete(tr, sel.from, sel.to, author);
              const pos = tr.mapping.map(sel.to, 1);
              tr.setSelection(TextSelection.create(tr.doc, pos));
              const before = tr.steps.length;
              tr.replaceSelection(slice);
              const map = tr.mapping.slice(before);
              const start = map.map(pos, -1);
              const end = map.map(pos, 1);
              if (end > start) {
                tr.removeMark(start, end, markType(state.schema, "deletion"));
                tr.addMark(start, end, markType(state.schema, "insertion").create({ id: newId(), author }));
              }
              view.dispatch(tr.scrollIntoView());
              return true;
            },
            handleDrop(view, _event, _slice, moved) {
              // Dragging text elsewhere would be an untracked delete and insert.
              return active(view) && moved;
            },
            handleDOMEvents: {
              cut(view, event) {
                if (!active(view)) return false;
                const { state } = view;
                const sel = state.selection;
                if (!(sel instanceof TextSelection) || sel.empty || !event.clipboardData) return false;
                const { dom, text } = view.serializeForClipboard(sel.content());
                event.clipboardData.clearData();
                event.clipboardData.setData("text/html", dom.innerHTML);
                event.clipboardData.setData("text/plain", text);
                event.preventDefault();
                const tr = state.tr;
                trackDelete(tr, sel.from, sel.to, mode.current.author);
                tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(sel.from, -1)));
                view.dispatch(tr);
                return true;
              },
            },
          },
        }),
      ];
    },
  });
}

const isSuggestion = (m: PMMark) => m.type.name === "insertion" || m.type.name === "deletion";

/** Id of the suggestion under the cursor or inside the selection. */
export function suggestionAt(state: EditorState): string | null {
  const { selection, doc } = state;
  let found: PMMark | undefined;
  if (selection.empty) {
    const $pos = selection.$from;
    found = $pos.nodeBefore?.marks.find(isSuggestion) ?? $pos.nodeAfter?.marks.find(isSuggestion);
  } else {
    doc.nodesBetween(selection.from, selection.to, (node) => {
      if (found) return false;
      if (node.isInline) found = node.marks.find(isSuggestion);
      return !node.isInline;
    });
  }
  return (found?.attrs.id as string | undefined) ?? null;
}

export function hasSuggestions(doc: PMNode): boolean {
  let found = false;
  doc.descendants((node) => {
    if (found) return false;
    if (node.isInline && node.marks.some(isSuggestion)) found = true;
    return !node.isInline;
  });
  return found;
}

/**
 * Accepts or rejects suggestions: the one with `id`, or all of them when `id` is omitted.
 * Accepting an insertion keeps the text; accepting a deletion removes it. Rejecting is the inverse.
 */
export function resolveSuggestions(editor: Editor, accept: boolean, id?: string): boolean {
  const { state, view } = editor;
  const ranges: (MarkRange & { insertion: boolean })[] = [];
  state.doc.descendants((node, pos) => {
    if (!node.isInline) return true;
    for (const mark of node.marks) {
      if (isSuggestion(mark) && (id === undefined || mark.attrs.id === id)) {
        ranges.push({ from: pos, to: pos + node.nodeSize, mark, insertion: mark.type.name === "insertion" });
      }
    }
    return false;
  });
  if (!ranges.length) return false;
  const tr = state.tr;
  for (const r of ranges.reverse()) {
    if (r.insertion === accept) tr.removeMark(r.from, r.to, r.mark);
    else tr.delete(r.from, r.to);
  }
  view.dispatch(tr);
  return true;
}

export type PictureAlign = "left" | "center" | "right";
export const PICTURE_ALIGNS: PictureAlign[] = ["left", "center", "right"];

/**
 * Pictures with a size and a placement. Width is a percentage of the page width, so it holds on any page size;
 * left and right let the text flow around the picture, as in a resume with a photo in the corner.
 */
export const DocImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (el: HTMLElement) => {
          const n = Number(el.getAttribute("data-width") ?? /^(\d+(?:\.\d+)?)%$/.exec(el.style.width)?.[1]);
          return Number.isFinite(n) && n >= 5 && n <= 100 ? Math.round(n) : null;
        },
        renderHTML: (attrs: { width?: number | null }) => (attrs.width ? { "data-width": String(attrs.width), style: `width: ${attrs.width}%` } : {}),
      },
      align: {
        default: null,
        parseHTML: (el: HTMLElement) => {
          const a = el.getAttribute("data-align");
          return PICTURE_ALIGNS.includes(a as PictureAlign) ? a : null;
        },
        renderHTML: (attrs: { align?: string | null }) => (attrs.align ? { "data-align": attrs.align } : {}),
      },
    };
  },
});

interface Heading {
  level: number;
  text: string;
  pos: number;
}

/** The headings a table of contents lists: levels 1 to 3 that have text. */
export function headingsOf(doc: PMNode): Heading[] {
  const out: Heading[] = [];
  doc.forEach((node, pos) => {
    const level = Number(node.attrs.level);
    if (node.type.name === "heading" && level <= 3 && node.textContent.trim()) out.push({ level, text: node.textContent.trim(), pos });
  });
  return out;
}

/** A table of contents: lists the document's headings and keeps itself up to date. Click an entry to go there. */
export const TableOfContents = Node.create({
  name: "toc",
  group: "block",
  atom: true,
  selectable: true,
  parseHTML() {
    return [{ tag: "div[data-toc]" }];
  },
  renderHTML() {
    return ["div", { "data-toc": "", class: "doc-toc" }];
  },
  addNodeView() {
    return ({ editor }) => {
      const dom = document.createElement("div");
      dom.className = "doc-toc";
      dom.setAttribute("data-toc", "");
      dom.contentEditable = "false";
      let shown = "";
      const draw = () => {
        const headings = headingsOf(editor.state.doc);
        const key = JSON.stringify(headings);
        if (key === shown) return;
        shown = key;
        dom.replaceChildren();
        const title = document.createElement("div");
        title.className = "doc-toc-title";
        title.textContent = "Contents";
        dom.append(title);
        if (!headings.length) {
          const empty = document.createElement("div");
          empty.className = "doc-toc-empty";
          empty.textContent = "Headings you add to the document will be listed here.";
          dom.append(empty);
        }
        for (const h of headings) {
          const entry = document.createElement("a");
          entry.className = "doc-toc-entry";
          entry.dataset.level = String(h.level);
          entry.textContent = h.text;
          entry.href = "#";
          entry.addEventListener("click", (e) => {
            e.preventDefault();
            const at = editor.view.nodeDOM(h.pos);
            if (at instanceof HTMLElement) at.scrollIntoView({ block: "start", behavior: "smooth" });
          });
          dom.append(entry);
        }
      };
      draw();
      editor.on("update", draw);
      return {
        dom,
        ignoreMutation: () => true,
        stopEvent: (event) => event.type === "click" && (event.target as HTMLElement).classList.contains("doc-toc-entry"),
        destroy: () => editor.off("update", draw),
      };
    };
  },
});

/** A forced page break: a marker line on screen, a new page in print, PDF and Word export. */
export const PageBreak = Node.create({
  name: "pageBreak",
  group: "block",
  atom: true,
  selectable: true,
  parseHTML() {
    return [{ tag: "div[data-page-break]" }];
  },
  renderHTML() {
    return ["div", { "data-page-break": "", class: "doc-page-break", contenteditable: "false" }];
  },
});

/** Line spacing choices, as the line height each one sets. The first is what a paragraph has when none is chosen. */
export const LINE_SPACINGS: { id: string; name: string; value: number | null }[] = [
  { id: "default", name: "Default", value: null },
  { id: "single", name: "Single", value: 1.2 },
  { id: "1.15", name: "1.15", value: 1.4 },
  { id: "1.5", name: "1.5", value: 1.8 },
  { id: "double", name: "Double", value: 2.4 },
];

/** The spacing id for a stored line height; "default" when there is none or it is not one of ours. */
export const lineSpacingId = (value: unknown): string => LINE_SPACINGS.find((l) => l.value !== null && l.value === Number(value))?.id ?? "default";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    lineSpacing: {
      /** Sets the line spacing of the selected paragraphs and headings; null returns them to the default. */
      setLineSpacing: (value: number | null) => ReturnType;
    };
  }
}

/** Line spacing per paragraph or heading, kept as a `lineHeight` attribute. */
export const LineSpacing = Extension.create({
  name: "lineSpacing",
  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading"],
        attributes: {
          lineHeight: {
            default: null,
            parseHTML: (el) => {
              const n = Number.parseFloat(el.style.lineHeight);
              return LINE_SPACINGS.some((l) => l.value === n) ? n : null;
            },
            renderHTML: (attrs) => (attrs.lineHeight ? { style: `line-height: ${attrs.lineHeight}` } : {}),
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      setLineSpacing:
        (value) =>
        ({ commands }) =>
          ["paragraph", "heading"].map((type) => commands.updateAttributes(type, { lineHeight: value })).some(Boolean),
    };
  },
});

/* ----------------------------- Indent ----------------------------- */

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    indent: {
      /** Indents the selected paragraphs and headings by one step, or nests the list item one level deeper. */
      indent: () => ReturnType;
      /** The reverse of indent. */
      outdent: () => ReturnType;
    };
  }
}

/** Indent steps a paragraph can take, each half an inch, as Google Docs does. */
export const MAX_INDENT = 8;
const INDENT_STEP_IN = 0.5;

/** Indentation of paragraphs and headings, kept as an `indent` attribute (0 to 8 steps). In lists it nests items. */
export const Indent = Extension.create({
  name: "indent",
  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading"],
        attributes: {
          indent: {
            default: 0,
            parseHTML: (el) => {
              const data = Number(el.getAttribute("data-indent"));
              if (data > 0) return Math.min(MAX_INDENT, Math.round(data));
              // Word and other editors write indents as a left margin.
              const margin = /^([\d.]+)(in|pt|px)$/.exec(el.style.marginLeft || "");
              if (!margin) return 0;
              const inches = Number(margin[1]) / (margin[2] === "in" ? 1 : margin[2] === "pt" ? 72 : 96);
              return Math.max(0, Math.min(MAX_INDENT, Math.round(inches / INDENT_STEP_IN)));
            },
            renderHTML: (attrs) =>
              attrs.indent > 0 ? { "data-indent": String(attrs.indent), style: `margin-left: ${attrs.indent * INDENT_STEP_IN}in` } : {},
          },
        },
      },
    ];
  },
  addCommands() {
    const shift =
      (by: 1 | -1) =>
      ({ state, dispatch, editor }: { state: EditorState; dispatch?: (tr: Transaction) => void; editor: Editor }) => {
        for (const item of ["listItem", "taskItem"]) {
          if (editor.isActive(item)) return by > 0 ? editor.commands.sinkListItem(item) : editor.commands.liftListItem(item);
        }
        const { from, to } = state.selection;
        const tr = state.tr;
        let changed = false;
        state.doc.nodesBetween(from, to, (node, pos) => {
          if (node.type.name !== "paragraph" && node.type.name !== "heading") return;
          const now = Number(node.attrs.indent) || 0;
          const next = Math.max(0, Math.min(MAX_INDENT, now + by));
          if (next !== now) {
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next });
            changed = true;
          }
        });
        if (changed && dispatch) dispatch(tr);
        return changed;
      };
    return {
      indent: () => shift(1),
      outdent: () => shift(-1),
    };
  },
  addKeyboardShortcuts() {
    return {
      "Mod-]": () => this.editor.commands.indent(),
      "Mod-[": () => this.editor.commands.outdent(),
    };
  },
});

/* ----------------------------- Table cell colour ----------------------------- */

/** A table cell's background colour, kept as `backgroundColor`; added to body and header cells alike. */
export const cellColorAttribute = {
  backgroundColor: {
    default: null as string | null,
    parseHTML: (el: HTMLElement) => el.getAttribute("data-bg") || el.style.backgroundColor || null,
    renderHTML: (attrs: Record<string, unknown>) =>
      typeof attrs.backgroundColor === "string" && /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\))$/i.test(attrs.backgroundColor)
        ? { "data-bg": attrs.backgroundColor, style: `background-color: ${attrs.backgroundColor}` }
        : {},
  },
};
