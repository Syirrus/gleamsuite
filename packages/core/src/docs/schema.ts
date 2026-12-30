import StarterKit from "@tiptap/starter-kit";
import { Extension, Mark, Node, mergeAttributes, getSchema, type Editor, type Extensions } from "@tiptap/core";
import { TableCell, TableHeader, TableKit } from "@tiptap/extension-table";
import { Subscript } from "@tiptap/extension-subscript";
import { Superscript } from "@tiptap/extension-superscript";
import { TextAlign } from "@tiptap/extension-text-align";
import { Color, FontFamily, FontSize, TextStyle } from "@tiptap/extension-text-style";
import { Highlight } from "@tiptap/extension-highlight";
import { Image } from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Youtube } from "@tiptap/extension-youtube";
import type { Schema } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { DOC_CHART, chartInWords, chartLines, chartRows, docChartTitle, isChartHeight, readDocChart, writeDocChart } from "../index";

/*
 * What a document is made of: its blocks, marks and their attributes. The editor in the browser adds to this how they
 * are drawn and typed; the server works on documents with this alone.
 */

/** What is read of an element, without asking for a page. */
interface Attrs {
  getAttribute(name: string): string | null;
  style: { width?: string; lineHeight?: string; marginLeft?: string; backgroundColor?: string };
}

/* ----------------------------- Marks ----------------------------- */

const dataAttr = (name: string, attr: string) => ({
  default: null,
  parseHTML: (el: Attrs) => el.getAttribute(attr),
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

export type PictureAlign = "left" | "center" | "right";
export const PICTURE_ALIGNS: PictureAlign[] = ["left", "center", "right"];

/**
 * The size and place of a picture or a chart. Width is a percentage of the page width, so it holds on any page size;
 * left and right let the text flow around it, as in a resume with a photo in the corner.
 */
const placed = {
  width: {
    default: null,
    parseHTML: (el: Attrs) => {
      const n = Number(el.getAttribute("data-width") ?? /^(\d+(?:\.\d+)?)%$/.exec(el.style.width ?? "")?.[1]);
      return Number.isFinite(n) && n >= 5 && n <= 100 ? Math.round(n) : null;
    },
    renderHTML: (attrs: { width?: number | null }) => (attrs.width ? { "data-width": String(attrs.width), style: `width: ${attrs.width}%` } : {}),
  },
  align: {
    default: null,
    parseHTML: (el: Attrs) => {
      const a = el.getAttribute("data-align");
      return PICTURE_ALIGNS.includes(a as PictureAlign) ? a : null;
    },
    renderHTML: (attrs: { align?: string | null }) => (attrs.align ? { "data-align": attrs.align } : {}),
  },
};

export const DocImage = Image.extend({
  addAttributes() {
    return { ...this.parent?.(), ...placed };
  },
});

/** The attributes of a chart in a document. */
export interface ChartAttrs {
  /** The chart as text, see doc-chart.ts. */
  chart: string | null;
  height: string | null;
  width: number | null;
  align: PictureAlign | null;
}

/**
 * A chart that is drawn from its numbers. Where nothing draws it, as in an email it is pasted into, its title and its
 * numbers are there as a table.
 */
export const ChartNode = Node.create({
  name: DOC_CHART,
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return {
      chart: { default: null, parseHTML: (el: Attrs) => chartText(el), renderHTML: () => ({}) },
      height: {
        default: null,
        parseHTML: (el: Attrs) => (isChartHeight(el.getAttribute("data-height")) ? el.getAttribute("data-height") : null),
        renderHTML: (attrs: { height?: string | null }) => (attrs.height ? { "data-height": attrs.height } : {}),
      },
      ...placed,
    };
  },
  parseHTML() {
    return [{ tag: "div[data-chart]", getAttrs: (el) => (chartText(el as unknown as Attrs) ? null : false) }];
  },
  renderHTML({ node, HTMLAttributes }) {
    const chart = readDocChart(node.attrs.chart);
    const attrs = mergeAttributes(HTMLAttributes, { "data-chart": String(node.attrs.chart ?? ""), class: "doc-chart" });
    if (!chart) return ["div", attrs];
    const title = docChartTitle(chart);
    const [head, ...rows] = chartRows(chart);
    return [
      "div", { ...attrs, "aria-label": chartInWords(chart.data, chart.kind, title) },
      ...(title ? [["p", ["strong", title]] as const] : []),
      ["table", ["thead", ["tr", ...head!.map((c) => ["th", c])]], ["tbody", ...rows.map((r) => ["tr", ...r.map((c) => ["td", c])])]],
    ];
  },
  renderText: ({ node }) => wordsOfChart(node.attrs.chart),
  extendNodeSchema(extension) {
    return extension.name === DOC_CHART ? { leafText: (node: { attrs: Record<string, unknown> }) => wordsOfChart(node.attrs.chart) } : {};
  },
});
const chartText = (el: Attrs): string | null => {
  const chart = readDocChart(el.getAttribute("data-chart"));
  return chart && writeDocChart(chart);
};
const wordsOfChart = (text: unknown): string => {
  const chart = readDocChart(text);
  return chart ? chartLines({ ...chart, title: docChartTitle(chart) }).join("\n") : "";
};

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
    parseHTML: (el: Attrs) => el.getAttribute("data-bg") || el.style.backgroundColor || null,
    renderHTML: (attrs: Record<string, unknown>) =>
      typeof attrs.backgroundColor === "string" && /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\))$/i.test(attrs.backgroundColor)
        ? { "data-bg": attrs.backgroundColor, style: `background-color: ${attrs.backgroundColor}` }
        : {},
  },
};

const VIDEO_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "youtube-nocookie.com", "www.youtube-nocookie.com"]);
export const isVideoHost = (src: unknown): boolean => {
  try {
    const url = new URL(String(src));
    return url.protocol === "https:" && VIDEO_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
};
/** Table cells that keep a background colour. */
const ColoredCell = TableCell.extend({ addAttributes() { return { ...this.parent?.(), ...cellColorAttribute }; } });
const ColoredHeader = TableHeader.extend({ addAttributes() { return { ...this.parent?.(), ...cellColorAttribute }; } });

/** The video embed, for YouTube's own hosts only. The stock check lets look-alike hosts through, and a document can arrive from anyone. */
const SafeYoutube = Youtube.extend({
  renderHTML(props) {
    if (!isVideoHost(props.node.attrs.src)) return ["div", { "data-blocked-embed": "" }, "This embed was removed because it does not come from YouTube."];
    return this.parent!(props);
  },
});

/**
 * Everything that text in a document can be, in the order that decides which mark goes inside which. An editor brings
 * its own table of contents and its own charts, which draw themselves.
 */
export function docContent({ openLinks = false, toc = TableOfContents, chart = ChartNode }: { openLinks?: boolean; toc?: Node; chart?: Node } = {}): Extensions {
  return [
    StarterKit.configure({
      // History comes from the shared Yjs document so undo only reverts the user's own changes.
      undoRedo: false,
      link: { openOnClick: openLinks, autolink: true, defaultProtocol: "https" },
    }),
    TextStyle,
    Color,
    FontFamily,
    FontSize,
    Highlight.configure({ multicolor: true }),
    TextAlign.configure({ types: ["heading", "paragraph"] }),
    LineSpacing,
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: true }, tableCell: false, tableHeader: false }),
    ColoredCell,
    ColoredHeader,
    Superscript,
    Subscript,
    Indent,
    DocImage.configure({ allowBase64: false }),
    PageBreak,
    toc,
    chart,
    SafeYoutube.configure({ nocookie: true, width: 640, height: 360 }),
    CommentMark,
    InsertionMark,
    DeletionMark,
  ];
}

let schema: Schema | null = null;
/** The rules of a document, for working on one without an editor. */
export const docSchema = (): Schema => (schema ??= getSchema(docContent()));
