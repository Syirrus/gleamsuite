import StarterKit from "@tiptap/starter-kit";
import { Collaboration, type CollaborationOptions, type CollaborationStorage } from "@tiptap/extension-collaboration";
import { CollaborationCaret } from "@tiptap/extension-collaboration-caret";
import { TableCell, TableHeader, TableKit } from "@tiptap/extension-table";
import { Subscript } from "@tiptap/extension-subscript";
import { Superscript } from "@tiptap/extension-superscript";
import { TextAlign } from "@tiptap/extension-text-align";
import { Color, FontFamily, FontSize, TextStyle } from "@tiptap/extension-text-style";
import { Highlight } from "@tiptap/extension-highlight";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Youtube } from "@tiptap/extension-youtube";
import { Placeholder, Selection } from "@tiptap/extensions";
import { Plugin } from "@tiptap/pm/state";
import type { Extensions } from "@tiptap/react";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { DOC_FRAGMENT } from "@gleamsuite/core";
import type { Collab } from "@/lib/collab";
import { CommentMark, createSuggestions, type SuggestionMode, DocImage, LineSpacing, PageBreak, TableOfContents, Indent, cellColorAttribute } from "./extensions";
import { SmoothCaret } from "../editor/smoothCaret";
import { LetterFade } from "../editor/letterFade";
import { SpokenText } from "../editor/spokenText";
import { insertMatching } from "./agent";
import { Find } from "./find";
import { markdownToHtml, unwrapSingleParagraph } from "@gleamsuite/core";
import { FocusMode } from "./focusMode";
import { PageGaps } from "./pageGaps";

const VIDEO_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "youtube-nocookie.com", "www.youtube-nocookie.com"]);
const isVideoHost = (src: unknown): boolean => {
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
 * The link with the shared document, which only writes to it when the text here changes. The sync plugin writes on every
 * update, a moved cursor included, and what the editor adds by itself, such as the empty line to type on below a table
 * at the end, would then be saved by merely opening a file. That line is saved with the first change someone makes.
 */
const DocCollaboration = Collaboration.extend<CollaborationOptions, CollaborationStorage & { emptying: boolean }>({
  addStorage() {
    return { isDisabled: false, ...this.parent?.(), emptying: false };
  },
  addProseMirrorPlugins() {
    return (this.parent?.() ?? []).map((plugin) => {
      const { view } = plugin.spec;
      if (plugin.spec.key !== ySyncPluginKey || !view) return plugin;
      return new Plugin({
        ...plugin.spec,
        view: (editorView) => {
          const sync = view(editorView);
          return {
            ...sync,
            update: (v, before) => {
              if (this.storage.emptying || v.state.doc !== before.doc) sync.update?.(v, before);
            },
          };
        },
      });
    });
  },
  /**
   * The sync plugin holds back an empty document until it has seen one with text in it. A copy that was just opened has
   * not shown it the text yet, so a first change that empties the document would be taken for one that is still loading:
   * blank here, and unchanged for everyone else. The plugin is therefore shown the text right before it goes.
   */
  dispatchTransaction({ transaction, next }) {
    const { view } = this.editor;
    const blank = transaction.docChanged && !transaction.getMeta(ySyncPluginKey) ? view.state.schema.topNodeType.createAndFill() : null;
    if (blank && transaction.doc.eq(blank) && !transaction.before.eq(blank)) {
      this.storage.emptying = true;
      try {
        view.updateState(view.state);
      } finally {
        this.storage.emptying = false;
      }
    }
    next(transaction);
  },
});

/**
 * Everything a document is made of, for the editor on screen and for the copy a background task works in.
 * `caret: false` leaves out the cursors, which a copy nobody looks at has no use for.
 */
export function docExtensions(collab: Collab, opts: { mode: { current: SuggestionMode }; caret?: boolean }): Extensions {
  return [
    StarterKit.configure({
      // History comes from the shared Yjs document so undo only reverts the user's own changes.
      undoRedo: false,
      link: { openOnClick: collab.readOnly, autolink: true, defaultProtocol: "https" },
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
    PageGaps,
    TableOfContents,
    Find,
    SafeYoutube.configure({ nocookie: true, width: 640, height: 360 }),
    Placeholder.configure({ placeholder: collab.readOnly ? "" : "Start typing" }),
    Selection,
    CommentMark,
    createSuggestions(opts.mode),
    DocCollaboration.configure({ document: collab.doc, field: DOC_FRAGMENT }),
    // The whole user object is published: the header's presence list relies on its id.
    ...(opts.caret === false ? [] : [CollaborationCaret.configure({ provider: collab.provider, user: collab.user }), SmoothCaret, LetterFade, FocusMode, SpokenText.configure({ write: (editor, tr, from, to, text) => insertMatching(editor, tr, from, to, unwrapSingleParagraph(markdownToHtml(text))) })]),
  ];
}
