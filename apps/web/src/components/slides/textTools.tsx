"use client";
import * as React from "react";
import type { Editor } from "@tiptap/core";
import {
  asLink, indentBox, listBox, parasOf, safeLink, styleBox, textOf, withParas,
  type ListKind, type MasterSlide, type SlideElement, type TextStyle, type VAlign,
} from "@gleamsuite/core";
import { Button, Dialog, Field, Input, useToast } from "@gleamsuite/ui";
import { alignParas, indentList, setList } from "./SlideTextEditor";
import { hasText, resolveText, verticalAlign } from "./model";
import { lookOf } from "./RichText";

type Align = "left" | "center" | "right";

/** What the text tools show, and what they do: to the selected words while a box is being edited, otherwise to whole boxes. */
export interface TextTools {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  /** Null when the words differ. */
  color: string | null;
  size: number | null;
  /** CSS font-family; null for the theme's font, undefined when the words differ. */
  font: string | null | undefined;
  align: Align | null;
  valign: VAlign | null;
  list: ListKind | null;
  link: string | null;
  set: (patch: TextStyle & { align?: Align }) => void;
  toggleList: (kind: ListKind) => void;
  indent: (by: number) => void;
  openLink: () => void;
}

type Shown = Omit<TextTools, "set" | "toggleList" | "indent" | "openLink">;

/** The one value all items share, or undefined when they differ. */
function common<T>(values: T[]): T | undefined {
  return values.length && values.every((v) => v === values[0]) ? values[0] : undefined;
}

/** What the tools show for a whole box. */
function shownForBox(el: SlideElement, master: MasterSlide): Shown {
  const box = resolveText(el, master);
  const paras = parasOf(el);
  const runs = paras.flatMap((p) => p.runs.filter((r) => r.text));
  const looks = runs.length ? runs.map((r) => lookOf({ ...r, link: undefined }, box)) : [box];
  const fonts = runs.length ? runs.map((r) => r.font ?? el.font ?? null) : [el.font ?? null];
  const filled = paras.filter((p) => p.runs.length);
  return {
    bold: common(looks.map((l) => l.bold)) ?? false,
    italic: common(looks.map((l) => l.italic)) ?? false,
    underline: common(looks.map((l) => l.underline)) ?? false,
    strike: common(looks.map((l) => l.strike)) ?? false,
    color: common(looks.map((l) => l.color)) ?? null,
    size: common(looks.map((l) => l.fontSize)) ?? null,
    font: common(fonts),
    align: common(paras.map((p) => p.align ?? box.align)) ?? null,
    valign: verticalAlign(el),
    list: common(filled.map((p) => p.list ?? null)) ?? null,
    link: common(runs.map((r) => safeLink(r.link) ?? null)) ?? null,
  };
}

/** What the tools show for the words selected in the open editor, or those next to the cursor. */
function shownForSelection(editor: Editor, el: SlideElement, master: MasterSlide): Shown {
  const { state } = editor;
  const { from, to, empty, $from } = state.selection;
  const box = resolveText(el, master);
  const styles: Record<string, unknown>[] = [];
  const paras: Record<string, unknown>[] = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === "paragraph") paras.push(node.attrs);
    if (node.isText && Math.min(to, pos + node.nodeSize) > Math.max(from, pos)) styles.push(node.marks.find((m) => m.type.name === "textStyle")?.attrs ?? {});
    return true;
  });
  if (empty || !styles.length) {
    const marks = state.storedMarks ?? $from.marks();
    styles.splice(0, styles.length, marks.find((m) => m.type.name === "textStyle")?.attrs ?? {});
  }
  const plain = resolveText({ ...el, color: undefined }, master);
  return {
    bold: editor.isActive("bold"),
    italic: editor.isActive("italic"),
    underline: editor.isActive("underline"),
    strike: editor.isActive("strike"),
    color: common(styles.map((s) => (s.color as string | null) ?? plain.color)) ?? null,
    size: common(styles.map((s) => parseFloat(String(s.fontSize)) || box.fontSize)) ?? null,
    font: common(styles.map((s) => (s.fontFamily as string | null) ?? null)),
    align: common(paras.map((p) => (p.align as Align | null) ?? box.align)) ?? null,
    valign: verticalAlign(el),
    list: common(paras.map((p) => p.list as ListKind | null)) ?? null,
    link: (editor.getAttributes("link").href as string | undefined) ?? null,
  };
}

/** What the tools show for the open editor, renewed only when that changes. */
function useShownInEditor(editor: Editor | null, el: SlideElement | undefined, master: MasterSlide): Shown | null {
  const subscribe = React.useCallback((changed: () => void) => {
    editor?.on("transaction", changed);
    return () => void editor?.off("transaction", changed);
  }, [editor]);
  // As text, so that the same answer counts as the same.
  const read = () => (editor && !editor.isDestroyed && el ? JSON.stringify(shownForSelection(editor, el, master)) : "null");
  const shown = React.useSyncExternalStore(subscribe, read, () => "null");
  return React.useMemo(() => JSON.parse(shown) as Shown | null, [shown]);
}

/** Styles the selected words, or what is typed next. */
function styleSelection(editor: Editor, patch: TextStyle & { align?: Align }): void {
  let chain = editor.chain().focus();
  for (const key of ["bold", "italic", "underline", "strike"] as const) {
    if (key in patch) chain = patch[key] ? chain.setMark(key) : chain.unsetMark(key);
  }
  // Colour, font and size are one mark, and a mark that is set anew keeps what is not named.
  const style: Record<string, string | null> = {};
  if ("color" in patch) style.color = patch.color ?? null;
  if ("font" in patch) style.fontFamily = patch.font ?? null;
  if (patch.fontSize) style.fontSize = `${patch.fontSize}px`;
  if (Object.keys(style).length) chain = chain.setMark("textStyle", style);
  chain.run();
  if (patch.align) alignParas(editor, patch.align);
}

/** Links every word of a box, or takes its links away. */
const linkBox = (el: SlideElement, link: string | null): SlideElement =>
  withParas(el, parasOf(el).map((p) => ({ ...p, runs: p.runs.map((r) => ({ ...r, link: link ?? undefined })) })));

export function useTextTools({
  editor, selected, master, onCommit,
}: {
  editor: Editor | null;
  selected: SlideElement[];
  master: MasterSlide;
  /** Writes changed boxes. */
  onCommit: (elements: SlideElement[]) => void;
}): { tools: TextTools | null; openLink: () => void; dialog: React.ReactNode } {
  const toast = useToast();
  const [link, setLink] = React.useState<string | null>(null);
  const boxes = selected.filter(hasText);
  const first = boxes[0];
  const inEditor = useShownInEditor(editor, first, master);
  const shown = editor ? inEditor : first ? shownForBox(first, master) : null;
  const openLink = () => {
    if (!shown) return;
    if (!editor && !boxes.some((b) => b.text?.trim())) {
      toast("Type some text in the box first, then link it");
      return;
    }
    setLink(shown.link ?? "");
  };

  const tools: TextTools | null = shown && {
    ...shown,
    set: (patch) => (editor ? styleSelection(editor, patch) : onCommit(boxes.map((b) => styleBox(b, patch)))),
    toggleList: (kind) => {
      const next = shown.list === kind ? null : kind;
      if (editor) {
        setList(editor, next);
        editor.commands.focus();
      } else onCommit(boxes.map((b) => listBox(b, next)));
    },
    indent: (by) => {
      if (editor) {
        indentList(editor, by);
        editor.commands.focus();
      } else onCommit(boxes.map((b) => indentBox(b, by)));
    },
    openLink,
  };

  const apply = (e: React.FormEvent) => {
    e.preventDefault();
    const typed = (link ?? "").trim();
    const href = typed ? asLink(typed) : null;
    if (typed && !href) {
      toast("Enter a web, email or phone link", "error");
      return;
    }
    setLink(null);
    if (!editor) {
      onCommit(boxes.filter((b) => textOf(parasOf(b)).trim()).map((b) => linkBox(b, href)));
      return;
    }
    const chain = editor.chain().focus();
    if (!href) chain.extendMarkRange("link").unsetLink().run();
    else if (editor.state.selection.empty && !editor.isActive("link")) {
      const marks = (editor.state.storedMarks ?? editor.state.selection.$from.marks()).map((m) => ({ type: m.type.name, attrs: m.attrs }));
      chain.insertContent({ type: "text", text: typed, marks: [...marks, { type: "link", attrs: { href } }] }).run();
    } else chain.extendMarkRange("link").setLink({ href }).run();
  };

  const dialog = (
    <Dialog
      open={link !== null}
      onClose={() => {
        setLink(null);
        editor?.commands.focus();
      }}
      title="Link"
      width="max-w-md"
      footer={
        <>
          <Button onClick={() => setLink(null)}>Cancel</Button>
          <Button variant="primary" type="submit" form="slides-link-form">
            Apply
          </Button>
        </>
      }
    >
      <form id="slides-link-form" onSubmit={apply}>
        <Field label="Address" hint="Leave empty to remove the link. Links open when presenting, for readers and in a PDF.">
          <Input autoFocus value={link ?? ""} onChange={(e) => setLink(e.target.value)} placeholder="https://example.com" />
        </Field>
      </form>
    </Dialog>
  );
  return { tools, openLink, dialog };
}

const FLAG_KEYS = { b: "bold", i: "italic", u: "underline" } as const;

/** Runs a text shortcut on whole boxes. True when the key was one. The editor on the slide has the same keys of its own. */
export function textShortcut(e: KeyboardEvent, tools: TextTools | null): boolean {
  if (!tools || !(e.metaKey || e.ctrlKey || (e.altKey && e.shiftKey))) return false;
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();
  const flag = mod && !e.altKey && !e.shiftKey && key in FLAG_KEYS ? FLAG_KEYS[key as keyof typeof FLAG_KEYS] : (mod && e.shiftKey && key === "x") || (!mod && e.code === "Digit5") ? "strike" : null;
  if (flag) tools.set({ [flag]: !tools[flag] });
  else if (mod && !e.shiftKey && key === "k") tools.openLink();
  else if (mod && e.shiftKey && e.code === "Digit7") tools.toggleList("number");
  else if (mod && e.shiftKey && e.code === "Digit8") tools.toggleList("bullet");
  else return false;
  e.preventDefault();
  return true;
}
