"use client";
import * as React from "react";
import { Extension, InputRule, Node, type Editor, type JSONContent } from "@tiptap/core";
import { Color, FontFamily, FontSize, TextStyle } from "@tiptap/extension-text-style";
import { Selection } from "@tiptap/extensions";
import { Fragment, Slice, type Mark, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { MAX_LIST_LEVEL, listMarks, parasOf, type ListKind, type MasterSlide, type SlideElement, type TextPara, type TextRun } from "@gleamsuite/core";
import { useSpellcheck } from "@/lib/spellcheck";
import { SmoothCaret } from "../editor/smoothCaret";
import { LetterFade } from "../editor/letterFade";
import { SpokenText } from "../editor/spokenText";
import { paraCss, textCss } from "./RichText";
import { JUSTIFY, boxCss } from "./SlideView";
import { isShape, linkColor, resolveText, textPads, verticalAlign, type ResolvedText } from "@gleamsuite/core/slides";

/* ------------------------- Slide text <-> editor ------------------------- */

/** The paragraphs of a box with every word's look written out, which is how the editor holds them. */
function written(el: SlideElement): TextPara[] {
  const size = el.fontSize ?? (isShape(el) ? 18 : 20);
  return parasOf(el).map((p) => ({
    ...p,
    runs: p.runs.map((r) => ({
      ...r,
      bold: !!(r.bold ?? el.bold),
      italic: !!(r.italic ?? el.italic),
      underline: !!(r.underline ?? el.underline),
      strike: !!(r.strike ?? el.strike),
      color: r.color ?? el.color,
      font: r.font ?? el.font,
      fontSize: r.fontSize ?? size,
    })),
  }));
}

type MarkJson = NonNullable<JSONContent["marks"]>;

function marksOf(r: Omit<TextRun, "text">): MarkJson {
  const marks: MarkJson = [];
  if (r.link) marks.push({ type: "link", attrs: { href: r.link } });
  marks.push({ type: "textStyle", attrs: { color: r.color ?? null, fontFamily: r.font ?? null, fontSize: r.fontSize ? `${r.fontSize}px` : null } });
  for (const key of ["bold", "italic", "underline", "strike"] as const) if (r[key]) marks.push({ type: key });
  return marks;
}

const toEditor = (el: SlideElement): JSONContent => ({
  type: "doc",
  content: written(el).map((p) => ({
    type: "paragraph",
    attrs: { list: p.list ?? null, level: p.level ?? 0, more: !!p.more, start: p.start ?? null, align: p.align ?? null },
    content: p.runs.filter((r) => r.text).map((r) => ({ type: "text", text: r.text, marks: marksOf(r) })),
  })),
});

function runOf(text: string, marks: readonly Mark[], size: number): TextRun {
  const has = (name: string) => marks.find((m) => m.type.name === name);
  const style = has("textStyle")?.attrs;
  return {
    text,
    bold: !!has("bold"),
    italic: !!has("italic"),
    underline: !!has("underline"),
    strike: !!has("strike"),
    color: style?.color ?? undefined,
    font: style?.fontFamily ?? undefined,
    fontSize: parseFloat(style?.fontSize ?? "") || size,
    link: has("link")?.attrs.href ?? undefined,
  };
}

function paraOf(node: PMNode, size: number): TextPara {
  const runs: TextRun[] = [];
  node.forEach((child) => {
    if (child.text) runs.push(runOf(child.text, child.marks, size));
  });
  const { list, level, more, start, align } = node.attrs;
  return { runs, ...(list ? { list, level, more: !!more, start: start ?? undefined } : {}), ...(align ? { align } : {}) };
}

function parasIn(doc: PMNode, size: number): TextPara[] {
  const paras: TextPara[] = [];
  doc.forEach((node) => paras.push(paraOf(node, size)));
  return paras;
}

/* ------------------------------- Commands ------------------------------- */

type ParaAttrs = { list: ListKind | null; level: number; more: boolean; start: number | null; align: "left" | "center" | "right" | null };

/** Changes the paragraphs the selection touches. `change` returns null to leave one alone. */
function eachPara(editor: Editor, change: (attrs: ParaAttrs) => Partial<ParaAttrs> | null): boolean {
  return editor.commands.command(({ tr }) => {
    const { from, to } = tr.selection;
    let any = false;
    tr.doc.nodesBetween(from, to, (node, pos) => {
      if (node.type.name !== "paragraph") return true;
      const next = change(node.attrs as ParaAttrs);
      if (next) {
        any = true;
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...next });
      }
      return false;
    });
    return any;
  });
}

const NO_LIST = { list: null, level: 0, more: false, start: null };

export const setList = (editor: Editor, list: ListKind | null) =>
  eachPara(editor, (a) => (list ? { list, more: a.list ? a.more : false, start: null } : NO_LIST));

export const indentList = (editor: Editor, by: number) =>
  eachPara(editor, (a) => {
    const level = Math.max(0, Math.min(MAX_LIST_LEVEL, a.level + by));
    return a.list && level !== a.level ? { level } : null;
  });

export const alignParas = (editor: Editor, align: ParaAttrs["align"]) => eachPara(editor, () => ({ align }));

/* ------------------------------ Extensions ------------------------------ */

const SlideParagraph = Node.create({
  name: "paragraph",
  group: "block",
  content: "inline*",
  parseHTML: () => [{ tag: "p" }],
  addAttributes() {
    const kept = (name: string, fallback: unknown, read: (v: string) => unknown, keepOnSplit = true) => ({
      default: fallback,
      keepOnSplit,
      parseHTML: (el: HTMLElement) => (el.dataset[name] === undefined ? fallback : read(el.dataset[name]!)),
      renderHTML: (attrs: Record<string, unknown>) => (attrs[name] && attrs[name] !== fallback ? { [`data-${name}`]: String(attrs[name]) } : {}),
    });
    return {
      list: kept("list", null, (v) => (v === "bullet" || v === "number" ? v : null)),
      level: kept("level", 0, (v) => Math.max(0, Math.min(MAX_LIST_LEVEL, Number(v) || 0))),
      more: kept("more", false, (v) => v === "true", false),
      start: kept("start", null, (v) => (/^\d{1,4}$/.test(v) ? Number(v) : null), false),
      align: kept("align", null, (v) => (["left", "center", "right"].includes(v) ? v : null)),
    };
  },
  renderHTML({ HTMLAttributes }) {
    // The mark tells our own text from text copied elsewhere when it is pasted.
    return ["p", { ...HTMLAttributes, "data-slides-text": "" }, 0];
  },
});

/** Where to go from a table cell. */
export type CellMove = "next" | "previous" | "up" | "down";

interface TextOptions {
  /** The box as it is now. */
  el: () => SlideElement;
  look: () => ResolvedText;
  onLink: () => void;
  onDone: () => void;
  /** Leaves for another cell when the text is that of a table cell. False when it stays. */
  onMove: (to: CellMove) => boolean;
}

const SlideText = Extension.create<TextOptions>({
  name: "slideText",
  // Before the editor's own keys.
  priority: 1000,

  addKeyboardShortcuts() {
    const at = () => {
      const { $from, empty } = this.editor.state.selection;
      return { attrs: $from.parent.attrs as ParaAttrs, start: empty && $from.parentOffset === 0, blank: empty && !$from.parent.content.size };
    };
    const toggle = (kind: ListKind) => {
      setList(this.editor, at().attrs.list === kind ? null : kind);
      return true;
    };
    /** The arrow keys go on to the next cell where they cannot go further in this one. */
    const beyond = (dir: "up" | "down") => {
      const { $from, empty } = this.editor.state.selection;
      const last = dir === "up" ? $from.index(0) === 0 : $from.index(0) === this.editor.state.doc.childCount - 1;
      return empty && last && this.editor.view.endOfTextblock(dir) && this.options.onMove(dir);
    };
    return {
      Escape: () => {
        this.options.onDone();
        return true;
      },
      ArrowUp: () => beyond("up"),
      ArrowDown: () => beyond("down"),
      Tab: () => {
        if (this.options.onMove("next")) return true;
        if (at().attrs.list) indentList(this.editor, 1);
        else this.editor.commands.insertContent("\t");
        return true;
      },
      "Shift-Tab": () => {
        if (this.options.onMove("previous")) return true;
        indentList(this.editor, -1);
        return true;
      },
      Enter: () => {
        // Enter on an empty item steps out of the list.
        const { attrs, blank } = at();
        if (!blank || !attrs.list) return false;
        return attrs.level ? indentList(this.editor, -1) : setList(this.editor, null);
      },
      "Shift-Enter": () => {
        const { list } = at().attrs;
        return this.editor.chain().splitBlock().command(({ tr }) => {
          if (list) tr.setNodeMarkup(tr.selection.$from.before(), undefined, { ...tr.selection.$from.parent.attrs, more: true });
          return true;
        }).run();
      },
      Backspace: () => {
        const { attrs, start } = at();
        if (this.editor.commands.undoInputRule()) return true;
        // At the start of an item it takes the bullet away; the item's further lines join the line above.
        return start && attrs.list && !attrs.more ? setList(this.editor, null) : false;
      },
      "Mod-k": () => {
        this.options.onLink();
        return true;
      },
      "Mod-Shift-x": () => this.editor.commands.toggleStrike(),
      "Mod-Shift-7": () => toggle("number"),
      "Mod-Shift-8": () => toggle("bullet"),
    };
  },

  addInputRules() {
    const rule = (find: RegExp, list: ListKind) =>
      new InputRule({
        find,
        handler: ({ state, range, match }) => {
          const { $from } = state.selection;
          // A title such as "1. Introduction" is not a list.
          if ($from.parent.attrs.list || this.options.el().role === "title") return null;
          const n = Number(match[1]);
          state.tr.delete(range.from, range.to).setNodeMarkup($from.before(), undefined, { ...$from.parent.attrs, list, start: list === "number" && n !== 1 ? n : null });
        },
      });
    return [rule(/^[-*•]\s$/, "bullet"), rule(/^(\d{1,3})[.)]\s$/, "number")];
  },

  addProseMirrorPlugins() {
    const { el, look } = this.options;
    const size = () => look().fontSize;
    return [
      new Plugin({
        // Text typed into an empty box or line gets the look of the box.
        appendTransaction: (_trs, _old, state) => {
          const { $from, empty } = state.selection;
          if (!empty || $from.parent.content.size || state.storedMarks) return null;
          return state.tr.setStoredMarks(boxMarks(state.schema, el(), size()));
        },
        props: {
          decorations: (state) => {
            const paras = parasIn(state.doc, size());
            const marks = listMarks(paras);
            const all: Decoration[] = [];
            state.doc.forEach((node, pos, i) => {
              const css = paraCss(paras[i]!, look());
              const style = Object.entries(css).map(([k, v]) => `${k.startsWith("--") ? k : k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}: ${typeof v === "number" && k !== "--mark-weight" ? `${v}px` : v}`).join("; ");
              const mark = marks[i];
              all.push(Decoration.node(pos, pos + node.nodeSize, { class: "slides-para", ...(style ? { style } : {}), ...(mark ? { "data-mark": mark.text } : {}) }));
            });
            return DecorationSet.create(state.doc, all);
          },
        },
      }),
    ];
  },
});

/** The marks that give words the look of the box itself. */
const boxMarks = (schema: Schema, el: SlideElement, size: number): Mark[] =>
  marksOf({ bold: el.bold, italic: el.italic, underline: el.underline, strike: el.strike, color: el.color, font: el.font, fontSize: el.fontSize ?? size }).map((m) => schema.marks[m.type]!.create(m.attrs));

/* ------------------------------- Pasting ------------------------------- */

/** Rewrites copied web text for a slide: lists become list lines, and sizes, fonts and colours are left behind. */
function cleanPaste(html: string): string {
  const dom = new DOMParser().parseFromString(html, "text/html");
  if (dom.querySelector("[data-slides-text]")) return html;
  // Google Docs wraps everything it copies in a <b> that means nothing.
  dom.querySelectorAll('b[id^="docs-internal-guid"]').forEach((b) => b.replaceWith(...b.childNodes));
  dom.querySelectorAll<HTMLElement>("[style]").forEach((el) => {
    const { fontWeight, fontStyle, textDecoration } = el.style;
    el.removeAttribute("style");
    Object.assign(el.style, { fontWeight, fontStyle, textDecoration });
  });
  const depth = (li: Element) => {
    let n = -1;
    for (let up = li.parentElement; up; up = up.parentElement) if (up.matches("ul, ol")) n++;
    return Math.max(0, n);
  };
  const items = Array.from(dom.querySelectorAll("li")).map((li) => ({ li, level: depth(li), list: li.closest("ul, ol")?.tagName === "OL" ? "number" : "bullet" }));
  // From the last item back, so an item is still in its place when those inside it have been taken out.
  for (const { li, level, list } of items.reverse()) {
    const lines: ChildNode[][] = [[]];
    const after: ChildNode[] = [];
    for (const node of Array.from(li.childNodes)) {
      if (node instanceof HTMLElement && (node.matches("ul, ol") || node.hasAttribute("data-list"))) after.push(node);
      else if (node instanceof HTMLElement && node.matches("p, div, h1, h2, h3, h4, h5, h6")) lines.push(Array.from(node.childNodes), []);
      else lines[lines.length - 1]!.push(node);
    }
    const filled = lines.filter((l) => l.some((n) => n.textContent?.trim()));
    const paras = (filled.length ? filled : [[]]).map((nodes, i) => {
      const p = dom.createElement("p");
      Object.assign(p.dataset, { list, level: String(level), ...(i ? { more: "true" } : {}) });
      p.append(...nodes);
      return p;
    });
    li.replaceWith(...paras, ...after);
  }
  dom.querySelectorAll("ul, ol").forEach((l) => l.replaceWith(...l.childNodes));
  return dom.body.innerHTML;
}

/**
 * Gives words pasted from elsewhere the look of the place they land in: its size, font and colour, and also its bold
 * and so on when none of the pasted words has that. Words copied from a slide already carry their whole look.
 */
function takeLook(slice: Slice, here: readonly Mark[]): Slice {
  const look = here.find((m) => m.type.name === "textStyle");
  if (!look) return slice;
  const own = new Set<string>();
  slice.content.descendants((node) => node.marks.forEach((m) => own.add(m.type.name)));
  const extra = here.filter((m) => m === look || (m.type.name !== "link" && !own.has(m.type.name)));
  const walk = (fragment: Fragment): Fragment => {
    const nodes: PMNode[] = [];
    fragment.forEach((node) => {
      if (!node.isText) nodes.push(node.copy(walk(node.content)));
      else nodes.push(node.marks.some((m) => m.type === look.type && m.attrs.fontSize) ? node : node.mark(extra.reduce((marks, m) => m.addToSet(marks), node.marks)));
    });
    return Fragment.from(nodes);
  };
  return new Slice(walk(slice.content), slice.openStart, slice.openEnd);
}

/* -------------------------------- Editor -------------------------------- */

/** Where a press may land without ending the edit: the text tools, and the menus and boxes they open. */
const STAY = "[data-text-tools], [role=menu], [role=dialog], dialog";
const COMMIT_AFTER_MS = 600;

/**
 * Edits the text of a box in its place on the slide. Changes are written as the person types, after a short pause, so
 * others see them and closing the tab does not lose them.
 */
export function SlideTextEditor({
  el, master, at, onEditor, onCommit, onLink, onMove, onPasteCells, onDone, plain,
}: {
  el: SlideElement;
  master: MasterSlide;
  /** Where the box was clicked, or which end of the text to start at. Without it all of the text is selected. */
  at: { x: number; y: number } | "start" | "end" | null;
  /** The editor while it is open, for the toolbar. */
  onEditor: (editor: Editor | null) => void;
  /** Writes the text and returns the box as it then is, or null when it no longer exists. */
  onCommit: (paras: TextPara[]) => SlideElement | null;
  onLink: () => void;
  /** Goes on to another cell of the table; only for table cells. */
  onMove?: (to: CellMove) => void;
  /** Spreads copied cells over the table, from this cell on. False when it is ordinary text. */
  onPasteCells?: (data: DataTransfer) => boolean;
  onDone: () => void;
  /** Apart from the slide, as text in the size of the page around it. Its look is kept, and seen on the slide. */
  plain?: boolean;
}) {
  const [spell] = useSpellcheck();
  const frame = React.useRef<HTMLDivElement>(null);
  const dirty = React.useRef(false);
  /** The text as this editor last wrote or read it, to tell other people's changes from its own. */
  const known = React.useRef(JSON.stringify(written(el)));
  const live = React.useRef({ el, look: resolveText(el, master), onCommit, onLink, onMove, onPasteCells, onDone });
  React.useLayoutEffect(() => {
    live.current = { el, look: resolveText(el, master), onCommit, onLink, onMove, onPasteCells, onDone };
  });

  const flush = React.useCallback((editor: Editor | null) => {
    if (!dirty.current || !editor || editor.isDestroyed) return;
    dirty.current = false;
    const now = live.current.onCommit(parasIn(editor.state.doc, live.current.look.fontSize));
    if (now) known.current = JSON.stringify(written(now));
  }, []);
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  const finish = React.useRef(() => {});
  const editorRef = React.useRef<Editor | null>(null);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        paragraph: false, heading: false, bulletList: false, orderedList: false, listItem: false, listKeymap: false, blockquote: false,
        codeBlock: false, code: false, horizontalRule: false, hardBreak: false, gapcursor: false, trailingNode: false,
        link: { openOnClick: false, autolink: true, defaultProtocol: "https", HTMLAttributes: { target: null, rel: null, title: "Hold Cmd or Ctrl and click to open" } },
      }),
      SlideParagraph, TextStyle, Color, FontFamily, FontSize, Selection,
      SmoothCaret.configure({ turned: () => (live.current.el.rotation ? frame.current : null) }),
      LetterFade,
      SpokenText.configure({ kind: "slide", box: () => frame.current, turned: () => (live.current.el.rotation ? frame.current : null) }),
      SlideText.configure({ el: () => live.current.el, look: () => live.current.look, onLink: () => live.current.onLink(), onDone: () => finish.current(),
        onMove: (to) => {
          if (!live.current.onMove) return false;
          flush(editorRef.current);
          live.current.onMove(to);
          return true;
        },
      }),
    ],
    content: toEditor(el),
    immediatelyRender: true,
    editorProps: {
      attributes: { class: "slides-text-editor", "aria-label": "Element text", "aria-multiline": "true", spellcheck: String(spell) },
      handlePaste: (_view, event) => {
        if (!live.current.onPasteCells || !event.clipboardData) return false;
        flush(editorRef.current);
        return live.current.onPasteCells(event.clipboardData);
      },
      transformPastedHTML: cleanPaste,
      transformPasted: (slice, view) => {
        const { $from } = view.state.selection;
        const marks = view.state.storedMarks ?? ($from.parent.content.size ? $from.marks() : boxMarks(view.state.schema, live.current.el, live.current.look.fontSize));
        return takeLook(slice, marks);
      },
      clipboardTextParser: (text, $context) => {
        const { schema } = $context.doc.type;
        const lines = text.replace(/\r\n?/g, "\n").split("\n").map((line) =>
          schema.nodes.paragraph!.create({ ...$context.parent.attrs, start: null, more: false }, line ? schema.text(line, $context.marks()) : null));
        return new Slice(Fragment.from(lines), 1, 1);
      },
      handleClick: (_view, _pos, event) => {
        const href = event.metaKey || event.ctrlKey ? (event.target as HTMLElement).closest("a")?.href : undefined;
        if (!href) return false;
        window.open(href, "_blank", "noopener,noreferrer");
        return true;
      },
    },
    onUpdate: ({ editor }) => {
      dirty.current = true;
      clearTimeout(timer.current);
      // A table row grows with the text in it, so text that no longer fits its cell is written at once.
      const box = frame.current;
      if (live.current.onMove && box && box.scrollHeight > box.clientHeight + 1) flush(editor);
      else timer.current = setTimeout(() => flush(editor), COMMIT_AFTER_MS);
    },
    onBlur: ({ editor }) => flush(editor),
  });

  React.useLayoutEffect(() => {
    editorRef.current = editor;
    finish.current = () => {
      flush(editor);
      live.current.onDone();
    };
  });

  // Whatever ends the edit, the last words are written first.
  React.useLayoutEffect(() => {
    onEditor(editor);
    const leave = () => flush(editor);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      clearTimeout(timer.current);
      flush(editor);
      onEditor(null);
    };
  }, [editor]);

  React.useEffect(() => {
    // With nothing in it, there is only a place for the cursor; what is typed there gets the look of the box.
    if (editor.isEmpty) editor.commands.setTextSelection(1);
    else if (at === "start" || at === "end") editor.commands.setTextSelection(at === "start" ? 1 : editor.state.doc.content.size - 1);
    const point = at && typeof at === "object" && editor.view.posAtCoords({ left: at.x, top: at.y });
    if (point) editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(point.pos))));
    else if (!editor.isEmpty && (!at || typeof at === "object")) {
      // From the first letter to the last, and not "everything": what is typed over that would lose its size and weight.
      editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 });
    }
    editor.view.focus();
  }, [editor]);

  // A press or a focus change elsewhere ends the edit; the toolbar and its menus work on the text being edited.
  React.useEffect(() => {
    const outside = (target: EventTarget | null) => target instanceof Element && !frame.current?.contains(target) && !target.closest(STAY);
    const onDown = (e: PointerEvent) => {
      if (outside(e.target)) finish.current();
    };
    const onFocus = (e: FocusEvent) => {
      if (outside(e.target) && e.target !== document.body) finish.current();
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("focusin", onFocus);
    };
  }, []);

  // Someone else changed this text: show it, unless words typed here are still to be written, which then win.
  React.useEffect(() => {
    const now = JSON.stringify(written(el));
    if (now === known.current || dirty.current) return;
    known.current = now;
    const { from, to } = editor.state.selection;
    editor.chain().setMeta("addToHistory", false).setContent(toEditor(el), { emitUpdate: false }).command(({ tr }) => {
      const max = tr.doc.content.size;
      tr.setSelection(TextSelection.between(tr.doc.resolve(Math.min(from, max)), tr.doc.resolve(Math.min(to, max))));
      return true;
    }).run();
  }, [editor, el]);

  // The lines are drawn from the look of the box, which may change without the text changing.
  const look = JSON.stringify(resolveText(el, master));
  React.useEffect(() => {
    editor.view.dispatch(editor.state.tr);
  }, [editor, look]);

  if (plain) {
    return (
      <div ref={frame} className="slides-words" onKeyDown={(e) => e.stopPropagation()}>
        <EditorContent editor={editor} />
      </div>
    );
  }
  const { l, t, r, b } = textPads(el);
  const css = { ...textCss({ ...el, bold: undefined, italic: undefined }, master), "--link": linkColor(el, master) ?? "inherit" };
  return (
    <div
      ref={frame}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      style={{
        ...boxCss(el),
        display: "flex",
        flexDirection: "column",
        justifyContent: JUSTIFY[verticalAlign(el)],
        padding: `${t}px ${r}px ${b}px ${l}px`,
        boxSizing: "border-box",
        outline: "2px solid var(--accent)",
        borderRadius: el.type === "ellipse" ? "50%" : undefined,
        cursor: "text",
      }}
    >
      <EditorContent editor={editor} style={css} />
    </div>
  );
}
