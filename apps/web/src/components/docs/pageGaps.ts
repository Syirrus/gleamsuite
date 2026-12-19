import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

/** Where a page ends inside the text: before a block, or at the start of a line inside a paragraph. */
export interface PageGap {
  pos: number;
  block: boolean;
}

const key = new PluginKey<DecorationSet>("pageGaps");

/** Empty space the height of a page's bottom margin, the gap between sheets and the next page's top margin. */
function spacer(block: boolean) {
  return () => {
    const el = document.createElement(block ? "div" : "span");
    el.className = "docs-gap-spacer no-print";
    el.contentEditable = "false";
    el.setAttribute("aria-hidden", "true");
    return el;
  };
}

/**
 * Space where one page ends and the next begins, so the text sits inside each page's margins on screen.
 * Only the view changes: nothing is written to the document, and printing breaks pages on its own.
 */
export const PageGaps = Extension.create({
  name: "pageGaps",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set) {
            const gaps = tr.getMeta(key) as PageGap[] | undefined;
            if (!gaps) return set.map(tr.mapping, tr.doc);
            return DecorationSet.create(
              tr.doc,
              gaps.map((g) => Decoration.widget(g.pos, spacer(g.block), { side: -1, ignoreSelection: true, key: g.block ? "gap-block" : "gap-line" })),
            );
          },
        },
        props: { decorations: (state) => key.getState(state) },
      }),
    ];
  },
});

/** Puts the page gaps at these places, replacing the ones before. */
export function setPageGaps(view: EditorView, gaps: PageGap[]): void {
  view.dispatch(view.state.tr.setMeta(key, gaps).setMeta("addToHistory", false));
}
