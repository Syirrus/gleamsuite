import { Extension, type Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, Slice, type Mark, type Node as PMNode } from "@tiptap/pm/model";
import { AllSelection, Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { ySyncPluginKey, yUndoPluginKey } from "@tiptap/y-tiptap";
import { roomOf, type SpeakTarget } from "@/lib/speakInto";
import { spokenChange } from "./letterFade";

/** The stretch of text that was spoken. Until the first word is there, `text` is null and the stretch is what is selected. */
interface Stretch {
  from: number;
  to: number;
  text: string | null;
  working?: boolean;
}

const key = new PluginKey<Stretch | null>("spokenText");
const editors = new WeakMap<Element, { editor: Editor; options: SpokenOptions }>();

const holds = (doc: PMNode, at: Stretch) =>
  at.text === null || (at.from >= 0 && at.to <= doc.content.size && doc.textBetween(at.from, at.to, "\n") === at.text);

/** Finds the stretch again after its paragraph was written anew, as happens when someone else changes that paragraph. */
function findAgain(state: EditorState, was: Stretch): Stretch | null {
  const { text } = was;
  if (!text) return null;
  const end = state.selection.head;
  const byCursor = { ...was, from: end - text.length, to: end };
  if (holds(state.doc, byCursor)) return byCursor;
  let found: Stretch | null = null;
  state.doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const at = node.textBetween(0, node.content.size, "\n", "\ufffc").lastIndexOf(text);
    if (at >= 0) {
      const from = pos + 1 + at;
      if (!found || Math.abs(from - was.from) < Math.abs(found.from - was.from)) found = { ...was, from, to: from + text.length };
    }
    return false;
  });
  return found;
}

interface SpokenOptions {
  /** What the editor is part of, which decides how Ramble writes. */
  kind: SpeakTarget["kind"];
  /** Writes the summed up text in place of a stretch, with lists where it has them. */
  write: (editor: Editor, tr: Transaction, from: number, to: number, text: string) => void;
}

/** Plain paragraphs, and `- ` lines as they are. */
function writeLines(_editor: Editor, tr: Transaction, from: number, to: number, text: string): void {
  const $from = tr.doc.resolve(from);
  const marks = tr.doc.resolve(to).nodeBefore?.marks ?? $from.marks();
  const bullets = "list" in $from.parent.attrs;
  const lines = text.split(/\n+/).filter((l) => l.trim());
  const nodes = lines.map((line) => {
    const point = bullets && /^\s*[-*•]\s+/.exec(line);
    const words = point ? line.slice(point[0].length) : line;
    return $from.parent.type.create({ ...$from.parent.attrs, ...(point ? { list: "bullet", level: 0, more: false, start: null } : {}) }, tr.doc.type.schema.text(words, marks));
  });
  const points = nodes.some((n) => bullets && n.attrs.list && !$from.parent.attrs.list);
  // When the paragraph holds nothing else, the lines take its place.
  if ($from.parentOffset === 0 && to === $from.end()) tr.replaceWith($from.before(), $from.after(), nodes);
  else if (!points) tr.replace(from, to, new Slice(Fragment.from(nodes), 1, 1));
  else {
    // Points stand on lines of their own, apart from the text before and after them.
    const edge = $from.parent.type.create($from.parent.attrs);
    const after = to < $from.end();
    tr.replace(from, to, new Slice(Fragment.from([...($from.parentOffset ? [edge] : []), ...nodes, ...(after ? [edge] : [])]), $from.parentOffset ? 1 : 0, after ? 1 : 0));
  }
}

/** The person's own undo steps end here, so what comes next is taken back by itself. */
const newUndoStep = (state: EditorState) => (yUndoPluginKey.getState(state) as { undoManager?: { stopCapturing(): void } } | undefined)?.undoManager?.stopCapturing();

/** Lets an editor take spoken words (see `spokenTarget`). Only where they are is kept, on screen. */
export const SpokenText = Extension.create<SpokenOptions>({
  name: "spokenText",
  addOptions: () => ({ kind: "document" as const, write: writeLines }),
  onCreate() {
    editors.set(this.editor.view.dom, { editor: this.editor, options: this.options });
  },
  addProseMirrorPlugins() {
    return [
      new Plugin<Stretch | null>({
        key,
        state: {
          init: () => null,
          apply(tr, was, _old, state) {
            const set = tr.getMeta(key) as Stretch | null | undefined;
            if (set !== undefined) return set;
            if (!was || !tr.docChanged) return was;
            const now = { ...was, from: tr.mapping.map(was.from, was.text === null ? -1 : 1), to: tr.mapping.map(was.to, -1) };
            now.to = Math.max(now.from, now.to);
            if (holds(tr.doc, now)) return now;
            return tr.getMeta(ySyncPluginKey) ? (findAgain(state, was) ?? now) : now;
          },
        },
        props: {
          // The hint in an empty document makes way for the words.
          attributes: (state): Record<string, string> => (key.getState(state) ? { "data-speaking": "" } : {}),
          decorations(state) {
            const at = key.getState(state);
            return at?.working && at.from < at.to ? DecorationSet.create(state.doc, [Decoration.inline(at.from, at.to, { class: "gs-summing" })]) : null;
          },
        },
      }),
    ];
  },
});

/** Somewhere to speak in the text editor this element belongs to, or null when it belongs to none that can be written in. */
export function spokenTarget(el: Element | null): SpeakTarget | null {
  const dom = el?.closest(".ProseMirror");
  const known = dom && editors.get(dom);
  if (!known || known.editor.isDestroyed || !known.editor.isEditable) return null;
  const { editor, options } = known;
  const { view } = editor;
  const get = () => (view.isDestroyed ? null : (key.getState(view.state) ?? null));
  /** How the first words look: as if typed. The later ones look like the first. */
  let look: readonly Mark[] | null = null;

  const anchor = () => {
    let { selection } = view.state;
    // Everything selected is replaced, as typing would. Beside a picture or between blocks, the words go after it.
    if (selection instanceof AllSelection) selection = TextSelection.between(selection.$from, selection.$to);
    else if (!(selection instanceof TextSelection)) selection = TextSelection.near(selection.$to, 1);
    look = view.state.storedMarks;
    const { from, to } = selection;
    view.dispatch(view.state.tr.setSelection(selection).setStoredMarks(look).setMeta(key, { from, to, text: null } satisfies Stretch));
  };
  /** Text written while suggesting goes the way typed text goes, so it becomes a suggestion like any other. */
  const suggest = (at: Stretch, add: string, space: string): boolean => {
    if (!view.state.plugins.some((p) => (p.spec as { suggestMode?: { current: { enabled: boolean } } }).suggestMode?.current.enabled)) return false;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at.from, at.to)));
    if (!spokenChange(() => view.someProp("handleTextInput", (f) => f(view, at.from, at.to, add + space, () => view.state.tr.insertText(add + space))))) return false;
    const to = view.state.selection.head - space.length;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, to)).setMeta(key, { from: to - add.length, to, text: add } satisfies Stretch));
    return true;
  };

  anchor();
  return {
    kind: options.kind,
    place() {
      const at = get();
      if (!at) return null;
      try {
        const { left, top, bottom } = view.coordsAtPos(at.to, at.text === null ? 1 : -1);
        return { x: left, top, height: bottom - top };
      } catch {
        return null;
      }
    },
    room: () => roomOf(view.dom),
    alive: () => !view.isDestroyed && view.dom.isConnected && view.editable && !!get(),
    around() {
      const at = get();
      if (!at) return { before: "", after: "" };
      const [$from, $to] = [view.state.doc.resolve(at.from), view.state.doc.resolve(at.to)];
      return { before: $from.parent.textBetween(0, $from.parentOffset, "\n", "\ufffc"), after: $to.parent.textBetween($to.parentOffset, $to.parent.content.size, "\n", "\ufffc") };
    },
    ends() {
      const at = get();
      return !!at && view.state.doc.resolve(at.to).parentOffset === view.state.doc.resolve(at.to).parent.content.size;
    },
    put(cut, add, apart) {
      let at = get();
      const space = apart === "add" ? " " : "";
      if (!at) return;
      if (!holds(view.state.doc, at)) {
        // Someone wrote into the stretch itself: it is theirs now, and the words go on after it.
        at = { from: at.to, to: at.to, text: null };
        cut = 0;
      }
      if (at.text === null && add && suggest(at, add, space)) return;
      const { tr, schema, doc, selection } = view.state;
      const start = at.text === null ? at.from : at.to - cut;
      const $start = doc.resolve(start);
      const marks = (at.text ? doc.resolve(at.to).nodeBefore?.marks : null) ?? look ?? $start.marks();
      const follows = selection.empty ? selection.head === at.to : at.text === null;
      const stop = at.to + (apart === "remove" && doc.resolve(at.to).nodeAfter?.text?.startsWith(" ") ? 1 : 0);
      if (add) tr.replaceWith(start, stop, schema.text(add + space, $start.parent.type.spec.code ? [] : marks));
      else if (start < stop) tr.delete(start, stop);
      const to = start + add.length;
      if (follows) tr.setSelection(TextSelection.create(tr.doc, to)).scrollIntoView();
      tr.setMeta(key, { from: at.from, to, text: (at.text ?? "").slice(0, (at.text?.length ?? 0) - cut) + add } satisfies Stretch);
      spokenChange(() => view.dispatch(tr));
    },
    moved() {
      const at = get();
      const { selection } = view.state;
      return !!at && at.text !== null && selection.empty && selection.head !== at.to;
    },
    anchor,
    working(on) {
      const at = get();
      if (at) view.dispatch(view.state.tr.setMeta(key, { ...at, working: on }).setMeta("addToHistory", false));
    },
    swap(text) {
      const all = get();
      if (!all?.text?.trim() || !holds(view.state.doc, all)) throw new Error("The text was changed in the meantime");
      const at = { from: all.from + /^\s*/.exec(all.text)![0].length, to: all.to - /\s*$/.exec(all.text)![0].length };
      newUndoStep(view.state);
      const { selection } = view.state;
      const own = view.state.doc.resolve(at.to).nodeBefore?.marks.find((m) => m.type.name === "insertion");
      const follows = selection.empty && selection.head === all.to;
      const tr = closeHistory(view.state.tr);
      const after = tr.doc.content.size - at.to;
      options.write(editor, tr, at.from, at.to, text);
      const to = tr.doc.content.size - after;
      if (own) tr.addMark(at.from, to, own);
      if (follows) tr.setSelection(TextSelection.near(tr.doc.resolve(to), -1));
      tr.setMeta(key, null);
      spokenChange(() => view.dispatch(tr));
      newUndoStep(view.state);
      if (!view.isDestroyed) view.dispatch(closeHistory(view.state.tr));
    },
    end() {
      if (get()) view.dispatch(view.state.tr.setMeta(key, null));
    },
  };
}
