import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { CaretKeeper, RIGHT_TO_LEFT } from "@/lib/caretKeeper";
import type { CaretSpot } from "@/lib/glideCaret";

/** Whether the last change came from this person, so the cursor glides, or from elsewhere, so it keeps to its text. */
const key = new PluginKey<boolean>("smoothCaret");

/**
 * Where the browser would draw its cursor, or null when that cannot be told for certain. At a line that wraps, one
 * place in the text is both the end of a line and the start of the next, and only the browser knows which it shows.
 * The same goes for where text changes direction.
 */
function caretSpot(view: EditorView): CaretSpot | null {
  const picked = view.dom.ownerDocument.getSelection();
  const node = picked?.focusNode;
  if (!picked || !node || !view.dom.contains(node)) return null;
  const offset = picked.focusOffset;
  const { head, $head } = view.state.selection;
  if (RIGHT_TO_LEFT.test($head.parent.textContent)) return null;
  const before = view.coordsAtPos(head, -1);
  const after = view.coordsAtPos(head, 1);
  const height = Math.min(before.bottom - before.top, after.bottom - after.top);
  const shared = Math.min(before.bottom, after.bottom) - Math.max(before.top, after.top);
  // A line that was ended on purpose, as in a code block, leaves no doubt: it is the start of the next.
  const ended = $head.nodeBefore?.text?.endsWith("\n");
  if (shared < height / 2 && !ended) return null;

  let box: { left: number; top: number; height: number } | undefined;
  let around: Element | null;
  if (node.nodeType === Node.TEXT_NODE) {
    around = node.parentElement;
    const boxes = (from: number, to: number) => {
      const range = document.createRange();
      range.setStart(node, from);
      range.setEnd(node, to);
      return [...range.getClientRects()];
    };
    if (!ended) box = boxes(offset, offset)[0];
    // Safari also gives a place at the end of the line above, before the one that is meant.
    else if (offset < node.nodeValue!.length) box = boxes(offset, offset + 1).at(-1);
    if (!box?.height) box = { left: after.left, top: after.top, height: after.bottom - after.top };
    const above = ended && offset > 0 ? boxes(offset - 1, offset)[0] : undefined;
    if (above && box.top < above.top + above.height / 2) return null;
  } else {
    // An empty line holds only a line break, which has the height of its text.
    around = node as Element;
    const next = node.childNodes[offset];
    if (next?.nodeName === "BR") box = (next as HTMLElement).getClientRects()[0];
    else if (next?.nodeType === Node.TEXT_NODE) box = { left: after.left, top: after.top, height: after.bottom - after.top };
  }
  if (!box?.height || !around) return null;

  // Scrolled out of sight inside a wide table or a code block.
  for (let el: Element | null = around; el && el !== view.dom; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth + 1 || getComputedStyle(el).overflowX === "visible") continue;
    const seen = el.getBoundingClientRect();
    if (box.left < seen.left - 1 || box.left > seen.right + 1) return null;
  }
  return { x: box.left, top: box.top, height: box.height, color: getComputedStyle(around).color };
}

interface SmoothCaretOptions {
  /** The box around the text when it is turned, as on a slide. */
  turned: () => HTMLElement | null;
}

class EditorCaret extends CaretKeeper {
  constructor(private view: EditorView, private options: SmoothCaretOptions) {
    super(view.dom);
  }
  protected editable() {
    return !this.view.isDestroyed && this.view.editable;
  }
  protected glides() {
    return key.getState(this.view.state) ?? false;
  }
  protected turned() {
    return this.options.turned();
  }
  protected spot() {
    const { selection } = this.view.state;
    // With a stretch of text selected there is no cursor to draw. Between blocks, the editor shows its own.
    return selection instanceof TextSelection && selection.empty ? caretSpot(this.view) : "none";
  }
  update() {
    this.queue();
  }
}

/** The gliding text cursor. Only what is on screen: nothing is written to the document. */
export const SmoothCaret = Extension.create<SmoothCaretOptions>({
  name: "smoothCaret",
  addOptions: () => ({ turned: () => null }),
  addProseMirrorPlugins() {
    const { options } = this;
    return [
      new Plugin<boolean>({
        key,
        state: {
          init: () => false,
          apply(tr, was) {
            if (!tr.docChanged && !tr.selectionSet) return was;
            const sync = tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean; isUndoRedoOperation?: boolean } | undefined;
            // Someone else's text is written without a step in this person's undo history.
            if (tr.getMeta("addToHistory") === false && !sync) return false;
            return !sync?.isChangeOrigin || !!sync.isUndoRedoOperation;
          },
        },
        view: (view) => new EditorCaret(view, options),
      }),
    ];
  },
});
